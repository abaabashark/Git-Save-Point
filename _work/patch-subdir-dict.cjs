'use strict'
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')
const zhAnchor = `      'dir.picked': '已切换到 {name}',`
const zhNew = `      'dir.picked': '已切换到 {name}',
      'common.failed': '操作没成功，稍后再试一次',`
const enAnchor = `      'dir.picked': 'Switched to {name}',`
const enNew = `      'dir.picked': 'Switched to {name}',
      'common.failed': 'That did not work — please try again',`
if (!s.includes(zhAnchor) || !s.includes(enAnchor)) throw new Error('dict anchors missing')
s = s.replace(zhAnchor, zhNew).replace(enAnchor, enNew)
fs.writeFileSync(file, s)
console.log('common.failed added')
