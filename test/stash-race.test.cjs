'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
const { createGitExecutor, defaultSpawn } = require('../lib/git-exec.cjs')
const { buildActionPlan, executePlan } = require('../lib/intent.cjs')
const { createGitSavePointService } = require('../lib/service.cjs')
const H = require('./helpers.cjs')

function fixture(t) {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const git = (...args) => H.gitSync(cwd, args)
  const write = (file, value) => H.writeFile(cwd, file, value)
  const read = file => fs.readFileSync(path.join(cwd, file), 'utf8')
  const stash = text => {
    write('f', text)
    git('stash', 'push', '-qm', text)
    return git('rev-parse', 'refs/stash').trim()
  }
  write('f', 'base')
  write('keep', 'untouched')
  git('add', '-A')
  git('commit', '-qm', 'base')
  const first = stash('FIRST')
  const old = stash('OLD')
  write('f', 'NEW')
  const fresh = git('stash', 'create', 'NEW').trim()
  write('f', 'base')
  write('keep', 'index')
  git('add', 'keep')
  write('keep', 'disk')
  const log = path.join(cwd, '.git/logs/refs/stash')
  function state() {
    return {
      list: git('stash', 'list', '--format=%H').split('\n').filter(Boolean),
      log: fs.existsSync(log) ? read('.git/logs/refs/stash') : '',
      index: git('ls-files', '--stage', '-z'), work: read('f'), keep: read('keep'),
    }
  }
  function store() {
    const args = ['-c', 'core.filesRefLockTimeout=0', 'stash', 'store', '-m', 'NEW', fresh]
    const r = spawnSync('git', args, { cwd, windowsHide: true, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } })
    return { pid: r.pid, args, status: r.status, stderr: r.stderr }
  }
  function contents() {
    const saved = [fresh, old, first].map(oid => git('show', oid + ':f'))
    assert.deepEqual(saved, ['NEW', 'OLD', 'FIRST'])
    return saved
  }
  const ex = createGitExecutor({ cwd })
  return { cwd, git, read, write, ex, first, old, fresh, state, store, contents, log }
}

function trace(record) {
  if (process.env.GSP_STASH_TRACE) console.log(JSON.stringify({ pid: process.pid, ...record }))
}

for (const action of ['stashDrop', 'stashPop']) {
  for (let round = 1; round <= 3; round++) {
    test('12 ' + action + ' 在 Git 开始删除前插入 NEW #' + round, async t => {
      const { cwd, state, store, old, first, fresh, contents } = fixture(t)
      let concurrent, inserted, command
      const ex = createGitExecutor({ cwd, spawn(argv, opts) {
        if (!concurrent && argv.slice(-3).join(' ') === 'stash drop stash@{0}') {
          command = { argv, cwd: opts.cwd }
          concurrent = store()
          inserted = state()
        }
        return defaultSpawn(argv, opts)
      } })
      const before = state()
      const plan = await buildActionPlan(ex, action, { oid: old })
      const result = await executePlan(ex, plan, { confirmed: true })
      const after = state()
      trace({ action, round, trigger: 'git stash drop', command, before, concurrent, inserted, result, after, saved: contents() })
      assert.equal(concurrent?.status, 0)
      assert.deepEqual(inserted.list, [fresh, old, first])
      assert.deepEqual(after, inserted)
      assert.equal(after.index, before.index)
      assert.equal(after.keep, 'disk')
      assert.equal(after.work, action === 'stashPop' ? 'OLD' : 'base')
      assert.equal(result.ok, false)
      assert.equal(result.code, 'stale-stash')
      assert.equal(result.executed, action === 'stashPop' ? 1 : 0)
      if (action === 'stashPop') assert.equal(result.applied, true)
    })

    test('12 ' + action + ' 写回真实 reflog 时外部 store 被拒，释放后成功 #' + round, async t => {
      const { ex, state, store, old, first, fresh, contents, log } = fixture(t)
      const plan = await buildActionPlan(ex, action, { oid: old })
      const before = state()
      const rename = fs.renameSync
      let firstWrite, concurrent
      t.mock.method(fs, 'renameSync', function (from, to) {
        if (!firstWrite && path.resolve(to) === path.resolve(log, '../../../refs/stash')) firstWrite = store()
        if (!concurrent && path.resolve(to) === log) concurrent = store()
        return rename(from, to)
      })
      const result = await executePlan(ex, plan, { confirmed: true })
      const after = state()
      const control = store()
      const released = state()
      trace({ action, round, trigger: 'rename to ' + log, before, firstWrite, concurrent, result, after, control, released, saved: contents() })
      for (const attempt of [firstWrite, concurrent]) {
        assert.ok(attempt?.pid)
        assert.ok(attempt.status > 0)
        assert.match(attempt.stderr, /refs[/\\]stash\.lock/i)
      }
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.deepEqual(after, { ...before, list: [first], log: before.log.split('\n')[0] + '\n',
        work: action === 'stashPop' ? 'OLD' : 'base' })
      assert.equal(control.status, 0)
      assert.deepEqual(released.list, [fresh, first])
      assert.ok(released.log.startsWith(after.log + first + ' ' + fresh + ' '))
      assert.equal(released.index, before.index)
    })
  }
}

