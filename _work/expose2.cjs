const fs = require('fs')
let s = fs.readFileSync('client.js', 'utf8')
s = s.replace(`        api, storeFor, makeApi,`, `        api, storeFor, makeApi, refreshSnapshot,`)
fs.writeFileSync('client.js', s, 'utf8')
const bad = (s.match(/\uFFFD/g) || []).length
console.log('replacement chars:', bad)
const zh = s.match(/[\u4e00-\u9fa5]{2,}/g) || []
console.log('chinese runs:', zh.length, '| sample:', zh.slice(0, 5).join(' '))
