'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const H = require('./helpers.cjs')
process.env.GIT_SAVE_POINT_NO_WATCH = '1'

async function setup(t, sync = false) {
  const root = H.makeRepo()
  t.after(() => H.cleanup(root))
  const git = (...args) => H.gitSync(root, args).trim()
  const write = text => H.writeFile(root, 'f', text)
  git('switch', '-qc', 'local/test')
  write('base')
  git('add', 'f')
  git('commit', '-qm', 'base')
  const head = git('rev-parse', 'HEAD')
  const bare = path.join(root, '.git', 'remote.git')
  if (sync) {
    git('init', '--bare', '-q', bare)
    git('remote', 'add', 'origin', bare)
    git('commit', '--allow-empty', '-qm', 'other')
    git('push', '-qu', 'origin', 'HEAD:refs/heads/other')
    git('reset', '--soft', head)
  }
  let route, tool
  const host = await import('../index.js')
  host.apply({
    workingDirectory: { defaultDirectory: root }, sessions: { get: () => undefined },
    connection: { fetch: { register(spec) { route = spec } } },
    tools: { register(def) { tool = def } },
    effect(fn) { t.after(fn()) },
  })
  const call = (action, body = {}) => route.fetch({ json: async () => ({ action, ...body }) }).then(r => r.json())
  const plan = async (actionKey, input = {}) => (await call('plan', { actionKey, input })).plan
  const run = (p, extra) => call('execute', {
    confirmed: true, actionKey: p.action, input: p.input, previewId: p.previewId, ...extra,
  })
  const stash = name => { write(name); git('stash', 'push', '-qm', name); return git('rev-parse', 'stash') }
  const read = () => fs.readFileSync(path.join(root, 'f'), 'utf8')
  const remote = (name = 'other') => git('--git-dir=' + bare, 'rev-parse', 'refs/heads/' + name)
  return { root, git, head, plan, run, call, stash, read, remote, tool, write }
}

test('10 sync 以实际上游为默认目标，强推单独确认，显式租约只更新所选引用', async t => {
  const { plan, run, head, remote, git } = await setup(t, true)
  const before = remote()
  const p = await plan('sync', { force: true })
  assert.equal(p.danger.level, 'high')
  assert.match(p.confirm, /覆盖/)
  assert.doesNotMatch(p.confirm, /先拉取/)
  assert.equal(p.steps.length, 1)
  assert.ok(p.steps[0].args.includes('--force-with-lease=refs/heads/other:' + before))
  assert.ok(p.previewId)
  assert.equal((await run(p, { confirmed: false })).needConfirm, true)
  assert.equal((await run(p, { previewId: undefined })).ok, false)
  assert.equal(remote(), before)
  const out = await run(p)
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.deepEqual(out.logs.map(l => l.cmd), p.scripts)
  assert.equal(remote(), head)
  assert.equal(git('rev-parse', 'HEAD'), head)
})

test('10 push 拒绝改目标、改本地分支、远端更新（即使已 fetch），不自动续租', async t => {
  const { plan, run, remote, git } = await setup(t, true)
  git('push', '-q', 'origin', 'refs/remotes/origin/other:refs/heads/spare')
  const before = remote()
  const p = await plan('push', { force: true, branchName: 'other' })
  assert.equal((await run(p, { input: { force: true, branchName: 'spare' } })).ok, false)
  git('switch', '-qc', 'different')
  assert.equal((await run(p)).ok, false)
  git('switch', '-q', 'local/test')
  git('switch', '-qc', 'advance', 'origin/other')
  git('commit', '--allow-empty', '-qm', 'new remote')
  git('push', '-q', 'origin', 'HEAD:refs/heads/other')
  git('switch', '-q', 'local/test')
  git('fetch', '-q', 'origin')
  const next = remote()
  assert.notEqual(before, next)
  const out = await run(p)
  assert.equal(out.ok, false)
  assert.equal(out.error, 'stale-plan')
  assert.equal(remote(), next)
  assert.equal(remote('spare'), before)
})

test('10 普通同步显式拉取与上传指定的远程分支，预览与执行一致', async t => {
  const { plan, run, remote, git, head } = await setup(t, true)
  git('push', '-q', 'origin', 'refs/remotes/origin/other:refs/heads/feature/one')
  const p = await plan('sync', { force: false, branchName: 'feature/one' })
  assert.match(p.scripts[0], /pull --rebase .*feature\/one/)
  assert.doesNotMatch(p.scripts.join(' '), /force/)
  assert.notEqual(remote(), head)
  const out = await run(p)
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.deepEqual(out.logs.map(l => l.cmd), p.scripts)
  assert.equal(git('rev-parse', 'HEAD'), remote('feature/one'))
})

