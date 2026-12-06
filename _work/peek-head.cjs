'use strict'
const fs = require('node:fs')
const path = require('node:path')
const s = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8')
const i = s.indexOf("className: 'gg-head'")
console.log(s.slice(Math.max(0, i - 600), i + 1400))
