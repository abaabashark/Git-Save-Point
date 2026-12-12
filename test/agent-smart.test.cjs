// AI 智能存档 / 冲突融合 / 提议队列的端到端契约测试。
// 前半部分是纯函数（lib/proposals.cjs），后半部分会挂真实 git 仓库跑宿主路由。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const P = require('../lib/proposals.cjs')

const CONFLICT_TEXT = [
  'line one',
  '<<<<<<< HEAD',
  'my change',
  '=======',
  'their change',
  '>>>>>>> feature/other',
  'line two',
  '<<<<<<< HEAD',
  'second ours',
  '=======',
  'second theirs',
  '>>>>>>> feature/other',
  'line three',
].join('\n')

function git(cwd, args, opts = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
    ...opts,
  })
}

function makeRepo(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsp-smart-'))
  git(root, ['init', '-q'])
  git(root, ['config', 'user.name', 'Tester'])
  git(root, ['config', 'user.email', 'tester@example.com'])
  git(root, ['config', 'commit.gpgsign', 'false'])
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
  }
  return root
}

function commitAll(root, message) {
  git(root, ['add', '-A'])
  git(root, ['commit', '-q', '-m', message])
}

// ── 纯函数：提交通知规范化 ────────────────────────────────────────────────

test('normalizeCommitProposal：归一化路径、去重跨组重复文件并给出 warnings', () => {
  const r = P.normalizeCommitProposal('C:\\repo', {
    summary: '一次功能',
    splitRecommended: true,
    groups: [
      { message: 'feat: 主功能', paths: ['./src\\a.js', 'src/a.js', 'src/b.js'] },
      { message: 'test: 补测试', paths: ['src/b.js', 'test/a.test.js'] },
    ],
  }, { isMerging: false })
  assert.equal(r.ok, true)
  assert.equal(r.proposal.kind, 'commits')
  assert.deepEqual(r.proposal.groups[0].paths, ['src/a.js', 'src/b.js'])
  assert.deepEqual(r.proposal.groups[1].paths, ['test/a.test.js'])
  assert.ok(r.proposal.warnings.some(w => w.includes('src/b.js')))
  assert.equal(r.proposal.splitRecommended, true)
  assert.equal(path.isAbsolute(r.proposal.cwd), true)
})

test('normalizeCommitProposal：拒绝空组、空说明、绝对路径与越界路径', () => {
  const bad = [
    [{ groups: [] }, 'no-groups'],
    [{ groups: [{ message: '', paths: ['a'] }] }, 'bad-message'],
    [{ groups: [{ message: 'x', paths: [] }] }, 'no-paths'],
    [{ groups: [{ message: 'x', paths: ['/etc/passwd'] }] }, 'bad-path'],
    [{ groups: [{ message: 'x', paths: ['../escape.txt'] }] }, 'bad-path'],
    [{ groups: [{ message: 'x', paths: ['C:\\Windows\\win.ini'] }] }, 'bad-path'],
    [{ groups: [{ message: 'x', paths: ['a/../../b'] }] }, 'bad-path'],
    [{ groups: [{ message: 'x', paths: ['a\0b'] }] }, 'bad-path'],
    [{ groups: [{ message: 'x', paths: ['.GIT/config'] }] }, 'bad-path'],
  ]
  for (const [args, error] of bad) {
    const r = P.normalizeCommitProposal('/repo', args, { isMerging: false })
    assert.equal(r.ok, false)
    assert.equal(r.error, error)
  }
})

test('normalizeCommitProposal：某组文件全被去重时跳过该组而不是整单失败', () => {
  const r = P.normalizeCommitProposal('/repo', {
    groups: [
      { message: 'feat: 主功能', paths: ['a.js'] },
      { message: 'chore: 重复组', paths: ['a.js'] },
    ],
  }, { isMerging: false })
  assert.equal(r.ok, true)
  assert.equal(r.proposal.groups.length, 1)
  assert.ok(r.proposal.warnings.some(w => w.includes('已跳过')))
})

test('normalizeCommitProposal：合并态只允许一笔提交', () => {
  const r = P.normalizeCommitProposal('/repo', {
    groups: [
      { message: 'a', paths: ['a.txt'] },
      { message: 'b', paths: ['b.txt'] },
    ],
  }, { isMerging: true })
  assert.equal(r.ok, false)
  assert.equal(r.error, 'merge-split')
  assert.match(r.message, /当前正在完成合并提交，不能拆分成多笔提交/)

  const one = P.normalizeCommitProposal('/repo', {
    groups: [{ message: 'merge: 合并', paths: ['a.txt'] }],
  }, { isMerging: true })
  assert.equal(one.ok, true)
  assert.equal(one.proposal.isMerging, true)
})

test('normalizeCommitProposal：exclude 规范化并丢弃坏条目', () => {
  const r = P.normalizeCommitProposal('/repo', {
    groups: [{ message: 'chore: 清理', paths: ['a.js'] }],
    exclude: [
      { path: 'dist/bundle.js', reason: '构建产物', gitignore: true },
      { path: '../secret', reason: 'x' },
      { path: 'tmp.log', gitignore: false },
    ],
  }, { isMerging: false })
  assert.equal(r.ok, true)
  assert.deepEqual(r.proposal.exclude, [
    { path: 'dist/bundle.js', reason: '构建产物', gitignore: true },
    { path: 'tmp.log', reason: '', gitignore: false },
  ])
})

