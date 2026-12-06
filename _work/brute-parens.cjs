'use strict'
// 暴力对齐括号：在 1957 与 2008 两行的收尾处枚举 ")" 个数，直到 node --check 通过。
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const p = path.join(__dirname, '..', 'client.js')
const original = fs.readFileSync(p, 'utf8')
const lines = original.split('\n')

const sumIdx = 1956 // 0-based: line 1957
const closeIdx = 2007 // 0-based: line 2008
const baseSum = lines[sumIdx]
const baseClose = lines[closeIdx]

function withCount(line, n) {
  const trimmed = line.replace(/\)+(,?)$/, '')
  const comma = /,$/.test(line) ? ',' : ''
  return trimmed + ')'.repeat(n) + comma
}

let found = null
for (let a = 1; a <= 4 && !found; a++) {
  for (let b = 3; b <= 7 && !found; b++) {
    const copy = lines.slice()
    copy[sumIdx] = withCount(baseSum, a)
    copy[closeIdx] = withCount(baseClose, b)
    const text = copy.join('\n')
    fs.writeFileSync(p, text, 'utf8')
    const r = cp.spawnSync(process.execPath, ['--check', p], { encoding: 'utf8' })
    if (r.status === 0) found = { a, b }
  }
}
if (!found) {
  fs.writeFileSync(p, original, 'utf8')
  console.log('no combination worked')
} else {
  console.log('working combos:', JSON.stringify(found))
}
