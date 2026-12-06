const fs = require('fs')
const p = '_work/patch-banner.cjs'
let s = fs.readFileSync(p, 'utf8')
s = s.replace(`        'banner.view': 'View changes',`, `        'banner.view': 'Review changes',`)
fs.writeFileSync(p, s, 'utf8')
console.log('fixed anchor')
