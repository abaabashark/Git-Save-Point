const fs = require('fs')
const s = fs.readFileSync('lib/service.cjs', 'utf8')
const i = s.indexOf('async function graph(')
console.log(s.slice(i, i + 1500))
