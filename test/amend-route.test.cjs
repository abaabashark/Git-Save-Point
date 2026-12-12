'use strict'
// 并入刚才这次存档：宿主 HTTP 路由 amendPreview / amendLastSave 的集成测试。
// 所有场景都用临时 Git 仓库跑真 git；宿主接口通过 index.js 注册的 HTTP 路由调用。
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const H = require('./helpers.cjs')

const ENTRY = path.join(__dirname, '..', 'index.js')
const loadMod = () => import(pathToFileURL(ENTRY).href)

function mount(cwd) {
  const routes = []
  const ctx = {
    sessions: { get: () => undefined },
    workingDirectory: { defaultDirectory: cwd },
    connection: { fetch: { register(spec) { routes.push(spec); return () => {} } } },
    effect(fn) { return fn() },
  }
  return { ctx, routes }
}

async function mountRepo(root) {
  const mod = await loadMod()
  const { ctx, routes } = mount(root)
  mod.apply(ctx, {})
  const call = body => routes[0].fetch({ json: async () => body }).then(r => r.json())
  return { mod, routes, call }
}

function head(repo) {
  return H.gitSync(repo, ['rev-parse', 'HEAD']).trim()
}

function commitAll(repo, message) {
  H.gitSync(repo, ['add', '-A'])
  H.gitSync(repo, ['commit', '-q', '-m', message])
  return head(repo)
}

function recoveryRefs(repo) {
  return H.gitSync(repo, ['for-each-ref', '--format=%(refname)', 'refs/git-save-point/recoveries'])
    .split(/\r?\n/)
    .filter(Boolean)
}

async function snapshotOf(call) {
  const out = await call({ action: 'snapshot' })
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.snapshot.repo, true, JSON.stringify(out.snapshot))
  return out.snapshot
}

function requestOf(snap, overrides = {}) {
  return {
    repo: snap.root,
    branch: snap.branch,
    head: snap.head.hash,
    ...overrides,
  }
}

test('amendPreview 路由返回 scope 与文件清单', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  H.writeFile(repo, 'a.txt', 'v2\n')
  H.gitSync(repo, ['add', 'a.txt'])
  const { call } = await mountRepo(repo)
  const snap = await snapshotOf(call)
  const before = head(repo)

  const out = await call({ action: 'amendPreview', ...requestOf(snap) })

  assert.equal(out.ok, true, JSON.stringify(out))
  assert.equal(out.scope, 'staged')
  assert.equal(out.stagedFiles.length, 1)
  assert.equal(out.stagedFiles[0], 'a.txt')
  assert.equal(out.changedFiles.length, 0)
  // 预演是只读的：绝不能在用户确认前改写 HEAD。
  assert.equal(head(repo), before)
})

test('amendPreview 路由转发 message：干净工作区可预演纯改说明', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  const { call } = await mountRepo(repo)
  const snap = await snapshotOf(call)

  // 干净工作区 + 新说明：scope 必须从 nothing 变成 message，面板才能显示确认卡。
  const withMessage = await call({
    action: 'amendPreview',
    ...requestOf(snap),
    message: '改过的说明\n',
  })
  assert.equal(withMessage.ok, true, JSON.stringify(withMessage))
  assert.equal(withMessage.scope, 'message')
  assert.equal(withMessage.messageChanged, true)
  assert.equal(withMessage.message, '初始存档')

  // 干净工作区 + 不传 message：没有可并入的改动，不能进入并入。
  const noMessage = await call({ action: 'amendPreview', ...requestOf(snap) })
  assert.equal(noMessage.ok, true, JSON.stringify(noMessage))
  assert.equal(noMessage.scope, 'nothing')
  assert.equal(noMessage.messageChanged, false)
})

test('并入前自动拍恢复点，且纯改说明不拍', async (t) => {
  const repo = H.makeRepo()
  t.after(() => H.cleanup(repo))
  H.writeFile(repo, 'a.txt', 'v1\n')
  commitAll(repo, '初始存档')
  H.writeFile(repo, 'staged.txt', '待并入的内容\n')
  H.gitSync(repo, ['add', 'staged.txt'])
  const { call } = await mountRepo(repo)
  const snap = await snapshotOf(call)
  const before = head(repo)
  const refsBefore = recoveryRefs(repo)

  const preview = await call({ action: 'amendPreview', ...requestOf(snap) })
  const amended = await call({ action: 'amendLastSave', ...requestOf(snap), token: preview.token })

  assert.equal(amended.ok, true, JSON.stringify(amended))
  assert.equal(amended.amended.scope, 'staged')
  assert.notEqual(amended.amended.newHash, before)
  assert.ok(amended.recoveryId, '有文件改动时必须返回 recoveryId')
  const refsAfter = recoveryRefs(repo)
  assert.equal(refsAfter.length, refsBefore.length + 1, '有文件改动时必须新增一个恢复点 ref')
  // 恢复点能取回并入前的文件内容。
  const ref = 'refs/git-save-point/recoveries/' + amended.recoveryId
  assert.ok(refsAfter.includes(ref), JSON.stringify(refsAfter))
  assert.equal(H.gitSync(repo, ['show', ref + ':staged.txt']), '待并入的内容\n')

  // 纯改说明：工作区本来就干净，不再新增恢复点。
  const cleanSnap = await snapshotOf(call)
  const messagePreview = await call({ action: 'amendPreview', ...requestOf(cleanSnap), message: '改过的说明\n' })
  const messageOut = await call({
    action: 'amendLastSave',
    token: messagePreview.token,
    ...requestOf(cleanSnap),
    message: '改过的说明\n',
  })
  assert.equal(messageOut.ok, true, JSON.stringify(messageOut))
  assert.equal(messageOut.amended.scope, 'message')
  assert.ok(messageOut.recoveryId == null, '纯改说明不应创建恢复点')
  assert.equal(recoveryRefs(repo).length, refsAfter.length, '纯改说明不应新增恢复点 ref')
  assert.equal(H.gitSync(repo, ['log', '-1', '--format=%s']).trim(), '改过的说明')
})
