'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')
const I = require('../lib/intent.cjs')
const { createGitExecutor } = require('../lib/git-exec.cjs')

process.env.GIT_SAVE_POINT_NO_WATCH = '1'

async function fixture(t, attrs, current = 'current\n', autocrlf = false) {
  const cwd = H.makeRepo()
  const git = (...args) => H.gitSync(cwd, args).trimEnd()
  const write = (name, data) => H.writeFile(cwd, name, data)
  const read = name => fs.readFileSync(path.join(cwd, name))
  const commit = () => {
    git('add', '-A')
    git('commit', '-qm', 'fixture')
    return git('rev-parse', 'HEAD')
  }
  write('a', 'base\n')
  const old = commit()
  git('config', 'core.autocrlf', String(autocrlf))
  if (attrs) write('.gitattributes', 'a ' + attrs + '\n')
  write('.gitignore', 'a\nprivate\n')
  write('a', current)
  const head = commit()
  write('private', 'local only')
  const host = await import('../index.js')
  let route, close
  function reload() {
    close?.()
    host.apply({
      workingDirectory: { defaultDirectory: cwd },
      sessions: { get: () => undefined },
      connection: { fetch: { register(r) { route = r } } },
      effect(fn) { close = fn() },
    })
  }
  t.after(() => { close?.(); H.cleanup(cwd) })
  reload()
  const call = async (action, body) => (await route.fetch({ json: async () => ({ action, ...body }) })).json()
  return { cwd, git, write, read, old, head, call, reload, ex: createGitExecutor({ cwd }) }
}

for (const [label, attrs, current, text, crlf] of [
  ['ident', 'ident', 'const id = "$Id$"\n', 'const id = "$Id: CUSTOM-42 $"\n'],
  ['只差 CRLF', 'text eol=lf', 'current\n', 'current\r\n'],
  ['混合行尾', 'text eol=lf', null, 'new\r\nline\n'],
  ['autocrlf', '', null, 'new\r\nline\n', true],
  ['中文 22 字节', 'text eol=lf', null, '修改一\r\n修改二\r\n'],
  ['只有检出会转换', 'ident', null, '$Id$\n'],
]) {
  test('03 历史覆盖、重载和逐字节还原 · ' + label, async t => {
    const { git, write, read, old, call, reload, head } = await fixture(t, attrs, current ?? 'current\n', crlf)
    const bytes = Buffer.from(text)
    write('a', bytes)
    const raw = git('hash-object', '--no-filters', 'a')
    const clean = git('hash-object', '--path=a', 'a')
    if (current) assert.equal(clean, git('rev-parse', 'HEAD:a'))
    if (label === '只有检出会转换') assert.equal(clean, raw)
    else assert.notEqual(clean, raw)
    const staged = git('write-tree')
    const out = await call('restoreFile', { path: 'a', hash: old })
    assert.ok(out.ok && out.recoveryId, JSON.stringify(out.restored))
    assert.deepEqual(read('a'), Buffer.from(crlf ? 'base\r\n' : 'base\n'))
    reload()
    const point = (await call('recoveries')).list.find(r => r.id === out.recoveryId)
    assert.equal(git('rev-parse', point.ref + ':a'), clean)
    assert.equal(git('rev-parse', point.ref + '^{tree}'), point.tree)
    assert.equal(point.indexTree, staged)
    const undo = await call('restoreRecovery', { id: point.id })
    assert.ok(undo.ok, JSON.stringify(undo.applied))
    assert.deepEqual(read('a'), bytes)
    assert.equal(git('write-tree'), staged)
    assert.equal(git('rev-parse', 'HEAD'), head)
    assert.equal(git('rev-parse', point.rawTree + ':a'), raw)
    assert.equal(git('ls-tree', point.rawTree, '--', 'private'), '')
    assert.deepEqual(read('private'), Buffer.from('local only'))
    assert.ok((await call('recoveryDetail', { id: point.id })).detail.files.some(f => f.path === 'a'))
  })
}

test('03 仅原始字节有变化时清单锁必须阻止覆盖、重置和提交，解锁后可重试', async t => {
  const { cwd, git, write, read, old, head, call, ex } = await fixture(t, 'ident', '$Id$\n')
  const bytes = Buffer.from('$Id: CUSTOM-42 $\n')
  write('a', bytes)
  const lock = write('.git/git-save-point-recoveries.json.lock', 'busy')
  const index = read('.git/index')
  for (const action of ['restoreFile', 'resetHard', 'rollbackSave']) {
    const out = action === 'restoreFile'
      ? await call(action, { path: 'a', hash: old })
      : await I.executePlan(ex, I.buildPlan(action, { hash: old }), { confirmed: true })
    assert.equal(out.error, 'recovery-failed')
    assert.match(out.hint || out.restored.plain, /重试/)
    assert.equal(git('rev-parse', 'HEAD'), head)
    assert.deepEqual(read('a'), bytes)
    assert.deepEqual(read('.git/index'), index)
    assert.equal(git('for-each-ref', I.RECOVERY_PREFIX), '')
    assert.equal(fs.existsSync(path.join(cwd, '.git/git-save-point-recoveries.json')), false)
  }
  fs.unlinkSync(lock)
  const retry = await call('restoreFile', { path: 'a', hash: old })
  assert.ok(retry.ok && retry.recoveryId)
  assert.deepEqual(read('a'), Buffer.from('base\n'))
  assert.ok((await call('restoreRecovery', { id: retry.recoveryId })).ok)
  assert.deepEqual(read('a'), bytes)
})

