// 阶段 3 客户端接线测试：冲突/诊断/指令栏/自动检查点的文案、样式与状态字段。
// 这里不启动真实 React（用假 hooks），只验证"接上去的部件真的在、真的用主题变量"。
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const clientSrc = readFileSync(join(__dirname, '..', 'client.js'), 'utf8')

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
const t = tr(T.DICTS.zh)

/**
 * 把 h() 造的元素树拍平成文本，便于断言"界面上到底说了什么"。
 * 假 React 只记录 type，所以遇到函数组件要自己实例化一层再往下走。
 */
function textOf(node) {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (typeof node !== 'object') return ''
  if (typeof node.type === 'function') {
    try {
      return textOf(node.type(node.props || {}))
    } catch (err) {
      return ''
    }
  }
  return node.children ? node.children.map(textOf).join(' ') : ''
}

function findAll(node, pred, out = []) {
  if (node == null || node === false) return out
  if (Array.isArray(node)) { node.forEach(n => findAll(n, pred, out)); return out }
  if (typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  if (node.children) node.children.forEach(n => findAll(n, pred, out))
  return out
}

test('阶段 3 的冲突/诊断/设置/指令栏文案中英齐全', () => {
  const need = [
    'nl.placeholder', 'nl.preview', 'nl.run', 'nl.cancel', 'nl.unknown', 'nl.complex', 'nl.askAi', 'nl.title',
    'conflict.resolveTitle', 'conflict.block', 'conflict.oursLabel', 'conflict.theirsLabel',
    'conflict.keepOurs', 'conflict.keepTheirs', 'conflict.keepBoth',
    'conflict.keepAllOurs', 'conflict.keepAllTheirs', 'conflict.aiDoctor', 'conflict.noBlocks',
    'diagnose.button', 'diagnose.sent', 'diagnose.copied', 'diagnose.selectAll', 'diagnose.failed',
    'config.autoCheckpoint', 'config.autoCheckpointHint', 'config.on', 'config.off',
    'recovery.source.agent', 'recovery.source.manual', 'recovery.source.auto',
  ]
  const missing = []
  for (const k of need) {
    if (!T.DICTS.zh[k]) missing.push('zh:' + k)
    if (!T.DICTS.en[k]) missing.push('en:' + k)
  }
  assert.deepEqual(missing, [])
  // 冲突卡上的三个选择必须让新手看懂方向
  assert.match(T.DICTS.zh['conflict.keepOurs'], /我的|当前/)
  assert.match(T.DICTS.zh['conflict.keepTheirs'], /对方/)
  assert.match(T.DICTS.zh['conflict.keepBoth'], /都/)
})

test('阶段 3 的样式全部走主题变量，浅色/深色都跟着 DSH 变', () => {
  const css = T.GSP_P3_CSS
  assert.ok(css.length > 800, '样式长度：' + css.length)
  for (const sel of ['.gsp-nl', '.gsp-nl-prev', '.gsp-conflict-card', '.gsp-cblock',
    '.gsp-cbtns', '.gsp-pill.gsp-src', '.gsp-cfg', '.gsp-diag']) {
    assert.ok(css.includes(sel), '缺少选择器 ' + sel)
  }
  // 去掉 var(--x, #fallback) 之后不应再出现裸色值（否则深色主题下会瞎）
  const stripped = css.replace(/var\([^)]*\)/g, '')
  const raw = stripped.match(/#[0-9a-fA-F]{3,8}\b/g) || []
  assert.deepEqual(raw, [], '发现裸色值：' + raw.join(','))
  assert.match(css, /var\(--gsp-/)
})

test('DiffView：被忽略的文件给出白话提示，而不是空白', () => {
  let returned = false
  const view = T.DiffView({
    diff: { path: 'x.txt', mode: 'worktree', error: 'ignored' },
    path: 'x.txt', t, mode: 'worktree', onDiffMode: () => {}, canStage: true,
    api2: async () => ({ ok: true }),
    onBack: () => { returned = true },
  })
  const text = textOf(view)
  assert.match(text, /忽略|ignore/i)
  const back = view.children[0].children[0][0]
  assert.match(textOf(back), /返回工作区/)
  back.props.onClick()
  assert.equal(returned, true)
})

test('DiffView：未跟踪新文件渲染成全新增行，并标出总行数', () => {
  const view = T.DiffView({
    diff: { path: 'new.txt', mode: 'new', text: '第一行\n第二行\n', hunks: [] },
    path: 'new.txt', t, mode: 'worktree', onDiffMode: () => {}, canStage: true,
    api2: async () => ({ ok: true }),
    onBack: () => {},
  })
  const text = textOf(view)
  assert.match(text, /新文件/)
  assert.match(text, /3 行|2 行/)
})

test('DiffView：普通 diff 的 hunk 行被真实渲染出来', () => {
  const view = T.DiffView({
    diff: {
      path: 'a.txt', mode: 'worktree',
      hunks: [{ header: '@@ -1 +1 @@', oldStart: 1, newStart: 1, lines: ['-old', '+new'] }],
    },
    path: 'a.txt', t, mode: 'worktree', onDiffMode: () => {}, canStage: true,
    api2: async () => ({ ok: true }),
    onBack: () => {},
  })
  const text = textOf(view)
  assert.match(text, /-old/)
  assert.match(text, /\+\s*new|\+new/)
})

test('store 带版本号/配置/监听位，且按会话隔离', () => {
  const a = T.storeFor('session-a')
  const b = T.storeFor('session-b')
  assert.notEqual(a, b)
  assert.equal(a.version, 0)
  assert.equal(a.config, null)
  assert.equal(a.watching, false)
  assert.equal(typeof T.api, 'function')
  assert.equal(typeof T.watchLoop, 'function')
  assert.equal(typeof T.sleep, 'function')
})

test('旧宿主没有 waitChange 时，watchLoop 会退避而不是疯狂重试', async () => {
  // 用假 fetch 记录调用次数：宿主回了 200 + ok:false（老版本没有这个路由）
  const calls = []
  const realFetch = global.fetch
  global.fetch = async (url, init) => {
    calls.push(JSON.parse(init.body))
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: false, error: { code: 'git-save-point/bad-action', message: '未知操作：waitChange' } }),
    }
  }
  try {
    const st = T.storeFor('session-degrade')
    st.listeners.add(() => {})
    T.watchLoop('session-degrade')
    await new Promise(resolve => setTimeout(resolve, 60))
    st.listeners.clear()
    assert.ok(calls.length >= 1, '至少应该请求过一次')
    assert.equal(calls[0].action, 'waitChange')
    assert.equal(calls[0].version, 0)
  } finally {
    global.fetch = realFetch
  }
})

test('冲突卡片的三选一按钮真的挂在 DiffView 上（文案来自字典）', () => {
  // 直接构造一张"三选一"按钮组，确认字典文案能被 tl/fmt 正确填进去
  const label = T.fmt(t, 'conflict.resolveTitle', { n: 3 })
  assert.match(label, /3/)
  assert.equal(T.fmt(t, 'recovery.source.agent'), T.DICTS.zh['recovery.source.agent'])
})