// ── 纯函数：冲突提议规范化 ────────────────────────────────────────────────

test('normalizeConflictProposal：校验真实冲突块与 customText', () => {
  const ok = P.normalizeConflictProposal('src/a.js', CONFLICT_TEXT, {
    summary: '合并两处',
    decisions: [
      { blockId: 0, choice: 'custom', customText: 'merged', reason: '两边都要' },
      { blockId: 1, choice: 'ours', reason: '保留当前' },
    ],
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.proposal.kind, 'conflict')
  assert.equal(ok.proposal.path, 'src/a.js')
  assert.equal(ok.proposal.decisions.length, 2)
  assert.equal(ok.proposal.count, 2)

  const missingCustom = P.normalizeConflictProposal('src/a.js', CONFLICT_TEXT, {
    decisions: [{ blockId: 0, choice: 'custom', reason: '无正文' }],
  })
  assert.equal(missingCustom.ok, false)
  assert.equal(missingCustom.error, 'bad-decision')

  const missingBlock = P.normalizeConflictProposal('src/a.js', CONFLICT_TEXT, {
    decisions: [{ blockId: 9, choice: 'ours' }],
  })
  assert.equal(missingBlock.ok, false)
  assert.equal(missingBlock.error, 'bad-decision')

  const noConflict = P.normalizeConflictProposal('src/a.js', 'plain text', {
    decisions: [{ blockId: 0, choice: 'ours' }],
  })
  assert.equal(noConflict.ok, false)
  assert.equal(noConflict.error, 'no-conflicts')

  const badPath = P.normalizeConflictProposal('../x.js', CONFLICT_TEXT, {
    decisions: [{ blockId: 0, choice: 'ours' }],
  })
  assert.equal(badPath.ok, false)
  assert.equal(badPath.error, 'bad-path')
})

// ── 纯函数：Prompt 构建 ───────────────────────────────────────────────────

const ENTRIES = [
  { path: 'src/a.js', state: 'M', adds: 10, dels: 2 },
  { path: 'tmp.log', state: '??', adds: 3, dels: 0 },
]

test('buildSmartSavePrompt：包含仓库/分支/改动清单与 propose_commits 调用', () => {
  const prompt = P.buildSmartSavePrompt({
    cwd: 'C:\\repo',
    branch: 'main',
    isMerging: false,
    entries: ENTRIES,
    diffSnippets: 'diff --git a/src/a.js b/src/a.js\n+hello',
  })
  assert.match(prompt, /C:\\repo/)
  assert.match(prompt, /main/)
  assert.match(prompt, /src\/a\.js/)
  assert.match(prompt, /tmp\.log/)
  assert.match(prompt, /propose_commits/)
  assert.match(prompt, /1 笔或多笔/)
  assert.match(prompt, /exclude/)
})

test('buildSmartSavePrompt：合并态明确只出 1 组', () => {
  const prompt = P.buildSmartSavePrompt({
    cwd: '/repo', branch: 'main', isMerging: true, entries: ENTRIES, diffSnippets: '',
  })
  assert.match(prompt, /当前正在完成合并提交，不能拆分成多笔提交/)
  assert.match(prompt, /只输出 1 组/)
})

test('buildSmartSavePrompt：diff 节选严格不超过 6000 字符', () => {
  const huge = `diff --git a/x b/x\n${'+x\n'.repeat(20000)}`
  const prompt = P.buildSmartSavePrompt({
    cwd: '/repo', branch: 'main', isMerging: false, entries: ENTRIES, diffSnippets: huge,
  })
  assert.match(prompt, /diff 已截断/)
  assert.ok(prompt.length < 12000, `prompt too long: ${prompt.length}`)
})

test('buildSmartConflictPrompt：带块内容、choices 与回调动作，总长不超 16000', () => {
  const blocks = require('../lib/conflict.cjs').parseConflicts(CONFLICT_TEXT).blocks
  const prompt = P.buildSmartConflictPrompt({
    cwd: '/repo',
    path: 'src/a.js',
    blocks,
    contextText: CONFLICT_TEXT.repeat(200),
  })
  assert.match(prompt, /src\/a\.js/)
  assert.match(prompt, /my change/)
  assert.match(prompt, /their change/)
  assert.match(prompt, /propose_conflict_resolution/)
  assert.match(prompt, /customText/)
  assert.ok(prompt.length <= 16000, `prompt too long: ${prompt.length}`)
})

// ── 宿主闭环：工具提议 → 队列 → 用户确认执行 ──────────────────────────────

const { pathToFileURL } = require('node:url')

const ENTRY = path.join(__dirname, '..', 'index.js')
const loadMod = () => import(pathToFileURL(ENTRY).href)
process.env.GIT_SAVE_POINT_NO_WATCH = '1'

function mountHost(root, extra = {}) {
  const routes = []
  const tools = []
  const injected = []
  const cleanups = []
  const ctx = {
    sessions: { get: () => undefined },
    workingDirectory: { defaultDirectory: root },
    connection: { fetch: { register(spec) { routes.push(spec); return () => {} } } },
    tools: {
      register(definition, options) {
        tools.push({ definition, options })
        return () => {}
      },
    },
    on() { return () => {} },
    agents: {
      currentInitiator() {
        return { followup(message) { injected.push(message) } }
      },
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return () => {}
    },
    ...extra,
  }
  return { ctx, routes, tools, injected, cleanups }
}

async function startHost(root, extra = {}) {
  const mod = await loadMod()
  const host = mountHost(root, extra)
  mod.apply(host.ctx)
  const call = body => host.routes[0].fetch({ json: async () => body }).then(response => response.json())
  return { mod, call, ...host }
}

function initRepoAt(parent, name, files = {}) {
  const root = path.join(parent, name)
  fs.mkdirSync(root, { recursive: true })
  git(root, ['init', '-q'])
  git(root, ['config', 'user.name', 'Tester'])
  git(root, ['config', 'user.email', 'tester@example.com'])
  git(root, ['config', 'commit.gpgsign', 'false'])
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
  }
  return root
}

