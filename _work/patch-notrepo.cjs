const fs = require('fs')
const path = require('path')
const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')
const a = 'h(NotRepoGuide, { t, api2, refresh }))'
if (!s.includes(a)) throw new Error('anchor missing')
s = s.replace(
  a,
  "h(NotRepoGuide, { t, api2, refresh, apply: out => applySnapshot(sessionId, out && out.snapshot, out && out.version, out && out.config) }))",
)
fs.writeFileSync(file, s)
console.log('ok')
