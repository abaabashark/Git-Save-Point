'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
process.env.GIT_SAVE_POINT_NO_WATCH = '1'

// Render the real panel with stateful hooks, skipping only polling and DOM effects.
// Forward all requests to the registered plugin route for this temporary repository.
async function panel(ctx, root, lang, drawer = false, options = {}) {
  let route, def, slots, cursor, mountEffects, tool
  const requests = [], actions = []
  const host = await import('../index.js')
  host.apply({
    workingDirectory: { defaultDirectory: root }, sessions: { get: () => undefined },
    tools: { register(value) { tool = value } },
    connection: { fetch: { register(spec) { route = spec } } },
    effect(fn) { ctx.after(fn()) },
  })
  const bridge = (_, init) => {
    const body = JSON.parse(init.body)
    actions.push(body.action)
    const res = options.intercept?.(body) ?? route.fetch({ json: async () => body })
    requests.push(res)
    return res
  }
  const states = new Map()
  let mountingDrawer = drawer
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect(fn) { if (mountingDrawer || mountEffects) fn() }, useCallback: fn => fn, useMemo: fn => fn(),
    useState(init) {
      const current = slots, i = cursor++
      if (!(i in current)) current[i] = typeof init === 'function' ? init() : init
      return [current[i], value => { current[i] = typeof value === 'function' ? value(current[i]) : value }]
    },
    useRef(init) { return slots[cursor++] ||= { current: init } },
  }
  const req = id => { if (id === 'react') return React; throw Error(id) }
  const src = fs.readFileSync(path.resolve(__dirname, '../client.js'), 'utf8')
  new Function('window', 'require', 'document', 'fetch', src)(
    { __ModuleLoader__: { load(d) { def = d } } }, req, { body: {} }, bridge)
  const T = def.factory(req).__test
  const t = key => T.DICTS[lang][key] ?? key
  const id = 'panel-test'
  if (options.proposal) {
    const queued = await tool.execute(options.proposal, { sessionId: id })
    assert.ok(queued.ok, queued.message)
  }
  const snap = await route.fetch({ json: async () => ({ action: 'snapshot', sessionId: id }) })
  const { snapshot, proposals } = await snap.json()
  Object.assign(T.storeFor(id), { snap: snapshot, proposals })
  const view = drawer
    ? { type: T.SaveDrawer, props: { t, row: snapshot.head, total: 1, snap: snapshot, api2: T.makeApi(id) } }
    : { type: T.GitSavePointPanel, props: { t, gspSessionId: id } }
  function render() {
    const nodes = []
    function walk(n, k) {
      if (Array.isArray(n)) return n.map((c, i) => walk(c, k + '/' + (c?.props?.key ?? i))).join('')
      if (!n || typeof n !== 'object') return typeof n === 'string' ? n : ''
      if (typeof n.type === 'function') {
        k += '/' + n.type.name
        mountEffects = ['RecoveryPanel', 'StashPanel', 'CommitGraph', 'SaveDrawer'].includes(n.type.name) && !states.has(k)
        if (!states.has(k)) states.set(k, [])
        slots = states.get(k)
        cursor = 0
        return walk(n.type({ ...n.props, children: n.children }), k)
      }
      const text = walk(n.children, k + '/' + n.type)
      nodes.push({ ...n, text })
      return text
    }
    walk(view, 'root')
    return nodes
  }
  function find(predicate) {
    const node = render().find(predicate)
    assert.ok(node, 'control missing')
    return node
  }
  const settle = async () => { await Promise.all(requests); await new Promise(resolve => setImmediate(resolve)) }
  if (drawer) {
    find(n => n.props?.className === 'gsp-drawer')
    mountingDrawer = false
    await settle()
  }
  return {
    t, settle, render, actions, find, button: text => find(n => n.type === 'button' && n.text === text).props,
    expand: dir => find(n => n.type === 'button' && n.props?.['aria-expanded'] === false && n.text.startsWith(dir)).props.onClick(),
    pick: file => find(n => n.type === 'input' && n.props?.['aria-label'] === file).props.onChange(),
    drawerText: () => find(n => n.props?.className === 'gsp-drawer').text,
  }
}

module.exports = { panel }
