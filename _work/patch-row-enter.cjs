'use strict'
// 阶段 4c：点普通目录=进入该目录（下钻），点仓库=立刻切过去。
const fs = require('node:fs')
const path = require('node:path')

const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')

const from = [
  '          onClick: () => {',
  '            setSel({ dir: d.path, isRepo: d.isRepo })',
  '            if (d.isRepo) action(\'select\', d.path)',
  '          },',
].join('\n')

const to = [
  '          onClick: () => {',
  '            if (d.isRepo) {',
  '              setSel({ dir: d.path, isRepo: true })',
  '              action(\'select\', d.path)',
  '            } else {',
  '              // 普通目录：点一下就是进去看看（而不是"选中但什么都不发生"）。',
  '              setSel(null)',
  '              load(d.path)',
  '            }',
  '          },',
].join('\n')

if (!s.includes(from)) throw new Error('anchor not found: row-click')
s = s.replace(from, to)
fs.writeFileSync(file, s)
console.log('patched: row-click')
