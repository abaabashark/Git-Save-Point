'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { spawnSync, execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const H = require('./helpers.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')
const I = require('../lib/intent.cjs')

const draft = Buffer.from('draft\n')
const sha = b => createHash('sha256').update(b).digest('hex')
const measure = b => b && { size: b.length, sha256: sha(b), hex: b.toString('hex') }
const writer = [
  "const fs=require('node:fs'), [file,kind,hex]=process.argv.slice(1), data=Buffer.from(hex,'hex')",
  "if(kind==='replace'){fs.writeFileSync(file+'.swap',data);fs.renameSync(file+'.swap',file)}",
  "else if(kind==='fd'){fs.writeSync(3,data,0,data.length,0);fs.fsyncSync(3)}",
  "else if(kind==='link'){fs.unlinkSync(file);fs.symlinkSync('outside',file,'junction')}",
  "else fs.writeFileSync(file,data,{flag:kind==='create'?'wx':'w'})",
  "if(kind==='same-stat') fs.utimesSync(file,1700000000,1700000000)",
  "const bytes=kind==='fd'?Buffer.alloc(data.length):kind==='link'?null:fs.readFileSync(file)",
  "if(kind==='fd')fs.readSync(3,bytes,0,data.length,0)",
  "const stat=fs.lstatSync(file,{throwIfNoEntry:false})",
  "console.log(JSON.stringify({pid:process.pid,kind,file,hex:bytes?.toString('hex'),mtime:stat?.mtimeMs,link:stat?.isSymbolicLink()}))",
].join('\n')

async function fixture(t, action, count = 1) {
  const cwd = H.makeRepo()
  const ex = createGitExecutor({ cwd })
  const file = p => path.join(cwd, p)
  const write = (p, b) => H.writeFile(cwd, p, b)
  const read = p => fs.existsSync(file(p)) ? fs.readFileSync(file(p)) : null
  const git = (...args) => H.gitSync(cwd, args).trimEnd()
  const blob = spec => execFileSync('git', ['show', spec], { cwd, windowsHide: true })
  const commit = () => {
    git('add', '-A')
    git('commit', '-qm', 'fixture')
    return git('rev-parse', 'HEAD')
  }
  const log = { action, source: require.resolve('../lib/intent.cjs'), progress: [], steps: [], writers: [] }
  log.commits = []
  const runSafe = ex.runSafe
  ex.runSafe = (args, opts) => {
    if (args.includes('commit')) log.commits.push(args)
    return runSafe(args, opts)
  }
  t.after(() => {
    t.diagnostic(JSON.stringify(log))
    H.cleanup(cwd)
  })
  write('.gitignore', '# old\n')
  write('.gitattributes', '*.txt text eol=lf\n')
  write('base', 'old\n')
  const hash = commit()
  const target = action === 'restoreRecovery' ? (await I.makeRecovery(ex, { keepClean: true })).recovery : null
  write('.gitignore', 'local.env\n')
  write('base', 'current\n')
  commit()
  write('local.env', 'ignored\n')
  write('base', 'index\n')
  git('add', 'base')
  write('base', 'work\n')
  const paths = count === 1 ? ['candidate.txt'] : Array.from({ length: count }, (_, i) => String(i).padStart(3, '0') + '.txt')
  for (const p of paths) {
    write(p, draft)
    fs.utimesSync(file(p), 1700000000, 1700000000)
  }
  const state = () => ({
    head: git('rev-parse', 'HEAD'), tree: git('write-tree'), index: sha(read('.git/index')),
    files: Object.fromEntries(paths.map(p => [p, measure(read(p))])), ignored: measure(read('local.env')),
    base: measure(read('base')), staged: measure(blob(':base')),
  })
  function external(p, kind, bytes, fd) {
    const child = spawnSync(process.execPath, ['-e', writer, p, kind, bytes.toString('hex')], {
      cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', ...(fd === undefined ? [] : [fd])],
    })
    const event = { pid: child.pid, status: child.status, stderr: child.stderr?.toString(), stdout: child.stdout?.toString() }
    log.writers.push(event)
    if (child.status === 0) Object.assign(event, JSON.parse(child.stdout))
  }
  async function run(onProgress) {
    log.before = state()
    const options = {
      confirmed: true, onProgress(s) { log.progress.push(s); onProgress?.(s) },
      onStep(s) { log.steps.push(s) },
    }
    const out = target ? await I.applyRecovery(ex, target, options)
      : await I.executePlan(ex, I.buildPlan(action, { hash }), options)
    log.out = out
    log.after = state()
    const point = (await I.loadRecoveries(ex)).find(r => r.id === (out.recoveryId || out.protectedId))
    log.point = point
    assert.ok(point)
    assert.equal(git('rev-parse', point.ref), point.commit)
    assert.equal(point.indexTree, log.before.tree)
    assert.equal(git('ls-tree', point.rawTree, '--', 'local.env'), '')
    assert.deepEqual(read('local.env'), Buffer.from('ignored\n'))
    assert.deepEqual(read('base'), Buffer.from('old\n'))
    for (const event of log.writers) {
      assert.equal(event.status, 0, event.stderr)
      assert.ok(event.pid && event.pid !== process.pid)
    }
    return out
  }
  function stopped(p) {
    const { out, before, after, point } = log
    log.original = measure(blob(point.rawTree + ':' + p))
    assert.deepEqual(log.original, measure(draft))
    assert.equal(out.ok, false)
    assert.equal(before.head, after.head)
    assert.equal(before.tree, after.tree)
    assert.equal(before.index, after.index)
    assert.deepEqual(blob(':base'), Buffer.from('index\n'))
    assert.ok((out.reason || out.error).includes(p))
    assert.match(out.reason || out.error, /核对|另存|取回/)
    assert.ok(out.cleanup.affected.includes(p))
    assert.deepEqual(log.commits, [])
    assert.ok(!log.steps.some(s => s.cmd.startsWith('git commit')))
  }
  return { file, write, read, git, paths, log, run, external, stopped }
}

