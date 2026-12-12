'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')
const I = require('../lib/intent.cjs')
const { createGitExecutor, defaultSpawn } = require('../lib/git-exec.cjs')
const { createGitSavePointService } = require('../lib/service.cjs')
const { createRepository } = require('../lib/repository.cjs')
process.env.GIT_SAVE_POINT_NO_WATCH = '1'

async function fixture(t) {
  const root = H.makeRepo()
  const git = (...args) => H.gitSync(root, args)
  const read = p => fs.readFileSync(path.join(root, p))
  const write = (p, value) => H.writeFile(root, p, value)
  const commit = () => {
    git('add', '-A')
    git('commit', '-qm', 'test')
    return git('rev-parse', 'HEAD').trim()
  }
  write('a.txt', 'base\n')
  const head = commit()
  let route, close
  const mod = await import('../index.js')
  mod.apply({
    workingDirectory: { defaultDirectory: root }, sessions: { get: () => undefined },
    connection: { fetch: { register(r) { route = r } } },
    effect(fn) { close = fn() },
  })
  t.after(() => { close?.(); H.cleanup(root) })
  const call = async (action, body = {}) => (await route.fetch({ json: async () => ({ action, ...body }) })).json()
  const ex = createGitExecutor({ cwd: root })
  const run = (action, input) => I.executePlan(ex, I.buildPlan(action, input), { confirmed: true })
  return { root, ex, git, read, write, commit, head, call, run }
}

const privateBytes = Buffer.from([0, 255, 13, 10, 100])
test('01 宿主独立拒绝恢复、丢弃与单文件还原忽略项，混合选择也不能先改一部分', async t => {
  const { git, write, read, commit, call } = await fixture(t)
  write('.gitignore', 'local.env\n')
  const hash = commit()
  write('local.env', privateBytes)
  write('a.txt', 'dirty\n')
  for (const actionKey of ['restore', 'discard', 'revert']) {
    const res = await call('execute', { actionKey, input: { paths: ['a.txt', 'local.env'] }, confirmed: true })
    assert.equal(res.ok, false)
    assert.match(JSON.stringify(res.result || res), /忽略|ignored/)
    assert.deepEqual(read('local.env'), privateBytes)
    assert.equal(read('a.txt').toString(), 'dirty\n')
  }
  assert.equal((await call('restoreFile', { hash, path: 'local.env' })).ok, false)
  assert.deepEqual(read('local.env'), privateBytes)
  assert.equal(git('show', ':a.txt'), 'base\n')
  assert.equal(git('rev-parse', 'HEAD').trim(), hash)
})

test('02 读档只清理操作前可见的新文件，读档并提交不能收录原先忽略的内容', async t => {
  for (const action of ['rollback', 'rollbackSave']) {
    const { git, read, write, commit, run, head, root } = await fixture(t)
    write('.gitignore', 'local.env\n')
    const before = commit()
    write('local.env', privateBytes)
    write('draft', 'new\n')
    const result = await run(action, { hash: head })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.deepEqual(read('local.env'), privateBytes)
    assert.equal(fs.existsSync(path.join(root, 'draft')), false)
    assert.equal(git('ls-files', 'local.env'), '')
    assert.equal(git('rev-parse', action === 'rollback' ? 'HEAD' : 'HEAD^').trim(), before)
    if (action === 'rollbackSave') assert.equal(git('rev-parse', 'HEAD^{tree}'), git('rev-parse', head + '^{tree}'))
    const ref = I.RECOVERY_PREFIX + result.recoveryId
    assert.equal(git('show', ref + ':draft'), 'new\n')
    assert.equal(git('ls-tree', ref, 'local.env'), '')
  }
})

test('02 忽略项和目标碰撞，所有入口须在写入任何文件前停止', async t => {
  const { git, read, write, commit, run, call, ex } = await fixture(t)
  write('dir/local.env', 'historical\n')
  const hash = commit()
  git('rm', '-q', 'dir/local.env')
  write('.gitignore', 'dir/\n')
  write('a.txt', 'v2\n')
  const before = commit()
  write('dir/local.env', privateBytes)
  write('a.txt', 'dirty\n')
  const actions = [
    () => run('rollback', { hash }), () => run('rollbackSave', { hash }), () => run('resetHard', { hash }),
    () => call('restoreFile', { hash, path: 'dir/local.env' }),
    () => I.applyRecovery(ex, { kind: 'tree', ref: hash, commit: hash }),
  ]
  for (const action of actions) {
    const out = await action()
    assert.equal(out.ok, false, JSON.stringify(out))
    assert.match(JSON.stringify(out), /忽略|ignored/)
    assert.deepEqual(read('dir/local.env'), privateBytes)
    assert.equal(read('a.txt').toString(), 'dirty\n')
    assert.equal(git('show', ':a.txt'), 'v2\n')
    assert.equal(git('rev-parse', 'HEAD').trim(), before)
  }
})