test('12 同对象同说明重复入栈，旧确认失效。刷新后能精确删除中间的一条', async t => {
  const { ex, state, git, old, first, fresh, store, contents } = fixture(t)
  const service = createGitSavePointService({ executor: ex })
  const original = (await service.stashList()).items[0]
  const p = await buildActionPlan(ex, 'stashDrop', original)
  const concurrent = store()
  assert.equal(concurrent.status, 0)
  git('stash', 'store', '-m', original.subject, old)
  const list = (await service.stashList()).items
  const before = state()
  assert.deepEqual(before.list, [old, fresh, old, first])
  assert.equal(list[0].subject, original.subject)
  assert.notEqual(list[0].stashId, original.stashId)
  assert.notEqual(list[0].stashId, list[2].stashId)
  assert.equal((await buildActionPlan(ex, 'stashDrop', { oid: old, subject: original.subject })).ok, false)
  const stale = await executePlan(ex, p, { confirmed: true })
  assert.equal(stale.code, 'stale-stash')
  assert.equal((await buildActionPlan(ex, 'stashPop', original)).ok, false)
  assert.equal((await buildActionPlan(ex, 'stashDrop', { ...list[0], ref: list[2].ref })).ok, false)
  assert.deepEqual(state(), before)
  const next = await buildActionPlan(ex, 'stashDrop', list[2])
  const dropped = await executePlan(ex, next, { confirmed: true })
  const after = state()
  trace({ trigger: 'duplicate', concurrent, before, stale, dropped, after, saved: contents() })
  assert.ok(dropped.ok, JSON.stringify(dropped))
  const lines = before.log.split('\n')
  lines.splice(1, 1)
  lines[1] = first + lines[1].slice(old.length)
  assert.deepEqual(after, { ...before, list: [old, fresh, first], log: lines.join('\n') })
})

test('12 同一秒重建字节相同的 reflog 仍不能复用旧确认', async t => {
  const { cwd, ex, state, git, old } = fixture(t)
  const replace = () => {
    git('stash', 'drop', 'stash@{0}')
    const r = spawnSync('git', ['stash', 'store', '-m', 'same', old], {
      cwd, env: { ...process.env, GIT_COMMITTER_DATE: '1700000000 +0800' }, windowsHide: true,
    })
    assert.equal(r.status, 0)
  }
  replace()
  const plan = await buildActionPlan(ex, 'stashDrop', { oid: old })
  const before = state()
  replace()
  assert.deepEqual(state(), before)
  const result = await executePlan(ex, plan, { confirmed: true })
  assert.equal(result.code, 'stale-stash')
  assert.deepEqual(state(), before)
})

test('12 取消不放回、不删除。保留备份放回只运行一次 apply', async t => {
  const { ex, state, old } = fixture(t)
  const before = state()
  for (const action of ['stashDrop', 'stashPop', 'stashApply']) {
    const p = await buildActionPlan(ex, action, { oid: old })
    assert.equal((await executePlan(ex, p, { confirmed: false })).needConfirm, true)
    assert.deepEqual(state(), before)
  }
  const keep = await buildActionPlan(ex, 'stashApply', { oid: old })
  const applied = await executePlan(ex, keep, { confirmed: true })
  assert.equal(applied.ok, true)
  assert.equal(applied.executed, 1)
  assert.deepEqual(state(), { ...before, work: 'OLD' })
})

