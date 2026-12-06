const fs = require('fs')
const path = require('path')
const s = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8')
const lines = s.split(/\r?\n/)
const hits = []
lines.forEach((l, i) => { if (l.indexOf('dir.notRepo') >= 0) hits.push((i + 1) + ': ' + l) })
console.log(hits.join('\n'))
