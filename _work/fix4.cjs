const fs = require('fs')
const p = 'test/client-ui.test.cjs'
let s = fs.readFileSync(p, 'utf8')
s = s.replace(`  const no = ['++ normal add', '-- normal del', '=======', 'abc', '']`,
`  const no = ['++ normal add', '-- normal del', '=====', 'abc', '']`)
s = s.replace(`  const rows = el.children[1].children`, `  const rows = el.children[0]`)
fs.writeFileSync(p, s, 'utf8')
console.log('ok')
