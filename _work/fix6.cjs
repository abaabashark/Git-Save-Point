const fs = require('fs')
const p = 'test/client-ui.test.cjs'
let s = fs.readFileSync(p, 'utf8')
s = s.replace(`  const re = /(?:fmt|tl)\\([^,]+,\\s*(?:[^,]+,\\s*)?'([a-zA-Z][\\w.]*)'/g`,
`  // 只收 "带点的文案 key"：所有真实文案都是 a.b 形式，避免把变量名误判成 key
  const re = /(?:fmt|tl)\\([^,]+,\\s*(?:[^,]+,\\s*)?'([a-zA-Z][\\w]*\\.[\\w.]+)'/g`)
fs.writeFileSync(p, s, 'utf8')
console.log(s.includes("const re = /(?:fmt|tl)") ? 'patched' : 'MISS')
