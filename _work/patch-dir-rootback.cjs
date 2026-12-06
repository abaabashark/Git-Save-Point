'use strict'
// 选中子目录后要能"回到工作区根"（取消选择），否则用户被困在子目录里。
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')

function rep(from, to) {
  if (!s.includes(from)) throw new Error('anchor missing:\n' + from.slice(0, 120))
  s = s.replace(from, to)
}

// 文案
rep(
  "      'dir.enter': '进入',",
  "      'dir.enter': '进入',\n      'dir.rootBack': '回到工作区根',",
)
rep(
  "      'dir.enter': 'open',",
  "      'dir.enter': 'open',\n      'dir.rootBack': 'Back to workspace',",
)

// 底部按钮：选中子目录时多一个"回到工作区根"
rep(
  `      const footer = !b ? null : h('div', { className: 'gg-dir-actions' },
        sel ? h('button', {`,
  `      const canGoRoot = !!(b && b.root && b.dir && b.dir !== b.root)
      const footer = !b ? null : h('div', { className: 'gg-dir-actions' },
        canGoRoot ? h('button', {
          className: 'gg-btn gg-ghost gg-small',
          disabled: busy,
          onClick: () => action('select', b.root),
        }, fmt(t, 'dir.rootBack')) : null,
        sel ? h('button', {`,
)

fs.writeFileSync(file, s)
console.log('root-back button added')
