'use strict'
// ─────────────────────────────────────────────────────────────────────────────
// Git Save Point · Phase 3 —— 语义映射 / 高危拦截 / 安全回退点 测试
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it, before, after } = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const H = require('./helpers.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const I = require('../lib/intent.cjs')

const hasGit = H.hasGit()

// ── classifyIntent：自然语言 → 动作 ────────────────────────────────────────────
describe('intent · classifyIntent', { skip: !hasGit }, () => {
  it('把中文口语映射到正确动作', () => {
    assert.strictEqual(I.classifyIntent('帮我保存当前进度').action, 'save')
    assert.strictEqual(I.classifyIntent('撤销刚才的修改').action, 'revert')
    assert.strictEqual(I.classifyIntent('创建一个实验分支').action, 'branch')
    assert.strictEqual(I.classifyIntent('同步到远程仓库').action, 'sync')
    assert.strictEqual(I.classifyIntent('先暂存一下草稿').action, 'stash')
  })

  it('无法识别时返回 null', () => {
    assert.strictEqual(I.classifyIntent('今天天气怎么样'), null)
    assert.strictEqual(I.classifyIntent(''), null)
  })

  it('分支口语里能带出分支名参数', () => {
    const r = I.classifyIntent('创建实验分支 try-new-idea')
    assert.strictEqual(r.action, 'branch')
    assert.strictEqual(r.params.branchName, 'try-new-idea')
    const r2 = I.classifyIntent('开个实验分支叫 test-ui')
    assert.strictEqual(r2.action, 'branch')
    assert.strictEqual(r2.params.branchName, 'test-ui')
    const r3 = I.classifyIntent('new branch called try-ui')
    assert.strictEqual(r3.action, 'branch')
    assert.strictEqual(r3.params.branchName, 'try-ui')
  })

  it('覆盖界面示例口语（含「存个档」与英文示例）及存档说明提取', () => {
    assert.strictEqual(I.classifyIntent('存个档').action, 'save')
    assert.strictEqual(I.classifyIntent('存一下').action, 'save')
    assert.strictEqual(I.classifyIntent('save my work').action, 'save')
    assert.strictEqual(I.classifyIntent('undo my last change').action, 'revert')
    const named = I.classifyIntent('存个档叫修复按钮')
    assert.strictEqual(named.action, 'save')
    assert.strictEqual(named.params.message, '修复按钮')
  })

  it('含筛选/排除等复合需求时路由给 AI 助手，而不是盲目忽略后半句', () => {
    const r1 = I.classifyIntent('存个档，并排除一些不需要的内容')
    assert.strictEqual(r1.action, 'delegateAI')
    assert.strictEqual(r1.complex, true)
    const r2 = I.classifyIntent('帮我把临时目录加进 .gitignore 再提交')
    assert.strictEqual(r2.action, 'delegateAI')
    const r3 = I.classifyIntent('save my work but exclude temp files')
    assert.strictEqual(r3.action, 'delegateAI')
  })
})

// ── buildPlan：动作 → 两模式等价的命令计划 ────────────────────────────────────
describe('intent · buildPlan', { skip: !hasGit }, () => {
  const snap = { summary: { staged: 2, unstaged: 1, untracked: 1, conflicts: 0 }, aheadBehind: { behind: 0, ahead: 0 } }

  it('save：暂存区非空时不再 add -A，直接提交暂存内容', () => {
    const plan = I.buildPlan('save', { message: '完成登录页' }, snap)
    assert.strictEqual(plan.action, 'save')
    assert.ok(plan.scripts.some(s => s.startsWith('git commit -m')))
    assert.ok(!plan.scripts.some(s => s.includes('add -A')))
  })

  it('save：暂存区为空时自动先 git add -A（存档=全部进度）', () => {
    const emptySnap = { summary: { staged: 0, unstaged: 1, untracked: 1, conflicts: 0 }, aheadBehind: { behind: 0, ahead: 0 } }
    const plan = I.buildPlan('save', { message: 'x' }, emptySnap)
    assert.ok(plan.scripts.some(s => /git add -A/.test(s)))
    assert.ok(plan.scripts.some(s => /git commit/.test(s)))
  })

  it('save：message 缺省时自动生成中文默认说明', () => {
    const plan = I.buildPlan('save', {}, snap)
    const commit = plan.scripts.find(s => s.startsWith('git commit'))
    assert.ok(/保存当前进度/.test(commit), commit)
  })

  it('revert：对指定文件先取消暂存再恢复内容（两步等价语义）', () => {
    const plan = I.buildPlan('revert', { paths: ['a.txt'] }, snap)
    assert.deepStrictEqual(plan.scripts, [
      'git restore --staged -- a.txt',
      'git restore -- a.txt',
    ])
  })

  it('revert：不带 paths 时恢复全部（不带危险通配可读）', () => {
    const plan = I.buildPlan('revert', {}, snap)
    assert.deepStrictEqual(plan.scripts, [
      'git restore --staged -- .',
      'git restore -- .',
    ])
  })

  it('branch：生成 checkout -b 命令；缺分支名时报 need-branch-name', () => {
    const okPlan = I.buildPlan('branch', { branchName: 'exp-idea' }, snap)
    assert.deepStrictEqual(okPlan.scripts, ['git checkout -b exp-idea'])
    const bad = I.buildPlan('branch', {}, snap)
    assert.strictEqual(bad.ok, false)
    assert.strictEqual(bad.error, 'need-branch-name')
  })

  it('sync：远程领先时附上"先拉取"的确认提示', () => {
    const behindSnap = { summary: { staged: 0, unstaged: 0, untracked: 0, conflicts: 0 }, aheadBehind: { behind: 2, ahead: 0 } }
    const plan = I.buildPlan('sync', {}, behindSnap)
    assert.deepStrictEqual(plan.scripts, ['git pull --rebase', 'git push'])
    assert.ok(plan.confirm && /远程仓库有 2 个新提交/.test(plan.confirm), JSON.stringify(plan.confirm))
  })

  it('stash：默认说明含"草稿"', () => {
    const plan = I.buildPlan('stash', {}, snap)
    assert.ok(plan.scripts.some(s => /git stash push/.test(s) && /草稿/.test(s)), plan.scripts.join('\n'))
  })

  it('stage：勾选文件生成 git add -- <paths>，空勾选报 need-paths', () => {
    const plan = I.buildPlan('stage', { paths: ['中文 目录/文件 2.txt', 'b.js'] }, snap)
    assert.deepStrictEqual(plan.scripts, ['git add -- "中文 目录/文件 2.txt" b.js'])
    const bad = I.buildPlan('stage', {}, snap)
    assert.strictEqual(bad.ok, false)
    assert.strictEqual(bad.error, 'need-paths')
  })

  it('rollback：生成 checkout <hash> -- . 计划且标记破坏性；坏 hash 报 need-hash', () => {
    const plan = I.buildPlan('rollback', { hash: 'abcd1234' }, snap)
    assert.strictEqual(plan.ok, true)
    // 回档 = checkout 该存档 + 清理之后新增的文件 + 回到"待确认态"（不自动提交）。
    assert.strictEqual(plan.scripts[0], 'git checkout abcd1234 -- .')
    assert.ok(/^git clean -fd/.test(plan.scripts[1]), plan.scripts[1])
    assert.strictEqual(plan.steps[1].internal, 'prune')
    assert.strictEqual(plan.destructive, true)
    assert.strictEqual(plan.title, '读档（abcd123）')
    assert.match(plan.confirm, /所有已有存档都会保留/)
    assert.strictEqual(I.buildPlan('rollbackSave', { hash: 'abcd1234' }, snap).title, '读档并新建存档（abcd123）')
    const bad = I.buildPlan('rollback', { hash: 'not a hash' }, snap)
    assert.strictEqual(bad.ok, false)
    assert.strictEqual(bad.error, 'need-hash')
  })
})

// ── isDangerous：高危拦截 ─────────────────────────────────────────────────────
describe('intent · isDangerous', { skip: !hasGit }, () => {
  it('破坏性动作标记为 high 并给白话后果', () => {
    for (const action of ['revert', 'discard', 'restore']) {
      const d = I.isDangerous(action, {})
      assert.strictEqual(d.level, 'high', action)
      assert.ok(d.why.length >= 8, action)
      assert.ok(d.advice, action)
    }
  })

  it('安全动作为 null', () => {
    assert.strictEqual(I.isDangerous('save', {}), null)
    assert.strictEqual(I.isDangerous('branch', { branchName: 'x' }), null)
    assert.strictEqual(I.isDangerous('stash', {}), null)
  })

  it('带 force 的 push 是高危', () => {
    const d = I.isDangerous('push', { force: true })
    assert.strictEqual(d.level, 'high')
    assert.ok(/覆盖/.test(d.why))
  })
})

// ── 教学联动：gitmode 每动作有真实命令+白话教学 ────────────────────────────────
describe('intent · GIT_TUTOR', { skip: !hasGit }, () => {
  it('每个自然语言动作都有对应的真实命令教学', () => {
    for (const key of ['save', 'revert', 'branch', 'sync', 'stash', 'discard', 'unstage', 'stage', 'rollback']) {
      const t = I.GIT_TUTOR[key]
      assert.ok(t && t.cmd && t.teach, 'missing tutor for ' + key)
    }
  })
})

// ── 恢复点：真实仓库往返 ─────────────────────────────────────────────────────
describe('intent · recovery（真实仓库）', { skip: !hasGit }, () => {
  let root
  let ex
  before(() => {
    root = H.makeRepo()
    ex = createGitExecutor({ spawn: H.nodeSpawn, cwd: root })
    H.writeFile(root, 'a.txt', 'line1\n')
    H.gitSync(root, ['add', '.'])
    H.gitSync(root, ['commit', '-q', '-m', 'init'])
  })
  after(() => { if (root) H.cleanup(root) })

  it('makeRecovery：先快照、再破坏，也能完整找回（含未跟踪文件）', async () => {
    H.appendFile(root, 'a.txt', 'line2\n')            // 已跟踪修改
    H.writeFile(root, '新 文件.txt', 'new\n')           // 未跟踪（中文+空格名）
    const rec = await I.makeRecovery(ex, { label: 'test' })
    assert.strictEqual(rec.ok, true)
    assert.ok(rec.recovery && rec.recovery.ref.length >= 7, JSON.stringify(rec))

    // 破坏：清空全部修改（含未跟踪）
    H.gitSync(root, ['reset', '--hard', '-q'])
    H.gitSync(root, ['clean', '-fdq'])
    assert.strictEqual(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'line1\n')
    assert.ok(!fs.existsSync(path.join(root, '新 文件.txt')))

    // 恢复
    const back = await I.applyRecovery(ex, rec.recovery)
    assert.strictEqual(back.ok, true, JSON.stringify(back))
    assert.strictEqual(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'line1\nline2\n')
    assert.strictEqual(fs.readFileSync(path.join(root, '新 文件.txt'), 'utf8'), 'new\n')
  })

  it('工作区干净时 makeRecovery 如实报告无需保护', async () => {
    // 复位上一用例留在工作区的修改/未跟踪文件，保证本用例从干净状态出发。
    H.gitSync(root, ['reset', '--hard', '-q'])
    H.gitSync(root, ['clean', '-fdq'])
    const rec = await I.makeRecovery(ex, { label: 'clean' })
    assert.strictEqual(rec.ok, true)
    assert.strictEqual(rec.recovery, null)
    assert.strictEqual(rec.reason, 'nothing-to-save')
  })

  it('saveRecoveries/loadRecoveries 往返 + 上限 20', async () => {
    const mk = n => ({ id: 'r' + n, kind: 'stash', ref: 'deadbeef', label: 'x', createdAt: n })
    const list = []
    for (let i = 0; i < 25; i++) list.push(mk(i))
    const saved = await I.saveRecoveries(ex, list)
    assert.strictEqual(saved.length, I.RECOVERIES_LIMIT)
    const loaded = await I.loadRecoveries(ex)
    assert.strictEqual(loaded.length, I.RECOVERIES_LIMIT)
    assert.strictEqual(loaded[loaded.length - 1].id, 'r24', '应保留最新的')
    assert.strictEqual(loaded[0].id, 'r5', '应淘汰最旧的')
  })
})

// ── executePlan：拦截 → 保护 → 执行 的完整链路 ─────────────────────────────────
describe('intent · executePlan（真实仓库）', { skip: !hasGit }, () => {
  let root
  let ex
  before(() => {
    root = H.makeRepo()
    ex = createGitExecutor({ spawn: H.nodeSpawn, cwd: root })
    H.writeFile(root, 'a.txt', 'v1\n')
    H.gitSync(root, ['add', '.'])
    H.gitSync(root, ['commit', '-q', '-m', 'init'])
  })
  after(() => { if (root) H.cleanup(root) })

  it('高危计划未确认时拒绝执行并要求二次确认', async () => {
    H.appendFile(root, 'a.txt', 'v2\n')
    const plan = I.buildPlan('revert', { paths: ['a.txt'] }, { summary: { staged: 0, unstaged: 1, untracked: 0, conflicts: 0 }, aheadBehind: { behind: 0, ahead: 0 } })
    const r = await I.executePlan(ex, plan, { confirmed: false })
    assert.strictEqual(r.ok, false)
    assert.strictEqual(r.needConfirm, true)
    assert.strictEqual(r.danger.level, 'high')
    // 未执行：内容还在
    assert.ok(fs.readFileSync(path.join(root, 'a.txt'), 'utf8').includes('v2'))
  })

  it('确认后执行，并自动留下恢复点', async () => {
    const plan = I.buildPlan('revert', { paths: ['a.txt'] }, { summary: { staged: 0, unstaged: 1, untracked: 0, conflicts: 0 }, aheadBehind: { behind: 0, ahead: 0 } })
    const r = await I.executePlan(ex, plan, { confirmed: true })
    assert.strictEqual(r.ok, true, JSON.stringify(r))
    assert.strictEqual(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'v1\n')
    assert.ok(r.recoveryId, '应返回恢复点 id')
    const list = await I.loadRecoveries(ex)
    assert.ok(list.some(x => x.id === r.recoveryId))
  })

  it('安全动作无需确认直接执行', async () => {
    H.appendFile(root, 'b.txt', '')
    const plan = I.buildPlan('save', { message: '第二存档' }, { summary: { staged: 0, unstaged: 1, untracked: 0, conflicts: 0 }, aheadBehind: { behind: 0, ahead: 0 } })
    const r = await I.executePlan(ex, plan, {})
    assert.strictEqual(r.ok, true, JSON.stringify(r))
    const log = H.gitSync(root, ['log', '--oneline'])
    assert.ok(/第二存档/.test(log), log)
  })

  it('rollback：历史回滚可把文件内容退回旧存档，且自动建恢复点', async () => {
    // 造两个提交：v1 → v3
    H.writeFile(root, 'a.txt', 'v3\n')
    H.gitSync(root, ['add', '.'])
    H.gitSync(root, ['commit', '-q', '-m', 'third'])
    // 留一处未存档修改，让回滚真正有东西可保护
    H.appendFile(root, 'a.txt', 'wip\n')
    // 回滚到第一次提交（hash 从 log 里取）
    const fullLog = H.gitSync(root, ['log', '--reverse', '--format=%H']).trim().split('\n')
    const firstHash = fullLog[0]
    const plan = I.buildPlan('rollback', { hash: firstHash }, { summary: { staged: 0, unstaged: 1, untracked: 0, conflicts: 0 }, aheadBehind: { behind: 0, ahead: 0 } })
    assert.strictEqual(plan.destructive, true)
    const r = await I.executePlan(ex, plan, { confirmed: true })
    assert.strictEqual(r.ok, true, JSON.stringify(r))
    assert.strictEqual(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'v1\n')
    assert.ok(r.recoveryId, '回滚前应自动建恢复点')
    // 提交历史保持不变（第三次提交仍在 log 里）
    const afterLog = H.gitSync(root, ['log', '--oneline'])
    assert.ok(/third/.test(afterLog), afterLog)
    // 恢复点能把内容找回来（v3 + 未存档的 wip）
    const list = await I.loadRecoveries(ex)
    const rec = list.find(x => x.id === r.recoveryId)
    assert.ok(rec, '恢复点簿记里应有该记录')
    const back = await I.applyRecovery(ex, rec)
    assert.strictEqual(back.ok, true, JSON.stringify(back))
    assert.ok(fs.readFileSync(path.join(root, 'a.txt'), 'utf8').includes('v3'), '恢复后应有 v3')
    assert.ok(fs.readFileSync(path.join(root, 'a.txt'), 'utf8').includes('wip'), '恢复后应有未存档的 wip')
    // 复位，避免影响后续用例
    H.gitSync(root, ['reset', '--hard', '-q'])
    H.gitSync(root, ['clean', '-fdq'])
  })
})

// ── initRepo：未初始化仓库引导 ────────────────────────────────────────────────
describe('intent · initRepo（真实目录）', { skip: !hasGit }, () => {
  let dir
  after(() => { if (dir) H.cleanup(dir) })

  it('一键开启版本保护：init + 生成 .gitignore，且可重复调用', async () => {
    dir = H.makePlainDir()
    H.writeFile(dir, 'readme.md', '# hi\n')
    const ex = createGitExecutor({ spawn: H.nodeSpawn, cwd: dir })
    const r = await I.initRepo(ex)
    assert.strictEqual(r.ok, true, JSON.stringify(r))
    assert.ok(fs.existsSync(path.join(dir, '.git')), '应初始化仓库')
    const gi = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')
    assert.ok(/node_modules/.test(gi), gi)
    // 重复调用不追加重复内容
    const r2 = await I.initRepo(ex)
    assert.strictEqual(r2.ok, true)
    const gi2 = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')
    assert.strictEqual((gi2.match(/node_modules/g) || []).length, 1)
  })
})
