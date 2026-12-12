'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { buildTree, parseStatusZ } = require('../lib/git-model.cjs')
const { createRepository } = require('../lib/repository.cjs')
const { createGitSavePointService } = require('../lib/service.cjs')
const client = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8')
const flush = () => new Promise(resolve => setImmediate(resolve))

// Keep the panel's effects and cleanups across renders. Control the clock and
// the order of HTTP replies independently, including the 8 s fallback poll.
function harness(lang = 'zh') {
  let def, cursor, poll
  const slots = [], effects = [], calls = []
  function memo(fn, deps) {
    const i = cursor++
    const old = slots[i]
    if (!old || !deps || deps.some((v, k) => !Object.is(old.deps[k], v))) {
      slots[i] = { deps, value: fn(old?.value) }
    }
    return slots[i].value
  }
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useMemo: (fn, deps) => memo(() => fn(), deps),
    useCallback: (fn, deps) => memo(() => fn, deps),
    useEffect: (fn, deps) => memo(old => {
      const effect = {}
      effects.push(() => { old?.cleanup?.(); effect.cleanup = fn() })
      return effect
    }, deps),
    useRef(current) { return slots[cursor++] ||= { current } },
    useState(init) {
      const i = cursor++
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init
      return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }]
    },
  }
  function fetch(_, init) {
    const body = JSON.parse(init.body)
    return new Promise((resolve, reject) => {
      calls.push({ ...body, reject, reply: value => resolve({ ok: true, json: async () => value }) })
    })
  }
  const req = () => React
  new Function('window', 'require', 'document', 'fetch', 'setInterval', client)(
    { __ModuleLoader__: { load(d) { def = d } } }, req, { body: {} }, fetch, fn => { poll = fn; return 1 })
  const T = def.factory(req).__test
  const t = k => T.DICTS[lang][k] ?? k
  const st = T.storeFor('qa')
  const render = () => {
    cursor = 0
    const tree = T.GitSavePointPanel({ gspSessionId: 'qa', t })
    for (const run of effects.splice(0)) run()
    return tree
  }
  function find(node, match) {
    if (!node || typeof node !== 'object') return
    if (match(node)) return node
    for (const child of Array.isArray(node) ? node : node.children) {
      const found = find(child, match)
      if (found) return found
    }
  }
  const props = type => find(render(), n => n.type === type)?.props
  const snap = (root = '/a') => {
    const { entries } = parseStatusZ('MM code.js\0?? dir/\0')
    return { repo: true, root, timestamp: 1, entries, summary: { changed: 2 }, tree: buildTree(entries, []) }
  }
  const apply = root => T.applySnapshot('qa', snap(root), 1)
  return {
    st, T, t, render, snap, apply, poll: () => poll(),
    apiCalls: action => calls.filter(c => c.action === action),
    tree: () => props(T.FilesPanel).treeCtx, diff: () => props(T.DiffView),
    alert: () => find(render(), n => n.props?.role === 'alert'),
    retry: () => find(render(), n => n.type === 'button' && n.children.includes(t('common.retry')))?.props,
  }
}

test('31 同版本同统计的外部改写仍更新 Diff，切模式后忽略迟到响应', async () => {
  const h = harness()
  h.apply()
  h.tree().onOpenFile({ path: 'code.js' })
  h.render()
  const requests = () => h.apiCalls('fileDiff')
  const reply = (i, text) => requests()[i].reply({ ok: true, diff: { text } })
  reply(0, 'changed-1')
  await flush()
  assert.equal(h.diff().diff.text, 'changed-1')
  h.apply()
  h.render()
  assert.equal(requests().length, 2)
  reply(1, 'changed-2')
  await flush()
  assert.equal(h.diff().diff.text, 'changed-2')
  h.diff().onDiffMode('staged')
  assert.ok(!h.diff().diff, '切模式的第一帧不能把工作区内容标为已暂存')
  h.diff().onDiffMode('worktree')
  h.render()
  reply(3, 'current')
  await flush()
  reply(2, 'old index')
  await flush()
  assert.equal(h.diff().diff.text, 'current')
})

