'use strict'
// 底部按钮带上目标目录名，避免"这个按钮到底作用在哪个目录"的歧义。
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')

function rep(from, to) {
  if (!s.includes(from)) throw new Error('anchor missing:\n' + from.slice(0, 140))
  s = s.replace(from, to)
}

rep(
  "      'dir.initHere': '在这里开启版本保护',",
  "      'dir.initHere': '在这里开启版本保护',\n      'dir.initHereName': '在「{name}」里开启版本保护',",
)
rep(
  "      'dir.initHere': 'Start version protection here',",
  "      'dir.initHere': 'Start version protection here',\n      'dir.initHereName': 'Start protection in “{name}”',",
)

rep(
  "        }, target && target.isRepo ? fmt(t, 'dir.use') : fmt(t, 'dir.initHere')))",
  "        }, target && target.isRepo ? fmt(t, 'dir.use') : fmt(t, 'dir.initHereName', { name: baseName(target.dir) })))",
)

rep(
  `      const target = sel || (b ? { dir: b.dir, isRepo: b.isRepo } : null)`,
  `      const baseName = p => String(p || '').split(/[\\\\/]/).filter(Boolean).pop() || ''
      const target = sel || (b ? { dir: b.dir, isRepo: b.isRepo } : null)`,
)

fs.writeFileSync(file, s)
console.log('ok')