test('12/37 OLD 预览后插入 NEW，拒绝旧编号的查看、放回、保留放回、删除和提议', async t => {
  const { git, call, plan, run, stash, read, tool } = await setup(t)
  const old = stash('OLD')
  const item = (await call('stashList')).stashes.items[0]
  const input = { ref: item.ref, oid: old, subject: item.subject }
  const plans = await Promise.all(['stashDrop', 'stashPop', 'stashApply'].map(key => plan(key, input)))
  const proposal = await tool.execute({ action: 'propose_action', actionKey: 'stashDrop', input }, {})
  const recent = stash('NEW')
  const detail = await call('stashDetail', input)
  assert.equal(detail.ok, false)
  assert.equal(detail.detail.error, 'stale-stash')
  assert.equal((await call('stashDetail', { ref: 'stash@{2}' })).ok, false)
  assert.equal((await plan('stashDrop', input)).ok, false)
  for (const p of plans) assert.equal((await run(p)).ok, false)
  assert.equal((await call('applyActionProposal', { id: proposal.proposalId, confirmed: true })).ok, false)
  assert.equal((await call('execute', { actionKey: 'stashDrop', input: { ref: item.ref }, confirmed: true })).ok, false)
  assert.equal(read(), 'base')
  assert.equal(git('stash', 'list', '--format=%H'), recent + '\n' + old)
  assert.equal(item.oid, old)
  assert.match(plans[0].confirm, /OLD/)
  assert.match(plans[0].confirm, new RegExp(old.slice(0, 8)))
})

test('12 删除必须明确确认，重新选定 OLD 后只删除该对象，放回 NEW 内容正确', async t => {
  const { git, plan, run, call, stash, read, tool } = await setup(t)
  const old = stash('OLD')
  const recent = stash('NEW')
  const p = await plan('stashDrop', { ref: 'stash@{1}', oid: old })
  const out = await run(p, { confirmed: false })
  assert.equal(out.ok, false)
  assert.equal(out.needConfirm, true)
  const proposal = await tool.execute({ action: 'propose_action', actionKey: p.action, input: p.input }, {})
  assert.equal((await call('applyActionProposal', { id: proposal.proposalId, confirmed: false })).ok, false)
  assert.equal(git('stash', 'list', '--format=%H'), recent + '\n' + old)
  assert.equal((await run(p)).ok, true)
  assert.equal(git('stash', 'list', '--format=%H'), recent)
  assert.equal((await run(await plan('stashPop', { ref: 'stash@{0}', oid: recent }))).ok, true)
  assert.equal(read(), 'NEW')
  assert.equal(git('stash', 'list'), '')
})

test('12 放回成功后到删除之间插入新条目，停止删除；即使同一对象复用也验证说明', async t => {
  const { root, git, stash, read, call } = await setup(t)
  const { createGitExecutor } = require('../lib/git-exec.cjs')
  const intent = require('../lib/intent.cjs')
  const ex = createGitExecutor({ cwd: root })
  const old = stash('OLD')
  const another = stash('NEW')
  const p = await intent.buildActionPlan(ex, 'stashPop', { ref: 'stash@{1}', oid: old })
  const out = await intent.executePlan(ex, p, { confirmed: true, onStep() {
    git('stash', 'store', '-m', 'same object new label', old)
  } })
  assert.equal(out.code, 'stale-stash')
  assert.equal(out.executed, 1)
  assert.equal(read(), 'OLD')
  assert.equal(git('stash', 'list', '--format=%H'), [old, another, old].join('\n'))
  assert.equal((await call('stashDetail', { ...p.input, ref: 'stash@{0}' })).ok, false)
})

test('12 两次并发删除同一编号只执行一次，原下一条完整保留', async t => {
  const { root, git, stash } = await setup(t)
  const { createGitExecutor } = require('../lib/git-exec.cjs')
  const intent = require('../lib/intent.cjs')
  const ex = createGitExecutor({ cwd: root })
  const keep = stash('KEEP')
  const oid = stash('DROP')
  const p = await intent.buildActionPlan(ex, 'stashDrop', { ref: 'stash@{0}', oid })
  const results = await Promise.all([1, 2].map(() => intent.executePlan(ex, p, { confirmed: true })))
  assert.equal(results.filter(r => r.ok).length, 1)
  assert.equal(git('stash', 'list', '--format=%H'), keep)
})
