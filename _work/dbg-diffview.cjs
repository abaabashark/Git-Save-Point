const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const clientSrc = readFileSync(join(__dirname, '..', 'client.js'), 'utf8')
let loaded = null
const window = { __ModuleLoader__: { load(def) { loaded = def } } }
const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {}, useCallback: (fn) => fn, useMemo: (fn) => fn(), useRef: (v) => ({ current: v }),
}
const requireFn = (n) => { if (n === 'react') return React; throw new Error(n) }
new Function('window', 'require', 'document', clientSrc)(window, requireFn, { body: {} })
const mod = loaded.factory(requireFn)
const T = mod.__test
const t = k => (T.DICTS.zh[k] === undefined ? k : T.DICTS.zh[k])
const view = T.DiffView({
  diff: { path: 'a.txt', mode: 'worktree', hunks: [{ header: '@@ -1 +1 @@', oldStart: 1, newStart: 1, lines: ['-old', '+new'] }] },
  path: 'a.txt', t, mode: 'worktree', onDiffMode: () => {}, canStage: true, api2: async () => ({ ok: true }), onBack: () => {},
})
const norm = T.normalizeNewFileDiff({ path: 'a.txt', mode: 'worktree', hunks: [{ header: '@@ -1 +1 @@', oldStart: 1, newStart: 1, lines: ['-old', '+new'] }] })
console.log('norm head:', JSON.stringify(norm).slice(0, 300))
console.log('view children:', view.children.length, Array.isArray(view.children))
console.log(JSON.stringify(view.children[4] || null).slice(0, 500))