test('31 展开目录随快照刷新，旧响应不能写入同路径的新仓库', async () => {
  const h = harness()
  h.apply()
  const dir = { path: 'dir', collapsed: true }
  const requests = () => h.apiCalls('expandDir')
  const reply = (i, name) => requests()[i].reply({ ok: true, result: { files: [{ path: 'dir/' + name }] } })
  const child = () => h.tree().lazy.get('dir')?.children?.[0]?.name
  h.tree().onToggleDir(dir)
  h.render()
  reply(0, 'first.js')
  await flush()
  assert.equal(child(), 'first.js')
  h.apply()
  h.render()
  assert.equal(requests().length, 2)
  reply(1, 'second.js')
  await flush()
  assert.equal(child(), 'second.js')
  assert.ok(h.tree().expanded.has('dir'))
  h.apply()
  h.render()
  h.apply('/b')
  h.render()
  h.tree().onToggleDir(dir)
  h.render()
  reply(3, 'b.js')
  await flush()
  reply(2, 'late-a.js')
  await flush()
  assert.equal(child(), 'b.js')
  h.tree().onToggleDir(dir)
  h.apply('/b')
  h.render()
  assert.equal(requests().length, 4, '折叠时不预取')
  h.tree().onToggleDir(dir)
  h.render()
  assert.equal(requests().length, 5)
})

test('31 切仓库后立即发起新快照，先前请求结束时不能清空新请求或写入旧错误', async () => {
  const h = harness()
  h.apply()
  const old = h.T.refreshSnapshot('qa')
  h.apply('/b')
  const fresh = h.T.refreshSnapshot('qa', 'manual')
  const calls = h.apiCalls('snapshot')
  assert.equal(calls.length, 2)
  calls[0].reject(Error('old failure'))
  await old
  assert.equal(h.st.inflight, fresh)
  assert.ok(!h.alert())
  calls[1].reply({ ok: true, snapshot: h.snap('/b'), version: 5 })
  await fresh
  assert.equal(h.st.version, 5)
})

test('31 请求中又收到文件事件，不能吞掉第二次刷新', async () => {
  const h = harness()
  h.apply()
  const first = h.T.refreshSnapshot('qa')
  const next = h.T.refreshSnapshot('qa', 'push')
  h.apiCalls('snapshot')[0].reply({ ok: true, snapshot: h.snap(), version: 1 })
  await first
  await flush()
  const calls = h.apiCalls('snapshot')
  assert.equal(calls.length, 2)
  calls[1].reply({ ok: true, snapshot: h.snap(), version: 2 })
  await next
  assert.equal(h.st.version, 2)
})

for (const lang of ['zh', 'en']) test('34 首次失败、手动重试、保留过期数据和后台自愈 ' + lang, async () => {
  const h = harness(lang)
  h.render()
  const calls = () => h.apiCalls('snapshot')
  calls()[0].reply({ ok: false, error: { message: 'Error loading repository' } })
  await h.st.inflight
  assert.match(JSON.stringify(h.alert()) || '', /Error loading repository/)
  assert.ok(h.retry())
  const retry = h.retry().onClick()
  await flush()
  calls()[1].reject(Error('offline'))
  await retry
  assert.match(JSON.stringify(h.alert()), /offline/)
  h.poll()
  calls()[2].reply({ ok: true, snapshot: h.snap() })
  await h.st.inflight
  assert.ok(!h.alert())
  const prior = h.st.snap
  for (const invalid of [{ ok: true, snapshot: { repo: false, error: true, plain: 'status failed' } }, { ok: true }]) {
    h.poll()
    calls().at(-1).reply(invalid)
    await h.st.inflight
    assert.equal(h.st.snap, prior)
    assert.match(JSON.stringify(h.alert()) || '', lang === 'zh' ? /过期/ : /out of date/i)
  }
  h.poll()
  calls().at(-1).reply({ ok: true, snapshot: h.snap() })
  await h.st.inflight
  assert.ok(!h.alert())
})

