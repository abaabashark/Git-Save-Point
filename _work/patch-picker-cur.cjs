'use strict'
// 阶段 4b：选择器顶部显示"当前正在管理"，并给"正在管理"补中英文案。
const fs = require('node:fs')
const path = require('node:path')

const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')
const steps = []

function rep(name, from, to) {
  if (!s.includes(from)) throw new Error('anchor not found: ' + name)
  s = s.replace(from, to)
  steps.push(name)
}

// 1) 字典
rep(
  'dict-zh',
  "    'dir.changeRepo': '更换代码仓',",
  "    'dir.changeRepo': '更换代码仓',\n    'dir.managing': '正在管理',\n    'dir.currentUnit': '个文件',",
)
rep(
  'dict-en',
  "    'dir.changeRepo': 'Switch repo',",
  "    'dir.changeRepo': 'Switch repo',\n    'dir.managing': 'Managing',\n    'dir.currentUnit': 'files',",
)

// 2) 选择器顶部一行：当前管理的是哪个仓库
rep(
  'picker-cur',
  "      const crumbs = (b && b.rel && b.rel.length)",
  [
    "      const currentLine = b ? h('div', { className: 'gg-dir-cur', title: b.selected || b.root },",
    "        h('span', { className: 'gg-dir-cur-label' }, fmt(t, 'dir.managing') + '：'),",
    "        h('span', { className: 'gg-dir-cur-value' }, b.selected || b.root)) : null",
    "",
    "      const crumbs = (b && b.rel && b.rel.length)",
  ].join('\n'),
)

// 3) 渲染：放在面包屑之前
rep(
  'picker-render',
  "        h('p', { className: 'gg-dir-hint' },",
  "        currentLine,\n        h('p', { className: 'gg-dir-hint' },",
)

// 4) 样式
rep(
  'css',
  '.gg-dir-crumb{',
  [
    '.gg-dir-cur{display:flex;align-items:center;gap:4px;font-size:11px;color:var(--gg-text3);margin:2px 0 3px;min-width:0}',
    '.gg-dir-cur-value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--gg-mono);color:var(--gg-text2)}',
    '.gg-dir-crumb{',
  ].join('\n'),
)

fs.writeFileSync(file, s)
console.log('patched: ' + steps.join(', '))
