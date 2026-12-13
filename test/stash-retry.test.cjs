'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const H = require('./helpers.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const { buildActionPlan, executePlan } = require('../lib/intent.cjs')

function fixture(t, disk = 'BASE') {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const git = (...args) => H.gitSync(cwd, args)
  const write = (p, text) => H.writeFile(cwd, p, text)
  const read = p => fs.readFileSync(path.join(cwd, p), 'utf8')
  write('f.txt', 'BASE')
  write('keep.txt', 'original')
  git('add', '-A')
  git('commit', '-qm', 'base')
  write('f.txt', 'INDEX-ONLY')
  write('keep.txt', 'KEEP INDEX')
  git('add', '-A')
  write('f.txt', disk)
  write('keep.txt', 'KEEP WORK')
  const state = () => ({ index: git('ls-files', '--stage', '-z'), disk: read('f.txt'), keep: read('keep.txt'),
    list: git('stash', 'list', '--format=%H').trim().split('\n').filter(Boolean) })
  const input = { paths: ['f.txt'], message: 'selected' }
  return { cwd, git, state, input }
}

test('44 同一预演执行三次，真实版本、回执与唯一草稿必须一致', async t => {
  const { cwd, git, state, input } = fixture(t)
  let route
  ;(await import('../index.js')).apply({ workingDirectory: { defaultDirectory: cwd },
    tools: { register() {} }, connection: { fetch: { register(r) { route = r } } },
    effect(fn) { const close = fn(); if (typeof close === 'function') t.after(close) },
    sessions: { get() {} }, on: () => () => {} }, {})
  const api = async (action, body) => (await route.fetch({ json: async () => ({ action, actionKey: 'stash', ...body }) })).json()
  const { plan } = await api('plan', { input })
  assert.ok(plan.ok)
  const before = state()
  const rows = []
  for (let i = 0; i < 3; ++i) {
    const { ok, result } = await api('execute', { input: plan.input, previewScripts: plan.scripts, confirmed: true })
    const after = state()
    const [item] = (await api('stashList')).stashes.items
    const row = { i, before, ok, result, after, item, index: git('show', 'stash^2:f.txt'), disk: git('show', 'stash:f.txt'),
      keepIndex: git('show', 'stash^2:keep.txt'), keepWork: git('show', 'stash:keep.txt') }
    rows.push(row)
    t.diagnostic(JSON.stringify(row))
  }
  const oid = rows[0].item.oid
  for (const { i, ok, result, after, item, index, disk, keepIndex, keepWork } of rows) {
    assert.deepEqual(after, { ...before, list: [oid] })
    assert.equal(ok, false)
    assert.equal(result.executed, i ? 0 : 1)
    assert.equal(result.code, i ? 'stash-replayed' : 'stash-incomplete')
    assert.equal(result.oid, oid)
    assert.match(result.error, /已创建/)
    assert.equal(item.stashId, rows[0].item.stashId)
    assert.deepEqual([index, disk, keepIndex, keepWork], ['INDEX-ONLY', 'BASE', 'original', 'original'])
  }
  const submitAgain = async () => {
    const { plan: fresh } = await api('plan', { input })
    assert.notEqual(fresh.input.stashToken, plan.input.stashToken)
    return api('execute', { input: fresh.input, previewScripts: fresh.scripts, confirmed: true })
  }
  const repeated = await submitAgain()
  t.diagnostic(JSON.stringify({ freshPreview: repeated.result, state: state() }))
  assert.equal(repeated.result.code, 'stash-replayed')
  assert.equal(repeated.result.oid, oid)
  assert.deepEqual(state(), rows[0].after)
  H.writeFile(cwd, 'f.txt', 'new work')
  const updated = await submitAgain()
  assert.equal(updated.ok, true)
  assert.equal(git('show', 'stash:f.txt'), 'new work')
  assert.deepEqual(state().list, [updated.result.oid, oid])
})

