// 版本树必须是"真的地铁图"：左轨道 + 右存档条逐行对齐，而不是堆叠卡片。
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const clientSrc = readFileSync(join(__dirname, '..', 'client.js'), 'utf8')
const graphLib = require(join(__dirname, '..', 'lib', 'git-graph.cjs'))

function loadClient() {
  let loaded = null
  const window = { __ModuleLoader__: { load(def) { loaded = def } } }
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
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
  new Function('window', 'require', 'document', clientSrc)(window, requireFn, { body: {}, hidden: false })
  return loaded.factory(requireFn)
}

const mod = loadClient()
const T = mod.__test
const t = key => (T.DICTS.zh[key] === undefined ? key : T.DICTS.zh[key])

/** 递归遍历：函数组件会被实例化一层（真实 React 也是这么展开的）。 */
function findAll(node, pred, out = []) {
  if (node == null || node === false) return out
  if (Array.isArray(node)) { node.forEach(n => findAll(n, pred, out)); return out }
  if (typeof node !== 'object') return out
  if (typeof node.type === 'function') {
    try { findAll(node.type(node.props || {}), pred, out) } catch (err) { /* 组件需要真实 hooks 时跳过 */ }
    return out
  }
  if (pred(node)) out.push(node)
  for (const child of node.children || []) findAll(child, pred, out)
  return out
}

function byClass(tree, cls) {
  return findAll(tree, n => typeof n.props.className === 'string'
    && n.props.className.split(/\s+/).indexOf(cls) >= 0)
}

function commit(hash, parents, extra) {
  return {
    hash, short: hash.slice(0, 7), parents: parents || [], author: 'dent', date: '2026-12-06T10:00:00+08:00',
    decor: '', subject: 'commit ' + hash.slice(0, 4), files: 2, adds: 10, dels: 3, refs: [], ...(extra || {}),
  }
}

function fixture() {
  const commits = [
    commit('aaaa1111', ['bbbb2222'], { refs: [{ type: 'head', name: 'HEAD', head: true }] }),
    commit('bbbb2222', ['cccc3333', 'dddd4444'], { refs: [{ type: 'branch', name: 'main' }] }),
    commit('cccc3333', ['eeee5555']),
    commit('dddd4444', ['eeee5555'], { refs: [{ type: 'branch', name: 'try' }] }),
    commit('eeee5555', [], { refs: [{ type: 'tag', name: 'v1' }, { type: 'remote', name: 'origin/main' }] }),
  ]
  const built = graphLib.buildGraph({ commits, head: 'aaaa1111', wip: { changed: 3, files: 3 }, primaryBranch: 'main' })
  return { commits, graph: built, head: 'aaaa1111', heat: [], tags: [{ name: 'v1' }], changed: 3, aheadBehind: { ahead: 1, behind: 0 }, branch: 'main' }
}

function render(data, props = {}) {
  return T.CommitGraph({
    api2: async () => ({ ok: true }), t, gitMode: false, snap: { summary: { changed: 3 } },
    onStart: () => {}, onQuickSave: () => {}, onMutated: () => {}, onGoFiles: () => {}, refreshKey: 0,
    __initialData: data, ...props,
  })
}

test('版本树渲染成地铁图：一条 SVG 轨道 + 绝对定位的存档条', () => {
  const data = fixture()
  const tree = render(data)
  const rows = data.graph.rows
  assert.equal(byClass(tree, 'gsp-gtrack').length, 1, '应该有唯一的轨道容器')
  const svgs = findAll(tree, n => n.type === 'svg' && n.props.className === 'gsp-gsvg')
  assert.equal(svgs.length, 1, '轨道只用一个连续 SVG，而不是每行一段')
  const slots = byClass(tree, 'gsp-slot-abs')
  assert.equal(slots.length, rows.length, '每个节点对应一条存档条')
  rows.forEach((r, i) => {
    assert.equal(slots[i].props.style.top, r.y + 3)
    assert.equal(slots[i].props.style.height, T.ROW_H - 8)
    assert.ok(slots[i].props.style.left >= 12, '卡片要避开左侧轨道列')
  })
  const wires = byClass(tree, 'gsp-wires')
  assert.equal(wires.length, 1)
  const paths = findAll(wires[0], n => n.type === 'path')
  assert.ok(paths.length >= rows.length - 1, '父链连线数量应覆盖每一行')
  paths.forEach(p => assert.match(p.props.d, /^M[-\d.]+ [-\d.]+[LC]/))
})