// 拦截的是实际文件系统调用。基线走 unlink，修复后走 rename。外部写入完成后才让调用继续。
function boundary(t, absolute, before, after) {
  let hit = 0
  for (const key of ['unlinkSync', 'renameSync']) {
    const original = fs[key]
    t.mock.method(fs, key, function (from, ...args) {
      if (typeof from !== 'string' || path.resolve(from) !== absolute || hit) return original(from, ...args)
      hit++
      before?.()
      const out = original(from, ...args)
      after?.(args[0])
      return out
    })
  }
  return () => assert.equal(hit, 1, '必须实际到达移除边界')
}

test('02 清理进度 0 时另一进程改写，保留新正文与原始备份', async t => {
  const { paths: [p], external, run, log, stopped, read } = await fixture(t, 'rollback')
  const data = Buffer.from('unseen edit')
  await run(s => { if (s.phase === 'prune' && s.done === 0) external(p, 'write', data) })
  assert.equal(log.writers.length, 1)
  assert.equal(log.writers[0].hex, data.toString('hex'))
  assert.deepEqual(read(p), data)
  stopped(p)
})

for (const [action, kind] of [
  ['rollback', 'write'], ['rollbackSave', 'same-stat'], ['restoreRecovery', 'replace'],
  ['rollbackSave', 'create'], ['rollback', 'fd'],
]) {
  test('02 最后检查与实际隔离交界 · ' + action + ' · ' + kind, async t => {
    const { paths: [p], file, external, run, log, stopped, read } = await fixture(t, action)
    const data = Buffer.from(kind === 'same-stat' ? 'drift\n' : 'unseen edit')
    let moved, fd
    const reached = boundary(t, file(p), () => {
      if (kind === 'fd') fd = fs.openSync(file(p), 'r+')
      else if (kind !== 'create') external(p, kind, data)
    }, dest => {
      moved = dest
      if (kind === 'create' || kind === 'fd') external(p, kind, data, fd)
    })
    try { await run() } finally { if (fd !== undefined) fs.closeSync(fd) }
    reached()
    assert.equal(log.writers.length, 1)
    assert.equal(log.writers[0].hex, data.toString('hex'))
    if (kind === 'same-stat') assert.equal(log.writers[0].mtime, 1700000000000)
    stopped(p)
    assert.equal(log.out.cleanup.isolated[p], moved)
    assert.deepEqual(fs.readFileSync(moved), kind === 'create' ? draft : data)
    assert.deepEqual(read(p), data)
  })
}