function toolOf(host) {
  assert.equal(host.tools.length, 1)
  return host.tools[0].definition
}

async function snapshotOf(call) {
  return call({ action: 'snapshot' })
}

test('propose_commits 入队并按仓库覆写旧提议，snapshot 能读到队列', async () => {
  const root = makeRepo({ 'base.txt': 'base\n' })
  commitAll(root, 'chore: base')
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n')
  fs.writeFileSync(path.join(root, 'b.txt'), 'b\n')
  const { call, tools } = await startHost(root)
  const def = toolOf({ tools })

  const first = await def.execute({
    action: 'propose_commits',
    summary: '只存 a',
    groups: [{ message: 'feat: a', paths: ['a.txt'] }],
  }, {})
  assert.equal(first.ok, true)
  assert.ok(first.proposalId)
  const second = await def.execute({
    action: 'propose_commits',
    summary: '只存 b',
    groups: [{ message: 'feat: b', paths: ['b.txt'] }],
  }, {})
  assert.equal(second.ok, true)

  const snap = await snapshotOf(call)
  assert.equal(snap.proposals.length, 1)
  assert.equal(snap.proposals[0].kind, 'commits')
  assert.equal(snap.proposals[0].summary, '只存 b')
  assert.deepEqual(snap.proposals[0].groups[0].paths, ['b.txt'])
})

test('applyCommitProposal：多笔顺序拆分，最后工作区干净', async () => {
  const root = makeRepo({ 'base.txt': 'base\n' })
  commitAll(root, 'chore: base')
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n')
  fs.writeFileSync(path.join(root, 'b.txt'), 'b\n')
  const { call, tools } = await startHost(root)
  const def = toolOf({ tools })
  const proposed = await def.execute({
    action: 'propose_commits',
    summary: '两笔',
    groups: [
      { message: 'feat: a', paths: ['a.txt'] },
      { message: 'chore: b', paths: ['b.txt'] },
    ],
  }, {})
  assert.equal(proposed.ok, true)

  const applied = await call({
    action: 'applyCommitProposal',
    id: proposed.proposalId,
    groups: proposed.proposal.groups,
  })
  assert.equal(applied.ok, true)
  assert.equal(applied.completed.length, 2)
  assert.equal(applied.remaining.length, 0)
  assert.ok(applied.recovery)

  const subjects = git(root, ['log', '--format=%s', '-3']).trim().split('\n')
  assert.deepEqual(subjects, ['chore: b', 'feat: a', 'chore: base'])
  assert.equal(git(root, ['status', '--porcelain']).trim(), '')
  assert.equal((await snapshotOf(call)).proposals.length, 0)
})

test('applyCommitProposal：部分勾选保留未选组，中途失败保留失败组', async () => {
  const root = makeRepo({ 'base.txt': 'base\n' })
  commitAll(root, 'chore: base')
  fs.writeFileSync(path.join(root, 'good.txt'), 'good\n')
  fs.writeFileSync(path.join(root, 'later.txt'), 'later\n')
  fs.writeFileSync(path.join(root, 'blocked.txt'), 'blocked\n')
  const { call, tools } = await startHost(root)
  const def = toolOf({ tools })
  const proposed = await def.execute({
    action: 'propose_commits',
    groups: [
      { message: 'feat: good', paths: ['good.txt'] },
      { message: 'feat: later', paths: ['later.txt'] },
      { message: 'feat: blocked', paths: ['blocked.txt'] },
    ],
  }, {})

  const firstOnly = await call({
    action: 'applyCommitProposal',
    id: proposed.proposalId,
    groups: [{ ...proposed.proposal.groups[0], message: 'feat: good edited' }],
  })
  assert.equal(firstOnly.ok, true)
  let snap = await snapshotOf(call)
  assert.equal(snap.proposals.length, 1)
  assert.deepEqual(snap.proposals[0].groups.map(group => group.message), ['feat: later', 'feat: blocked'])

  // 提案之后追加路径或修改内容会在提交首笔前被拦下。用钩子稳定复现执行中失败。
  git(root, ['config', 'core.hooksPath', '.git/hooks'])
  const hook = path.join(root, '.git', 'hooks', 'pre-commit')
  fs.mkdirSync(path.dirname(hook), { recursive: true })
  fs.writeFileSync(hook, '#!/bin/sh\ngit diff --cached --quiet -- blocked.txt\n', { mode: 0o755 })
  const failed = await call({
    action: 'applyCommitProposal',
    id: snap.proposals[0].id,
    groups: snap.proposals[0].groups,
  })
  assert.equal(failed.ok, false)
  assert.equal(failed.completed.length, 1)
  assert.deepEqual(failed.completed[0].paths, ['later.txt'])
  assert.equal(git(root, ['show', 'HEAD:later.txt']).trim(), 'later')
  assert.equal(failed.remaining.length, 1)
  assert.ok(failed.failed)
  snap = await snapshotOf(call)
  assert.equal(snap.proposals.length, 1)
  assert.deepEqual(snap.proposals[0].groups[0].paths, ['blocked.txt'])
  assert.equal(git(root, ['status', '--porcelain']).trim(), '?? blocked.txt')
})

