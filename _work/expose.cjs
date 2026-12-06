const fs = require('fs')
let s = fs.readFileSync('client.js', 'utf8')
const before = `        CONFLICT_LINE_RE, isConflictLine, DiffLines, GG_CSS, stores, API_PATH,`
const after = `        CONFLICT_LINE_RE, isConflictLine, DiffLines, GG_CSS, stores, API_PATH,
        api, storeFor, makeApi,`
if (!s.includes(before)) throw new Error('anchor not found')
s = s.replace(before, after)
fs.writeFileSync('client.js', s, 'utf8')
console.log('exposed api/storeFor/makeApi for tests')