test('02 批次间写入，停止后续清理和读档提交，明确完成和剩余路径', async t => {
  const { paths, run, external, log, stopped, read } = await fixture(t, 'rollbackSave', 52)
  const next = Buffer.from('batch edit')
  await run(s => { if (s.phase === 'prune' && s.done === 50) external(paths[50], 'write', next) })
  assert.equal(log.writers.length, 1)
  stopped(paths[50])
  assert.deepEqual(log.out.cleanup.completed, paths.slice(0, 50))
  assert.deepEqual(log.out.cleanup.pending, paths.slice(51))
  assert.deepEqual(read(paths[50]), next)
  assert.deepEqual(read(paths[51]), draft)
  assert.ok(paths.slice(0, 50).every(p => !read(p)))
  assert.deepEqual(log.progress.filter(s => s.phase === 'prune').map(s => s.done), [0, 50])
})

test('02 提交前重新创建路径，不提交、不覆盖重建版本', async t => {
  const { paths: [p], external, run, log, stopped, read } = await fixture(t, 'rollbackSave')
  const newer = Buffer.from('new at commit\n')
  await run(s => { if (s.phase === 'commit') external(p, 'create', newer) })
  assert.equal(log.writers.length, 1)
  stopped(p)
  assert.match(log.out.failedStep, /复核/)
  assert.deepEqual(read(p), newer)
  assert.deepEqual(fs.readFileSync(log.out.cleanup.isolated[p]), draft)
})

test('02 批次交界重建已移走的文件，先复核再开始下一批', async t => {
  const { paths, run, external, log, stopped, read } = await fixture(t, 'rollbackSave', 52)
  const newer = Buffer.from('rebuilt\n')
  await run(s => { if (s.phase === 'prune' && s.done === 50) external(paths[0], 'create', newer) })
  assert.equal(log.writers.length, 1)
  stopped(paths[0])
  assert.deepEqual(read(paths[0]), newer)
  assert.deepEqual(fs.readFileSync(log.out.cleanup.isolated[paths[0]]), draft)
  assert.deepEqual(log.out.cleanup.completed, paths.slice(1, 50))
  assert.deepEqual(log.out.cleanup.pending, paths.slice(50))
  assert.deepEqual(read(paths[50]), draft)
  assert.deepEqual(read(paths[51]), draft)
  assert.deepEqual(log.progress.filter(s => s.phase === 'prune').map(s => s.done), [0, 50])
})

test('02 已打开句柄在操作返回后才写入，仍可从保留目录按清单取回', async t => {
  const { file, paths: [p], external, run, log, read, git } = await fixture(t, 'rollback')
  const fd = fs.openSync(file(p), 'r+')
  const late = Buffer.from('late edit after success\n')
  try {
    const out = await run()
    assert.ok(out.ok)
    assert.equal(read(p), null)
    external(p, 'fd', late, fd)
    const [event] = log.writers
    assert.ok(event.pid && event.status === 0, event.stderr)
    assert.equal(event.hex, late.toString('hex'))
    const dir = out.cleanup.directory
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json')))
    assert.equal(manifest.recoveryId, out.recoveryId)
    const slot = path.join(dir, manifest.files.find(f => f.path === p).slot)
    assert.equal(out.cleanup.isolated[p], slot)
    log.late = measure(fs.readFileSync(slot))
    assert.deepEqual(log.late, measure(late))
    assert.deepEqual(read('local.env'), Buffer.from('ignored\n'))
    assert.equal(git('rev-parse', log.point.rawTree + ':' + p), manifest.files[0].oid)
    assert.equal(git('show', log.point.rawTree + ':' + p), 'draft')
    assert.equal(log.after.tree, log.before.tree)
    assert.equal(log.after.head, log.before.head)
  } finally { fs.closeSync(fd) }
})