test('12 放回冲突，所有草稿保留，工作区和索引显示冲突', async t => {
  const { ex, state, old, git, write, contents } = fixture(t)
  write('f', 'diverged')
  git('commit', '-qm', 'diverged', '--', 'f')
  const before = state()
  const pop = await buildActionPlan(ex, 'stashPop', { oid: old })
  const result = await executePlan(ex, pop, { confirmed: true })
  const after = state()
  trace({ trigger: 'conflict', before, result, after, saved: contents() })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'stash-apply')
  assert.match(result.hint, /保留草稿/)
  assert.match(after.work, /<<<<<<<.*diverged.*=======.*OLD.*>>>>>>>/s)
  assert.equal(git('ls-files', '-u', '--', 'f').trim().split('\n').length, 3)
  assert.deepEqual(after.list, before.list)
  assert.equal(after.log, before.log)
  assert.equal(after.keep, before.keep)
  assert.equal(git('show', ':keep'), 'index')
})

test('12 面板取消后再放回，删除失败保留别人的锁，重试仅重新确认删除', async t => {
  const { panel } = require('./panel-helpers.cjs')
  const { cwd, state, first } = fixture(t)
  const executed = []
  const ui = await panel(t, cwd, 'zh', false, { intercept(body) {
    if (body.action === 'execute') executed.push(body.actionKey)
  } })
  const before = state()
  ui.button(ui.t('bench.vault')).onClick()
  ui.render()
  await ui.settle()
  const start = () => ui.button(ui.t('stash.pop')).onClick()
  const go = () => ui.find(n => n.props?.className === 'gsp-btn gsp-go').props.onClick()
  await start()
  ui.button(ui.t('confirm.cancel')).onClick()
  assert.deepEqual(executed, [])
  assert.deepEqual(state(), before)
  await start()
  const lock = path.join(cwd, '.git/logs/refs/stash.lock')
  fs.writeFileSync(lock, 'other', { flag: 'wx' })
  await go()
  await ui.settle()
  const partial = ui.find(n => n.props?.className === 'gsp-runresult').text
  assert.match(partial, /改动已放回.*勿重复放回/)
  assert.equal(fs.readFileSync(lock, 'utf8'), 'other')
  assert.deepEqual(state(), { ...before, work: 'OLD' })
  fs.unlinkSync(lock)
  await ui.button(ui.t('stash.retryDrop')).onClick()
  assert.deepEqual(executed, ['stashPop'])
  assert.match(ui.find(n => n.props?.className === 'gsp-actioncard gsp-attn gsp-danger').text, /删掉这条草稿/)
  await go()
  await ui.settle()
  const after = state()
  trace({ trigger: 'panel lock', before, partial, executed, after })
  assert.deepEqual(executed, ['stashPop', 'stashDrop'])
  assert.deepEqual(after, { ...before, work: 'OLD', list: [first], log: before.log.split('\n')[0] + '\n' })
})

test('12 打包引用也能从关联工作树删除最后一条，其他引用不变', async t => {
  const { cwd, git, state, old, first } = fixture(t)
  const other = path.join(cwd, '.git', 'other')
  git('worktree', 'add', '-q', '--detach', other)
  const ex = createGitExecutor({ cwd: other })
  const before = state()
  const refs = () => git('for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads')
  const heads = refs()
  for (const oid of [old, first]) {
    git('pack-refs', '--all')
    const plan = await buildActionPlan(ex, 'stashDrop', { oid })
    const result = await executePlan(ex, plan, { confirmed: true })
    assert.ok(result.ok, JSON.stringify(result))
    assert.equal(refs(), heads)
    assert.deepEqual(state().list, oid === old ? [first] : [])
  }
  assert.equal(git('for-each-ref', 'refs/stash'), '')
  assert.deepEqual(state(), { ...before, log: '', list: [] })
})

test('12 日志写入失败，在锁内保留原记录和栈顶', async t => {
  const { ex, old, state, log, git } = fixture(t)
  const before = state()
  const plan = await buildActionPlan(ex, 'stashDrop', { oid: old })
  const rename = fs.renameSync
  let blocked = false
  t.mock.method(fs, 'renameSync', function (from, to) {
    if (path.resolve(to) === log) {
      blocked = true
      throw new Error('simulated I/O failure')
    }
    return rename(from, to)
  })
  const result = await executePlan(ex, plan, { confirmed: true })
  assert.ok(blocked)
  assert.equal(result.code, 'stash-write')
  assert.equal(git('rev-parse', 'refs/stash').trim(), old)
  assert.deepEqual(state(), before)
})
