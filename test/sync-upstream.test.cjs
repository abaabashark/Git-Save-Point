'use strict'
// 首次同步 / 未关联 upstream 的计划与探测：纯逻辑，不需要真实仓库。
const test = require('node:test')
const assert = require('node:assert/strict')
const I = require('../lib/intent.cjs')

const origin = [{ name: 'origin', url: 'https://example.com/x.git' }]

function snap(extra = {}) {
  return {
    branch: 'feature', detached: false, aheadBehind: null, remotes: origin,
    summary: {}, ...extra,
  }
}

function unconfigured(extra = {}) {
  return { checked: true, configured: false, remote: 'origin', branch: 'feature', remoteHasBranch: false, ...extra }
}

test('首个同步：云端无同名分支时直接 push --set-upstream（不再盲目 pull）', () => {
  const plan = I.buildPlan('sync', {}, snap({ upstream: unconfigured() }))
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.steps.map(s => s.args), [['push', '--set-upstream', 'origin', 'feature']])
  assert.deepEqual(plan.scripts, ['git push --set-upstream origin feature'])
  assert.equal(plan.firstPublish, 'feature')
  assert.ok(/首次发布/.test(plan.confirm), plan.confirm)
})

test('首个同步：云端已有同名分支时先 pull 再 push -u', () => {
  const plan = I.buildPlan('sync', {}, snap({ upstream: unconfigured({ remoteHasBranch: true }) }))
  assert.deepEqual(plan.steps.map(s => s.args), [
    ['pull', '--rebase', 'origin', 'feature'],
    ['push', '--set-upstream', 'origin', 'feature'],
  ])
  assert.equal(plan.firstPublish, 'feature')
})

test('首个同步：云端探测失败（null）也按首次发布 push -u，避免 pull 不存在的分支', () => {
  const plan = I.buildPlan('sync', {}, snap({ upstream: unconfigured({ remoteHasBranch: null }) }))
  assert.deepEqual(plan.steps.map(s => s.args), [['push', '--set-upstream', 'origin', 'feature']])
})

test('完全没有 remote：返回 need-remote，引导先填远程地址', () => {
  const plan = I.buildPlan('sync', {}, snap({
    remotes: [], upstream: unconfigured({ remoteHasBranch: null }),
  }))
  assert.equal(plan.ok, false)
  assert.equal(plan.error, 'need-remote')
  assert.deepEqual(plan.missing, ['url'])
})

test('probeUpstream：已关联 / 云端有分支 / 云端无分支 / 没有 origin', async () => {
  const makeEx = ({ configured = false, lsOut = '' } = {}) => {
    const calls = []
    return {
      calls,
      async runSafe(args) {
        calls.push(args.join(' '))
        if (args[0] === 'for-each-ref') return { ok: true, stdout: configured ? 'origin\0refs/heads/feature\n' : '\0\n' }
        if (args[0] === 'ls-remote') return { ok: true, stdout: lsOut, stderr: '' }
        return { ok: false, error: {} }
      },
    }
  }

  let ex = makeEx({ configured: true })
  let info = await I.probeUpstream(ex, snap())
  assert.equal(info.configured, true)
  assert.equal(ex.calls.length, 1, '已关联时不应再探测远程分支')

  ex = makeEx({ lsOut: 'abc123\trefs/heads/feature\n' })
  info = await I.probeUpstream(ex, snap())
  assert.equal(info.configured, false)
  assert.equal(info.remoteHasBranch, true)
  assert.ok(ex.calls.some(c => c.startsWith('ls-remote --heads origin refs/heads/feature')))

  ex = makeEx({ lsOut: '' })
  info = await I.probeUpstream(ex, snap())
  assert.equal(info.remoteHasBranch, false)

  ex = makeEx()
  info = await I.probeUpstream(ex, snap({ remotes: [] }))
  assert.equal(info.checked, true)
  assert.equal(info.configured, false)
  assert.equal(info.remoteHasBranch, null)
  assert.equal(ex.calls.length, 1, '没有 origin 时不应探测远程分支')
})

test('buildActionPlan 为同步探测 upstream，分支操作只校验名称', async () => {
  const ex = {
    calls: [],
    async runSafe(args) {
      this.calls.push(args.join(' '))
      if (args[0] === 'for-each-ref') return { ok: true, stdout: '\0\n' }
      if (args[0] === 'check-ref-format') return { ok: true, stdout: 'exp\n' }
      return { ok: true, stdout: '', stderr: '' }
    },
  }
  const plan = await I.buildActionPlan(ex, 'sync', {}, snap())
  assert.deepEqual(plan.scripts, ['git push --set-upstream origin feature'])
  assert.equal(ex.calls.length, 2)

  const branch = await I.buildActionPlan(ex, 'branch', { branchName: 'exp' }, snap())
  assert.deepEqual(branch.scripts, ['git checkout -b exp'])
  assert.deepEqual(ex.calls.slice(2), ['check-ref-format --branch exp'], '分支操作只校验名称，不探测上游')
})

test('10 强推无法核实远端时不生成命令，新分支租约只能创建，不能盲目覆盖', async () => {
  const head = 'a'.repeat(40)
  const state = snap({ head: { hash: head } })
  let listing = { ok: false }
  const ex = {
    async runSafe(args) {
      if (args[0] === 'for-each-ref') return { ok: true, stdout: '\0\n' }
      if (args[0] === 'remote') return { ok: true, stdout: '/test/push.git\n' }
      assert.deepEqual(args, ['ls-remote', '--heads', '/test/push.git', 'refs/heads/feature'])
      return listing
    },
  }
  const preview = () => I.buildActionPlan(ex, 'sync', { force: true }, state)
  assert.equal((await preview()).ok, false)
  listing = { ok: true, stdout: 'broken\trefs/heads/feature\n' }
  assert.equal((await preview()).ok, false)
  listing = { ok: true, stdout: '' }
  const p = await preview()
  assert.equal(p.ok, true)
  assert.equal(p.target.expectedOid, '')
  assert.ok(p.steps[0].args.includes('--force-with-lease=refs/heads/feature:'))
  assert.ok(!p.steps[0].args.includes('--force'))
  listing.stdout = 'b'.repeat(40) + '\trefs/heads/feature\n'
  assert.notEqual((await preview()).previewId, p.previewId)
})
