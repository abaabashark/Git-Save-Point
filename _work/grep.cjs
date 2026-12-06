'use strict'
// 用法：node _work/grep.cjs <file> <子串> [后向字符数] [前向字符数]
const fs = require('node:fs')
const path = require('node:path')
const [file, needle, after = '900', before = '200'] = process.argv.slice(2)
if (!file || !needle) {
  console.error('usage: node _work/grep.cjs <file> <needle> [after] [before]')
  process.exit(2)
}
const s = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8')
const i = s.indexOf(needle)
if (i < 0) {
  console.log('NOT FOUND: ' + needle + ' in ' + file)
  process.exit(1)
}
const start = Math.max(0, i - Number(before))
console.log(s.slice(start, i + Number(after)))