test('24 失效的提交、查询失败和截断的路径列表均不能变成删除', async t => {
  const { head, call, read, git, ex, write } = await fixture(t)
  write('a.txt', 'dirty\n')
  const missing = await call('restoreFile', { hash: 'f'.repeat(40), path: 'a.txt' })
  assert.equal(missing.ok, false)
  assert.equal(missing.restored.error, 'missing-commit')
  for (const bad of [{ ok: false, error: { plain: 'query failed' } }, { ok: true, stdout: 'a.tx' }]) {
    const executor = { ...ex, runSafe: (args, opts) => args.includes('ls-tree') ? bad : ex.runSafe(args, opts) }
    const service = createGitSavePointService({ executor, repository: createRepository({ executor }) })
    const res = await service.restoreFile(head, 'a.txt')
    assert.equal(res.error, 'git')
  }
  assert.equal(read('a.txt').toString(), 'dirty\n')
  assert.equal(git('show', ':a.txt'), 'base\n')
  assert.equal(git('rev-parse', 'HEAD').trim(), head)
})

test('01 跟踪状态查询错误或预览后发生变化时停止，不能把 restore 改成 rm', async t => {
  const { read, ex, git, write } = await fixture(t)
  write('a.txt', 'dirty\n')
  const plan = I.buildPlan('restore', { paths: ['a.txt'] })
  const failed = { ...ex, runSafe: (args, opts) => args.includes('ls-files') ? { ok: false, error: { plain: 'blocked' } } : ex.runSafe(args, opts) }
  assert.equal((await I.executePlan(failed, plan, { confirmed: true })).ok, false)
  assert.equal(read('a.txt').toString(), 'dirty\n')
  git('rm', '--cached', '-q', 'a.txt')
  assert.equal((await I.executePlan(ex, plan, { confirmed: true })).ok, false)
  assert.equal(read('a.txt').toString(), 'dirty\n')
})

test('字面文件名不扩展 pathspec，拒绝不可靠路径和目录', async t => {
  const { write, commit, read, run, git, call } = await fixture(t)
  const name = '目录/中文[ab].txt'
  const other = '目录/中文a.txt'
  write(name, 'old\n')
  write(other, 'other\n')
  const hash = commit()
  write(other, 'precious\n')
  write(name, 'draft\n')
  for (const p of ['目录', '../a.txt', '目录/../a.txt', '目录/\ufffd', '\ud800', '.git/config']) {
    assert.equal((await run('restore', { paths: [p] })).ok, false, p)
  }
  assert.equal((await run('restore', { paths: [name] })).ok, true)
  assert.equal(read(name).toString(), 'old\n')
  assert.equal(read(other).toString(), 'precious\n')
  write(name, 'again\n')
  assert.equal((await call('restoreFile', { hash, path: name })).ok, true)
  assert.equal(read(name).toString(), 'old\n')
  assert.equal(read(other).toString(), 'precious\n')
  assert.equal(git('show', ':' + other), 'other\n')
})

test('24 目标树缺少对象时，不能把其他文件写回后才发现错误', async t => {
  const { root, git, write, commit, read, run } = await fixture(t)
  write('z.txt', 'old\n')
  const target = commit()
  const oid = git('rev-parse', 'HEAD:z.txt').trim()
  write('a.txt', 'current\n')
  write('z.txt', 'current\n')
  const before = commit()
  H.rmFile(root, '.git/objects/' + oid.slice(0, 2) + '/' + oid.slice(2))
  const result = await run('rollback', { hash: target })
  assert.equal(result.ok, false)
  assert.equal(read('a.txt').toString(), 'current\n')
  assert.equal(read('z.txt').toString(), 'current\n')
  assert.equal(git('rev-parse', 'HEAD').trim(), before)
})

test('01 恢复命令预览与执行都用单步字面路径，避免恢复一半', async t => {
  const { write, ex } = await fixture(t)
  write('a.txt', 'work')
  const plan = I.buildPlan('restore', { paths: ['a.txt'] })
  const commands = []
  const out = await I.executePlan(ex, plan, { confirmed: true, onStep: log => commands.push(log.cmd) })
  assert.equal(out.ok, true)
  assert.deepEqual(commands, plan.scripts)
  assert.equal(commands.length, 1)
  assert.match(commands[0], /--literal-pathspecs/)
})

test('Git 子进程分块不截断跨块 UTF-8 字节', async () => {
  const result = await defaultSpawn([process.execPath, '-e',
    "const b=Buffer.from('中文🙂');process.stdout.write(b.subarray(0,2));setTimeout(()=>process.stdout.write(b.subarray(2)),80)"])
  assert.equal(result.stdout, '中文🙂')
})
