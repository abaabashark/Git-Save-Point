'use strict'
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')
const a = 'h(GGStyles), head, nlBar, nlCard, summaryBar, cfgRow, conflictGuide, actionsBar, card, resultCard,'
const b = 'h(GGStyles), head, dirPanel, nlBar, nlCard, summaryBar, cfgRow, conflictGuide, actionsBar, card, resultCard,'
if (!s.includes(a)) throw new Error('render anchor not found')
s = s.replace(a, b)
fs.writeFileSync(file, s)
console.log('render patched')
