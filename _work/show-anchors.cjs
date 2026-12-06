const fs = require('fs')
const s = fs.readFileSync('client.js', 'utf8').split('\n')
const show = (a, b) => { console.log('\n===== ' + a + '-' + b + ' ====='); for (let i = a - 1; i < b && i < s.length; i++) console.log((i + 1) + '| ' + s[i]) }
show(700, 780)
show(975, 1040)
show(1600, 1640)
show(1690, 1765)
show(1780, 1825)
