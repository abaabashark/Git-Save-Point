'use strict'
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'README.md')
let s = fs.readFileSync(file, 'utf8')
const before = s
s = s.replace('node --test        # 207 个用例，7 个 suite', 'node --test        # 211 个用例，7 个 suite')
s = s.replace('/ `client-p3` /', '/ `client-p3` / `client-graph` /')
if (s === before) throw new Error('README anchors not found')
fs.writeFileSync(file, s)
console.log('readme updated')
