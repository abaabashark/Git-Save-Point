// 阶段 1 新增的 Git 计划：勾选未选文件收进草稿箱、合并/变基/拣选中途继续与取消、
// 未发布分支首次上传。既有动作行为不能被改坏。
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const H = require('./helpers.cjs')
const I = require('../lib/intent.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const { createRepository } = require('../lib/repository.cjs')

const gitAllowFail = (cwd, args) => spawnSync('git', args, { cwd, encoding: 'utf8' })

test('stash：按勾选文件收起，未勾选的保持不动', () => {
  const plan = I.buildPlan('stash', { message: '收起草稿', paths: ['a.txt', 'src/b.js'] }, {})
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.steps[0].args, ['stash', 'push', '-u', '-m', '收起草稿', '--', 'a.txt', 'src/b.js'])
  assert.ok(plan.steps[0].display.includes('-- a.txt src/b.js'))
  assert.deepEqual(plan.paths, ['a.txt', 'src/b.js'])
})

test('stash：不传文件时保持整仓收起的旧行为', () => {
  const plan = I.buildPlan('stash', {}, {})
  assert.deepEqual(plan.steps[0].args, ['stash', 'push', '-u', '-m', plan.message])
  assert.ok(!plan.steps[0].args.includes('--'))
})

for (const [mode, cmd] of [['merging', 'merge'], ['rebasing', 'rebase'], ['cherry-picking', 'cherry-pick']]) {
  test(`中途继续：${mode} → git ${cmd} --continue`, () => {
    const plan = I.buildPlan('continueMidway', { mode }, {})
    assert.equal(plan.ok, true)
    assert.deepEqual(plan.steps[0].args, ['-c', 'core.editor=true', cmd, '--continue'])
    assert.equal(plan.steps[0].display, `git ${cmd} --continue`)
    assert.equal(plan.destructive, false)
  })

  test(`带备份取消：${mode} → git ${cmd} --abort 且先拍快照`, () => {
    const plan = I.buildPlan('abortMidway', { mode }, {})
    assert.equal(plan.ok, true)
    assert.deepEqual(plan.steps[0].args, [cmd, '--abort'])
    assert.equal(plan.destructive, true, '取消中途操作前必须先创建恢复点')
  })
}

test('中途继续/取消：未知状态要求补参数', () => {
  assert.equal(I.buildPlan('continueMidway', {}, {}).ok, false)
  assert.equal(I.buildPlan('abortMidway', { mode: 'bogus' }, {}).ok, false)
})

const publishSnap = {
  branch: 'feature',
  detached: false,
  aheadBehind: null,
  remotes: [{ name: 'origin', url: 'https://example.com/x.git' }],
}

test('首次发布：未绑定 upstream 的推送自动带 -u origin <branch>', () => {
  const plan = I.buildPlan('push', {}, publishSnap)
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.steps[0].args, ['push', '-u', 'origin', 'feature'])
  assert.equal(plan.firstPublish, 'feature')
  assert.ok(plan.confirm)
})

test('首次发布：同步计划只推送新分支，不先拉取', () => {
  const plan = I.buildPlan('sync', {}, publishSnap)
  assert.equal(plan.steps.length, 1)
  assert.deepEqual(plan.steps[0].args, ['push', '-u', 'origin', 'feature'])
  assert.equal(plan.firstPublish, 'feature')
})

test('同步：已有 upstream 时保持 pull --rebase + push', () => {
  const plan = I.buildPlan('sync', {}, {
    branch: 'main', detached: false, aheadBehind: { ahead: 2, behind: 1 }, remotes: [{ name: 'origin' }],
  })
  assert.deepEqual(plan.steps.map(s => s.args), [['pull', '--rebase'], ['push']])
  assert.equal(plan.firstPublish, undefined)
})

test('首次发布：没有 origin 远程时不擅自编造远程名', () => {
  const plan = I.buildPlan('push', {}, {
    branch: 'feature', detached: false, aheadBehind: null, remotes: [],
  })
  assert.deepEqual(plan.steps[0].args, ['push'])
  assert.equal(plan.firstPublish, undefined)
})

test('合并冲突解决后：继续合并能真正提交', { skip: !H.hasGit() }, async t => {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  H.writeFile(root, 'conflict.txt', 'base\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'base'])
  const base = H.gitSync(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()

  H.gitSync(root, ['checkout', '-q', '-b', 'feature'])
  H.writeFile(root, 'conflict.txt', 'feature\n')
  H.gitSync(root, ['commit', '-q', '-am', 'feature side'])

  H.gitSync(root, ['checkout', '-q', base])
  H.writeFile(root, 'conflict.txt', 'main\n')
  H.gitSync(root, ['commit', '-q', '-am', 'main side'])

  const merged = gitAllowFail(root, ['merge', 'feature'])
  assert.notEqual(merged.status, 0)

  H.writeFile(root, 'conflict.txt', 'resolved\n')
  H.gitSync(root, ['add', 'conflict.txt'])

  const executor = createGitExecutor({ spawn: H.nodeSpawn, cwd: root })
  const repository = createRepository({ executor })
  const snap = await repository.read()
  assert.equal(snap.headState.mode, 'merging')

  const plan = I.buildPlan('continueMidway', { mode: 'merging' }, snap)
  const result = await I.executePlan(executor, plan, { confirmed: true })
  assert.equal(result.ok, true, result.error || '')

  const after = await repository.read()
  assert.equal(after.headState.mode, 'attached')
  assert.equal(after.summary.conflicts, 0)
  const parents = H.gitSync(root, ['rev-list', '--parents', '-n', '1', 'HEAD']).trim().split(/\s+/)
  assert.equal(parents.length, 3, '合并提交应有两个父提交')
})
