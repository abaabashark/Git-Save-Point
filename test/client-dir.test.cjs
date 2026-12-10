// 客户端：工作区根不是仓库时，引导区要给出"下钻选目录"的选择器。
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const clientSrc = readFileSync(join(__dirname, '..', 'client.js'), 'utf8')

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

function findAll(node, pred, out = []) {
  if (node == null || node === false) return out
  if (Array.isArray(node)) { node.forEach(n => findAll(n, pred, out)); return out }
  if (typeof node !== 'object') return out
  if (typeof node.type === 'function') {
    try { findAll(node.type(node.props || {}), pred, out) } catch { /* 需要真 hooks 时跳过 */ }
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

function textOf(node) {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node !== 'object') return ''
  return (node.children || []).map(textOf).join('')
}

test('未初始化仓库的引导区里嵌了目录选择器（不再只有"一键开启"）', () => {
  const api2 = async () => ({ ok: true, dir: '/tmp', root: '/tmp', rel: [], dirs: [], repos: [] })
  const tree = T.NotRepoGuide({ t, api2, refresh: () => {} })
  const picks = byClass(tree, 'gsp-dirpick')
  assert.equal(picks.length, 1, '引导区应包含目录选择器')
  const pick = T.RepoPicker({ t, api2 })
  assert.match(textOf(pick), /选择要管理的仓库目录/)
  assert.match(textOf(pick), /仓库在下一级/)
  // 选中的目录若不是仓库，底部按钮就在那个目录里初始化
  assert.ok(clientSrc.includes("api2('initRepo', { dir: target })"), '选择器要能在选中目录里初始化')
})

test('切换仓库成功后立刻应用返回的快照（不等下一次刷新）', () => {
  assert.match(clientSrc, /function applySnapshot\(sessionId, snap, version, config(?:, proposals, latestAgentRecovery)?\)/)
  assert.match(clientSrc, /applySnapshot\(sessionId, out\.snapshot, out\.version, out\.config\)/)
  assert.match(clientSrc, /function NotRepoGuide\(\{ t, api2, refresh, apply \}\)/)
  // 顶部 chip 是动作文案，不再直接显示目录名
  assert.match(clientSrc, /fmt\(t, 'dir\.changeRepo'\)/)
  assert.doesNotMatch(clientSrc, /pop\(\) \|\| fmt\(t, 'dir\.switch'\)/)
})

test('选择器会调用 browse / selectRepo，并支持回到上一级', () => {
  assert.match(clientSrc, /api2\('browse'/)
  assert.match(clientSrc, /api2\('selectRepo', \{ dir: target \}\)/)
  assert.match(clientSrc, /dir\.up/)
  // 点仓库行直接切换（不需要再点底部按钮）；点普通目录行=进入该目录（下钻）
  assert.match(clientSrc, /if \(d\.isRepo\) \{/)
  assert.match(clientSrc, /action\('select', d\.path\)/)
  assert.match(clientSrc, /load\(d\.path\)/)
  assert.match(clientSrc, /'dir\.enter'/)
  const tree = T.RepoPicker({ t, api2: async () => ({ ok: true, dirs: [], rel: [] }), compact: true })
  assert.equal(byClass(tree, 'gsp-dirpick-compact').length, 1, '面板内切换目录用 compact 版')
})

test('目录选择相关文案中英成对，且没有裸露 key', () => {
  const keys = Object.keys(T.DICTS.zh).filter(k => k.indexOf('dir.') === 0 || k === 'common.failed')
  assert.ok(keys.length >= 12, '至少 12 条目录文案，实际 ' + keys.length)
  for (const k of keys) {
    assert.ok(T.DICTS.en[k], '英文缺 ' + k)
    assert.notEqual(T.DICTS.zh[k], k, '中文不应是裸 key：' + k)
    assert.notEqual(T.DICTS.en[k], k, '英文不应是裸 key：' + k)
  }
  assert.match(T.DICTS.zh['dir.found'], /\{n\}/)
  assert.match(T.DICTS.en['dir.found'], /\{n\}/)
})

test('顶栏仓库胶囊显示仓库名，展开后就地提供 RepoPicker', () => {
  const calls = []
  const props = { t, snap: { repo: true, root: 'C:/dev/project', branch: 'main' }, onMenu: key => calls.push(key) }
  const head = T.CompactHeader(props)
  const trigger = byClass(head, 'gsp-cwd')[0]
  assert.match(textOf(trigger), /project/)
  assert.match(trigger.props.title, /更换代码仓/)
  assert.equal(trigger.props['aria-expanded'], false)
  trigger.props.onClick()
  assert.deepEqual(calls, ['repo'])
  const opened = T.CompactHeader({ ...props, menu: 'repo', repoPicker: T.RepoPicker({ t, compact: true }) })
  assert.equal(byClass(opened, 'gsp-dirpick-compact').length, 1)
  assert.equal(byClass(T.CompactHeader({ ...props, snap: { repo: false } }), 'gsp-cwd').length, 0)
})
