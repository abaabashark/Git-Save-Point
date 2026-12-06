'use strict'
const fs = require('node:fs')
const path = require('node:path')
const P = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(P, 'utf8')

const edits = [
  ['store fields', `        st = { sessionId: key, snap: null, inflight: false, tick: 0, listeners: new Set() }`,
    `        st = {
          sessionId: key,
          snap: null,
          version: 0,
          config: null,
          inflight: false,
          watching: false,
          tick: 0,
          listeners: new Set(),
        }`],
  ['test exports', `        CONFLICT_LINE_RE, isConflictLine, DiffLines, GG_CSS, stores, API_PATH,`,
    `        CONFLICT_LINE_RE, isConflictLine, DiffLines, DiffView, GG_CSS, stores, API_PATH,`],
]
for (const [name, from, to] of edits) {
  if (!s.includes(from)) throw new Error(name + ': anchor not found')
  s = s.replace(from, to)
}
fs.writeFileSync(P, s, 'utf8')
console.log('ok')
