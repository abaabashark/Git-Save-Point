'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const H = require('./helpers.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const { createGitSavePointService } = require('../lib/service.cjs')
const { buildActionPlan, executePlan } = require('../lib/intent.cjs')

function fixture(t, disk = 'BASE', external = false) {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const git = (...args) => H.gitSync(cwd, args)
  const write = (p, text) => H.writeFile(cwd, p, text)
  const read = p => fs.readFileSync(path.join(cwd, p))
  const ex = createGitExecutor({ cwd })
  const service = createGitSavePointService({ executor: ex })
  write('f.txt', 'BASE')
  write('keep.txt', 'original')
  git('add', '-A')
  git('commit', '-qm', 'base')
  write('f.txt', 'INDEX-ONLY')
  git('add', 'f.txt')
  const staged = git('rev-parse', ':f.txt').trim()
  write('f.txt', disk)
  if (external) {
    write('keep.txt', 'external index')
    git('add', 'keep.txt')
    write('keep.txt', 'external work')
    git('stash', 'push', '-qum', 'external', '--', 'f.txt')
  }
  const plan = (action, input) => buildActionPlan(ex, action, input)
  const run = (p, extra) => executePlan(ex, p, { confirmed: true, ...extra })
  const state = () => ({ index: git('ls-files', '--stage', '-z'), disk: read('f.txt').toString('hex'),
    keep: read('keep.txt').toString('hex'), list: git('stash', 'list', '--format=%H').trim().split('\n').filter(Boolean) })
  return { cwd, git, write, read, staged, service, plan, run, state }
}

for (const disk of ['BASE', 'WORKTREE']) for (const action of ['stashPop', 'stashApply']) {
  test('41 ' + action + ' 还原独立暂存与工作版 ' + disk, async t => {
    const { git, read, staged, service, plan, run, state } = fixture(t, disk)
    const before = state()
    const saved = await run(await plan('stash', { message: 'two versions' }))
    assert.ok(saved.ok, JSON.stringify(saved))
    const oid = git('rev-parse', 'refs/stash').trim()
    const afterPush = state()
    assert.equal(git('show', ':f.txt'), 'BASE')
    assert.equal(git('rev-parse', oid + '^2:f.txt').trim(), staged)
    assert.equal(git('show', oid + ':f.txt'), disk)
    const [item] = (await service.stashList()).items
    const detail = await service.stashDetail(item.ref, oid, item.subject, item.stashId)
    const p = await plan(action, item)
    const result = await run(p)
    const after = state()
    t.diagnostic(JSON.stringify({ before, afterPush, staged, item, detail, scripts: p.scripts, result, after }))
    assert.equal(result.ok, true)
    assert.deepEqual(after, { ...before, list: action === 'stashApply' ? [oid] : [] })
    assert.equal(git('rev-parse', ':f.txt').trim(), staged)
    assert.equal(git('show', ':f.txt'), 'INDEX-ONLY')
    assert.deepEqual(read('f.txt'), Buffer.from(disk))
    assert.equal(item.files, 1)
    assert.equal(item.staged, 1)
    assert.match(p.confirm, /暂存/)
    assert.match(p.confirm, action === 'stashPop' ? /删除/ : /保留备份/)
    assert.deepEqual(detail.indexFiles.map(f => f.path), ['f.txt'])
    assert.deepEqual(detail.indexHunks[0].lines, [
      '-BASE', '\\ No newline at end of file', '+INDEX-ONLY', '\\ No newline at end of file',
    ])
  })
}

test('41 外部按路径草稿携带旁项时，不可覆盖后续暂存或工作区', async t => {
  const { git, write, plan, run, state } = fixture(t, 'WORKTREE', true)
  assert.equal(git('show', 'stash^2:keep.txt'), 'external index')
  const p = await plan('stashPop', {})
  write('keep.txt', 'later index')
  git('add', 'keep.txt')
  write('keep.txt', 'later work')
  const before = state()
  const result = await run(p)
  const after = state()
  t.diagnostic(JSON.stringify({ before, result, after }))
  assert.equal(result.ok, false)
  assert.match(result.error, /暂存/)
  assert.deepEqual(after, before)
})

test('41 放回和删除之间外部进程改写暂存区，保留原草稿', async t => {
  const { cwd, git, write, run, plan, state } = fixture(t, 'WORKTREE')
  git('stash', 'push', '-qum', 'before edit')
  const p = await plan('stashPop', {})
  const before = state()
  let actor
  const result = await run(p, { onStep(step) {
    if (!actor && /stash apply/.test(step.cmd) && step.code === 0) {
      write('f.txt', 'EXTERNAL')
      const { pid, status, stderr } = spawnSync('git', ['add', 'f.txt'], { cwd, encoding: 'utf8', windowsHide: true })
      actor = { trigger: step.cmd, pid, status, stderr }
    }
  } })
  const after = state()
  t.diagnostic(JSON.stringify({ before, actor, result, after }))
  assert.ok(actor?.pid)
  assert.equal(actor.status, 0)
  assert.equal(result.ok, false)
  assert.deepEqual(after.list, before.list)
  assert.equal(git('show', ':f.txt'), 'EXTERNAL')
  assert.equal(git('show', 'stash^2:f.txt'), 'INDEX-ONLY')
  assert.equal((await plan('stashPop', {})).error, 'stash-applied')
  assert.equal((await plan('stashApply', {})).error, 'stash-applied')
  assert.equal((await run(p)).code, 'stash-applied')
  assert.deepEqual(state(), after)
  assert.ok((await plan('stashDrop', {})).ok)
})
