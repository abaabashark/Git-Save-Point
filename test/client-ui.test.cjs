// 客户端面板的"纯逻辑"测试：不需要 React 运行时，直接跑 client.js 导出的
// __test 工具（字典、双模式回退、新文件视图、冲突行、树统计、店铺隔离）。
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const clientPath = join(__dirname, '..', 'client.js')
const clientSrc = readFileSync(clientPath, 'utf8')

function loadClient() {
  let loaded = null
  const window = { __ModuleLoader__: { load(def) { loaded = def } } }
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (v) => ({ current: v }),
  }
  const requireFn = (name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  }
  new Function('window', 'require', 'document', clientSrc)(window, requireFn, { body: {} })
  return loaded.factory(requireFn)
}

const mod = loadClient()
const T = mod.__test
const tr = dict => key => (dict[key] === undefined ? key : dict[key])

test('侧栏与输入框共享主题色阶、等宽数字和低对比发丝线', () => {
  const sheet = T.GSPStyles().children.join('')
  const tokens = sheet.match(/:is\(\.gsp-root,\.gsp-banner\)\{([^}]*)\}/)[1]
  assert.match(tokens, /--gsp-bg:var\(--dsw-alias-bg-base/)
  for (const layer of ['surface', 'elevated']) {
    assert.match(tokens, new RegExp('--gsp-' + layer + ':color-mix\\(in srgb,'))
  }
  assert.match(tokens, /--gsp-border:color-mix\(in srgb, var\(--gsp-text\) (?:[6-9]|10)%, transparent\)/)
  assert.match(tokens, /font-variant-numeric:tabular-nums/)
  assert.doesNotMatch(sheet, /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i)
})

test('界面图标使用 16×16 线稿并向辅助技术隐藏装饰图形', () => {
  const paths = new Set()
  for (const name of ['file', 'history', 'branch', 'sync', 'stash', 'recovery', 'settings', 'undo',
    'sparkles', 'chevron', 'search', 'refresh', 'plus', 'minus', 'diff', 'save']) {
    const { type, props, children } = T.GspIcon({ name })
    assert.equal(type, 'svg')
    assert.equal(props.viewBox, '0 0 16 16')
    assert.equal(props.width, 16)
    assert.equal(props.height, 16)
    assert.equal(props.fill, 'none')
    assert.equal(props.stroke, 'currentColor')
    assert.equal(props.strokeWidth, 1.6)
    assert.equal(props.strokeLinecap, 'round')
    assert.equal(props.strokeLinejoin, 'round')
    assert.equal(props['aria-hidden'], true)
    assert.equal(props.focusable, false)
    assert.equal(children[0].type, 'path')
    assert.ok(children[0].props.d)
    paths.add(children[0].props.d)
  }
  assert.equal(paths.size, 16)
})

test('智能存档等待目标会话的投递回执，使用方案的请求 ID 排队', async () => {
  let accept
  let received
  const session = { prompt(...args) {
    received = args
    return new Promise(resolve => { accept = resolve })
  } }
  const prepared = { ok: true, sessionId: 'A', cwd: '/one', requestId: 'task-1', prompt: 'Review changes' }
  const delivery = { ...prepared, getSession: () => session, onPrepared: () => true }
  let settled = false
  const sent = T.triggerAgentTask(async (name, body) => {
    assert.equal(name, 'agentTask')
    assert.equal(body.kind, 'smartSave')
    return prepared
  }, 'smartSave', {}, delivery).then(out => { settled = true; return out })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, false)
  assert.deepEqual(received, [[{ type: 'text', text: prepared.prompt }], 'queue', undefined, 'task-1'])
  accept({ ok: true, value: { accepted: true } })
  assert.deepEqual(await sent, { ok: true, requestId: 'task-1' })
})

