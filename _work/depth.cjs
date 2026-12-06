'use strict'
const fs = require('node:fs')
const p = require('node:path').join(__dirname, '..', 'client.js')
const lines = fs.readFileSync(p, 'utf8').split('\n')
// 打印 1955..2010（1-based）每行的括号累计深度，定位不平衡处
let depth = 0
for (let i = 1954; i < 2010; i++) {
  const line = lines[i] || ''
  let d = 0
  for (const ch of line) { if (ch === '(') d++; else if (ch === ')') d-- }
  depth += d
  console.log(String(i + 1).padStart(5), String(d).padStart(3), String(depth).padStart(3), line.slice(0, 90))
}
