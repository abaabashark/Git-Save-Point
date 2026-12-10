// 「撤回刚才这次存档」的客户端交互测试：确认 / 取消 / 防双击，以及不可撤回状态的入口隐藏。
// 用带状态的假 hooks 渲染，不启动真实 React。
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const clientSrc = readFileSync(join(__dirname, '..', 'client.js'), 'utf8')

function makeClient() {
  let loaded = null
  const slots = []
  let cursor = 0
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(init) {
      const slot = cursor++
      if (!(slot in slots)) slots[slot] = typeof init === 'function' ? init() : init
      return [slots[slot], value => { slots[slot] = typeof value === 'function' ? value(slots[slot]) : value }]
    },
    useEffect: () => {},
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useRef: value => ({ current: value }),
  }
  const requireFn = name => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  }
  const window = { __ModuleLoader__: { load(def) { loaded = def } } }
  new Function('window', 'require', 'document', clientSrc)(window, requireFn, { body: {} })
  const T = loaded.factory(requireFn).__test
  const t = key => (T.DICTS.zh[key] === undefined ? key : T.DICTS.zh[key])
  const render = fn => { cursor = 0; return fn() }
  return { T, t, render }
}

function textOf(node) {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (typeof node !== 'object') return ''
  return (node.children || []).map(textOf).join(' ')
}

function findAll(node, pred, out = []) {
  if (node == null || node === false) return out
  if (Array.isArray(node)) { node.forEach(n => findAll(n, pred, out)); return out }
  if (typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  if (node.children) node.children.forEach(n => findAll(n, pred, out))
  return out
}

const buttons = tree => findAll(tree, n => n.type === 'button')
const byText = (tree, text) => buttons(tree).filter(n => textOf(n).includes(text))

const headSnap = {
  root: 'C:/repo', branch: 'main', detached: false, emptyRepo: false,
  headState: { mode: 'attached' }, head: { hash: 'a' },
  summary: { staged: 1, changed: 1, untracked: 0, conflicts: 0 },
}

const row = {
  hash: 'a', short: 'a', subject: '修复登录页', index: 0, parents: ['b'],
  files: 1, author: 'me', date: '2026-12-09T10:00:00+08:00',
}

function drawerProps(t, extra = {}) {
  return Object.assign({
    api2: () => new Promise(() => {}), t, gitMode: false,
    row, total: 3, snap: headSnap, base: null,
    onStart: () => {}, onMutated: () => {}, onSetBase: () => {},
    onCompare: () => {}, onClose: () => {}, onRestored: () => {},
  }, extra)
}

test('抽屉：HEAD 行显示撤回入口，确认文案带原说明，取消只收起确认', () => {
  const { T, t, render } = makeClient()
  let tree = render(() => T.SaveDrawer(drawerProps(t, { onUndoLastSave: () => new Promise(() => {}) })))
  assert.match(textOf(tree), /撤回刚才这次存档（保留代码）/)
  assert.match(textOf(tree), /git reset --soft HEAD~1/)

  byText(tree, '撤回刚才这次存档（保留代码）')[0].props.onClick()
  tree = render(() => T.SaveDrawer(drawerProps(t, { onUndoLastSave: () => new Promise(() => {}) })))
  const text = textOf(tree)
  assert.match(text, /撤回『修复登录页』这次存档？/)
  assert.match(text, /你的文件会保持现在的样子，已经选入存档的内容也会保留。/)
  assert.equal(byText(tree, '确认撤回').length, 1)
  assert.equal(byText(tree, '取消').length, 1)

  byText(tree, '取消')[0].props.onClick()
  tree = render(() => T.SaveDrawer(drawerProps(t, { onUndoLastSave: () => new Promise(() => {}) })))
  assert.doesNotMatch(textOf(tree), /确认撤回/)
  assert.ok(buttons(tree).some(button => textOf(button) === '读档'))
})

test('抽屉：确认后禁用重复点击，双击只调用一次撤回接口', async () => {
  const { T, t, render } = makeClient()
  let calls = 0
  const props = drawerProps(t, {
    onUndoLastSave: () => { calls++; return new Promise(() => {}) },
  })
  let tree = render(() => T.SaveDrawer(props))
  byText(tree, '撤回刚才这次存档（保留代码）')[0].props.onClick()
  tree = render(() => T.SaveDrawer(props))
  const confirm = byText(tree, '确认撤回')[0]
  confirm.props.onClick()
  tree = render(() => T.SaveDrawer(props))
  const busy = byText(tree, '正在撤回…')[0]
  assert.ok(busy, '撤回进行中应显示进度文案')
  assert.equal(busy.props.disabled, true)
  assert.equal(calls, 1)
  // 真实双击的第二次点击即使落到旧闭包，也会被 undoBusy 拦住。
  busy.props.onClick()
  assert.equal(calls, 1)
})

test('抽屉：非 HEAD、合并提交、游离 HEAD 不显示撤回入口', () => {
  const { T, t, render } = makeClient()
  const cases = [
    Object.assign({}, row, { hash: 'b' }),
    Object.assign({}, row, { parents: ['b', 'c'] }),
  ]
  for (const r of cases) {
    const tree = render(() => T.SaveDrawer(drawerProps(t, { row: r, onUndoLastSave: () => {} })))
    assert.doesNotMatch(textOf(tree), /撤回刚才这次存档/)
  }
  const detached = render(() => T.SaveDrawer(drawerProps(t, {
    snap: Object.assign({}, headSnap, { detached: true }),
    onUndoLastSave: () => {},
  })))
  assert.doesNotMatch(textOf(detached), /撤回刚才这次存档/)
})