test('34 Git 启动或状态查询失败不得变成普通目录或干净仓库', async () => {
  for (const failing of ['rev-parse', 'status', 'ls-files', 'diff']) {
    const executor = { runSafe: async args => args[0] === failing
      ? { ok: false, error: { kind: 'spawn-failed', plain: failing + ' failed' } }
      : { ok: true, stdout: args.includes('--is-inside-work-tree') ? 'true\n' : '' } }
    const repository = createRepository({ executor })
    const snap = await createGitSavePointService({ executor, repository }).snapshot()
    assert.ok(snap.error, failing)
    assert.match(snap.plain, new RegExp(failing + ' failed'))
  }
})

test('31/34 切换到读取失败的仓库时不能留下旧仓库的操作入口，迟到的选择无效', async () => {
  const h = harness()
  h.apply()
  h.render()
  const call = h.T.makeApi('qa')
  const b = call('selectRepo', { dir: '/b' })
  const c = call('selectRepo', { dir: '/c' })
  await flush()
  const [first, second] = h.apiCalls('selectRepo')
  second.reply({ ok: true, cwd: '/c', snapshot: { repo: false, error: true, plain: 'broken index' } })
  const out = await c
  if (out.ok) h.T.applySnapshot('qa', out.snapshot, 0)
  first.reply({ ok: true, cwd: '/b', snapshot: h.snap('/b') })
  assert.ok(!(await b).ok)
  assert.equal(h.st.snap, null)
  assert.match(JSON.stringify(h.alert()) || '', /broken index/)
})

test('34 损坏的索引要保留 Git 原因，英文界面可直接定位文件', async () => {
  const raw = 'fatal: .git/index: index file smaller than expected'
  const repository = { read: async () => { throw Object.assign(Error(raw), {
    kind: 'unknown', plain: '未识别的错误', raw,
  }) } }
  const snapshot = await createGitSavePointService({ repository }).snapshot()
  assert.ok(snapshot.error)
  assert.match(snapshot.plain, /index file smaller/)
})

test('34 快照请求无响应时结束等待，迟到成功不覆盖重试结果', async ctx => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  const h = harness('en')
  h.render()
  ctx.mock.timers.tick(30000)
  await flush()
  assert.match(JSON.stringify(h.alert()) || '', /too long/i)
  h.poll()
  const [first, next] = h.apiCalls('snapshot')
  next.reply({ ok: true, snapshot: h.snap('/latest') })
  await h.st.inflight
  first.reply({ ok: true, snapshot: h.snap('/late') })
  await flush()
  assert.equal(h.st.snap.root, '/latest')
})

test('38 读档确认提示与命令预览跟随界面语言，保留操作范围与目标版本', () => {
  const I = require('../lib/intent.cjs')
  for (const lang of ['zh', 'en']) for (const gitMode of [false, true]) {
    const h = harness(lang)
    const plan = I.buildPlan('rollback', { hash: 'abcd1234' })
    const flow = { actionKey: 'rollback', plan, danger: plan.danger, tutor: I.GIT_TUTOR.rollback }
    const card = h.T.ActionCard({ t: h.t, gitMode, flow })
    const body = JSON.stringify(card)
    assert.match(body, /abcd123/)
    assert.match(body, lang === 'en' ? /recovery point/i : /恢复点/)
    assert.match(body, lang === 'en' ? /ignored/i : /忽略/)
    if (lang === 'en') assert.doesNotMatch(body, /[\u4e00-\u9fff]/)
    if (gitMode) assert.match(body, /git read-tree abcd1234/)
  }
})
