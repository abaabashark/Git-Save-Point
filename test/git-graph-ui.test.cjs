// 版本时空树（Commit DAG）客户端测试：纯算法 + 不依赖 React 运行时的组件返回值。
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { buildGraph } = require('../lib/git-graph.cjs')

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
const zh = T.DICTS.zh
const t = key => (zh[key] === undefined ? key : zh[key])

const EXPAND = new Set(['SaveCard', 'SaveDrawer', 'Shield', 'HeatStrip', 'GspIcon'])

/** 把 React 元素树里的文本收集出来（测试用，不需要真实渲染）。*/
function texts(node) {
  if (node === null || node === undefined || node === false || node === true) return []
  if (typeof node === 'string' || typeof node === 'number') return [String(node)]
  if (Array.isArray(node)) return node.reduce((acc, n) => acc.concat(texts(n)), [])
  if (typeof node === 'object') {
    // 用测试 hooks 展开需要检查文案的子组件。
    if (typeof node.type === 'function' && EXPAND.has(node.type.name)) {
      return texts(node.type(Object.assign({}, node.props)))
    }
    const own = node.type === 'title' ? ['@title:' + (node.children || []).join('')] : []
    return own.concat(texts(node.children || []))
  }
  return []
}
const flat = node => texts(node).join(' | ')

test('版本树文案：中英对齐，且命令模式都有对应的 Git 术语', () => {
  const gz = Object.keys(zh).filter(k => k.indexOf('graph.') === 0)
  const ge = Object.keys(T.DICTS.en).filter(k => k.indexOf('graph.') === 0)
  assert.deepEqual(ge.sort(), gz.sort(), 'graph.* 中英数量/键名必须一致')
  assert.ok(gz.length >= 40, '版本树文案只有 ' + gz.length + ' 条')

  const dual = ['graph.scopeAll', 'graph.scopeCurrent', 'graph.fold', 'graph.quickSave',
    'graph.drawer.openCopy', 'graph.drawer.load', 'graph.drawer.loadSave', 'graph.drawer.compare',
    'graph.drawer.tag', 'graph.drawer.files', 'graph.drawer.restoreFile']
  for (const k of dual) {
    assert.ok(zh[k], k + ' 缺少白话文案')
    assert.ok(zh[k + '.git'], k + ' 缺少命令模式文案')
    assert.notEqual(zh[k], zh[k + '.git'], k + ' 两种模式的文案不该一样')
  }
  // 双模式开关必须真的生效
  assert.equal(T.tl(t, false, 'graph.quickSave'), zh['graph.quickSave'])
  assert.equal(T.tl(t, true, 'graph.quickSave'), zh['graph.quickSave.git'])
  // 没有 .git 的条目不能显示裸 key
  assert.equal(T.tl(t, true, 'graph.empty'), zh['graph.empty'])
})