test('applyCommitProposal：空仓库没有 HEAD 也能顺序完成多笔存档', async () => {
  const root = makeRepo({})
  fs.writeFileSync(path.join(root, 'first.txt'), 'hello\n')
  fs.writeFileSync(path.join(root, 'second.txt'), 'world\n')
  const { call } = await startHost(root)
  const applied = await call({
    action: 'applyCommitProposal',
    groups: [
      { message: 'feat: first', paths: ['first.txt'] },
      { message: 'feat: second', paths: ['second.txt'] },
    ],
  })
  assert.equal(applied.ok, true)
  assert.equal(applied.completed.length, 2)
  const subjects = git(root, ['log', '--format=%s', '-2']).trim().split('\n')
  assert.deepEqual(subjects, ['feat: second', 'feat: first'])
  assert.equal(fs.readFileSync(path.join(root, 'first.txt'), 'utf8').replace(/\r\n/g, '\n'), 'hello\n')
  assert.equal(fs.readFileSync(path.join(root, 'second.txt'), 'utf8').replace(/\r\n/g, '\n'), 'world\n')
  assert.equal(git(root, ['ls-files']).trim().split('\n').sort().join(','), 'first.txt,second.txt')
  assert.equal(git(root, ['status', '--porcelain']).trim(), '')
})

test('MERGE_HEAD 期间拒绝拆分提交，propose 与 apply 都明确报错', async () => {
  const root = makeRepo({ 'base.txt': 'base\n' })
  commitAll(root, 'chore: base')
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n')
  fs.writeFileSync(path.join(root, 'b.txt'), 'b\n')
  const head = git(root, ['rev-parse', 'HEAD']).trim()
  fs.writeFileSync(path.join(root, '.git', 'MERGE_HEAD'), `${head}\n`)
  try {
    const { call, tools } = await startHost(root)
    const def = toolOf({ tools })
    const proposed = await def.execute({
      action: 'propose_commits',
      groups: [
        { message: 'feat: a', paths: ['a.txt'] },
        { message: 'feat: b', paths: ['b.txt'] },
      ],
    }, {})
    assert.equal(proposed.ok, false)
    assert.equal(proposed.error, 'merge-split')
    assert.match(proposed.message, /合并提交/)

    const applied = await call({
      action: 'applyCommitProposal',
      groups: [
        { message: 'feat: a', paths: ['a.txt'] },
        { message: 'feat: b', paths: ['b.txt'] },
      ],
    })
    assert.equal(applied.ok, false)
    assert.equal(applied.error, 'merge-split')
  } finally {
    fs.rmSync(path.join(root, '.git', 'MERGE_HEAD'), { force: true })
  }
})

test('propose_conflict_resolution + applyConflictProposal：custom 融合并自动暂存', async () => {
  const root = makeRepo({ 'src/a.js': CONFLICT_TEXT })
  commitAll(root, 'chore: conflict fixture')
  const { call, tools } = await startHost(root)
  const def = toolOf({ tools })
  const proposed = await def.execute({
    action: 'propose_conflict_resolution',
    path: 'src/a.js',
    summary: '融合两块',
    decisions: [
      { blockId: 0, choice: 'custom', customText: 'merged', reason: '合并两边' },
      { blockId: 1, choice: 'ours', reason: '保留我的' },
    ],
  }, {})
  assert.equal(proposed.ok, true)
  assert.ok(proposed.proposalId)

  const applied = await call({
    action: 'applyConflictProposal',
    id: proposed.proposalId,
    path: 'src/a.js',
    decisions: proposed.proposal.decisions,
  })
  assert.equal(applied.ok, true)
  assert.equal(applied.remaining, 0)
  const text = fs.readFileSync(path.join(root, 'src/a.js'), 'utf8')
  assert.equal(text, 'line one\nmerged\nline two\nsecond ours\nline three')
  assert.match(git(root, ['diff', '--cached', '--name-only']), /src\/a\.js/)
  assert.equal((await snapshotOf(call)).proposals.length, 0)
})