test('缺少会话、投递被拒、缺少回执与准备期间切换仓库都有独立结果', async () => {
  const prepared = { ok: true, sessionId: 'A', cwd: '/one', requestId: 'task-1', prompt: 'test' }
  const api = async () => prepared
  const failure = { code: 'session/not-found', message: 'session closed' }
  let calls = 0
  const session = { prompt: () => { calls++; return { ok: false, error: failure } } }
  const delivery = { ...prepared, getSession: () => session, onPrepared: () => true }
  const run = overrides => T.triggerAgentTask(api, 'smartSave', {}, { ...delivery, ...overrides })
  assert.equal((await run({ getSession: () => null })).error, 'no-session')
  assert.equal((await run({ sessionId: 'B' })).error, 'scope-changed')
  assert.equal((await run({ cwd: '/two' })).error, 'scope-changed')
  assert.equal((await run({ onPrepared: () => false })).error, 'scope-changed')
  assert.equal(calls, 0)
  assert.deepEqual((await run({})).error, failure)
  assert.equal(calls, 1)
  session.prompt = async () => ({ ok: true })
  assert.equal((await run({})).error, 'no-receipt')
})

test('中英字典键完全对齐（少一条文案就是界面上的一句英文/中文混搭）', () => {
  const zh = Object.keys(T.DICTS.zh).sort()
  const en = Object.keys(T.DICTS.en).sort()
  assert.deepEqual(en, zh)
  assert.ok(zh.length > 150, '字典规模：' + zh.length)
})

