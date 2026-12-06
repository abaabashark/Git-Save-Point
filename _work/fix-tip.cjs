const fs = require('fs')
const p = 'lib/service.cjs'
let s = fs.readFileSync(p, 'utf8')
s = s.replace(
`      const primary = pickPrimaryBranch(snap)
      const g = GG.buildGraph({
        commits,`,
`      const primary = pickPrimaryBranch(snap)
      // 分支列表里用的是短 hash，布局引擎需要全 hash 才能对上提交
      if (primary.name) {
        const tip = await executor.runSafe(['rev-parse', '--verify', primary.name])
        if (tip.ok) primary.hash = tip.stdout.trim()
      }
      const g = GG.buildGraph({
        commits,`)
fs.writeFileSync(p, s, 'utf8')
console.log('resolve tip ok')
