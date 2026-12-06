const fs = require('fs')
const s = fs.readFileSync('client.js', 'utf8').split('\n')
const show = (a, b) => { console.log('\n===== ' + a + '-' + b + ' ====='); for (let i = a - 1; i < b && i < s.length; i++) console.log((i + 1) + '| ' + s[i]) }
show(1560, 1600)
show(1640, 1695)
