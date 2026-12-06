const fs = require('fs')
const p = 'lib/service.cjs'
let s = fs.readFileSync(p, 'utf8')
const anchor = "      const primary = pickPrimaryBranch(snap)\n"
const add = anchor + "      // 分支列表里只有短 hash，布局引擎要用全 hash 才能把主线钉在 0 号轨道\n      if (primary.name) {\n        const tip = await executor.runSafe(['rev-parse', '--verify', primary.name])\n        if (tip.ok) primary.hash = tip.stdout.trim()\n      }\n"
if (!s.includes(anchor)) throw new Error('anchor missing')
if (s.includes('布局引擎要用全 hash')) console.log('already patched')
else { s = s.replace(anchor, add); fs.writeFileSync(p, s, 'utf8'); console.log('patched') }
