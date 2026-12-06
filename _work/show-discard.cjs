const fs = require('fs')
const s = fs.readFileSync('lib/intent.cjs', 'utf8')
const i = s.indexOf("case 'discard'")
console.log(s.slice(i - 700, i + 900))
