'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')
const { RECOVERIES_LIMIT, RECOVERY_PREFIX } = require('../lib/intent.cjs')

async function fixture(t) {
  const { apply } = await import('../index.js')
  const root = H.makeRepo()
  const git = (...args) => H.gitSync(root, args)
  const write = (name, text) => H.writeFile(root, name, text)
  const read = name => fs.readFileSync(path.join(root, name), 'utf8')
  const refs = () => git('for-each-ref', '--format=%(refname)', RECOVERY_PREFIX).split(/\r?\n/).filter(Boolean)
  let route, tool, close
  function reload() {
    close?.()
    apply({
      workingDirectory: { defaultDirectory: root },
      sessions: { get: () => undefined },
      tools: { register(def) { tool = def } },
      connection: { fetch: { register(def) { route = def } } },
      effect(fn) { close = fn() },
    })
  }
  t.after(() => { close?.(); H.cleanup(root) })
  write('a.txt', 'base\n')
  git('add', 'a.txt')
  git('commit', '-qm', 'base')
  reload()
  const call = async (action, params) => (await route.fetch({ json: async () => ({ action, ...params }) })).json()
  const agent = () => tool.execute({ action: 'checkpoint', label: 'AI' }, {})
  return { git, write, read, refs, call, agent, reload }
}

test('28 空保险箱并发拍点，重载前后逐一核对请求、清单和可解析引用', async t => {
  const { git, write, refs, call, reload } = await fixture(t)
  write('a.txt', 'changed\n')
  assert.deepEqual((await call('recoveries')).list, [])
  assert.deepEqual(refs(), [])
  const labels = Array.from({ length: 8 }, (_, i) => 'p' + i)
  const replies = await Promise.all(labels.map(label => call('checkpoint', { label })))
  const points = replies.map((reply, i) => {
    assert.equal(reply.ok, true, reply.reason)
    assert.equal(reply.recovery.label, labels[i])
    return reply.recovery
  })
  assert.equal(new Set(points.map(p => p.id)).size, labels.length)
  const { list } = await call('recoveries')
  assert.equal(list.length, points.length)
  assert.deepEqual(refs().sort(), points.map(p => RECOVERY_PREFIX + p.id).sort())
  for (const point of points) {
    assert.deepEqual(list.find(item => item.id === point.id), point)
    assert.equal(point.ref, RECOVERY_PREFIX + point.id)
    assert.equal(git('rev-parse', '--verify', point.ref + '^{commit}').trim(), point.commit)
    assert.equal(git('show', point.ref + ':a.txt'), 'changed\n')
  }
  reload()
  assert.deepEqual((await call('recoveries')).list, list)
})

test('28 丢弃前的自动保护只入列一次', async t => {
  const { write, refs, call } = await fixture(t)
  write('draft', 'working\n')
  const out = await call('execute', { actionKey: 'discard', input: { paths: ['draft'] }, confirmed: true })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.ok(out.result.recoveryId)
  assert.deepEqual(refs(), [RECOVERY_PREFIX + out.result.recoveryId])
  assert.deepEqual((await call('recoveries')).list.map(p => p.id), [out.result.recoveryId])
})

test('28 读取旧清单按 ID 去重，写入时重复项不挤占历史容量，旧点仍可还原', async t => {
  const { git, write, read, call, reload } = await fixture(t)
  const commit = git('rev-parse', 'HEAD').trim()
  const history = Array.from({ length: RECOVERIES_LIMIT }, (_, i) => {
    const id = 'old' + i
    const ref = 'refs/git-guard/recoveries/' + id
    git('update-ref', ref, commit)
    return { id, ref, commit, createdAt: i, kind: 'tree', label: '历史 ' + i }
  })
  const oldFile = '.git/git-guard-recoveries.json'
  const raw = JSON.stringify([...history, history.at(-1)])
  write(oldFile, raw)
  assert.deepEqual((await call('recoveries')).list, history)
  write('a.txt', 'next\n')
  const saved = await call('checkpoint')
  assert.equal(saved.ok, true, saved.reason)
  assert.equal(read(oldFile), raw)
  const expected = [...history.slice(1), saved.recovery]
  assert.deepEqual(JSON.parse(read('.git/git-save-point-recoveries.json')), expected)
  reload()
  assert.deepEqual((await call('recoveries')).list, expected)
  const id = history.at(-1).id
  assert.equal((await call('recoveryDetail', { id })).ok, true)
  assert.equal((await call('restoreRecovery', { id })).ok, true)
  assert.equal(read('a.txt'), 'base\n')
})

test('28 损坏的清单不能伪装成空保险箱或覆盖原记录', async t => {
  const { write, read, refs, call } = await fixture(t)
  const file = '.git/git-save-point-recoveries.json'
  write(file, '{broken')
  write('a.txt', 'draft')
  const result = await call('recoveries')
  assert.equal(result.ok, false)
  assert.match(result.reason || result.error?.message, /清单/)
  assert.equal((await call('checkpoint')).ok, false)
  assert.equal(read(file), '{broken')
  assert.deepEqual(refs(), [])
})

test('28 清单被锁时 HTTP 与 Agent 拍点均报告失败，不留新引用或覆盖原清单', async t => {
  const { write, read, refs, call, agent } = await fixture(t)
  write('a.txt', 'draft\n')
  const first = await call('checkpoint')
  assert.equal(first.ok, true, first.reason)
  const file = '.git/git-save-point-recoveries.json'
  const before = read(file)
  write(file + '.lock', 'other writer')
  const manual = await call('checkpoint')
  const ai = await agent()
  assert.equal(read(file), before)
  assert.equal(read(file + '.lock'), 'other writer')
  assert.deepEqual(refs(), [first.recovery.ref])
  assert.equal(manual.ok, false)
  assert.ok(manual.reason)
  assert.ok(!manual.recovery)
  assert.equal(ai.ok, false)
  assert.ok(ai.reason)
  assert.ok(!ai.checkpoint)
})
