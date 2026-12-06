'use strict'
// 把目录选择器暴露给测试
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')
const a = 'DiffView,\n      SAVE_CATS,'
if (!s.includes(a)) throw new Error('__test anchor not found')
s = s.replace(a, 'DiffView,\n      RepoPicker,\n      NotRepoGuide,\n      SAVE_CATS,')
fs.writeFileSync(file, s)
console.log('__test exports patched')
