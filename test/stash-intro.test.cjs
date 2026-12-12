// 草稿箱新手引导：文案要直白，动画要自带说明并始终播放。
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
const tzh = (key) => zh[key]
const ten = (key) => en[key]

function classesOf(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (node.props && node.props.className) out.push(...String(node.props.className).split(/\s+/))
  for (const child of node.children || []) classesOf(child, out)
  return out
}

function propValues(node, out = []) {
  if (!node || typeof node !== 'object') return out
  for (const value of Object.values(node.props || {})) {
    if (typeof value === 'string') out.push(value)
  }
  for (const child of node.children || []) propValues(child, out)
  return out
}

test('草稿箱主描述：说清“收起来、恢复原样、随时放回”', () => {
  assert.equal(zh['stash.hint'], '把当前改动先收起来，项目立刻恢复原样；需要时随时一键放回。')
  assert.equal(en['stash.hint'], 'Set your changes aside to restore a clean workspace, and bring them back anytime.')
  for (const key of ['actions.stash', 'stash.saveFirst', 'home.files.smallStash', 'home.stash.add']) {
    assert.equal(zh[key], '收进草稿箱', key + ' 应统一用口语化的存入动作')
  }
  for (const key of ['actions.stashPop', 'stash.pop']) {
    assert.equal(zh[key], '放回项目中', key + ' 应统一用口语化的恢复动作')
  }
  assert.equal(en['actions.stash'], 'Move to drafts')
  assert.equal(en['actions.stashPop'], 'Put back into project')
})

test('动画文案：中英都有，且带无障碍说明', () => {
  for (const key of ['stash.anim.project', 'stash.anim.drafts', 'stash.anim.clean', 'stash.anim.back', 'stash.anim.aria']) {
    assert.ok(zh[key], '中文缺 ' + key)
    assert.ok(en[key], '英文缺 ' + key)
    assert.notEqual(zh[key], en[key], key + ' 中英不能写成一样')
  }
  assert.match(zh['stash.anim.aria'], /草稿箱/)
  assert.match(en['stash.anim.aria'], /drafts box/i)
})

test('动画结构：SVG 自带角色与说明，两个色块、对勾、草稿箱齐全', () => {
  const svg = T.StashIntroAnim({ t: tzh })
  assert.equal(svg.type, 'svg')
  assert.equal(svg.props.viewBox, '0 0 240 84')
  assert.equal(svg.props.role, 'img')
  assert.equal(svg.props['aria-label'], zh['stash.anim.aria'])

  const classes = classesOf(svg)
  assert.equal(classes.filter((c) => c === 'gsp-sa-chip').length, 2, '应有 2 个代表改动的色块')
  assert.ok(classes.includes('gsp-sa-check'), '收起后应有对勾')
  assert.ok(classes.includes('gsp-sa-clean'), '应有“恢复原样”标签')
  assert.ok(classes.includes('gsp-sa-back'), '应有“随时放回”标签')
  assert.equal(classes.filter((c) => c === 'gsp-sa-status').length, 2, '状态标签只保留两个、互相轮换')
})

function findAll(node, pred, out = []) {
  if (node == null || node === false) return out
  if (Array.isArray(node)) { node.forEach(n => findAll(n, pred, out)); return out }
  if (typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  if (node.children) node.children.forEach(n => findAll(n, pred, out))
  return out
}

function textOf(node) {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node !== 'object') return ''
  return (node.children || []).map(textOf).join('')
}

const snap = {
  entries: [
    { path: 'src/a.js', state: 'modified' },
    { path: 'notes', state: 'untracked', dir: true },
    { path: 'secret.env', state: 'ignored', ignored: true },
    { path: 'clean.txt', state: 'clean' },
    { path: 'src/b.js', state: 'conflict' },
    null,
  ],
  stats: { byPath: { 'src/a.js': { adds: 2, dels: 1 }, 'src/b.js': { adds: 0, dels: 3 } } },
}

test('可收起的条目：保留改动和未跟踪目录，排除忽略/干净项', () => {
  const entries = T.stashChangedEntries(snap)
  assert.deepEqual(entries.map(e => e.path), ['src/a.js', 'notes', 'src/b.js'])

  const picked = T.stashPicked(entries, new Set(['notes']))
  assert.deepEqual(picked.map(e => e.path), ['src/a.js', 'src/b.js'])
  assert.deepEqual(T.stashInputFor(entries, new Set()), {})
  assert.deepEqual(T.stashInputFor(entries, new Set(['notes'])), { paths: ['src/a.js', 'src/b.js'] })
})

test('选文件区：默认全选，一键全选/取消，按钮按勾选数量收起', () => {
  const calls = []
  const tree = T.StashComposer({
    t: tzh, gitMode: false, snap, onStash: input => calls.push(input),
  })
  const text = textOf(tree)
  assert.match(text, /可收起的改动/)
  assert.match(text, /全选/)
  assert.match(text, /已选 3\/3/)
  assert.match(text, /收进草稿箱（3）/)

  const checks = findAll(tree, n => n.type === 'input')
  assert.equal(checks.length, 4, '全选 + 三个文件')
  assert.ok(checks.every(n => n.props.checked === true), '默认全部勾选')
  const all = findAll(tree, n => String(n.props && n.props.className).includes('gsp-stash-all'))[0]
  assert.ok(all, '缺少全选开关')

  findAll(tree, n => n.type === 'button' && textOf(n).includes('收进草稿箱'))[0].props.onClick()
  assert.deepEqual(calls, [{}], '全部勾选时走整仓 stash')
})

