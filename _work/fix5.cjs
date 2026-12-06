const fs = require('fs')
const p = 'test/client-ui.test.cjs'
let s = fs.readFileSync(p, 'utf8')
s = s.replace(`  const rows = el.children[0]`, `  const rows = el.children[0].slice(1) // [0] 是 hunk 头`)
fs.writeFileSync(p, s, 'utf8')
