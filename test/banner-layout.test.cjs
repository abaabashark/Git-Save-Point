// composer 提示条：窄宽下不能变成竖排，也不能把对话框顶上去。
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
    '窄一档先去掉盾牌并缩短文案，按钮文字保留')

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
  assert.match(zh['banner.pendingShort'], /文件/)
  assert.match(en['banner.pendingShort'], /files/)
})

test('提示条样式：定高单行 + 文字省略，不允许换行堆成竖排', () => {
  const css = T.GSP_CSS + clientSrc
  const rule = clientSrc.match(/\.gsp-banner\{([^}]*)\}/)
  assert.ok(rule, '找不到 .gsp-banner 样式')
  const body = rule[1]
  assert.match(body, /flex-wrap:nowrap/, '必须禁止换行')
  assert.match(body, /height:30px/, '必须定高，否则会把对话框往上顶')
  assert.match(body, /max-height:30px/, '定高要有上限')
  assert.match(body, /overflow:hidden/)
  assert.match(body, /min-height:30px/)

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
  void css
})

test('提示条结构：标题 + 按钮组分离，按宽度收起盾牌，窄档按钮只显示图标', () => {
  assert.match(clientSrc, /className: 'gsp-banner-title' /, '标题必须是独立的单行元素')
  assert.match(clientSrc, /className: 'gsp-banner-acts'/, '按钮要包在固定宽度的容器里')
  assert.match(clientSrc, /L\.shield \? h\(Shield/, '盾牌要能按宽度隐藏')
  assert.match(clientSrc, /L\.quickLabel \? fmt\(t, 'graph\.quickSave'\) : '💾'/, '窄档快速存档退化成图标')
  assert.match(clientSrc, /'data-tier': L\.tier/, '档位要能通过 data-tier 调试')
  assert.match(clientSrc, /new ResizeObserver/, '需要跟随侧栏宽度变化实时联动')
  // 点击按钮不能顺手把整个提示条也点开（会重复打开页签）
  const quick = clientSrc.match(/const quick = async \(e\) => \{[^}]*\}/)
  assert.ok(quick, '找不到 quick 处理函数')
  assert.match(quick[0], /e\.stopPropagation/, '快速存档按钮要阻止冒泡')
})
