'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const H = require('./helpers.cjs')
process.env.GIT_SAVE_POINT_NO_WATCH = '1'

// Render the real panel with stateful hooks, skipping only polling and DOM effects.
// Forward all requests to the registered plugin route for this temporary repository.
async function panel(ctx, root, lang, drawer = false) {
  let route, def, slots, cursor
  const requests = []
  const host = await import('../index.js')
  host.apply({
    workingDirectory: { defaultDirectory: root }, sessions: { get: () => undefined },
    connection: { fetch: { register(spec) { route = spec } } },
    effect(fn) { ctx.after(fn()) },
  })
  const bridge = (_, init) => {
    const res = route.fetch({ json: async () => JSON.parse(init.body) })
    requests.push(res)
    return res
  }
  const states = new Map()
  let mountingDrawer = drawer
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect(fn) { if (mountingDrawer) fn() }, useCallback: fn => fn, useMemo: fn => fn(),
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
  const id = 'ignored-ui'
  const snap = await route.fetch({ json: async () => ({ action: 'snapshot' }) })
  const snapshot = (await snap.json()).snapshot
  T.storeFor(id).snap = snapshot
  const view = drawer
    ? { type: T.SaveDrawer, props: { t, row: snapshot.head, total: 1, snap: snapshot, api2: T.makeApi(id) } }
    : { type: T.GitSavePointPanel, props: { t, gspSessionId: id } }
  function find(predicate) {
    const nodes = []
    function walk(n, k) {
      if (Array.isArray(n)) return n.map((c, i) => walk(c, k + '/' + (c?.props?.key ?? i))).join('')
      if (!n || typeof n !== 'object') return typeof n === 'string' ? n : ''
      if (typeof n.type === 'function') {
        k += '/' + n.type.name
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
    const node = nodes.find(predicate)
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
    t, settle, button: text => find(n => n.type === 'button' && n.text === text).props,
    expand: dir => find(n => n.type === 'button' && n.props?.['aria-expanded'] === false && n.text.startsWith(dir)).props.onClick(),
    pick: file => find(n => n.type === 'input' && n.props?.['aria-label'] === file).props.onChange(),
    drawerText: () => find(n => n.props?.className === 'gsp-drawer').text,
  }
}

for (const lang of ['zh', 'en']) {
  test('文件树 ' + lang + '：忽略项和混选均禁用恢复、丢弃，取消勾选后可操作已跟踪文件', async ctx => {
    const root = H.makeRepo()
    ctx.after(() => H.cleanup(root))
    const git = (...args) => H.gitSync(root, args)
    H.writeFile(root, 'tracked.txt', 'base\n')
    git('add', 'tracked.txt')
    H.writeFile(root, '.gitignore', 'local.env\nprivate/\ntracked.txt\n')
    git('add', '.gitignore')
    git('commit', '-qm', 'base')
    const head = git('rev-parse', 'HEAD')
    const bytes = Buffer.from([0x00, 0xff, 0x0d, 0x0a])
    const local = H.writeFile(root, 'local.env', bytes)
    const nested = H.writeFile(root, 'private/config', bytes)
    const tracked = H.writeFile(root, 'tracked.txt', 'edit\n')
    const { t, button, pick, expand, settle } = await panel(ctx, root, lang)
    button(t('tree.viewAll')).onClick()
    pick('local.env')
    const checkDisabled = suffix => {
      for (const key of ['home.files.restore', 'home.files.discard']) {
        const name = t(key + suffix)
        assert.equal(button(name).disabled, true, name)
      }
    }
    checkDisabled('')
    pick('tracked.txt')
    button('Git').onClick()
    checkDisabled('.git')
    pick('local.env')
    expand('private')
    await settle()
    pick('private/config')
    checkDisabled('.git')
    pick('private/config')
    if (lang === 'zh') button(t('bench.plain')).onClick()
    const normal = button(t(lang === 'zh' ? 'home.files.restore' : 'home.files.discard.git'))
    assert.ok(!normal.disabled)
    await normal.onClick()
    const confirm = button(t('confirm.execute'))
    assert.ok(!confirm.disabled)
    await confirm.onClick()
    await settle()
    assert.deepEqual(fs.readFileSync(local), bytes)
    assert.deepEqual(fs.readFileSync(nested), bytes)
    assert.equal(fs.readFileSync(tracked, 'utf8'), 'base\n')
    assert.equal(git('show', ':tracked.txt'), 'base\n')
    assert.equal(git('rev-parse', 'HEAD'), head)
    const ref = git('for-each-ref', '--format=%(refname)', 'refs/git-save-point/recoveries').trim()
    assert.ok(ref)
    assert.doesNotMatch(git('ls-tree', '-r', '--name-only', ref), /local\.env|private\//)
  })
}

test('确认丢弃前另一个进程暂存了新文件，旧预览不能覆盖新的工作区内容', async ctx => {
  const root = H.makeRepo()
  ctx.after(() => H.cleanup(root))
  const git = (...args) => H.gitSync(root, args)
  git('commit', '--allow-empty', '-qm', 'base')
  const head = git('rev-parse', 'HEAD')
  const file = H.writeFile(root, 'new.txt', 'before\n')
  const { t, button, pick, settle } = await panel(ctx, root, 'zh')
  pick('new.txt')
  await button(t('home.files.discard')).onClick()
  const confirm = button(t('confirm.execute'))
  git('add', 'new.txt')
  fs.writeFileSync(file, 'after\n')
  const out = await confirm.onClick()
  await settle()
  assert.equal(fs.readFileSync(file, 'utf8'), 'after\n')
  assert.equal(git('show', ':new.txt'), 'before\n')
  assert.equal(git('rev-parse', 'HEAD'), head)
  assert.equal(git('for-each-ref', 'refs/git-save-point/recoveries'), '')
  assert.equal(out.ok, false)
  await button(t('result.retry')).onClick()
  assert.ok(!button(t('confirm.execute')).disabled)
  assert.equal(fs.readFileSync(file, 'utf8'), 'after\n')
})

test('历史详情单文件还原失败时显示宿主的备份错误，保留当前文件', async ctx => {
  const root = H.makeRepo()
  ctx.after(() => H.cleanup(root))
  const file = H.writeFile(root, 'file.txt', 'committed\n')
  H.gitSync(root, ['add', 'file.txt'])
  H.gitSync(root, ['commit', '-qm', 'base'])
  fs.writeFileSync(file, 'edited\n')
  H.writeFile(root, '.git/git-save-point', 'blocked')
  const { t, button, settle, drawerText } = await panel(ctx, root, 'en', true)
  await button(t('graph.drawer.restoreFile')).onClick({ stopPropagation() {} })
  await settle()
  assert.equal(fs.readFileSync(file, 'utf8'), 'edited\n')
  assert.equal(H.gitSync(root, ['show', ':file.txt']), 'committed\n')
  assert.match(drawerText(), /EEXIST|mkdir-failed/)
})