test('破坏性工具动作自动入队，applyActionProposal 确认后才执行', async () => {
  const root = makeRepo({ 'keep.txt': 'v1\n' })
  commitAll(root, 'chore: base')
  fs.writeFileSync(path.join(root, 'keep.txt'), 'v2\n')
  const { call, tools } = await startHost(root)
  const def = toolOf({ tools })

  const preview = await def.execute({ action: 'discard', paths: ['keep.txt'] }, {})
  assert.equal(preview.ok, false)
  assert.ok(preview.proposalId)
  let snap = await snapshotOf(call)
  assert.equal(snap.proposals.length, 1)
  assert.equal(snap.proposals[0].kind, 'action')
  assert.equal(snap.proposals[0].actionKey, 'discard')
  assert.equal(snap.proposals[0].danger, true)
  // 尚未确认：工作区必须没被改动
  assert.equal(fs.readFileSync(path.join(root, 'keep.txt'), 'utf8'), 'v2\n')

  const applied = await call({ action: 'applyActionProposal', id: preview.proposalId })
  assert.equal(applied.ok, true)
  assert.equal(fs.readFileSync(path.join(root, 'keep.txt'), 'utf8').replace(/\r\n/g, '\n'), 'v1\n')
  snap = await snapshotOf(call)
  assert.equal(snap.proposals.length, 0)
})

test('propose_action 缺参会回填，完整后可在用户确认时执行', async () => {
  const root = makeRepo({ 'base.txt': 'base\n' })
  commitAll(root, 'chore: base')
  const { call, tools } = await startHost(root)
  const def = toolOf({ tools })

  const bad = await def.execute({ action: 'propose_action', actionKey: 'not-a-real-action' }, {})
  assert.equal(bad.ok, false)
  assert.equal(bad.error, 'bad-action')

  const missing = await def.execute({
    action: 'propose_action',
    actionKey: 'branch',
    input: {},
  }, {})
  assert.equal(missing.ok, true)
  assert.equal(missing.proposal.needInput, true)
  const blocked = await call({ action: 'applyActionProposal', id: missing.proposalId })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.needInput, true)

  const ready = await def.execute({
    action: 'propose_action',
    actionKey: 'branch',
    input: { branchName: 'ai-branch' },
    reason: '开一个实验分支',
  }, {})
  assert.equal(ready.ok, true)
  const applied = await call({ action: 'applyActionProposal', id: ready.proposalId })
  assert.equal(applied.ok, true)
  assert.match(git(root, ['branch', '--list', 'ai-branch']), /ai-branch/)
})

test('appendGitignore 安全去重追加，dismissProposal 能移除提议', async () => {
  const root = makeRepo({ 'base.txt': 'base\n' })
  commitAll(root, 'chore: base')
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n')
  const { call, tools } = await startHost(root)
  const def = toolOf({ tools })
  const proposed = await def.execute({
    action: 'propose_commits',
    groups: [{ message: 'feat: a', paths: ['a.txt'] }],
  }, {})

  const appended = await call({
    action: 'appendGitignore',
    patterns: ['dist/', '*.log', 'dist/', '../escape', 'C:\\bad', '!keep.log'],
  })
  assert.equal(appended.ok, true)
  assert.deepEqual(appended.added, ['dist/', '*.log'])
  const text = fs.readFileSync(path.join(root, '.gitignore'), 'utf8')
  assert.equal(text, 'dist/\n*.log\n')

  const again = await call({ action: 'appendGitignore', patterns: ['dist/', '*.log'] })
  assert.equal(again.ok, true)
  assert.deepEqual(again.added, [])

  const dismissed = await call({ action: 'dismissProposal', id: proposed.proposalId })
  assert.equal(dismissed.ok, true)
  assert.equal((await snapshotOf(call)).proposals.length, 0)
})

