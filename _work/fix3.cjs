const fs = require('fs')
let c = fs.readFileSync('client.js', 'utf8')
c = c.replace(`        if (segs.length > 1) ensureDir(segs.slice(0, -1).join('/'))
        const parent = segs.length > 1 ? dirIndex.get(segs.slice(0, -1).join('/')) : null`,
`        const relDir = segs.length > 1 ? segs.slice(0, -1).join('/') : ''
        const fullDir = relDir ? (cleanBase ? cleanBase + '/' + relDir : relDir) : ''
        if (relDir) ensureDir(relDir)
        const parent = fullDir ? dirIndex.get(fullDir) : null`)
c = c.replace(`        let p = segs.slice(0, -1).join('/')
        while (p) {`, `        let p = fullDir
        while (p) {`)
fs.writeFileSync('client.js', c, 'utf8')
console.log('ok')