test('源码里用到的每个文案 key 都有中英定义', () => {
  const keys = new Set()
  // 只收 "带点的文案 key"：所有真实文案都是 a.b 形式，避免把变量名误判成 key
  const re = /(?:fmt|tl)\([^,]+,\s*(?:[^,]+,\s*)?'([a-zA-Z][\w]*\.[\w.]+)'/g
  let m
  while ((m = re.exec(clientSrc))) keys.add(m[1])
  const missing = []
  for (const k of keys) {
    if (k.endsWith('.')) continue // 动态拼接的前缀
    if (T.DICTS.zh[k] === undefined) missing.push(k + ' (zh)')
    if (T.DICTS.en[k] === undefined) missing.push(k + ' (en)')
  }
  assert.deepEqual(missing, [])
  assert.ok(keys.size > 80, '收集到的 key 数：' + keys.size)
})

test('智控坞中英文输入分流，提交格式和说明中的 Git 关键词保持原意', () => {
  for (const [route, inputs] of Object.entries({
    quick: ['', '   '],
    message: ['修复分支切换时的闪烁', 'fix: restore hotkeys', 'feat(editor)!: explain conflicts', '🐛 修复提交按钮', 'Improve checkout progress'],
    ask: ['解释这轮改了啥', '怎么开分支？', '为什么同步失败', 'How should I split these changes?', 'Explain the latest changes'],
    command: ['开个实验分支叫 test-ui', '切换到 main', '存个档', '请帮我同步远程', 'Create a branch named test-ui', 'git switch main'],
  })) {
    for (const input of inputs) assert.equal(T.dockRoute(input), route, input)
  }
  for (const dict of [T.DICTS.zh, T.DICTS.en]) {
    const labels = ['bench.workspace', 'bench.history', 'bench.vault', 'bench.message', 'bench.run', 'bench.ask']
    assert.equal(new Set(labels.map(key => dict[key])).size, labels.length)
  }
})

test('智控坞尊重指令原意与分支目标，复合指令和不匹配的 Git 参数交给用户审阅', () => {
  const host = { ok: true, classified: { action: 'branch', params: { branchName: 'ui' } },
    plan: { scripts: ['git checkout -b ui'], input: { branchName: 'ui' } } }
  for (const phrase of ['开个实验分支叫 ui', 'git switch -c ui', 'git checkout -b ui']) {
    assert.deepEqual(T.dockCommand(phrase, host), { action: 'branch', input: { branchName: 'ui' } })
  }
  for (const phrase of ['删除分支 ui', 'git branch -d ui']) {
    assert.deepEqual(T.dockCommand(phrase, host), { action: 'branchDelete', input: { branchName: 'ui' } })
  }
  assert.equal(T.dockCommand('git branch -D ui', host).issue, 'nl.unknown')
  assert.equal(T.dockCommand('git branch ui && git push', host).issue, 'nl.complex')
  assert.equal(T.dockCommand('开个分支然后提交', host).issue, 'nl.complex')
  assert.equal(T.dockCommand('复杂操作', { ok: true, complex: true }).issue, 'nl.complex')
  assert.equal(T.dockCommand('其他操作', { ok: true }).issue, 'nl.unknown')
  assert.equal(T.dockCommand('存个档', { ok: false }).issue, 'nl.failed')
})

test('双模式：tl 在 Git 模式取命令文案，其它模式回落白话文案', () => {
  const zh = T.DICTS.zh
  const t = tr(zh)
  const pairs = Object.keys(zh).filter(k => zh[k + '.git'] !== undefined && !k.endsWith('.git'))
  assert.ok(pairs.length >= 15, '成对的双模式术语只有 ' + pairs.length + ' 个')

  for (const k of pairs) {
    assert.equal(T.tl(t, false, k), zh[k], k + ' 白话模式应取原文案')
    assert.equal(T.tl(t, true, k), zh[k + '.git'], k + ' 命令模式应取 .git 文案')
  }
  // 没有 .git 版本时不能变成裸 key（老版本回归点）
  assert.equal(T.tl(t, true, 'tab.title'), zh['tab.title'])
})

test('未跟踪新文件：文本被转成"全新增"行视图，不再显示"没有差异"', () => {
  const diff = { path: 'new.md', mode: 'new', binary: false, text: 'alpha\nbeta\n', truncated: true }
  const view = T.normalizeNewFileDiff(diff)
  assert.equal(view.lineCount, 2)
  assert.equal(view.hunks.length, 1)
  assert.deepEqual(view.hunks[0].lines, ['+alpha', '+beta'])
  assert.equal(view.truncated, true, '截断标记要保留')

  // 空文件 / 二进制 / 普通 diff 原样返回
  assert.equal(T.normalizeNewFileDiff({ mode: 'new', text: '', binary: false }).hunks, undefined)
  assert.equal(T.normalizeNewFileDiff({ mode: 'new', text: 'x', binary: true }).hunks, undefined)
  const normal = { mode: 'worktree', text: '@@ -1 +1 @@\n-a\n+b\n', binary: false }
  assert.equal(T.normalizeNewFileDiff(normal), normal)
})

test('冲突行高亮：兼容 unified / combined diff 的行首前缀', () => {
  const yes = ['<<<<<<< HEAD', '+<<<<<<< HEAD', '++<<<<<<< HEAD', ' =======', '-=======', '>>>>>>> feature', '+>>>>>>> feature', '||||||| base']
  const no = ['++ normal add', '-- normal del', '=====', 'abc', '']
  for (const line of yes) assert.equal(T.isConflictLine(line), true, JSON.stringify(line))
  for (const line of no) assert.equal(T.isConflictLine(line), false, JSON.stringify(line))
})

test('DiffLines 给冲突行加 gsp-conflict，增删行各归其类', () => {
  const el = T.DiffLines({ hunks: [{ header: '@@ -1,2 +1,2 @@', oldStart: 1, newStart: 1, lines: [' keep', '+<<<<<<< HEAD', '+mine', '-theirs', '>>>>>>> other'] }] })
  const rows = el.children[0].slice(1) // [0] 是 hunk 头
  const cls = rows.map(r => r.props.className)
  assert.equal(cls[0], 'gsp-dl ')
  assert.equal(cls[1], 'gsp-dl gsp-conflict')
  assert.equal(cls[2], 'gsp-dl gsp-add')
  assert.equal(cls[3], 'gsp-dl gsp-del')
  assert.equal(cls[4], 'gsp-dl gsp-conflict')
})

test('buildSubTree：懒加载结果生成目录树，并把增删行一路累加', () => {
  // basePath 内的直接成员 → 根层文件节点（它们本来就属于被展开的那个目录）
  const files = [
    { path: 'src/a.js', state: 'modified', stats: { adds: 3, dels: 1 } },
    { path: 'src/b.js', state: 'added', untracked: true, adds: 5 },
  ]
  const nodes = T.buildSubTree(files, 'src')
  assert.equal(nodes.length, 2)
  const a = nodes.find(n => n.name === 'a.js')
  assert.equal(a.dir, false)
  assert.equal(a.stats.adds, 3)
  assert.equal(a.stats.dels, 1)
  assert.equal(nodes.find(n => n.name === 'b.js').stats.adds, 5)

  // 子目录成员 → 目录节点聚合 summary 与 stats
  const nested = T.buildSubTree([
    { path: 'src/lib/x.js', state: 'modified', stats: { adds: 4, dels: 2 } },
    { path: 'src/lib/y.js', state: 'added', adds: 1 },
  ], 'src')
  assert.equal(nested.length, 1)
  const dir = nested[0]
  assert.equal(dir.type, 'dir')
  assert.equal(dir.path, 'src/lib')
  assert.equal(dir.name, 'lib')
  assert.equal(dir.children.length, 2)
  assert.equal(dir.summary.changed, 2)
  assert.equal(dir.stats.adds, 5)
  assert.equal(dir.stats.dels, 2)
})

test('pruneChanged：只留下真正有改动的节点', () => {
  const root = {
    type: 'dir', path: '', children: [
      { type: 'file', path: 'a.js', name: 'a.js', state: 'modified', stats: { adds: 1, dels: 0 } },
      { type: 'file', path: 'b.js', name: 'b.js', state: 'clean', stats: { adds: 0, dels: 0 } },
      { type: 'file', path: 'c.log', name: 'c.log', state: 'ignored', ignored: true },
      { type: 'dir', path: 'lib', name: 'lib', stats: { adds: 2, dels: 0 }, children: [{ type: 'file', path: 'lib/x.js', name: 'x.js', state: 'added', stats: { adds: 2, dels: 0 } }] },
    ],
  }
  const kept = T.pruneChanged(root)
  assert.deepEqual(kept.children.map(n => n.name), ['a.js', 'lib'])
  assert.equal(kept.children[1].stats.adds, 2)
})

test('store 按会话隔离：不同会话各自一份状态，互不覆盖', async () => {
  const calls = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) })
    return { ok: true, json: async () => ({ ok: true, snapshot: { repo: true, session: JSON.parse(init.body).sessionId } }) }
  }
  try {
    const s1 = T.storeFor('session-a')
    const s2 = T.storeFor('session-b')
    assert.notEqual(s1, s2)
    assert.equal(T.storeFor('session-a'), s1)

    await T.refreshSnapshot('session-a')
    await T.refreshSnapshot('session-b')
    assert.equal(calls.length, 2)
    assert.equal(calls[0].url, T.API_PATH)
    assert.equal(calls[0].body.sessionId, 'session-a')
    assert.equal(calls[1].body.sessionId, 'session-b')
    assert.equal(s1.snap.session, 'session-a')
    assert.equal(s2.snap.session, 'session-b')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('切换仓库时，进行中的旧仓库 snapshot 响应不能回写覆盖新仓库', async () => {
  let resolveOld = null
  const realFetch = globalThis.fetch
  globalThis.fetch = () => new Promise(resolve => {
    resolveOld = () => resolve({
      ok: true,
      json: async () => ({ ok: true, version: 9, snapshot: { repo: true, root: 'C:/parent-repo' } }),
    })
  })
  try {
    const sid = 'session-race-test'
    const inflight = T.refreshSnapshot(sid, 'poll')
    // 切换仓库返回了新快照，直接 applySnapshot
    T.applySnapshot(sid, { repo: true, root: 'C:/parent-repo/child-repo' }, 0, null)
    assert.equal(T.storeFor(sid).snap.root, 'C:/parent-repo/child-repo')
    // 此时旧仓库的请求才慢吞吞回来，绝不能把 snap 覆盖回 parent-repo
    resolveOld()
    await inflight
    assert.equal(T.storeFor(sid).snap.root, 'C:/parent-repo/child-repo')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('等待中的存档只由本次请求的提交建议完成，切换仓库后清空状态', async t => {
  const sid = 'session-awaiting-save'
  const st = T.storeFor(sid)
  const snapshot = { root: '/repo' }
  st.snap = snapshot
  st.cwd = snapshot.root
  st.saveTask = { requestId: 'save', phase: 'waiting' }
  const payload = { ok: true, cwd: '/repo', snapshot, proposals: [{ kind: 'commits', requestId: 'review' }] }
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => payload }))
  await T.refreshSnapshot(sid)
  assert.equal(st.saveTask.phase, 'waiting')
  payload.proposals.push({ kind: 'commits', requestId: 'save' })
  await T.refreshSnapshot(sid)
  assert.equal(st.saveTask, null)
  assert.equal(st.lastSaveRequest, 'save')
  T.applySnapshot(sid, { root: '/other' })
  assert.equal(st.lastSaveRequest, null)
  assert.deepEqual(st.proposals, [])
})

test('focusErrorLines：大段 CRLF warning 刷屏时优先提炼真正的 error/fatal 行', () => {
  const warnings = Array.from({ length: 50 }, (_, i) => `warning: in the working copy of 'f${i}.txt', LF will be replaced by CRLF`).join('\n')
  const raw = warnings + '\nerror: open("long.md"): Filename too long\nfatal: adding files failed'
  const out = T.focusErrorLines(raw, 2000)
  assert.match(out, /Filename too long/)
  assert.match(out, /fatal: adding files failed/)
  assert.match(out, /已折叠 50 行/)
})

test('模式状态：保护设置写全局，其它页面只写临时覆盖，切页清空覆盖', () => {
  const mem = new Map()
  const storage = {
    getItem: key => (mem.has(key) ? mem.get(key) : null),
    setItem: (key, value) => { mem.set(key, String(value)) },
  }
  assert.equal(T.MODE_STORAGE_KEY, 'dsh-git-save-point:mode')
  assert.equal(T.readModePreference(storage), 'plain')
  T.saveModePreference('git', storage)
  assert.equal(storage.getItem(T.MODE_STORAGE_KEY), 'git')
  assert.equal(T.readModePreference(storage), 'git')
  mem.set(T.MODE_STORAGE_KEY, 'bogus')
  assert.equal(T.readModePreference(storage), 'plain')
  const denied = {
    getItem() { throw new Error('denied') },
    setItem() { throw new Error('denied') },
  }
  assert.equal(T.readModePreference(denied), 'plain')
  assert.doesNotThrow(() => T.saveModePreference('git', denied))

  let state = { globalMode: 'plain', pageModeOverride: null }
  assert.equal(T.resolveMode(state), 'plain')
  state = T.pickMode(state, 'git', false)
  assert.deepEqual(state, { globalMode: 'plain', pageModeOverride: 'git' })
  assert.equal(T.resolveMode(state), 'git')
  state = T.resetPageMode(state)
  assert.deepEqual(state, { globalMode: 'plain', pageModeOverride: null })
  assert.equal(T.resolveMode(state), 'plain')

  // 保护设置页直接改全局，并清掉同页遗留的临时覆盖
  state = T.pickMode({ globalMode: 'plain', pageModeOverride: 'git' }, 'git', true)
  assert.deepEqual(state, { globalMode: 'git', pageModeOverride: null })
  assert.equal(T.resolveMode(state), 'git')
  state = T.pickMode(state, 'plain', true)
  assert.equal(T.resolveMode(state), 'plain')
})
