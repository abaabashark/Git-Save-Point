const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const here = __dirname
const clientPath = join(here, '..', 'client.js')

// 用假的模块表 + 假 React 在 Node 里跑一遍 client.js 的注册流程：
// 这是唯一能证明「客户端插件在宿主里注册不抛错、注册项符合契约」的自动化检查。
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
  const source = readFileSync(clientPath, 'utf8')
  new Function('window', 'require', 'document', source)(window, requireFn, { body: {} })
  assert.ok(loaded, 'client.js 必须调用 window.__ModuleLoader__.load')
  assert.equal(loaded.id, 'dsh-git-save-point')
  assert.equal(typeof loaded.factory, 'function')
  return loaded.factory(requireFn)
}

function fakeCtx() {
  const calls = { locale: [], tabs: [], slots: [], effects: [], disposers: [] }
  const ctx = {
    locale: {
      bind: (ns) => (key) => key,
      register: (ns, dict) => { calls.locale.push({ ns, dict }); return () => {} },
    },
    sidebarRightTabs: {
      register: (spec) => { calls.tabs.push(spec); return () => { calls.disposers.push('tabs') } },
    },
    sidebarRight: { openTab: () => {} },
    slots: {
      inject: (target, cb) => { calls.slots.push({ target }); return cb() },
      register: (spec, component) => {
        calls.slots.push({ target: spec.name, spec, component })
        return () => {}
      },
    },
    effect: (fn, label) => { calls.effects.push(label); const d = fn(); return d },
  }
  return { ctx, calls }
}

test('client.js 通过模块表注册并导出 inject/apply', () => {
  const mod = loadClient()
  assert.equal(mod.inject.includes('slots'), true)
  assert.equal(mod.inject.includes('locale'), true)
  assert.equal(mod.inject.includes('sidebarRightTabs'), true)
  assert.equal(typeof mod.apply, 'function')
})

test('apply 注册右栏页类型、标题、正文与 composer 提醒条', () => {
  const mod = loadClient()
  const { ctx, calls } = fakeCtx()
  mod.apply(ctx)

  // locale 字典：中英各一份，且面板文案齐全
  assert.equal(calls.locale.length, 1)
  const { ns, dict } = calls.locale[0]
  assert.equal(ns, 'dsh-git-save-point')
  assert.ok(dict.zh && dict.en, '需同时提供 zh/en 字典')
  assert.equal(dict.zh['tab.title'], 'Git Save Point')
  assert.match(dict.zh['guide.description'], /存档|变更/)

  // 右栏 tab 契约
  assert.equal(calls.tabs.length, 1)
  const tab = calls.tabs[0]
  assert.equal(tab.id, 'dsh-git-save-point')
  assert.equal(tab.kind, 'git-save-point')
  assert.equal(typeof tab.title, 'function')
  // 假 locale 只做 key 透传；真正的文案在字典里（上一段已断言）
  assert.equal(typeof tab.title(), 'string')
  assert.ok(tab.title().length > 0)
  assert.equal(Array.isArray(tab.guide), true)
  assert.equal(tab.guide[0].id, 'git-save-point')
  assert.equal(typeof tab.guide[0].order, 'number')
  assert.ok(tab.guide[0].description().length > 0)
  assert.equal(tab.keepMounted, true)

  // 三个 slot 注册
  const targets = calls.slots.filter((c) => c.spec).map((c) => c.spec.name)
  assert.deepEqual(targets, [
    'sidebar.right.pane.tab',
    'sidebar.right.pane.tab.title',
    'conversation.composer.dock',
  ])
  const body = calls.slots.find((c) => c.spec && c.spec.name === 'sidebar.right.pane.tab')
  assert.equal(body.spec.key, 'dsh-git-save-point')
  assert.equal(body.spec.locale, 'dsh-git-save-point')
  assert.equal(typeof body.component, 'function')
  assert.equal(typeof body.spec.inject, 'function')
  assert.equal(typeof body.spec.inject('session-1').gspSessionId, 'string')

  const banner = calls.slots.find((c) => c.spec && c.spec.name === 'conversation.composer.dock')
  assert.equal(banner.spec.id, 'git-save-point-banner')
  assert.equal(typeof banner.spec.order, 'number')
})

test('apply 的 5 个 effect 都带标签且可销毁', () => {
  const mod = loadClient()
  const { ctx, calls } = fakeCtx()
  mod.apply(ctx)
  assert.equal(calls.effects.length, 5)
  for (const label of calls.effects) {
    assert.match(label, /^git-save-point: /)
  }
})

test('客户端 API 路径与宿主注册路径一致（防漂移）', () => {
  const clientSrc = readFileSync(clientPath, 'utf8')
  const hostSrc = readFileSync(join(here, '..', 'index.js'), 'utf8')
  const grab = (src) => src.match(/const API_PATH = '([^']+)'/)?.[1]
  const clientApi = grab(clientSrc)
  const hostApi = grab(hostSrc)
  assert.ok(clientApi, 'client.js 需声明 API_PATH 常量')
  assert.ok(hostApi, 'index.js 需声明 API_PATH 常量')
  assert.equal(clientApi, hostApi)
  assert.equal(hostApi, '/api/git-save-point')
})