test('agentTask 为客户端准备受限 Prompt，回调示例包含对应请求 ID', async () => {
  const root = makeRepo({ 'src/a.js': 'one\n' })
  commitAll(root, 'chore: base')
  fs.writeFileSync(path.join(root, 'src/a.js'), 'one\ntwo\n')
  fs.writeFileSync(path.join(root, 'extra.txt'), 'extra\n')
  const hash = git(root, ['rev-parse', 'HEAD']).trim()
  const { call, injected, tools } = await startHost(root)

  const task = (kind, extra) => call({ action: 'agentTask', sessionId: 's1', kind, ...extra })
  const save = await task('smartSave')
  assert.equal(save.ok, true)
  assert.equal(save.sessionId, 's1')
  assert.equal(save.cwd, root)
  assert.match(save.requestId, /^[0-9a-f-]{36}$/)
  assert.ok(save.prompt.includes(save.requestId))
  assert.match(save.prompt, /propose_commits/)
  assert.match(save.prompt, /src\/a\.js \+1/)
  assert.match(save.prompt, /extra\.txt \+1/)

  const review = await task('reviewChanges')
  assert.equal(review.ok, true)
  assert.match(review.prompt, /审查/)

  const explain = await task('explainCommit', { hash })
  assert.equal(explain.ok, true)
  assert.match(explain.prompt, /chore: base/)

  fs.writeFileSync(path.join(root, 'conflict.txt'), CONFLICT_TEXT)
  const conflict = await task('smartConflict', { path: 'conflict.txt' })
  assert.equal(conflict.ok, true)
  assert.match(conflict.prompt, /propose_conflict_resolution/)
  assert.match(conflict.prompt, /冲突块 #0/)

  assert.ok(conflict.prompt.includes(conflict.requestId))
  const callback = { action: 'propose_conflict_resolution', requestId: conflict.requestId, decisions: [{ blockId: 0, choice: 'ours' }] }
  const tool = toolOf({ tools })
  const context = { agent: { id: 's1' } }
  assert.equal((await tool.execute({ ...callback, path: 'src/a.js' }, context)).error, 'wrong-path')
  const conflictResult = await tool.execute({ ...callback, path: 'conflict.txt' }, context)
  assert.equal(conflictResult.proposal.requestId, conflict.requestId)
  const saveResult = await tool.execute({
    action: 'propose_commits', requestId: save.requestId, groups: [{ message: 'feat: extra', paths: ['extra.txt'] }],
  }, context)
  assert.equal(saveResult.proposal.requestId, save.requestId)
  assert.equal(injected.length, 0)
})

test('agentTask smartConflict：没传 path 时自动挑第一个冲突文件，只带上下 8 行', async () => {
  const root = makeRepo({ 'conflict.txt': 'base\n' })
  commitAll(root, 'chore: base')
  const main = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()
  git(root, ['checkout', '-q', '-b', 'other'])
  fs.writeFileSync(path.join(root, 'conflict.txt'), 'their side\n')
  commitAll(root, 'feat: theirs')
  git(root, ['checkout', '-q', main])
  fs.writeFileSync(path.join(root, 'conflict.txt'), 'our side\n')
  commitAll(root, 'feat: ours')
  assert.throws(() => git(root, ['merge', 'other']))

  const { call } = await startHost(root)
  const auto = await call({ action: 'agentTask', kind: 'smartConflict', sessionId: 's1' })
  assert.equal(auto.ok, true)
  assert.match(auto.prompt, /conflict\.txt/)
  assert.match(auto.prompt, /冲突块 #0/)
  assert.match(auto.prompt, /前 8 行/)
  assert.match(auto.prompt, /后 8 行/)
})

test('agentTask smartConflict：没有冲突文件时明确失败，不注入空上下文', async () => {
  const root = makeRepo({ 'base.txt': 'base\n' })
  commitAll(root, 'chore: base')
  const { call, injected } = await startHost(root)
  const result = await call({ action: 'agentTask', kind: 'smartConflict', sessionId: 's1' })
  assert.equal(result.ok, false)
  assert.equal(result.error, 'no-conflicts')
  assert.equal(injected.length, 0)
})

test('agentTask 需要会话；工具注册失败会说明原因，讲解与纯文本审查仍可用', async () => {
  const root = makeRepo({ 'base.txt': 'base\n' })
  commitAll(root, 'chore: base')
  fs.writeFileSync(path.join(root, 'next.txt'), 'next\n')
  const { call } = await startHost(root, { tools: { register() { throw new Error('tool already registered') } } })
  const snap = await snapshotOf(call)
  assert.equal(snap.aiAvailable, false)
  assert.deepEqual(snap.latestCommit, { subject: 'chore: base', date: snap.snapshot.head.date })
  assert.equal((await call({ action: 'agentTask', kind: 'smartSave' })).error, 'no-session')
  for (const kind of ['smartSave', 'smartConflict']) {
    const result = await call({ action: 'agentTask', kind, sessionId: 's1' })
    assert.equal(result.error, 'tool-unavailable')
    assert.match(result.message, /tool already registered/)
  }
  const review = await call({ action: 'agentTask', kind: 'reviewChanges', sessionId: 's1' })
  assert.equal(review.ok, true)
  assert.doesNotMatch(review.prompt, /propose_commits/)
  const explain = await call({ action: 'agentTask', kind: 'explainCommit', sessionId: 's1' })
  assert.equal(explain.ok, true)
  assert.match(explain.prompt, /chore: base/)
})

test('智能存档校验真实 Agent 会话、仓库、任务类型与重试 ID；共享仓库的提议独立', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'gsp-bound-ws-'))
  const repoA = initRepoAt(workspace, 'a', { 'shared.txt': 'in A' })
  const repoB = initRepoAt(workspace, 'b', { 'shared.txt': 'in B' })
  const { call, tools } = await startHost(workspace, { agents: undefined })
  const def = toolOf({ tools })
  const a = { agent: { id: 'session-a' } }
  const b = { agent: { id: 'session-b' } }
  const select = (exec, dir) => call({ action: 'selectRepo', sessionId: exec.agent.id, dir })
  const snapshot = exec => call({ action: 'snapshot', sessionId: exec.agent.id })
  const prepare = exec => call({ action: 'agentTask', kind: 'smartSave', sessionId: exec.agent.id })
  const args = { action: 'propose_commits', groups: [{ message: 'feat: shared', paths: ['shared.txt'] }] }
  const propose = (requestId, exec) => def.execute({ ...args, requestId }, exec)

  await select(a, repoA)
  await select(b, repoA)
  const old = await prepare(a)
  const fresh = await prepare(a)
  const review = await call({ action: 'agentTask', kind: 'reviewChanges', sessionId: a.agent.id })
  const other = await prepare(b)
  assert.ok(fresh.prompt.includes('in A'))
  assert.notEqual(old.requestId, fresh.requestId)
  assert.equal((await snapshot(a)).aiAvailable, true)
  assert.equal((await propose(old.requestId, a)).error, 'stale-request')
  assert.equal((await propose(fresh.requestId, b)).error, 'stale-request')
  assert.equal((await propose(fresh.requestId, {})).error, 'stale-request')
  assert.equal((await propose(fresh.requestId, { ...b, sessionId: a.agent.id })).error, 'wrong-session')
  assert.equal((await def.execute(args, a)).error, 'request-id-required')
  assert.equal((await def.execute({ action: 'propose_action', requestId: fresh.requestId }, a)).error, 'wrong-action')
  assert.deepEqual((await snapshot(a)).proposals, [])
  const acceptedB = await propose(other.requestId, b)
  const acceptedA = await propose(fresh.requestId, a)
  assert.equal(acceptedA.proposal.cwd, repoA)
  assert.equal(acceptedA.proposal.requestId, fresh.requestId)
  assert.equal(acceptedA.proposal.sessionId, a.agent.id)
  assert.deepEqual((await snapshot(a)).proposals.map(p => p.id), [acceptedA.proposal.id])
  assert.deepEqual((await snapshot(b)).proposals.map(p => p.id), [acceptedB.proposal.id])
  const reviewed = await propose(review.requestId, a)
  assert.equal(reviewed.ok, true)
  assert.deepEqual((await snapshot(a)).proposals.map(p => p.requestId), [fresh.requestId, review.requestId])
  assert.equal((await propose(fresh.requestId, a)).error, 'stale-request')
  const crossApply = await call({ action: 'applyCommitProposal', id: acceptedA.proposal.id, groups: args.groups, sessionId: b.agent.id })
  assert.equal(crossApply.error, 'not-found')
  assert.equal((await call({ action: 'dismissProposal', id: acceptedA.proposal.id, sessionId: b.agent.id })).ok, false)
  assert.equal(git(repoA, ['status', '--porcelain']).trim(), '?? shared.txt')

  const pending = await prepare(a)
  await select(a, repoB)
  assert.equal((await def.execute({ action: 'snapshot' }, a)).cwd, repoB)
  assert.equal((await propose(pending.requestId, a)).error, 'stale-request')
  await select(a, repoA)
  assert.equal((await propose(pending.requestId, a)).error, 'stale-request')
  const firstApply = call({ action: 'applyCommitProposal', id: acceptedA.proposal.id, sessionId: a.agent.id })
  const overlapping = await call({ action: 'applyCommitProposal', id: acceptedB.proposal.id, sessionId: b.agent.id })
  assert.equal(overlapping.error, 'busy')
  assert.equal((await firstApply).ok, true)
  const replay = await call({ action: 'applyCommitProposal', id: acceptedA.proposal.id, groups: args.groups, sessionId: a.agent.id })
  assert.equal(replay.error, 'not-found')
  assert.equal(git(repoA, ['rev-list', '--count', 'HEAD']).trim(), '1')
})

