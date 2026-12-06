'use strict'
// 目录选择器静态预览：从 client.js 抽出 GG_CSS + GG_DIR_CSS，配一份示意 DOM，
// 用于在浏览器里肉眼检查浅色/深色下的排版（不依赖 DSH 运行环境）。
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8')

function tpl(src, marker) {
  const i = src.indexOf(marker)
  if (i < 0) throw new Error('missing ' + marker)
  const s = i + marker.length
  const j = src.indexOf('`', s)
  if (j < 0) throw new Error('unterminated ' + marker)
  return src.slice(s, j)
}

const css = (tpl(client, 'const GG_CSS = `') + tpl(client, 'const GG_DIR_CSS = `'))
  .replace(/var\(--dsw-alias-bg-base, #[0-9a-f]+\)/g, '#ffffff')
  .replace(/var\(--dsw-alias-[a-z0-9-]+, (#[0-9a-f]+|rgba?\([^)]*\))\)/g, '$1')

const zh = {
  title: '选择要管理的仓库目录',
  hint: '仓库在下一级？点进子目录，选中它就是当前要管理的仓库。',
  up: '上一级',
  use: '管理这个目录',
  initHere: '在这里开启版本保护',
  rootBack: '回到工作区根',
  clearSel: '取消选中',
  enter: '进入',
  repo: '仓库',
  notRepo: '这个目录还不是仓库，可以就地开启版本保护',
  found: '这个目录下发现 2 个仓库',
  changeRepo: '更换代码仓',
}

function row({ name, isRepo, picked }) {
  return `<div class="gg-dir-row${isRepo ? ' gg-is-repo' : ''}${picked ? ' gg-sel' : ''}">
    <button class="gg-dir-main">
      <span class="gg-dir-icon"></span>
      <span class="gg-dir-name">${name}</span>
      ${isRepo ? `<span class="gg-pill gg-repo">${zh.repo}</span>` : ''}
    </button>
    <button class="gg-dir-enter">${zh.enter}</button>
  </div>`
}

const picker = `<div class="gg-dirpick">
  <div class="gg-dir-head"><strong>${zh.title}</strong><span style="flex:1"></span><button class="gg-btn gg-mini">↑ ${zh.up}</button></div>
  <p class="gg-dir-hint">${zh.hint}</p>
  <span class="gg-dir-crumb">工作区 /projects<br>/beta-api</span>
  <div class="gg-dir-note">${zh.notRepo}</div>
  <div class="gg-dir-note gg-dir-found">${zh.found}</div>
  <div class="gg-dir-list">
    ${row({ name: 'alpha-site', isRepo: true })}
    ${row({ name: 'beta-api', isRepo: true, picked: true })}
    ${row({ name: 'notes' })}
    ${row({ name: 'scratch' })}
  </div>
  <div class="gg-dir-foot"><div class="gg-dir-actions">
    <button class="gg-btn gg-ghost gg-small">${zh.rootBack}</button>
    <button class="gg-btn gg-ghost gg-small">${zh.clearSel}</button>
    <button class="gg-btn gg-go">${zh.use}</button>
  </div></div>
</div>`

const panel = `<div class="gg-root">
  <div class="gg-head"><strong>Git Guard</strong>
    <button class="gg-cwd"><span class="gg-cwd-name">${zh.changeRepo}</span><span class="gg-cwd-caret">▾</span></button>
    <span class="gg-pill gg-repo">${zh.repo}</span>
    <span style="flex:1"></span><button class="gg-btn">刷新</button></div>
  <div class="gg-dirwrap">${picker}</div>
</div>`

const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>目录选择器预览</title>
<style>
body{margin:0;font-family:"Segoe UI","Microsoft YaHei",system-ui,sans-serif;font-size:12.5px;color:#1f2328;background:#f6f8fa;display:flex;gap:16px;padding:16px}
.light{width:480px}
.dark{width:480px;background:#0d1117;color:#e6edf3}
.gg-root{background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:8px}
.dark .gg-root{background:#0d1117;border-color:#30363d;color:#e6edf3}
${css}
</style></head><body>
<div class="light">${panel}</div>
<div class="dark" style="--gg-bg:#0d1117;--gg-bg1:#161b22;--gg-bg2:#21262d;--gg-border:#30363d;--gg-border2:#3d444d;--gg-text:#e6edf3;--gg-text2:#adbac7;--gg-text3:#768390;--gg-accent:#2f81f7;--gg-success:#2da44e;--gg-warn:#d29922;--gg-danger:#f85149">${panel}</div>
</body></html>`

const out = path.join(__dirname, 'preview-dir.html')
fs.writeFileSync(out, html)
console.log('wrote ' + out + ' ' + html.length + ' bytes')
