'use strict'
// 目录选择器样式加固：防止长路径/长目录名把面板撑破。
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')

function rep(from, to) {
  if (!s.includes(from)) throw new Error('anchor missing: ' + from.slice(0, 40))
  s = s.replace(from, to)
}

rep(
  '.gg-dirpick{border:1px solid var(--gg-border);border-radius:10px;background:var(--gg-bg1);padding:8px 10px;margin:0 0 8px}',
  '.gg-dirpick{border:1px solid var(--gg-border);border-radius:10px;background:var(--gg-bg1);padding:8px 10px;margin:0 0 8px;box-sizing:border-box;max-width:100%;min-width:0}',
)
rep(
  '.gg-dir-row{display:flex;align-items:center;gap:6px;width:100%;text-align:left;padding:4px 6px;border:0;border-radius:6px;background:transparent;color:var(--gg-text);font:inherit;font-size:11.5px;cursor:pointer}',
  '.gg-dir-row{display:flex;align-items:center;gap:6px;width:100%;max-width:100%;box-sizing:border-box;text-align:left;padding:4px 6px;border:0;border-radius:6px;background:transparent;color:var(--gg-text);font:inherit;font-size:11.5px;cursor:pointer;overflow:hidden}',
)
rep(
  '.gg-dir-list{max-height:240px;overflow:auto;display:flex;flex-direction:column;gap:2px;margin:4px 0 6px}',
  '.gg-dir-list{max-height:240px;overflow-y:auto;overflow-x:hidden;display:flex;flex-direction:column;gap:2px;margin:4px 0 6px;min-width:0}',
)
rep(
  '.gg-dir-foot{display:flex;justify-content:flex-end;gap:6px}',
  '.gg-dir-foot{display:flex;justify-content:flex-end;gap:6px;min-width:0}',
)
rep(
  '.gg-dir-note{font-size:10.5px;color:var(--gg-text3);padding:2px 0}',
  '.gg-dir-note{font-size:10.5px;color:var(--gg-text3);padding:2px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
)
rep(
  '.gg-cwd:hover{color:var(--gg-text);border-color:var(--gg-border2)}',
  '.gg-cwd:hover{color:var(--gg-text);border-color:var(--gg-border2)}\n.gg-pill.gg-repo{color:var(--gg-success);border-color:var(--gg-success)}\n.gg-dir-crumb{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
)

fs.writeFileSync(file, s)
console.log('GG_DIR_CSS hardened')
