// 快照里的 HEAD 状态：正常分支 / 游离 / 合并冲突中 / 变基冲突中 / 拣选冲突中。
// 这些状态决定首页是否展示「脱困急救条」，所以必须来自仓库真实状态。
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const H = require('./helpers.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const { createRepository } = require('../lib/repository.cjs')

const gitAllowFail = (cwd, args) => spawnSync('git', args, { cwd, encoding: 'utf8' })

function openRepo(root) {
  return createRepository({ executor: createGitExecutor({ spawn: H.nodeSpawn, cwd: root }) })
}

async function readMode(root) {
  const snap = await openRepo(root).read()
  return snap && snap.headState && snap.headState.mode
}

function initBase(root) {
  H.writeFile(root, 'conflict.txt', 'base\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'base'])
  return H.gitSync(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()
}

test('headState：普通分支是 attached，detach 后是 detached', { skip: !H.hasGit() }, async t => {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  H.writeFile(root, 'a.txt', 'a\n')
  H.gitSync(root, ['add', '-A'])
  H.gitSync(root, ['commit', '-q', '-m', 'init'])

  let snap = await openRepo(root).read()
  assert.ok(snap.headState, 'snapshot 应带 headState')
  assert.equal(snap.headState.mode, 'attached')
  assert.equal(snap.detached, false)

  H.gitSync(root, ['checkout', '-q', '--detach', 'HEAD'])
  snap = await openRepo(root).read()
  assert.equal(snap.headState.mode, 'detached')
  assert.equal(snap.detached, true)
  assert.equal(await readMode(root), 'detached')
})

test('headState：合并冲突中识别为 merging', { skip: !H.hasGit() }, async t => {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  const base = initBase(root)

  H.gitSync(root, ['checkout', '-q', '-b', 'feature'])
  H.writeFile(root, 'conflict.txt', 'feature\n')
  H.gitSync(root, ['commit', '-q', '-am', 'feature side'])

  H.gitSync(root, ['checkout', '-q', base])
  H.writeFile(root, 'conflict.txt', 'main\n')
  H.gitSync(root, ['commit', '-q', '-am', 'main side'])

  const merged = gitAllowFail(root, ['merge', 'feature'])
  assert.notEqual(merged.status, 0, '两个分支改同一行应产生冲突')
  assert.equal(await readMode(root), 'merging')
})

test('headState：变基冲突中识别为 rebasing', { skip: !H.hasGit() }, async t => {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  const base = initBase(root)

  H.gitSync(root, ['checkout', '-q', '-b', 'feature'])
  H.writeFile(root, 'conflict.txt', 'feature\n')
  H.gitSync(root, ['commit', '-q', '-am', 'feature side'])

  H.gitSync(root, ['checkout', '-q', base])
  H.writeFile(root, 'conflict.txt', 'main\n')
  H.gitSync(root, ['commit', '-q', '-am', 'main side'])

  H.gitSync(root, ['checkout', '-q', 'feature'])
  const rebased = gitAllowFail(root, ['rebase', base])
  assert.notEqual(rebased.status, 0, '变基到冲突提交应停下')
  assert.equal(await readMode(root), 'rebasing')
})

test('headState：拣选冲突中识别为 cherry-picking', { skip: !H.hasGit() }, async t => {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  const base = initBase(root)

  H.gitSync(root, ['checkout', '-q', '-b', 'feature'])
  H.writeFile(root, 'conflict.txt', 'feature\n')
  H.gitSync(root, ['commit', '-q', '-am', 'feature side'])

  H.gitSync(root, ['checkout', '-q', base])
  H.writeFile(root, 'conflict.txt', 'main\n')
  H.gitSync(root, ['commit', '-q', '-am', 'main side'])
  H.gitSync(root, ['checkout', '-q', 'feature'])

  const picked = gitAllowFail(root, ['cherry-pick', base])
  assert.notEqual(picked.status, 0, '拣选冲突提交应停下')
  assert.equal(await readMode(root), 'cherry-picking')
})