test('智能存档读取新目录的文件与已暂存的差异', async () => {
  const root = makeRepo({ 'src/new.txt': 'nested bytes\n' })
  const { call } = await startHost(root)
  const task = () => call({ action: 'agentTask', kind: 'smartSave', sessionId: 's1' })
  const nested = await task()
  assert.equal(nested.ok, true)
  assert.match(nested.prompt, /src\/new\.txt/)
  assert.match(nested.prompt, /\+nested bytes/)
  git(root, ['add', 'src/new.txt'])
  const staged = await task()
  assert.match(staged.prompt, /\+nested bytes/)
})

test('宿主工具服务延迟启动或卸载时同步发布 AI 能力', async () => {
  const root = makeRepo({})
  let activate
  let cleanup
  let disposed = false
  const { call } = await startHost(root, {
    inject(names, callback) {
      assert.deepEqual(names, ['tools'])
      activate = callback
    },
  })
  assert.equal((await snapshotOf(call)).aiAvailable, false)
  activate({
    tools: { register(definition) {
      assert.equal(definition.name, 'git_save_point')
      return () => { disposed = true }
    } },
    effect(fn) { cleanup = fn() },
  })
  assert.equal((await snapshotOf(call)).aiAvailable, true)
  cleanup()
  assert.equal(disposed, true)
  assert.equal((await snapshotOf(call)).aiAvailable, false)
})