test('03 磁盘等于 HEAD 但检出会展开 ident，历史覆盖前仍能保留未展开版本', async t => {
  const { git, read, old, call, ex } = await fixture(t, 'ident', '$Id$\n')
  const original = read('a')
  assert.equal(git('hash-object', '--no-filters', 'a'), git('rev-parse', 'HEAD:a'))
  assert.equal((await I.makeRecovery(ex)).reason, 'nothing-to-save')
  const out = await call('restoreFile', { path: 'a', hash: old })
  assert.ok(out.ok && out.recoveryId)
  assert.deepEqual(read('a'), Buffer.from('base\n'))
  assert.ok((await call('restoreRecovery', { id: out.recoveryId })).ok)
  assert.deepEqual(read('a'), original)
})

test('03 回读丢失或损坏一个字节时，保护失败且没有写入或残留引用', async t => {
  const { git, ex, write, read, old, head } = await fixture(t, 'ident', '$Id$\n')
  write('a', '$Id: CUSTOM-42 $\n')
  const original = read('a')
  const index = read('.git/index')
  for (const fault of ['truncated', 'corrupted']) {
    let injected = false
    const broken = { ...ex, runSafe(args, opts) {
      if (!args.includes('--batch')) return ex.runSafe(args, opts)
      return ex.runSafe(args, { ...opts, onStdout(data) {
        if (fault === 'truncated') { injected = true; return }
        const i = data.indexOf('CUSTOM-42')
        if (i >= 0) { data[i] ^= 1; injected = true }
        opts.onStdout(data)
      } })
    } }
    const out = await I.executePlan(broken, I.buildPlan('resetHard', { hash: old }), { confirmed: true })
    assert.ok(injected)
    assert.equal(out.error, 'recovery-failed')
    assert.match(out.hint, /恢复对象.*重试/)
    assert.deepEqual(read('a'), original)
    assert.deepEqual(read('.git/index'), index)
    assert.equal(git('rev-parse', 'HEAD'), head)
    assert.equal(git('for-each-ref', I.RECOVERY_PREFIX), '')
    assert.deepEqual(await I.loadRecoveries(ex), [])
  }
})

test('03 保护引用能到达三份内容，缺失或冒用新格式证据时不能降级到旧还原', async t => {
  const { git, ex, write, read, head } = await fixture(t, 'text eol=lf')
  const bytes = Buffer.from('混合\r\n正文\n')
  write('a', 'index\n')
  git('add', 'a')
  write('a', bytes)
  const binary = Buffer.alloc(256 * 1024 + 19, 0xfe)
  write('目录/二进制[0]', binary)
  write('empty', '')
  const saved = await I.makeRecovery(ex)
  assert.ok(saved.ok, saved.reason)
  const r = saved.recovery
  assert.equal(git('rev-parse', r.ref + '^1'), head)
  assert.equal(git('rev-parse', r.ref + '^2^{tree}'), r.indexTree)
  assert.equal(git('rev-parse', r.ref + '^3^{tree}'), r.rawTree)
  assert.equal(git('rev-parse', r.rawTree + ':a'), git('hash-object', '--no-filters', 'a'))
  assert.equal(git('rev-parse', r.tree + ':a'), git('hash-object', '--path=a', 'a'))
  assert.equal(git('rev-parse', r.indexTree + ':a'), git('rev-parse', ':a'))
  write('a', 'replacement')
  write('目录/二进制[0]', 'different')
  write('empty', 'filled')
  git('add', '-A')
  const index = read('.git/index')
  for (const bad of [{ rawTree: r.tree }, { format: undefined, rawTree: undefined }, { indexTree: r.rawTree }, { ref: head }]) {
    const out = await I.applyRecovery(ex, { ...r, ...bad })
    assert.equal(out.ok, false)
    assert.deepEqual(read('.git/index'), index)
    assert.deepEqual(read('a'), Buffer.from('replacement'))
    assert.deepEqual(await I.loadRecoveries(ex), [r])
  }
  const stagedOid = git('rev-parse', r.indexTree + ':a')
  let failedRead = false
  const broken = { ...ex, runSafe(args, opts) {
    if (args.includes('--batch') && opts.input.includes(stagedOid)) {
      failedRead = true
      return { ok: false, error: { plain: 'index blob unreadable' } }
    }
    return ex.runSafe(args, opts)
  } }
  assert.equal((await I.applyRecovery(broken, r)).ok, false)
  assert.ok(failedRead)
  assert.deepEqual(read('.git/index'), index)
  assert.deepEqual(read('a'), Buffer.from('replacement'))
  git('gc', '--prune=now')
  assert.ok((await I.applyRecovery(ex, r)).ok)
  assert.deepEqual(read('a'), bytes)
  assert.deepEqual(read('目录/二进制[0]'), binary)
  assert.equal(read('empty').length, 0)
  assert.equal(git('write-tree'), r.indexTree)
})