test('泳道色板：稳定、可回绕、够区分', () => {
  assert.equal(T.laneColor(0), T.laneColor(0))
  assert.equal(T.laneColor(8), T.laneColor(0), '第 9 条泳道应回绕到 0 号色')
  assert.equal(T.laneColor(-1), T.laneColor(7), '负数索引也要能回绕')
  const set = new Set([0, 1, 2, 3, 4, 5, 6, 7].map(i => T.laneColor(i)))
  assert.equal(set.size, 8, '八个泳道颜色必须互不相同')
  for (const c of set) assert.match(c, /^(?:var\(--gsp-|color-mix\(in srgb, var\(--gsp-)/)
})

test('活跃度条：零提交也有基线，峰值顶到最大高度（兼容纯数字数组和对象数组）', () => {
  assert.deepEqual(T.heatScale([], 16), [])
  assert.deepEqual(T.heatScale([{ count: 0 }, { count: 0 }], 16), [2, 2])
  const hs = T.heatScale([{ count: 1 }, { count: 4 }, { count: 2 }], 16)
  assert.equal(hs[1], 16, '峰值应等于最大高度')
  assert.ok(hs[0] >= 2 && hs[0] < hs[2] && hs[2] < hs[1], '应与提交数单调对应：' + hs.join(','))
  const numHs = T.heatScale([0, 1, 4, 2], 16)
  assert.deepEqual(numHs, [2, 4, 16, 8], '后端 heatBuckets 的纯数字数组必须正常缩放')
})

test('unwrapGraphPayload：正确解包宿主 { ok, cwd, graph: { commits, graph: { rows } } } 外层，历史不再误判为空', () => {
  const hostOut = {
    ok: true,
    cwd: 'C:/repo',
    graph: {
      commits: [{ hash: 'a', parents: [], refs: [{ type: 'head', name: 'master', head: true }], subject: '初版', files: 1, adds: 2, dels: 0, date: '2026-12-07T02:59:00+08:00', author: 'me' }],
      graph: { rows: [{ kind: 'commit', index: 0, hash: 'a', short: 'a', lane: 0, colorIndex: 0, parents: [], subject: '初版', isHead: true, refs: [{ type: 'head', name: 'master', head: true }], adds: 2, dels: 0, files: 1, date: '2026-12-07T02:59:00+08:00' }] },
      heat: [0, 0, 1],
      tags: [],
      changed: 0,
    },
  }
  const unwrapped = T.unwrapGraphPayload(hostOut)
  assert.equal(unwrapped.commits.length, 1)
  assert.equal(unwrapped.graph.rows.length, 1)
  const el = T.CommitGraph({
    api2: () => new Promise(() => {}), t, gitMode: false, snap: { summary: { changed: 0, files: 0, conflicts: 0 } },
    onStart: () => {}, onQuickSave: () => {}, onMutated: () => {}, onGoFiles: () => {},
    __initialData: unwrapped,
  })
  const text = flat(el)
  assert.match(text, /初版/)
  assert.match(text, /你在这里/)
  assert.match(text, /master/)
  assert.doesNotMatch(text, /还没有任何提交/)
})

test('可达集合：只沿父链回溯，不串到平行分支', () => {
  const commits = [
    { hash: 'a', parents: ['b'] },
    { hash: 'b', parents: ['c'] },
    { hash: 'x', parents: ['c'] },
    { hash: 'c', parents: [] },
  ]
  const reach = T.reachableCommits(commits, 'a')
  assert.deepEqual([...reach].sort(), ['a', 'b', 'c'], 'main 线不该包含 x')
  assert.deepEqual([...T.reachableCommits(commits, 'x')].sort(), ['c', 'x'])
  assert.equal(T.reachableCommits(commits, 'nope').size, 0)
  assert.equal(T.reachableCommits([], '').size, 0)
})

test('折叠长线：保留 HEAD/里程碑/合并点，其余收进"已收起 N 颗"', () => {
  const rows = []
  for (let i = 0; i < 20; i++) {
    rows.push({
      kind: 'commit', hash: 'h' + i, index: i, parents: i < 19 ? ['h' + (i + 1)] : [],
      refs: [], subject: 'c' + i, lane: 0, colorIndex: 0,
    })
  }
  rows[0].isHead = true
  rows[10].refs = [{ type: 'tag', name: 'v1' }]
  rows[15].isMerge = true
  rows[15].parents = ['h16', 'z1']

  const off = T.collapseRuns(rows, { force: false })
  assert.equal(off.rows.length, 20, '未开启折叠时不能少行')
  assert.equal(off.hidden, 0)

  const on = T.collapseRuns(rows, { force: true })
  assert.ok(on.hidden > 10, '20 行线性历史应被折掉大半，实际 ' + on.hidden)
  const kept = on.rows.map(r => r.hash)
  assert.ok(kept.indexOf('h0') >= 0, 'HEAD 必须保留')
  assert.ok(kept.indexOf('h10') >= 0, '带里程碑的存档必须保留')
  assert.ok(kept.indexOf('h15') >= 0, '合并点必须保留')
  // 折叠掉的补丁数要能拼回原文
  const gaps = on.rows.reduce((sum, r) => sum + (r.gap || 0) + (r.tail || 0), 0)
  assert.equal(gaps, on.rows.reduce((sum, r) => sum + (r.gap || 0), 0) + (on.rows[on.rows.length - 1].tail || 0))
  assert.ok(gaps >= on.hidden, '收起计数不能少于实际移除的行数')
})

test('可见行布局：过滤后重排 y 坐标，只连两端都可见的边', () => {
  const rows = [
    { kind: 'wip', hash: 'wip', parents: ['a'], lane: 0, colorIndex: 0 },
    { kind: 'commit', hash: 'a', parents: ['b'], lane: 0, colorIndex: 0 },
    { kind: 'commit', hash: 'b', parents: [], lane: 1, colorIndex: 1 },
  ]
  const laid = T.visibleLayout(rows)
  assert.equal(laid.rows.length, 3)
  assert.deepEqual(laid.rows.map(r => r.y), [0, 52, 104], '行高默认 52')
  assert.deepEqual(laid.rows.map(r => r.cy), [26, 78, 130])
  assert.equal(laid.width, 2 * 16 + 8, '两条泳道 → 宽度 40')
  assert.equal(laid.edges.length, 2)

  const wipEdge = laid.edges.find(e => e.kind === 'wip')
  assert.ok(wipEdge, 'WIP 节点连向 HEAD 的边要标记为 wip（客户端画虚线）')
  assert.equal(wipEdge.path, 'M8 26L8 78', '同轨直连')

  const cross = laid.edges.find(e => e.from === 'a' && e.to === 'b')
  assert.equal(cross.fromLane, 0)
  assert.equal(cross.toLane, 1)
  assert.equal(cross.path, 'M8 78C8 104 24 104 24 130', '换轨要画贝塞尔')

  // 过滤掉中间那颗提交后，跨越它的边不再绘制（避免悬空线）
  const filtered = T.visibleLayout([rows[0], rows[2]])
  assert.equal(filtered.edges.length, 0)
  assert.equal(filtered.height, 2 * 52)
})

test('守卫盾牌：四种状态的颜色与白话提示各不相同', () => {
  const clean = flat(T.Shield({ snap: { summary: { changed: 0, files: 0, conflicts: 0 } }, t }))
  assert.match(clean, /一切安好/)

  const light = flat(T.Shield({ snap: { summary: { changed: 2, files: 2, conflicts: 0 } }, t }))
  assert.match(light, /有 2 处改动/)

  const heavy = flat(T.Shield({ snap: { summary: { changed: 12, files: 12, conflicts: 0 } }, t }))
  assert.match(heavy, /改动不少了（12 个文件）/)

  const conflict = flat(T.Shield({ snap: { summary: { changed: 3, files: 3, conflicts: 2 } }, t }))
  assert.match(conflict, /有 2 个文件冲突/)

  const el = T.Shield({ snap: { summary: { changed: 0 } }, t })
  assert.equal(el.type, T.GspIcon)
  assert.equal(el.props.className, 'gsp-shield')
  const svg = el.type({ ...el.props, children: el.children })
  assert.equal(svg.props.role, 'img')
  assert.match(svg.props['aria-label'], /一切安好/)
})

test('存档卡片：编号/分支/里程碑/你在这里/WIP 都有视觉区分', () => {
  const row = {
    kind: 'commit', index: 0, hash: 'a1', short: 'a1b2c3d', subject: '✨ 新功能 · 加个按钮',
    refs: [{ type: 'branch', name: 'main' }, { type: 'tag', name: 'v1.0' }],
    isHead: true, isMerge: false, adds: 10, dels: 2, files: 1,
    date: '2026-12-01T10:00:00+08:00',
  }
  const card = T.SaveCard({
    row, total: 3, t, gitMode: false, active: false, focus: false, comparing: false,
    onOpen: () => {}, onGoFiles: () => {}, onCompare: () => {},
  })
  const cls = card.props.className
  assert.match(cls, /gsp-save/, '基础样式')
  assert.match(cls, /gsp-head/, '当前 HEAD 要有高亮环')
  const body = flat(card)
  assert.match(body, /#3/, '最新一颗应编号为 #3（总数 3）')
  assert.match(body, /你在这里/)
  assert.match(body, /main/)
  assert.match(body, /v1\.0/, '标签名要显示（星标图形交给 CSS，不再用 ★ 字符）')
  // 标签/远程/合并的图形语义改由伪元素承担，卡片本身只放名字。
  const pillCls = []
  const walk = (n) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) { n.forEach(walk); return }
    if (typeof n.type === 'function' && EXPAND.has(n.type.name)) { walk(n.type(Object.assign({}, n.props))); return }
    if (n.props && typeof n.props.className === 'string') pillCls.push(n.props.className)
    ;(n.children || []).forEach(walk)
  }
  walk(card)
  assert.ok(pillCls.some(c => /\bgsp-tag\b/.test(c)), '标签徽标要带 gsp-tag 类，CSS 才能画菱形')
  assert.match(body, /\+10\/-2/)

  const merge = T.SaveCard({
    row: Object.assign({}, row, { index: 1, isHead: false, isMerge: true, refs: [] }),
    total: 3, t, gitMode: false, onOpen: () => {}, onGoFiles: () => {}, onCompare: () => {},
  })
  assert.match(flat(merge), /合并点/)
  assert.match(flat(merge), /#2/)

  const wip = T.SaveCard({
    row: { kind: 'wip', hash: 'wip', changed: 4 }, total: 3, t, gitMode: false,
    onOpen: () => {}, onGoFiles: () => {}, onCompare: () => {},
  })
  assert.match(wip.props.className, /gsp-wip/)
  const wipText = flat(wip)
  assert.match(wipText, /进行中/)
  assert.match(wipText, /进行中 · 4 处未存档改动/)
  assert.match(wipText, /去处理/)

  // 对比模式下才出现"与此对比"
  const cmpOn = flat(T.SaveCard({
    row, total: 3, t, gitMode: false, comparing: true,
    onOpen: () => {}, onGoFiles: () => {}, onCompare: () => {},
  }))
  assert.match(cmpOn, /与此对比/)
})

test('存档分类前缀：四个表情可选，且前缀能被识别并替换', () => {
  assert.equal(T.SAVE_CATS.length, 4)
  const emojis = T.SAVE_CATS.map(c => c.emoji)
  assert.deepEqual(emojis, ['✨', '🐛', '🧪', '🧹'])
  for (const c of T.SAVE_CATS) assert.ok(zh[c.key], c.key + ' 缺少文案')
  // ActionCard 里用的正则：只剥掉开头那一个前缀
  const strip = s => String(s || '').replace(/^(?:✨|🐛|🧪|🧹)\s*/, '')
  assert.equal(strip('✨ 加个按钮'), '加个按钮')
  assert.equal(strip('把 ✨ 换成 ✨ 图标'), '把 ✨ 换成 ✨ 图标')
})
test('版本树整体渲染（真实组合）：SVG 泳道 + 存档卡片 + 工具栏 + 活跃度条', () => {
  const commits = [
    { hash: 'a', parents: ['b'], refs: [{ type: 'head', name: 'main' }, { type: 'branch', name: 'main' }], subject: '第三次存档', files: 2, adds: 8, dels: 1, date: '2026-12-05T10:00:00+08:00', author: 'me' },
    { hash: 'b', parents: ['c'], refs: [{ type: 'tag', name: 'v1' }], subject: '第二次存档', files: 1, adds: 3, dels: 0, date: '2026-12-04T10:00:00+08:00', author: 'me' },
    { hash: 'c', parents: [], refs: [{ type: 'branch', name: 'try' }], subject: '第一次存档', files: 1, adds: 1, dels: 0, date: '2026-12-03T10:00:00+08:00', author: 'me' },
  ]
  const rows = [
    { kind: 'wip', hash: 'wip', lane: 0, colorIndex: 0, parents: ['a'], changed: 3 },
    { kind: 'commit', index: 0, hash: 'a', short: 'a', lance: 0, lane: 0, colorIndex: 0, parents: ['b'], subject: '第三次存档', isHead: true, refs: commits[0].refs, adds: 8, dels: 1, files: 2, date: commits[0].date },
    { kind: 'commit', index: 1, hash: 'b', short: 'b', lane: 1, colorIndex: 1, parents: ['c'], subject: '第二次存档', refs: commits[1].refs, adds: 3, dels: 0, files: 1, date: commits[1].date },
    { kind: 'commit', index: 2, hash: 'c', short: 'c', lane: 0, colorIndex: 0, parents: [], subject: '第一次存档', refs: commits[2].refs, adds: 1, dels: 0, files: 1, date: commits[2].date },
  ]
  const data = {
    ok: true, commits, tags: [{ name: 'v1' }], heat: [{ date: '2026-12-05', count: 2 }, { date: '2026-12-04', count: 1 }],
    graph: { rows }, empty: false,
  }
  const el = T.CommitGraph({
    api2: () => new Promise(() => {}), t, gitMode: false, snap: { summary: { changed: 3, files: 3, conflicts: 0 } },
    onStart: () => {}, onQuickSave: () => {}, onMutated: () => {}, onGoFiles: () => {},
    __initialData: data,
  })
  const text = flat(el)
  assert.match(text, /显示 3 颗存档/)
  assert.match(text, /#3/, '最新一颗编号应为 #3')
  assert.match(text, /#1/, '最老一颗编号应为 #1')
  assert.match(text, /✨|第三次存档/)
  assert.match(text, /最近三周的推进节奏|3 次存档/)
  const svg = JSON.stringify(el)
  assert.match(svg, /gsp-gsvg/)
  assert.match(svg, /^.*"path".*$/, '泳道要有折线/曲线')
  assert.match(svg, /gsp-wip/, '进行中节点要渲染成虚线卡片')
})

test('存档抽屉：四个读档入口 + 里程碑输入 + 收起', () => {
  const row = { hash: 'a', short: 'a1', subject: '第三次存档', index: 0, parents: ['b'], files: 2, author: 'me', date: '2026-12-05T10:00:00+08:00' }
  const el = T.SaveDrawer({
    api2: () => new Promise(() => {}), t, gitMode: false, row, total: 3, snap: {},
    base: null, onStart: () => {}, onMutated: () => {}, onSetBase: () => {},
    onCompare: () => {}, onClose: () => {}, onRestored: () => {},
  })
  const text = flat(el)
  assert.match(text, /从此处开新副本/)
  assert.ok(texts(el).includes('读档'))
  assert.ok(texts(el).includes('读档并新建存档'))
  assert.match(text, /所有已有存档都会保留。/)
  assert.match(text, /设为对比基准/)
  assert.match(text, /这次存档改了什么/)
  assert.match(text, /创建里程碑/)
  assert.match(text, /#3/)
})

test('打开旧存档时，读档提示沿用当前分支的存档编号', () => {
  const commits = [
    { hash: 'other', parents: ['old'] },
    { hash: 'current', parents: ['old'] },
    { hash: 'old', parents: [] },
  ]
  const graph = buildGraph({ commits, head: 'current', wip: true })
  const props = {
    api2: () => new Promise(() => {}), t, gitMode: false, initialOpenHash: 'old',
    snap: { head: { hash: 'current' } }, __initialData: { commits, graph },
  }
  const parts = texts(T.CommitGraph(props))
  assert.equal(parts.filter(s => s === '当前存档 #2 和其他已有存档都会保留。').length, 1)
  assert.ok(parts.includes('读档会把文件恢复到所选版本。'))

  // 切换到图外的存档或尚未提交的分支时，省略编号。
  for (const head of [{ hash: 'new' }, null]) {
    const refreshing = flat(T.CommitGraph({ ...props, snap: { head } }))
    assert.match(refreshing, /所有已有存档都会保留。/)
    assert.doesNotMatch(refreshing, /当前存档 #/)
  }
})
