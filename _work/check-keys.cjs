'use strict'
// 一次性检查：client.js 里用到的每个文案 key 是否在 zh/en 两个 DICTS 里都有定义。
const fs = require('fs')
const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8')

const used = new Set()
const re = /fmt\(t,\s*'([^']+)'/g
let m
while ((m = re.exec(src))) used.add(m[1])
const re2 = /fmt\(t,\s*[^,()]*\?\s*'([^']+)'\s*:\s*'([^']+)'/g
while ((m = re2.exec(src))) { used.add(m[1]); used.add(m[2]) }

// 动态拼出来的 key：'status.' + state / 'actions.' + key
for (const k of ['modified', 'added', 'deleted', 'untracked', 'renamed', 'conflict', 'ignored', 'changed', 'clean']) {
  used.add('status.' + k)
}
for (const k of ['save', 'revert', 'branch', 'sync', 'stash', 'stage', 'discard', 'restore', 'unstage', 'recoveries']) {
  used.add('actions.' + k)
}

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const count = key => (src.match(new RegExp("'" + esc(key) + "'\\s*:", 'g')) || []).length

const missing = []
for (const k of used) {
  const c = count(k)
  if (c < 2) missing.push(k + ' (defs=' + c + ')')
}
console.log('used keys:', used.size)
console.log(missing.length ? 'MISSING:\n' + missing.join('\n') : 'all keys defined in both locales')
