'use strict'
// 「发给 AI 诊断」的降级链路：后端注入 → 会话队列 → 剪贴板 → 可全选文本。
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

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
  new Function('window', 'require', 'document', readFileSync(join(__dirname, '..', 'client.js'), 'utf8'))(window, requireFn, { body: {} })
  return loaded.factory(requireFn)
}

const T = loadClient().__test

test('本地兜底诊断文本包含报错与动作', () => {
  const s = T.buildDiagnosePrompt({ kind: 'error', raw: 'fatal: something broke', plain: '什么地方坏了', action: 'sync' })
  assert.match(s, /fatal: something broke/)
  assert.match(s, /什么地方坏了/)
  assert.match(s, /sync/)
})

test('后端 diagnose 网络失败：本地拼文本并复制，不再只报"诊断失败"', async () => {
  const copies = []
  const out = await T.runDiagnosis({
    api2: async () => { throw new Error('offline') },
    payload: { kind: 'error', raw: 'fatal: no upstream configured for branch' },
    getSession: () => { throw new Error('no ctx') },
    copy: async text => { copies.push(text); return true },
  })
  assert.equal(out.ok, true)
  assert.equal(out.mode, 'copied')
  assert.equal(out.local, true)
  assert.match(out.prompt, /no upstream configured/)
  assert.deepEqual(copies, [out.prompt])
})

test('后端已注入会话时直接返回 injected', async () => {
  const out = await T.runDiagnosis({
    api2: async () => ({ ok: true, injected: true, prompt: 'P' }),
    payload: {},
    getSession: () => null,
    copy: async () => true,
  })
  assert.deepEqual(out, { ok: true, mode: 'injected', prompt: 'P' })
})

test('会话可用时优先 session.prompt(queue) 投递诊断内容', async () => {
  const calls = []
  const session = {
    async prompt(content, mode) {
      calls.push([content, mode])
      return { ok: true, value: { accepted: true } }
    },
  }
  const out = await T.runDiagnosis({
    api2: async () => ({ ok: true, injected: false, prompt: 'P' }),
    payload: {},
    getSession: () => session,
    copy: async () => { throw new Error('should not copy') },
  })
  assert.equal(out.mode, 'session')
  assert.deepEqual(calls, [[[{ type: 'text', text: 'P' }], 'queue']])
})

test('会话投递失败时降级：能复制就 copied，不能就 manual 并保留文本', async () => {
  const session = { async prompt() { throw new Error('session/closed') } }
  const copied = await T.runDiagnosis({
    api2: async () => ({ ok: true, injected: false, prompt: 'P2' }),
    payload: {},
    getSession: () => session,
    copy: async () => true,
  })
  assert.equal(copied.mode, 'copied')
  assert.equal(copied.prompt, 'P2')

  const manual = await T.runDiagnosis({
    api2: async () => ({ ok: true, injected: false, prompt: 'P3' }),
    payload: {},
    getSession: () => undefined,
    copy: async () => false,
  })
  assert.equal(manual.mode, 'manual')
  assert.equal(manual.prompt, 'P3')
})
