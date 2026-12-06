'use strict'
// 把版本树布局放大 3 倍单独画出来，方便检查轨道、曲线与节点形状。
const fs = require('node:fs')
const path = require('node:path')
const GG = require('../lib/git-graph.cjs')

const here = __dirname
const root = path.join(here, '..')
const clientSource = fs.readFileSync(path.join(root, 'client.js'), 'utf8')

function cssBlock(marker) {
  const at = clientSource.indexOf('const ' + marker + ' = `')
  if (at < 0) throw new Error('css block not found: ' + marker)
  const start = clientSource.indexOf('`', at) + 1
  let i = start
  while (i < clientSource.length) {
    if (clientSource[i] === '`' && clientSource[i - 1] !== '\\') break
    i++
  }
  return clientSource.slice(start, i).replace(/\$\{[^}]*\}/g, '#123456')
}

const commits = [
  { hash: 'c6', short: 'c6', parents: ['c5'], subject: '新功能 · 版本树改成地铁图', author: 'A', date: '2026-12-06', decor: 'HEAD -> main', files: 3, adds: 128, dels: 42 },
  { hash: 'c5', short: 'c5', parents: ['c2', 'c4'], subject: '合并分支 try-ui', author: 'A', date: '2026-12-06', decor: 'v0.3.0', files: 2, adds: 6, dels: 2 },
  { hash: 'c4', short: 'c4', parents: ['c3'], subject: '恢复点不再污染 refs/stash', author: 'A', date: '2026-12-05', decor: '', files: 4, adds: 34, dels: 18 },
  { hash: 'c3', short: 'c3', parents: ['c2'], subject: '侧栏提醒条改三档布局', author: 'A', date: '2026-12-05', decor: 'try-ui', files: 2, adds: 41, dels: 12 },
  { hash: 'c2', short: 'c2', parents: ['c1'], subject: '抽出冲突解析纯函数', author: 'A', date: '2026-12-05', decor: 'origin/main', files: 1, adds: 96, dels: 77 },
  { hash: 'c1', short: 'c1', parents: [], subject: '初始化插件骨架', author: 'A', date: '2026-12-04', decor: '', files: 9, adds: 210, dels: 0 },
]

const laid = GG.buildGraph({ commits, head: 'c6', wip: true, changed: 4, primaryBranch: 'main' })
const q = 2
const width = laid.width + 12
const height = laid.height + 6
const color = (i) => GG.paletteColor ? GG.paletteColor(i) : ['#3b82f6', '#a371f7', '#f0883e'][i % 3]

function knob(r) {
  const x = r.lane * laid.laneWidth + laid.laneWidth / 2
  const isHead = !!r.isHead
  const isMerge = (r.parents || []).length > 1
  const wip = r.kind === 'wip'
  const out = []
  if (isHead) out.push(`<circle cx="${x}" cy="${r.cy}" r="9.4" fill="none" stroke="var(--gg-accent,#3b82f6)" stroke-width="1.1" stroke-dasharray="2.2 2.2"/>`)
  if (isMerge) out.push(`<circle cx="${x}" cy="${r.cy}" r="7.4" fill="none" stroke="var(--gg-text-secondary,#6e7781)" stroke-width="1.8"/>`)
  if (wip) {
    out.push(`<circle cx="${x}" cy="${r.cy}" r="5.6" fill="var(--gg-node-bg,#fff)" stroke="${color(r.colorIndex)}" stroke-width="1.6" stroke-dasharray="2 1.8"/>`)
    out.push(`<circle cx="${x}" cy="${r.cy}" r="1.9" fill="${color(r.colorIndex)}"/>`)
  } else {
    out.push(`<circle cx="${x}" cy="${r.cy}" r="4.8" fill="${r.isPrimary ? 'var(--gg-node-bg,#fff)' : 'var(--gg-node-bg,#fff)'}" stroke="${color(r.colorIndex)}" stroke-width="2"/>`)
  }
  return out.join('')
}

const wires = laid.edges.map((e) => `<path d="${e.path}" fill="none" stroke="${color(e.colorIndex)}" stroke-width="${e.kind === 'wip' ? 1.6 : 2.2}"${e.kind === 'wip' ? ' stroke-dasharray="4 4" opacity=".55"' : ''} stroke-linecap="round"/>`).join('')

const guides = []
for (let l = 0; l < laid.laneCount; l++) {
  const x = l * laid.laneWidth + laid.laneWidth / 2
  guides.push(`<line x1="${x}" y1="0" x2="${x}" y2="${height}" stroke="#8884" stroke-width=".6" stroke-dasharray="3 3"/><text x="${x}" y="${height + 9}" font-size="6" fill="#999" text-anchor="middle">L${l}</text>`)
}
const rowMarks = laid.rows.map((r) => `<line x1="0" y1="${r.cy}" x2="${width + 30}" y2="${r.cy}" stroke="#f004" stroke-width=".3"/><text x="${width + 4}" y="${r.cy + 2}" font-size="5" fill="#a55">${r.kind === 'wip' ? 'WIP' : r.short}</text>`).join('')

const html = `<!doctype html><meta charset="utf-8"><title>Graph zoom</title>
<style>body{margin:0;background:#fff;font:12px/1.4 system-ui;padding:10px}
.gg-root{--gg-bg:#fff;--gg-node-bg:#fff;--gg-accent:#3b82f6;--gg-text-secondary:#6e7781}
</style>
<div class="gg-root">
<svg width="${(width + 34) * q}" height="${(height + 12) * q}" viewBox="0 0 ${width + 34} ${height + 12}">
${guides}${rowMarks}<g class="gg-wires">${wires}</g><g class="gg-knobs">${laid.rows.map(knob).join('')}</g>
</svg>
</div>
<p style="color:#666">laneCount=${laid.laneCount} width=${laid.width} laneWidth=${laid.laneWidth} rowHeight=${laid.rowHeight} rows=${laid.rows.length} edges=${laid.edges.length}</p>
`
fs.writeFileSync(path.join(here, 'preview-graph.html'), html)
console.log('wrote preview-graph.html', 'lanes=' + laid.laneCount, 'edges=' + laid.edges.length)

