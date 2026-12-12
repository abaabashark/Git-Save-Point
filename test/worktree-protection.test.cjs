'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')

async function mount(t, roots, config) {
  const { apply } = await import('../index.js')
  let route
  apply({
    workingDirectory: { defaultDirectory: roots.A },
    sessions: { get: id => ({ header: { cwd: roots[id] } }) },
    connection: { fetch: { register: spec => { route = spec } } },
    effect: f => t.after(f()),
  }, config)
  return async (sessionId, action = 'config', params = {}) =>
    (await route.fetch({ json: async () => ({ sessionId, action, ...params }) })).json()
}

function linkedRepo(t) {
  const A = H.makeRepo()
  const B = H.makePlainDir()
  t.after(() => { H.cleanup(B); H.cleanup(A) })
  H.writeFile(A, 'file', 'base\n')
  H.gitSync(A, ['add', 'file'])
  H.gitSync(A, ['commit', '-qm', 'base'])
  H.gitSync(A, ['worktree', 'add', '-qb', 'linked', B])
  const dir = H.gitSync(B, ['rev-parse', '--absolute-git-dir']).trim()
  return { A, B, dir }
}

test('19 调整 A 的保护设置不会覆盖 B 的宿主默认值，重载前后保持一致', async t => {
  const roots = { A: H.makeRepo(), B: H.makeRepo() }
  t.after(() => { H.cleanup(roots.A); H.cleanup(roots.B) })
  for (const enabled of [true, false]) {
    const config = { autoCheckpointBeforeAgent: enabled }
    const call = await mount(t, roots, config)
    assert.equal((await call('B')).config.autoCheckpointBeforeAgent, enabled)
    assert.ok((await call('A', 'config', { autoCheckpointBeforeAgent: !enabled })).ok)
    for (const read of [call, await mount(t, roots, config)]) {
      assert.equal((await read('A')).config.autoCheckpointBeforeAgent, !enabled)
      assert.equal((await read('B')).config.autoCheckpointBeforeAgent, enabled)
    }
  }
})

test('29 关联工作树在自己的管理目录中读取旧设置、写入新设置并重载', async t => {
  const { A, B, dir } = linkedRepo(t)
  H.writeFile(dir, 'git-guard-config.json', JSON.stringify({ autoCheckpointBeforeAgent: false }))
  const call = await mount(t, { A, B })
  const changed = await call('B', 'config', { commitStyle: 'gitmoji' })
  assert.ok(changed.ok)
  assert.equal(changed.config.commitStyle, 'gitmoji')
  assert.equal(changed.config.autoCheckpointBeforeAgent, false)
  assert.equal((await call('A')).config.autoCheckpointBeforeAgent, true)
  assert.equal((await call('A')).config.commitStyle, 'zh-summary')
  const reopened = await mount(t, { A, B })
  assert.deepEqual((await reopened('B')).config, changed.config)
  assert.ok(fs.existsSync(path.join(dir, 'git-save-point-config.json')))
  const lock = H.writeFile(dir, 'git-save-point-config.json.lock', 'busy')
  const blocked = await reopened('B', 'config', { autoCheckpointBeforeAgent: true })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.error, 'config-write-failed')
  assert.equal(fs.readFileSync(lock, 'utf8'), 'busy')
  assert.deepEqual((await reopened('B')).config, changed.config)
})

test('29 即使引用共享，关联工作树恢复点重载后也只在原工作树可见、可还原', async t => {
  const { A, B } = linkedRepo(t)
  const call = await mount(t, { A, B })
  H.writeFile(A, 'file', 'main draft\n')
  H.writeFile(B, 'file', 'linked draft\n')
  const { recovery } = await call('B', 'checkpoint')
  assert.equal(H.gitSync(A, ['rev-parse', recovery.ref]).trim(), recovery.commit)
  H.writeFile(B, 'file', 'next\n')
  const reopened = await mount(t, { A, B })
  assert.deepEqual((await reopened('A', 'recoveries')).list, [])
  assert.deepEqual((await reopened('B', 'recoveries')).list, [recovery])
  assert.equal((await reopened('A', 'restoreRecovery', { id: recovery.id })).ok, false)
  assert.equal((await reopened('B', 'restoreRecovery', { id: recovery.id })).ok, true)
  assert.equal(fs.readFileSync(path.join(A, 'file'), 'utf8'), 'main draft\n')
  assert.equal(fs.readFileSync(path.join(B, 'file'), 'utf8'), 'linked draft\n')
})

test('29 配置损坏或目录未初始化时，更新明确失败且不覆盖原文件或创建 .git', async t => {
  const A = H.makeRepo()
  const B = H.makePlainDir()
  t.after(() => { H.cleanup(A); H.cleanup(B) })
  const file = H.writeFile(A, '.git/git-save-point-config.json', '{broken')
  const call = await mount(t, { A, B })
  for (const id of ['A', 'B']) {
    const result = await call(id, 'config', { autoCheckpointBeforeAgent: false })
    assert.equal(result.ok, false)
    assert.equal(result.error, 'config-write-failed')
    assert.ok(result.message)
  }
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken')
  assert.equal(fs.existsSync(path.join(B, '.git')), false)
})

for (const [operation, marker, mode] of [
  ['merge', 'MERGE_HEAD', 'merging'],
  ['rebase', 'REBASE_HEAD', 'rebasing'],
  ['cherry-pick', 'CHERRY_PICK_HEAD', 'cherry-picking'],
]) {
  test('20/29 关联工作树识别 ' + operation + ' 并拒绝恢复，保留操作标记和三阶段索引', async t => {
    const { A, B, dir } = linkedRepo(t)
    const call = await mount(t, { A, B })
    const git = (...args) => H.gitSync(B, args)
    H.writeFile(A, 'file', 'main\n')
    H.gitSync(A, ['commit', '-qam', 'main'])
    H.writeFile(B, 'file', 'linked\n')
    const point = await call('B', 'checkpoint')
    assert.ok(point.ok && point.recovery)
    git('commit', '-qam', 'linked')
    assert.throws(() => git(operation, H.gitSync(A, ['rev-parse', 'HEAD']).trim()))
    const state = () => ({
      marker: fs.readFileSync(path.join(dir, marker)),
      stages: git('ls-files', '-u'),
      file: fs.readFileSync(path.join(B, 'file')),
    })
    const before = state()
    assert.equal(before.stages.trim().split('\n').length, 3)
    const blocked = await call('B', 'checkpoint')
    assert.equal(blocked.ok, false)
    assert.match(blocked.reason, /合并|变基|拣选/)
    const restore = await call('B', 'restoreRecovery', { id: point.recovery.id })
    assert.equal(restore.ok, false)
    assert.match(restore.applied.reason, /合并|变基|拣选/)
    assert.deepEqual(state(), before)
    assert.equal(restore.snapshot.headState.mode, mode)
    assert.equal((await call('A', 'snapshot')).snapshot.headState.mode, 'attached')
    const proposal = await call('B', 'applyCommitProposal', {
      groups: [{ message: 'one', paths: ['file'] }, { message: 'two', paths: ['other'] }],
    })
    assert.equal(proposal.error, 'merge-split')
    assert.deepEqual(state(), before)
  })
}