test('agentCwd：会话选择优先，无会话时跟随最近一次选择的仓库', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'gsp-smart-ws-'))
  const repoA = initRepoAt(workspace, 'repo-a', { 'a.txt': 'a\n' })
  const repoB = initRepoAt(workspace, 'repo-b', { 'b.txt': 'b\n' })
  commitAll(repoA, 'chore: a')
  commitAll(repoB, 'chore: b')
  const { call, tools } = await startHost(workspace)
  const def = toolOf({ tools })

  await call({ action: 'selectRepo', sessionId: 's1', dir: repoA })
  const noSession = await def.execute({ action: 'snapshot' }, {})
  assert.equal(noSession.cwd, repoA)
  const sessionA = await def.execute({ action: 'snapshot' }, { sessionId: 's1' })
  assert.equal(sessionA.cwd, repoA)

  await call({ action: 'selectRepo', sessionId: 's2', dir: repoB })
  const sessionB = await def.execute({ action: 'snapshot' }, { sessionId: 's2' })
  assert.equal(sessionB.cwd, repoB)
  const lastSelected = await def.execute({ action: 'snapshot' }, {})
  assert.equal(lastSelected.cwd, repoB)
  // 会话没有选择时回会话自己的工作区根，绝不串到别人的仓库。
  const stranger = await def.execute({ action: 'snapshot' }, { sessionId: 's3' })
  assert.equal(stranger.cwd, workspace)
})

test('latestAgentRecovery：只认 24h 内且晚于最新提交的 AI 保护点', async () => {
  const root = makeRepo({ 'base.txt': 'base\n' })
  commitAll(root, 'chore: base')
  fs.writeFileSync(path.join(root, 'dirty.txt'), 'dirty\n')
  const { call, tools } = await startHost(root)
  const def = toolOf({ tools })

  const checkpoint = await def.execute({ action: 'checkpoint', label: 'AI 改码前' }, {})
  assert.equal(checkpoint.ok, true)
  assert.ok(checkpoint.checkpoint)
  let snap = await snapshotOf(call)
  assert.equal(snap.latestAgentRecovery.id, checkpoint.checkpoint.id)

  // 新的提交出现后，旧保护点不再提示。
  commitAll(root, 'chore: new commit')
  snap = await snapshotOf(call)
  assert.equal(snap.latestAgentRecovery, null)

  // 新保护点超过 24 小时也过期。
  fs.writeFileSync(path.join(root, 'dirty2.txt'), 'dirty2\n')
  const fresh = await def.execute({ action: 'checkpoint', label: 'AI 再来一次' }, {})
  assert.ok(fresh.checkpoint)
  const file = path.join(root, '.git', 'git-save-point-recoveries.json')
  const list = JSON.parse(fs.readFileSync(file, 'utf8'))
  const target = list.find(item => item.id === fresh.checkpoint.id)
  target.createdAt = Date.now() - 25 * 60 * 60 * 1000
  fs.writeFileSync(file, JSON.stringify(list, null, 2))
  snap = await snapshotOf(call)
  assert.equal(snap.latestAgentRecovery, null)

  target.createdAt = Date.now()
  fs.writeFileSync(file, JSON.stringify(list, null, 2))
  snap = await snapshotOf(call)
  assert.equal(snap.latestAgentRecovery.id, fresh.checkpoint.id)
})

test('systemPrompt.section 可选注册；没有该服务时保持兼容', async () => {
  const root = makeRepo({})
  const sections = []
  let disposed = 0
  const mod = await loadMod()
  const host = mountHost(root, {
    systemPrompt: {
      section(options) {
        sections.push(options)
        return () => { disposed += 1 }
      },
    },
  })
  mod.apply(host.ctx)
  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, 'plugin:git-save-point')
  assert.equal(sections[0].order, 500)
  assert.equal(sections[0].interpolate, false)
  assert.match(sections[0].text, /propose_commits/)
  for (const cleanup of host.cleanups) cleanup()
  assert.equal(disposed, 1)

  const plain = mountHost(root)
  mod.apply(plain.ctx)
  assert.equal(plain.tools.length, 1)
})

test('工具 graph / compare 返回只读的版本树与提交对比', async () => {
  const root = makeRepo({ 'a.txt': 'one\n' })
  commitAll(root, 'feat: one')
  fs.writeFileSync(path.join(root, 'a.txt'), 'one\ntwo\n')
  commitAll(root, 'feat: two')
  const hashes = git(root, ['log', '--format=%H']).trim().split('\n')
  const { tools } = await startHost(root)
  const def = toolOf({ tools })

  const graph = await def.execute({ action: 'graph', limit: 10 }, {})
  assert.equal(graph.ok, true)
  assert.ok(graph.graph.commits.length >= 2)

  const compare = await def.execute({
    action: 'compare', from: hashes[1], to: hashes[0],
  }, {})
  assert.equal(compare.ok, true)
  assert.ok(compare.compare.files.some(file => file.path === 'a.txt'))
})

test('buildReviewPrompt / buildExplainCommitPrompt：包含上下文与明确任务', () => {
  const review = P.buildReviewPrompt({
    cwd: '/repo', branch: 'dev', entries: ENTRIES, diffSnippets: '+new line',
  })
  assert.match(review, /审查/)
  assert.match(review, /src\/a\.js/)
  assert.match(review, /\+new line/)

  const explain = P.buildExplainCommitPrompt({
    cwd: '/repo', hash: 'abc1234', detail: { subject: 'feat: 加功能', files: ['a.js'] }, diffSnippets: '+x',
  })
  assert.match(explain, /abc1234/)
  assert.match(explain, /feat: 加功能/)
  assert.match(explain, /a\.js/)
})
