const fs = require('fs')
let s = fs.readFileSync('client.js', 'utf8')
const bad = `                onCompare: compareRow,
              })))),
        openRowData`
if (!s.includes(bad)) throw new Error('anchor miss')
s = s.replace(bad, `                onCompare: compareRow,
              }))))),
        openRowData`)
fs.writeFileSync('client.js', s, 'utf8')
console.log('ok')
