// composer 提示条：窄宽下不能变成竖排，也不能把对话框顶上去。
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const clientSrc = readFileSync(join(__dirname, '..', 'client.js'), 'utf8')

function loadClient(hooks = {}, Observer) {
  let loaded = null
  const window = { __ModuleLoader__: { load(def) { loaded = def } } }
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (v) => ({ current: v }),
    ...hooks,
  }
  const requireFn = (name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  }
  new Function('window', 'require', 'document', 'ResizeObserver', clientSrc)(window, requireFn, { body: {} }, Observer)
  return loaded.factory(requireFn)
}

const T = loadClient().__test
const zh = T.DICTS.zh
const en = T.DICTS.en

test('提示条档位：越窄越精简，但永远保持单行结构', () => {
  const full = T.bannerLayout(520)
  assert.deepEqual(full, { tier: 'full', shield: true, short: false, quickLabel: true })

  const edge = T.bannerLayout(340)
  assert.equal(edge.tier, 'full', '340 是完整档的下界')

  const compact = T.bannerLayout(339)
  assert.deepEqual(compact, { tier: 'compact', shield: false, short: true, quickLabel: true },
    '窄一档先缩短摘要，保留按钮文字')
  assert.equal(T.bannerLayout(220).tier, 'compact')

  const tiny = T.bannerLayout(219)
  assert.deepEqual(tiny, { tier: 'tiny', shield: false, short: true, quickLabel: false },
    '最窄时只留图标按钮，省出文字空间')

  // 还没测量到宽度（0 / 未挂载）时不能误判成最窄
  assert.equal(T.bannerLayout(0).tier, 'full')
  assert.equal(T.bannerLayout(undefined).tier, 'full')
})

test('提示条文案：完整版与窄版都有中英，占位符保持一致', () => {
  for (const key of ['banner.pending', 'banner.pendingShort']) {
    assert.ok(zh[key], key + ' 缺中文')
    assert.ok(en[key], key + ' 缺英文')
    assert.match(zh[key], /\{n\}/, key + ' 中文缺 {n} 占位符')
    assert.match(en[key], /\{n\}/, key + ' 英文缺 {n} 占位符')
    assert.notEqual(zh[key], en[key], key + ' 中英不能写成一样')
  }
  for (const key of ['banner.pendingOne', 'banner.undo', 'banner.view']) {
    assert.ok(zh[key] && en[key])
    assert.notEqual(zh[key], en[key])
  }
})

test('提示条样式：定高单行 + 文字省略，不允许换行堆成竖排', () => {
  const rule = T.GSP_CSS.match(/\.gsp-banner\{([^}]*)\}/)
  assert.ok(rule, '找不到 .gsp-banner 样式')
  const body = rule[1]
  assert.match(body, /flex-wrap:nowrap/, '必须禁止换行')
  assert.match(body, /height:30px/, '必须定高，否则会把对话框往上顶')
  assert.match(body, /max-height:30px/, '定高要有上限')
  assert.match(body, /overflow:hidden/)
  assert.match(body, /min-height:30px/)
  assert.match(body, /border:0/)

  const title = clientSrc.match(/\.gsp-banner-title\{([^}]*)\}/)
  assert.ok(title, '找不到 .gsp-banner-title 样式')
  assert.match(title[1], /white-space:nowrap/, '标题必须单行')
  assert.match(title[1], /text-overflow:ellipsis/, '放不下时用省略号')
  assert.match(title[1], /min-width:0/, 'flex 子项必须允许收缩')

  const acts = clientSrc.match(/\.gsp-banner-acts\{([^}]*)\}/)
  assert.ok(acts, '按钮区要固定不被压缩')
  assert.match(acts[1], /flex:0 0 auto/)

  const btn = clientSrc.match(/\.gsp-banner-btn\{([^}]*)\}/)
  assert.match(btn[1], /white-space:nowrap/, '按钮文字也不能折行')
  assert.match(btn[1], /flex:0 0 auto/)

  assert.equal(/\.gsp-banner-sub\{/.test(clientSrc), false, '旧的第二行说明样式必须删掉')
})

function textOf(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  return (node?.children || []).map(textOf).join('')
}

