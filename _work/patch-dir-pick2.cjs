'use strict'
// 目录选择器：补文案（进入 / 取消选中）+ 行内两个按钮的样式。
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')

function rep(from, to) {
  if (!s.includes(from)) throw new Error('anchor missing:\n' + from.slice(0, 120))
  s = s.replace(from, to)
}

// 中文
rep(
  "      'dir.notRepo': '这个目录还不是仓库，可以就地开启版本保护',",
  "      'dir.notRepo': '这个目录还不是仓库，可以就地开启版本保护',\n      'dir.enter': '进入',\n      'dir.clearSel': '取消选中',",
)
// 英文
rep(
  "      'dir.notRepo': 'This folder is not a repository yet — you can start protection here',",
  "      'dir.notRepo': 'This folder is not a repository yet — you can start protection here',\n      'dir.enter': 'open',\n      'dir.clearSel': 'clear',",
)

// 样式：行 = 主体按钮 + 进入按钮
rep(
  '.gg-dir-foot{display:flex;justify-content:flex-end;gap:6px;min-width:0}',
  `.gg-dir-foot{display:flex;justify-content:flex-end;gap:6px;min-width:0}
.gg-dir-row{display:flex;align-items:center;gap:2px;padding:0 2px 0 0;background:transparent;border:0;width:100%;max-width:100%;box-sizing:border-box}
.gg-dir-main{display:flex;align-items:center;gap:6px;flex:1;min-width:0;padding:4px 6px;border:0;border-radius:6px;background:transparent;color:var(--gg-text);font:inherit;font-size:11.5px;cursor:pointer;text-align:left;overflow:hidden}
.gg-dir-row:hover .gg-dir-main{background:var(--gg-bg2)}
.gg-dir-row.gg-sel .gg-dir-main{background:var(--gg-bg2);box-shadow:inset 0 0 0 1px var(--gg-accent)}
.gg-dir-enter{flex:none;border:1px solid var(--gg-border);background:transparent;color:var(--gg-text3);border-radius:6px;font-size:9.5px;line-height:1.7;padding:0 5px;cursor:pointer;font-family:inherit}
.gg-dir-enter:hover{color:var(--gg-accent);border-color:var(--gg-accent)}
.gg-dir-actions{display:flex;gap:6px;justify-content:flex-end;align-items:center;margin-top:2px}`,
)

fs.writeFileSync(file, s)
console.log('dict + css updated')