test('选文件区空状态也保留栏目标题，避免和草稿清单混淆', () => {
  const tree = T.StashComposer({ t: tzh, gitMode: false, snap: { entries: [] }, onStash: () => {} })
  const text = textOf(tree)
  assert.match(text, /可收起的改动/)
  assert.match(text, /当前没有可收起的改动/)
})

test('草稿清单：没有草稿也显示标题和空提示', () => {
  const empty = T.StashDrafts({ t: tzh, items: [], busy: '', onPreview: () => {}, onRun: () => {} })
  const text = textOf(empty)
  assert.match(text, /草稿清单/)
  assert.match(text, /还没有草稿/)
  assert.equal(findAll(empty, n => String(n.props && n.props.className).includes('gsp-stash-item')).length, 0)

  const loading = T.StashDrafts({ t: tzh, items: null, busy: '', onPreview: () => {}, onRun: () => {} })
  assert.match(textOf(loading), /草稿清单/)
  assert.match(textOf(loading), /加载中/)
})

test('草稿清单：有草稿时显示数量、条目和操作', () => {
  const calls = []
  const target = { ref: 'stash@{0}', oid: 'a'.repeat(40), subject: '切换分支前' }
  const tree = T.StashDrafts({
    t: tzh,
    items: [{ ...target, files: 2, adds: 5, dels: 1, date: '2026-12-09T21:00:00+08:00' }],
    busy: '',
    onPreview: (ref, oid, subject) => calls.push(['preview', { ref, oid, subject }]),
    onRun: (key, input) => calls.push([key, input]),
  })
  const text = textOf(tree)
  assert.match(text, /草稿清单/)
  assert.match(text, /共 1 条/)
  assert.match(text, /stash@\{0\}/)
  assert.match(text, /切换分支前/)
  assert.match(text, /2 个文件/)

  const buttons = findAll(tree, n => n.type === 'button')
  buttons.find(n => textOf(n) === '看内容').props.onClick()
  assert.deepEqual(calls, [['preview', target]])
  buttons.find(n => textOf(n) === '放回项目中').props.onClick()
  assert.deepEqual(calls[1], ['stashPop', target])
  buttons.find(n => textOf(n) === zh['stash.apply']).props.onClick()
  buttons.find(n => textOf(n) === zh['stash.drop']).props.onClick()
  assert.deepEqual(calls.slice(2), [['stashApply', target], ['stashDrop', target]])
})

test('草稿箱常驻导览：动画与选文件区同时存在，不随列表清空', () => {
  const guide = T.StashGuide({ t: tzh, gitMode: false, snap, onStash: () => {} })
  assert.equal(findAll(guide, n => n.type === T.StashIntroAnim).length, 1, '导览里缺少动画')
  assert.equal(findAll(guide, n => n.type === T.StashComposer).length, 1, '导览里缺少选文件区')

  const guideAt = clientSrc.indexOf('const guide = h(StashGuide')
  const listAt = clientSrc.indexOf('h(StashDrafts', guideAt)
  assert.ok(guideAt > 0 && listAt > guideAt, '导览和草稿清单必须在同一面板里常驻')
})

test('动画样式：4.5s 循环 + 主题变量 + 始终播放', () => {
  const css = T.GSP_CSS
  assert.match(css, /\.gsp-stash-intro\{[^}]*width:240px/)
  assert.match(css, /animation:gsp-sa-fly 4\.5s/)
  assert.match(css, /@keyframes gsp-sa-check/)
  assert.match(css, /@keyframes gsp-sa-clean/)
  assert.match(css, /@keyframes gsp-sa-back/)

  assert.doesNotMatch(css, /prefers-reduced-motion/, '不应再按系统设置停播动画')
  assert.doesNotMatch(css, /\.gsp-sa-[^{]*\{[^}]*animation:\s*none/, '草稿箱动画应始终播放')
  assert.match(css, /\.gsp-spinner\{[^}]*animation:gsp-spin/, '请稍候转圈应始终旋转')
  assert.doesNotMatch(css, /\.gsp-spinner\{[^}]*animation:\s*none/)

  const values = propValues(T.StashIntroAnim({ t: tzh }))
  for (const token of ['var(--gsp-accent)', 'var(--gsp-teal)', 'var(--gsp-success)', 'var(--gsp-surface)', 'var(--gsp-border2)']) {
    assert.ok(values.includes(token), '动画没有使用主题变量 ' + token)
  }
  for (const value of values.filter((v) => /^#[0-9a-f]{3,8}$/i.test(v))) {
    assert.fail('不要写死颜色：' + value)
  }
})
