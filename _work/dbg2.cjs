const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const src = readFileSync(join(__dirname, '..', 'client.js'), 'utf8')
let loaded = null
const window = { __ModuleLoader__: { load(d) { loaded = d } } }
const React = { createElement: (type, props, ...children) => ({ type, props, children }), useState: i => [i, () => {}], useEffect: () => {}, useCallback: f => f, useMemo: f => f(), useRef: v => ({ current: v }) }
const rf = n => { if (n === 'react') return React; throw new Error(n) }
new Function('window', 'require', 'document', src)(window, rf, { body: {} })
const T = loaded.factory(rf).__test
const t = k => (T.DICTS.zh[k] === undefined ? k : T.DICTS.zh[k])
const view = T.DiffView({ diff: { path: 'a.txt', mode: 'worktree', hunks: [{ header: '@@ -1 +1 @@', oldStart: 1, newStart: 1, lines: ['-old', '+new'] }] }, path: 'a.txt', t, mode: 'worktree', onDiffMode: () => {}, canStage: true, api2: async () => ({ ok: true }), onBack: () => {} })
const dl = view.children[3]
console.log('type:', typeof dl, dl && dl.type && (typeof dl.type === 'function' ? dl.type.name : dl.type))
console.log(JSON.stringify(dl).slice(0, 800))