test('44 真实 push 未创建，同说明的并发 store 不归给本次操作', async t => {
  const { cwd, git, state, input } = fixture(t, 'WORKTREE')
  const before = state()
  const oid = git('stash', 'create', 'other').trim()
  let actor
  const ex = createGitExecutor({ cwd, async spawn(argv, opts) {
    if (!actor && argv.includes('push')) {
      const { pid, status, stderr } = spawnSync('git', ['stash', 'store', '-m', 'On master: selected', oid],
        { cwd, windowsHide: true, encoding: 'utf8' })
      actor = { trigger: argv, pid, status, stderr }
      const lock = path.join(cwd, '.git/refs/stash.lock')
      fs.writeFileSync(lock, 'busy', { flag: 'wx' })
      try {
        const result = await H.nodeSpawn(argv, opts)
        actor.pushCode = result.code
        return result
      } finally { fs.unlinkSync(lock) }
    }
    return H.nodeSpawn(argv, opts)
  } })
  const plan = await buildActionPlan(ex, 'stash', input)
  const result = await executePlan(ex, plan)
  const after = state()
  t.diagnostic(JSON.stringify({ before, actor, result, after, oid }))
  assert.equal(actor?.status, 0)
  assert.ok(actor.pid)
  assert.ok(actor.pushCode > 0)
  assert.equal(result.ok, false)
  assert.equal(result.executed, 0)
  assert.equal(result.oid, undefined)
  assert.equal(result.code, 'stash-not-created')
  assert.deepEqual(after, { ...before, list: [oid] })
})

test('44 选区收起成功仅清理所选路径，回执绑定本次对象', async t => {
  const { cwd, git, state, input } = fixture(t, 'WORKTREE')
  const ex = createGitExecutor({ cwd })
  const p = await buildActionPlan(ex, 'stash', input)
  const before = state()
  const result = await executePlan(ex, p)
  const after = state()
  t.diagnostic(JSON.stringify({ before, result, after }))
  assert.equal(result.ok, true)
  assert.equal(after.list.length, 1)
  assert.equal(result.oid, after.list[0])
  assert.equal(git('show', ':f.txt'), 'BASE')
  assert.equal(after.disk, 'BASE')
  assert.equal(git('show', ':keep.txt'), 'KEEP INDEX')
  assert.equal(after.keep, 'KEEP WORK')
  assert.equal(git('show', 'stash^2:f.txt'), 'INDEX-ONLY')
  assert.equal(git('show', 'stash:f.txt'), 'WORKTREE')
  const again = await executePlan(ex, p)
  assert.equal(again.code, 'stash-replayed')
  assert.deepEqual(state(), after)
})

for (const disk of ['BASE', 'WORKTREE']) test('44 创建后并发插入其他草稿，回执仍指向本次对象 ' + disk, async t => {
  const { cwd, git, state, input } = fixture(t, disk)
  const before = state()
  const other = git('stash', 'create', 'foreign').trim()
  let actor
  const ex = createGitExecutor({ cwd, async spawn(argv, opts) {
    const result = await H.nodeSpawn(argv, opts)
    if (!actor && argv.includes('push')) {
      const ours = git('rev-parse', 'refs/stash').trim()
      const { pid, status, stderr } = spawnSync('git', ['stash', 'store', '-m', 'On master: selected', other],
        { cwd, windowsHide: true, encoding: 'utf8' })
      actor = { trigger: argv, pid, status, stderr, ours, other, pushCode: result.code }
    }
    return result
  } })
  const p = await buildActionPlan(ex, 'stash', input)
  const result = await executePlan(ex, p)
  const after = state()
  t.diagnostic(JSON.stringify({ before, actor, result, after }))
  assert.equal(actor?.status, 0)
  assert.ok(actor.pid)
  if (disk === 'BASE') {
    assert.ok(actor.pushCode > 0)
    assert.equal(result.code, 'stash-incomplete')
    assert.deepEqual(after, { ...before, list: [other, actor.ours] })
  } else {
    assert.equal(actor.pushCode, 0)
    assert.equal(result.ok, true)
    assert.equal(git('show', ':f.txt'), 'BASE')
    assert.equal(after.disk, 'BASE')
    assert.equal(after.keep, 'KEEP WORK')
    assert.equal(git('show', ':keep.txt'), 'KEEP INDEX')
    assert.deepEqual(after.list, [other, actor.ours])
  }
  assert.equal(result.oid, actor.ours)
  assert.notEqual(actor.ours, other)
  assert.equal(git('show', actor.ours + ':f.txt'), disk)
  assert.equal(git('show', actor.ours + '^2:f.txt'), 'INDEX-ONLY')
  assert.equal(git('show', actor.ours + '^2:keep.txt'), 'original')
  assert.equal(git('show', other + '^2:keep.txt'), 'KEEP INDEX')
  assert.equal((await executePlan(ex, p)).code, 'stash-replayed')
  assert.deepEqual(state(), after)
})