test('从最近存档直达指定节点的抽屉，仍由原撤回确认处理', () => {
  const data = fixture()
  const snap = { head: { hash: data.head }, branch: 'main', summary: {} }
  const tree = render(data, { initialOpenHash: data.head, snap })
  const drawer = byClass(tree, 'gsp-drawer')[0]
  assert.ok(drawer)
  assert.equal(byClass(drawer, 'gsp-icon-undo').length, 1)
  assert.equal(byClass(drawer, 'gsp-attn').length, 0, '打开抽屉不触发撤回确认或执行')
  assert.equal(byClass(render(data, { initialOpenHash: 'missing', snap }), 'gsp-drawer').length, 0)
})

test('节点图形：HEAD 虚线圈、合并双环、WIP 虚线环都是纯 SVG', () => {
  const data = fixture()
  const tree = render(data)
  const knobs = byClass(tree, 'gsp-knobs')
  assert.equal(knobs.length, 1)
  const groups = findAll(knobs[0], n => n.type === 'g' && n.props.className !== 'gsp-knobs')
  assert.equal(groups.length, data.graph.rows.length)
  for (const g of groups) {
    const circles = findAll(g, n => n.type === 'circle')
    assert.equal(findAll(g, n => n.type === 'text').length, 0, '节点不能用字体图形（emoji/文字）')
    assert.ok(circles.some(c => c.props.r === 4.8 || c.props.r === 1.9), '每个节点都有实心点')
  }
  const rows = data.graph.rows
  const headIndex = rows.findIndex(r => r.isHead)
  const wipIndex = rows.findIndex(r => r.kind === 'wip')
  const mergeIndex = rows.findIndex(r => r.isMerge)
  assert.ok(headIndex >= 0 && wipIndex >= 0 && mergeIndex >= 0, '夹具应同时含 HEAD / 未存档 / 合并提交')
  assert.ok(findAll(groups[headIndex], n => n.type === 'circle' && n.props.r === 9.4).length === 1, 'HEAD 要有虚线环')
  assert.ok(findAll(groups[wipIndex], n => n.type === 'circle').some(c => c.props.strokeDasharray === '2.5 2.5'), '未存档节点用虚线环')
  assert.ok(findAll(groups[mergeIndex], n => n.type === 'circle' && n.props.r === 7.4).length === 1, '合并提交要有双环')
})

test('存档条不再用字体图形：标签/远程/合并徽标改由 CSS 形状承担', () => {
  assert.ok(!/★/.test(clientSrc), '不应再用 ★ 表示 tag')
  assert.ok(!/☁/.test(clientSrc), '不应再用 ☁ 表示远程')
  assert.match(T.GSP_MAP_CSS, /\.gsp-pill\.gsp-tag::before/)
  assert.match(T.GSP_MAP_CSS, /\.gsp-pill\.gsp-remote::before/)
  assert.match(T.GSP_MAP_CSS, /\.gsp-pill\.gsp-merge::before/)
  assert.match(T.GSP_MAP_CSS, /\.gsp-slot-abs\{position:absolute/)
  assert.match(T.GSP_MAP_CSS, /var\(--gsp-/)
})

test('存档条左侧竖线用轨道颜色，方便一眼看出属于哪条分支', () => {
  const data = fixture()
  const tree = render(data)
  const cards = byClass(tree, 'gsp-save')
  assert.ok(cards.length >= data.graph.rows.length, '每条存档都要渲染出卡片本身')
  for (const slot of byClass(tree, 'gsp-slot-abs')) {
    const row = data.graph.rows.find(row => row.hash === slot.props['data-hash'])
    const [card] = byClass(slot, 'gsp-save')
    assert.equal(card.props.style.borderLeftColor, T.laneColor(row.colorIndex ?? row.lane))
  }
  const distinct = new Set(cards.map(c => c.props.style.borderLeftColor))
  assert.ok(distinct.size >= 2, '不同分支的存档条颜色应该不同')
})