test('02 重建同名文件且旧句柄改写，原路径和隔离目录分别保留，原稿仍在保护树', async t => {
  const { file, paths: [p], external, run, log, stopped, read } = await fixture(t, 'rollbackSave')
  const fd = fs.openSync(file(p), 'r+')
  const late = Buffer.from('old handle\n')
  const newer = Buffer.from('new path\n')
  const reached = boundary(t, file(p), null, () => {
    external(p, 'create', newer)
    external(p, 'fd', late, fd)
  })
  try { await run() } finally { fs.closeSync(fd) }
  reached()
  assert.equal(log.writers.length, 2)
  stopped(p)
  const slot = log.out.cleanup.isolated[p]
  assert.ok(log.out.error.includes(slot))
  const recovered = file('.git/retrieved')
  fs.copyFileSync(slot, recovered, fs.constants.COPYFILE_EXCL)
  log.retrieved = measure(fs.readFileSync(recovered))
  assert.deepEqual(log.retrieved, measure(late))
  assert.deepEqual(read(p), newer)
})

test('02 原文与 Git 转换树不同，只改换行也必须中断', async t => {
  const { paths: [p], external, run, log, stopped, read } = await fixture(t, 'rollback')
  const data = Buffer.from('draft\r\n')
  await run(s => { if (s.phase === 'prune' && !s.done) external(p, 'write', data) })
  assert.equal(log.writers.length, 1)
  stopped(p)
  assert.deepEqual(read(p), data)
})

test('02 链接替换父目录时不进入指向的忽略目录，不动范围外文件', async t => {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  const git = (...args) => H.gitSync(root, args).trimEnd()
  const write = (p, data) => H.writeFile(root, p, data)
  write('.gitignore', 'outside/\n')
  git('add', '-A')
  git('commit', '-qm', 'base')
  const head = git('rev-parse', 'HEAD')
  const index = git('write-tree')
  write('dir/a', draft)
  const outside = write('outside/a', 'private\n')
  const ex = createGitExecutor({ cwd: root })
  let child
  const out = await I.executePlan(ex, I.buildPlan('rollback', { hash: head }), {
    confirmed: true,
    onProgress(s) {
      if (s.phase !== 'prune' || s.done) return
      child = spawnSync(process.execPath, ['-e',
        "const fs=require('node:fs');fs.renameSync('dir','kept');fs.symlinkSync(require('node:path').resolve('outside'),'dir','junction');console.log(fs.readlinkSync('dir'))"],
      { cwd: root, windowsHide: true, encoding: 'utf8' })
    },
  })
  t.diagnostic(JSON.stringify({ pid: child.pid, status: child.status, link: child.stdout, out, head, index }))
  assert.equal(child.status, 0, child.stderr)
  assert.ok(child.pid && child.stdout)
  assert.equal(out.ok, false)
  assert.ok(out.error.includes('dir/a'))
  assert.ok(fs.lstatSync(path.join(root, 'dir')).isSymbolicLink())
  assert.deepEqual(fs.readFileSync(outside), Buffer.from('private\n'))
  assert.deepEqual(fs.readFileSync(path.join(root, 'kept/a')), draft)
  assert.equal(git('rev-parse', 'HEAD'), head)
  assert.equal(git('write-tree'), index)
  const [point] = await I.loadRecoveries(ex)
  assert.equal(git('show', point.rawTree + ':dir/a'), 'draft')
  assert.equal(git('ls-tree', '-r', point.rawTree, '--', 'outside'), '')
})

test('02 清理干净 HEAD 才有的文件也保留可回读原始树', async t => {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  const git = (...args) => H.gitSync(root, args).trimEnd()
  const ex = createGitExecutor({ cwd: root })
  git('commit', '--allow-empty', '-qm', 'old')
  const hash = git('rev-parse', 'HEAD')
  const file = H.writeFile(root, 'candidate', draft)
  git('add', '-A')
  git('commit', '-qm', 'current')
  assert.equal(git('status', '--porcelain'), '')
  const out = await I.executePlan(ex, I.buildPlan('rollback', { hash }), { confirmed: true })
  assert.ok(out.ok && out.recoveryId)
  assert.equal(fs.existsSync(file), false)
  const [point] = await I.loadRecoveries(ex)
  assert.equal(out.recoveryId, point.id)
  assert.equal(git('show', point.rawTree + ':candidate'), 'draft')
  assert.ok((await I.applyRecovery(ex, point)).ok)
  assert.deepEqual(fs.readFileSync(file), draft)
})
