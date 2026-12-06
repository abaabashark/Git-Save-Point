'use strict'
const fs = require('node:fs')
const p = require('node:path').join(__dirname, '..', 'client.js')
let s = fs.readFileSync(p, 'utf8')

const a = "            fmt(t, 'graph.showing', { n: commitsShown }) + (collapsed.hidden ? ' · ' + fmt(t, 'graph.hidden', { n: collapsed.hidden }) : '')),"
const b = "            fmt(t, 'graph.showing', { n: commitsShown }) + (collapsed.hidden ? ' · ' + fmt(t, 'graph.hidden', { n: collapsed.hidden }) : '')),"
if (!s.includes(a)) throw new Error('sum line not found')
// 这一行少一个 ")"：三元收尾 ) + fmt 收尾 ) 之后还要关掉 h('div', gg-gsum
s = s.replace(a, a.replace(/\),$/, '))' + ','))

const c = '              }))))))'
if (s.includes(c)) s = s.replace(c, '              })))))')
else {
  const d = '              })))))'
  if (!s.includes(d)) throw new Error('slot close not found')
  s = s.replace(d, '              }))))')
}

fs.writeFileSync(p, s, 'utf8')
console.log('paren fix applied')
