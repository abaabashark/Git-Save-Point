'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const H = require('./helpers.cjs')
const I = require('../lib/intent.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const { createGitSavePointService } = require('../lib/service.cjs')
const { panel } = require('./panel-helpers.cjs')

const name = 'report.txt'
const draft = Buffer.from('draft\r\n')
const newer = Buffer.from('newer\r\n')
const staged = Buffer.from('index-only\n')
const target = Buffer.from('target\n')
const late = Buffer.from('late!\r\n')
const digest = data => createHash('sha256').update(data).digest('hex')

// Independent writer at a synchronous boundary. No timer, no simulated I/O or Git results.
const worker = [
  "const fs=require('node:fs'),[file,kind,hex]=process.argv.slice(1), data=Buffer.from(hex,'hex')",
  "const fd=kind==='fd'?3:fs.openSync(kind==='replace'?file+'.swap':file,kind==='create'?'wx+':'w+')",
  "fs.writeFileSync(fd,data);fs.fsyncSync(fd)",
  "const read=Buffer.alloc(data.length);fs.readSync(fd,read,0,data.length,0);fs.closeSync(fd)",
  "if(kind==='replace')fs.renameSync(file+'.swap',file)",
  "if(kind==='same-stat')fs.utimesSync(file,1700000000,1700000000)",
  "console.log(JSON.stringify({pid:process.pid,kind,hex:read.toString('hex'),mtime:fs.lstatSync(file,{throwIfNoEntry:false})?.mtimeMs}))",
].join('\n')

async function fixture(t, action, shape = 'existing') {
  const cwd = H.makeRepo()
  const file = p => path.join(cwd, p)
  const read = p => fs.existsSync(file(p)) ? fs.readFileSync(file(p)) : null
  const write = (p, b) => H.writeFile(cwd, p, b)
  const git = (...args) => H.gitSync(cwd, args).trimEnd()
  const blob = spec => execFileSync('git', ['show', spec], { cwd, windowsHide: true })
  const log = { action, shape, cwd, writers: [], commits: [], steps: [] }
  t.after(() => { t.diagnostic(JSON.stringify(log)); H.cleanup(cwd) })
  const ex = createGitExecutor({ cwd })
  const runSafe = ex.runSafe
  ex.runSafe = (args, opts) => {
    if (args.includes('commit')) log.commits.push(args)
    return runSafe(args, opts)
  }
  write('.gitignore', 'private\n')
  write('a-first', 'first\n')
  write('z-last', 'last\n')
  if (!shape.startsWith('remove')) write(name, target)
  git('add', '-A')
  git('commit', '-qm', 'target')
  const hash = git('rev-parse', 'HEAD')
  const recovery = action === 'restoreRecovery' ? (await I.makeRecovery(ex, { keepClean: true })).recovery : null
  if (shape === 'missing') git('rm', '-q', name)
  else if (shape !== 'remove-untracked') write(name, 'current\n')
  write('a-first', 'current first\n')
  write('z-last', 'current last\n')
  git('add', '-A')
  git('commit', '-qm', 'current')
  write('private', Buffer.from([0, 255, 10]))
  write('z-last', 'other index\n')
  git('add', 'z-last')
  write('z-last', 'other work\n')
  if (shape !== 'missing') {
    if (shape !== 'remove-untracked') {
      write(name, staged)
      git('add', name)
    }
    write(name, draft)
    fs.utimesSync(file(name), 1700000000, 1700000000)
  }
  function state() {
    return {
      head: git('rev-parse', 'HEAD'), count: git('rev-list', '--count', 'HEAD'),
      tree: git('write-tree'), index: digest(read('.git/index')),
      disk: read(name)?.toString('hex'), ignored: read('private')?.toString('hex'),
      other: read('z-last')?.toString('hex'), otherIndex: blob(':z-last').toString('hex'),
    }
  }
  function external(kind, data = newer, fd) {
    const r = spawnSync(process.execPath, ['-e', worker, name, kind, data.toString('hex')], {
      cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', ...(fd === undefined ? [] : [fd])],
    })
    const event = { pid: r.pid, exit: r.status, stderr: r.stderr?.toString(), expected: data.toString('hex') }
    log.writers.push(event)
    if (r.status === 0) Object.assign(event, JSON.parse(r.stdout))
  }
  function boundary(op, match, before, after) {
    const real = fs[op]
    let hits = 0
    t.mock.method(fs, op, function (from, to, ...args) {
      if (hits || !match(from, to)) return real(from, to, ...args)
      hits++
      log.boundary = { op, from, to }
      before?.()
      const out = real(from, to, ...args)
      after?.()
      return out
    })
    return () => assert.equal(hits, 1, 'must hit the real ' + op + ' boundary')
  }
  function registered(fn) {
    return boundary('renameSync', (_, to) => to === file('.git/git-save-point-recoveries.json'), null, fn)
  }
  function verifyWriters(n) {
    assert.equal(log.writers.length, n)
    for (const e of log.writers) {
      assert.ok(e.pid && e.pid !== process.pid)
      assert.equal(e.exit, 0, e.stderr)
      assert.equal(e.hex, e.expected)
    }
  }
  async function run(onProgress) {
    log.before = state()
    const opts = { confirmed: true, onProgress, onStep: step => log.steps.push(step) }
    if (action === 'restoreFile') log.out = await createGitSavePointService({ executor: ex }).restoreFile(hash, name)
    else if (action === 'restoreRecovery' || action === 'legacy') {
      log.out = await I.applyRecovery(ex, recovery || { kind: 'tree', commit: hash, ref: hash }, opts)
    } else log.out = await I.executePlan(ex, I.buildPlan(action, { hash }), opts)
    log.after = state()
    const list = await I.loadRecoveries(ex)
    const point = list.at(-1)
    log.point = point
    assert.ok(point && point.id === (log.out.recoveryId || log.out.protectedId))
    assert.equal(git('rev-parse', point.ref), point.commit)
    assert.equal(point.indexTree, log.before.tree)
    assert.equal(git('ls-tree', point.rawTree, '--', 'private'), '')
    if (shape !== 'missing') {
      log.original = blob(point.rawTree + ':' + name).toString('hex')
      assert.equal(log.original, draft.toString('hex'))
      if (shape !== 'remove-untracked') assert.deepEqual(blob(point.indexTree + ':' + name), staged)
    } else assert.equal(git('ls-tree', point.rawTree, '--', name), '')
    if (recovery) {
      assert.deepEqual(list[0], recovery)
      assert.equal(git('rev-parse', recovery.ref), recovery.commit)
      assert.deepEqual(blob(recovery.rawTree + ':' + name), target)
    }
    assert.equal(log.before.ignored, log.after.ignored)
    if (action === 'restoreFile') {
      assert.equal(log.before.other, log.after.other)
      assert.equal(log.before.otherIndex, log.after.otherIndex)
    }
    return log.out
  }
  function stopped(n = 1, disk = newer) {
    verifyWriters(n)
    const { before, after, out } = log
    assert.ok(!out.ok, JSON.stringify(out))
    for (const key of ['head', 'count', 'tree', 'index']) assert.equal(after[key], before[key], key)
    assert.deepEqual(log.commits, [])
    const message = out.plain || out.reason || out.error
    assert.ok(message.includes(name) && message.includes(log.point.id))
    assert.match(message, /已写回/)
    assert.match(message, /未处理/)
    assert.ok(out.writeback.affected.includes(name))
    assert.deepEqual(read(name), disk)
  }
  function retrieve(data) {
    const receipt = log.out.writeback
    const manifest = JSON.parse(fs.readFileSync(path.join(receipt.directory, 'manifest.json')))
    assert.equal(manifest.recoveryId, log.point.id)
    const slot = path.join(receipt.directory, manifest.files.find(f => f.path === name).slot)
    assert.equal(receipt.isolated[name], slot)
    if (!log.out.ok) assert.ok((log.out.plain || log.out.reason || log.out.error).includes(slot))
    const outside = H.makePlainDir()
    t.after(() => H.cleanup(outside))
    const copy = path.join(outside, 'saved')
    fs.copyFileSync(slot, copy, fs.constants.COPYFILE_EXCL)
    log.retrieved = fs.readFileSync(copy).toString('hex')
    assert.equal(log.retrieved, data.toString('hex'))
  }
  return { file, log, run, read, external, registered, boundary, stopped, retrieve, verifyWriters, git, blob }
}

for (const action of ['rollback', 'rollbackSave', 'restoreFile', 'restoreRecovery', 'legacy']) {
  test('40 登记后等长同时间改写 · ' + action, async t => {
    const f = await fixture(t, action)
    const hit = f.registered(() => f.external('same-stat'))
    await f.run()
    hit()
    f.stopped()
    assert.equal(f.log.writers[0].mtime, 1700000000000)
  })
}

for (const shape of ['remove-tracked', 'remove-untracked', 'missing']) {
  test('40 历史还原碰到新稿 · ' + shape, async t => {
    const f = await fixture(t, 'restoreFile', shape)
    const hit = f.registered(() => f.external(shape === 'missing' ? 'create' : 'replace'))
    await f.run()
    hit()
    f.stopped()
  })
}

test('40 移走前一瞬原子保存，找回原稿、新稿与独立暂存版，停止后续写回', async t => {
  const f = await fixture(t, 'rollbackSave')
  const hit = f.boundary('renameSync', from => from === f.file(name), () => f.external('replace'))
  const out = await f.run()
  hit()
  f.stopped()
  f.retrieve(newer)
  assert.ok(out.writeback.completed.includes('a-first'))
  assert.ok(out.writeback.pending.includes('z-last'))
  assert.equal(f.read('a-first').toString(), 'first\n')
  assert.equal(f.read('z-last').toString(), 'other work\n')
})

test('40 排他安装前同名重建且旧句柄写入，各自可取回', async t => {
  const f = await fixture(t, 'restoreRecovery')
  const fd = fs.openSync(f.file(name), 'r+')
  const hit = f.boundary('linkSync', (_, to) => to === f.file(name), () => {
    f.external('create')
    f.external('fd', late, fd)
  })
  try { await f.run() } finally { fs.closeSync(fd) }
  hit()
  f.stopped(2)
  f.retrieve(late)
})

test('40 原先缺失的文件在排他安装前创建', async t => {
  const f = await fixture(t, 'rollback', 'missing')
  const hit = f.boundary('linkSync', (_, to) => to === f.file(name), () => f.external('create'))
  await f.run()
  hit()
  f.stopped()
})

test('40 提交前改写已安装文件，不发布临时索引', async t => {
  const f = await fixture(t, 'rollbackSave')
  await f.run(event => { if (event.phase === 'commit') f.external('replace') })
  f.stopped()
  f.retrieve(draft)
  assert.match(f.log.out.failedStep, /复核/)
})

test('40 提交前旧句柄写入已移走的文件，保留真实目标和迟到版本', async t => {
  const f = await fixture(t, 'rollbackSave')
  const fd = fs.openSync(f.file(name), 'r+')
  try { await f.run(event => { if (event.phase === 'commit') f.external('fd', late, fd) }) }
  finally { fs.closeSync(fd) }
  f.stopped(1, target)
  f.retrieve(late)
})

test('40 正常读档提交后旧句柄才写入，按清单另存', async t => {
  const f = await fixture(t, 'rollbackSave')
  const fd = fs.openSync(f.file(name), 'r+')
  try {
    const out = await f.run()
    assert.ok(out.ok, JSON.stringify(out))
    f.external('fd', late, fd)
    f.verifyWriters(1)
    f.retrieve(late)
    assert.deepEqual(f.read(name), target)
    assert.deepEqual(f.blob(':' + name), target)
    assert.deepEqual(f.blob('HEAD:' + name), target)
    assert.equal(f.log.commits.length, 1)
    assert.equal(f.git('rev-parse', 'HEAD^'), f.log.before.head)
  } finally { fs.closeSync(fd) }
})

for (const shape of ['remove-tracked', 'remove-untracked', 'missing']) {
  test('40 正常历史单文件还原 · ' + shape, async t => {
    const f = await fixture(t, 'restoreFile', shape)
    const out = await f.run()
    assert.ok(out.ok, JSON.stringify(out))
    if (shape === 'missing') {
      assert.deepEqual(f.read(name), target)
      assert.deepEqual(f.blob(':' + name), target)
    } else {
      assert.equal(f.read(name), null)
      assert.equal(f.git('ls-files', '--', name), '')
      f.retrieve(draft)
    }
  })
}

test('40 历史详情显示真实保留路径，可取回成功后才写入的旧句柄内容', async t => {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const file = H.writeFile(cwd, name, target)
  H.gitSync(cwd, ['add', name])
  H.gitSync(cwd, ['commit', '-qm', 'target'])
  fs.writeFileSync(file, draft)
  const ui = await panel(t, cwd, 'zh', true)
  const fd = fs.openSync(file, 'r+')
  try {
    await ui.button(ui.t('graph.drawer.restoreFile')).onClick({ stopPropagation() {} })
    await ui.settle()
    const r = spawnSync(process.execPath, ['-e', worker, name, 'fd', late.toString('hex')], {
      cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', fd],
    })
    const message = ui.drawerText()
    t.diagnostic(JSON.stringify({ message, pid: r.pid, exit: r.status, read: r.stdout.toString() }))
    assert.equal(r.status, 0, r.stderr.toString())
    assert.equal(JSON.parse(r.stdout).hex, late.toString('hex'))
    assert.deepEqual(fs.readFileSync(file), target)
    const dir = path.join(cwd, '.git/git-save-point')
    const saved = path.join(dir, fs.readdirSync(dir).find(n => n.startsWith('write-')))
    assert.ok(message.includes(saved))
    const manifest = JSON.parse(fs.readFileSync(path.join(saved, 'manifest.json')))
    const slot = path.join(saved, manifest.files.find(f => f.path === name).slot)
    assert.deepEqual(fs.readFileSync(slot), late)
  } finally { fs.closeSync(fd) }
})

test('40 旧 stash 恢复点的第三父也受保护，解除冲突后可完整还原', async t => {
  const cwd = H.makeRepo()
  t.after(() => H.cleanup(cwd))
  const git = (...args) => H.gitSync(cwd, args).trimEnd()
  const ex = createGitExecutor({ cwd })
  H.writeFile(cwd, 'a', 'base\n')
  git('add', '-A')
  git('commit', '-qm', 'base')
  H.writeFile(cwd, 'a', 'legacy\n')
  const file = H.writeFile(cwd, name, target)
  git('stash', 'push', '-qu')
  const ref = 'refs/stash'
  const commit = git('rev-parse', ref)
  const recovery = { kind: 'stash', ref, commit }
  fs.writeFileSync(file, draft)
  H.writeFile(cwd, 'outside', 'unrelated\n')
  const head = git('rev-parse', 'HEAD')
  const index = git('write-tree')
  const rename = fs.renameSync
  let child
  t.mock.method(fs, 'renameSync', function (from, to) {
    rename(from, to)
    if (child || to !== path.join(cwd, '.git/git-save-point-recoveries.json')) return
    child = spawnSync(process.execPath, ['-e', worker, name, 'replace', newer.toString('hex')], { cwd, windowsHide: true })
  })
  const out = await I.applyRecovery(ex, recovery)
  t.diagnostic(JSON.stringify({ out, pid: child?.pid, exit: child?.status, read: child?.stdout.toString(), head, index, commit }))
  assert.equal(child?.status, 0)
  assert.equal(JSON.parse(child.stdout).hex, newer.toString('hex'))
  assert.equal(out.ok, false)
  assert.ok(out.writeback.affected.includes(name))
  assert.deepEqual(fs.readFileSync(file), newer)
  assert.equal(git('show', I.RECOVERY_PREFIX + out.protectedId + ':' + name), 'draft')
  assert.equal(git('write-tree'), index)
  assert.equal(git('rev-parse', 'HEAD'), head)
  const retry = await I.applyRecovery(ex, recovery)
  t.diagnostic(JSON.stringify({ retry }))
  assert.ok(retry.ok)
  assert.deepEqual(fs.readFileSync(file), target)
  assert.equal(fs.readFileSync(path.join(cwd, 'a'), 'utf8'), 'legacy\n')
  assert.equal(fs.readFileSync(path.join(cwd, 'outside'), 'utf8'), 'unrelated\n')
  assert.equal(git('rev-parse', ref), commit)
  assert.equal(git('write-tree'), index)
  assert.equal(git('rev-parse', 'HEAD'), head)
})
