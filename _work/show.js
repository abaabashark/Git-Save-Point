const fs = require('fs')
const path = require('path')
const [file, anchor, len] = process.argv.slice(2)
const s = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const i = s.indexOf(anchor)
if (i < 0) { console.log('anchor not found'); process.exit(1) }
console.log(s.slice(i, i + Number(len || 1500)))
