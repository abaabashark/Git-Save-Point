const fs = require('fs')
const s = fs.readFileSync('client.js', 'utf8').split('\n')
let start = 0
for (let i = 0; i < s.length; i++) if (/function ActionCard/.test(s[i])) { start = i; break }
for (let i = start; i < start + 95; i++) console.log((i + 1) + '| ' + s[i])