test('输入框从干净转为有改动后跟随宽度，退回入口定位指定恢复点，窄档按钮有名称', async ctx => {
  const slots = []
  let cursor = 0, effects = [], width = 520, resize
  class Observer {
    constructor(measure) { this.measure = measure }
    observe() { resize = this.measure }
    disconnect() { resize = null }
  }
  const client = loadClient({
    useState(initial) {
      const i = cursor++
      if (!(i in slots)) slots[i] = initial
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }]
    },
    useRef(initial) {
      const i = cursor++
      return slots[i] ||= { current: initial }
    },
    useEffect(effect, deps) {
      const i = cursor++
      const prev = slots[i]
      if (prev && deps.every((v, k) => Object.is(v, prev.deps[k]))) return
      effects.push(() => { prev?.cleanup?.(); slots[i] = { deps, cleanup: effect() } })
    },
  }, Observer).__test
  ctx.after(() => slots.forEach(slot => slot?.cleanup?.()))
  const requests = []
  ctx.mock.method(globalThis, 'fetch', (_url, init) => {
    const { action } = JSON.parse(init.body)
    requests.push(action)
    if (action === 'snapshot') return Promise.resolve({ ok: true, json: async () => ({ ok: false }) })
    if (action === 'preSaveCheck') return Promise.resolve({ ok: true, json: async () => ({ ok: true, token: 'tree', safe: true, warnings: [] }) })
    if (action === 'execute') return Promise.resolve({ ok: true, json: async () => ({ ok: true, result: { ok: true } }) })
    return new Promise(() => {})
  })
  const st = client.storeFor('banner')
  const tabs = []
  const host = { current: { sidebarRight: { openTab: tab => tabs.push(tab) } } }
  const render = (dict = zh) => {
    cursor = 0
    effects = []
    const tree = client.PendingBanner({ t: key => dict[key], gspSessionId: 'banner' }, host)
    if (tree) tree.props.ref.current = { getBoundingClientRect: () => ({ width }) }
    effects.forEach(fn => fn())
    return tree
  }
  const acts = tree => tree.children.find(n => n?.props?.className === 'gsp-banner-acts').children.filter(Boolean)
  const title = tree => tree.children.find(n => n?.props?.role === 'status')
  assert.equal(render(), null)
  st.snap = { repo: true, root: '/repo', summary: { changed: 3, saveToken: 'view' }, stats: { adds: 42, dels: 8 } }
  const wide = render()
  assert.equal(typeof resize, 'function', '首次渲染为 null 后仍要挂载观察器')
  assert.equal(textOf(title(wide)), '3 处改动 · +42 −8')
  assert.deepEqual(acts(wide).map(textOf), ['快速存档', '展开'])
  st.latestAgentRecovery = { id: 'before' }
  const actions = acts(render(en))
  assert.deepEqual(actions.map(textOf), ['Undo AI edits', en['graph.quickSave'], 'Expand'])
  const event = { stopPropagation: ctx.mock.fn() }
  actions[0].props.onClick(event)
  assert.equal(event.stopPropagation.mock.callCount(), 1)
  assert.deepEqual(tabs, ['git-save-point'])
  assert.equal(st.openHome.recoveryId, 'before')
  assert.equal(st.openHome.root, '/repo')
  assert.ok(!requests.includes('restoreRecovery'), '点击快捷入口只打开确认，不执行恢复')
  for (const [w, tier] of [[339, 'compact'], [180, 'tiny']]) {
    width = w
    resize()
    const tree = render()
    assert.equal(tree.props['data-tier'], tier)
    assert.equal(textOf(title(tree)), '待存 3 项')
    assert.deepEqual(acts(tree).map(b => b.props['aria-label']), ['快速存档', '展开'])
    if (tier === 'tiny') {
      assert.deepEqual(acts(tree).map(textOf), ['', ''])
      assert.deepEqual(acts(tree).map(b => b.children[0].props.name), ['save', 'chevron'])
    }
  }
  st.snap.summary.changed = 0
  st.proposals = [{ id: 'proposal' }]
  width = 520
  resize()
  const review = render()
  assert.match(textOf(title(review)), /AI.*1/)
  assert.deepEqual(acts(review).map(textOf), ['展开'])
  st.proposals = []
  st.snap.summary.changed = 3
  width = 180
  resize()
  await acts(render())[0].props.onClick(event)
  assert.equal(event.stopPropagation.mock.callCount(), 2)
  assert.equal(tabs.length, 1)
  assert.equal(requests.filter(action => action === 'preSaveCheck').length, 1)
  assert.equal(requests.filter(action => action === 'execute').length, 1)
})
