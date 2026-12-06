'use strict'
// 生成一张静态预览：用真实 buildGraph + 真实 CSS 渲染地铁图，方便人眼/截图核对版式。
const fs = require('node:fs')
const path = require('node:path')
const GG = require('../lib/git-graph.cjs')

const clientSrc = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8')
function cssConst(name) {
  const i = clientSrc.indexOf('const ' + name + ' = `')
  if (i < 0) throw new Error('missing ' + name)
  const start = clientSrc.indexOf('`', i) + 1
  const end = clientSrc.indexOf('`', start)
  return clientSrc.slice(start, end)
}
const css = ['GG_CSS', 'GG_GRAPH_CSS', 'GG_P3_CSS', 'GG_MAP_CSS'].map(cssConst).join('\n')

const commits = [
  { hash: 'a1b2c3d4', short: 'a1b2c3d', parents: ['e5f6a7b8'], author: 'dent', date: '2026-12-06T10:20:00+08:00', subject: '✨ 新功能 · 版本树改成地铁图', files: 3, adds: 128, dels: 42, refs: [{ type: 'head', name: 'HEAD', head: true }, { type: 'branch', name: 'main' }] },
  { hash: 'e5f6a7b8', short: 'e5f6a7b', parents: ['c9d0e1f2', 'ab12cd34'], author: 'dent', date: '2026-12-06T09:40:00+08:00', subject: '合并分支 try-ui，冲突全部保留我的', files: 1, adds: 6, dels: 2, refs: [{ type: 'tag', name: 'v0.3.0' }] },
  { hash: 'c9d0e1f2', short: 'c9d0e1f', parents: ['ffeedd11'], author: 'dent', date: '2026-12-05T22:10:00+08:00', subject: '🐛 修问题 · 恢复点不再污染 refs/stash', files: 2, adds: 34, dels: 18, refs: [] },
  { hash: 'ab12cd34', short: 'ab12cd3', parents: ['ffeedd11'], author: 'dent', date: '2026-12-05T20:05:00+08:00', subject: '🧪 做实验 · 侧栏提醒条改三档布局', files: 2, adds: 41, dels: 12, refs: [{ type: 'branch', name: 'try-ui' }] },
  { hash: 'ffeedd11', short: 'ffeedd1', parents: ['11223344'], author: 'dent', date: '2026-12-05T18:30:00+08:00', subject: '🧹 整理 · 抽出冲突解析纯函数', files: 4, adds: 96, dels: 77, refs: [{ type: 'remote', name: 'origin/main' }] },
  { hash: '11223344', short: '1122334', parents: [], author: 'dent', date: '2026-12-04T16:00:00+08:00', subject: '初始化 Git Guard 插件骨架', files: 6, adds: 210, dels: 0, refs: [] },
]

const graph = GG.buildGraph({ commits, head: commits[0].hash, wip: true, changed: 4, primaryBranch: 'main' })
const rows = graph.rows
const ROW_H = 52
const LANE_W = 16
const COLORS = ['#3b82f6', '#a371f7', '#f0883e', '#2da44e', '#db61a2', '#1fb6c8', '#d29922', '#8b949e']
const color = i => COLORS[((Number(i) || 0) % COLORS.length + COLORS.length) % COLORS.length]
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

const wires = graph.edges.map(e => `<path d="${e.path}" fill="none" stroke="${color(e.colorIndex)}" stroke-width="${e.kind === 'wip' ? 1.6 : 2.2}"${e.kind === 'wip' ? ' stroke-dasharray="4 4" opacity=".65"' : ' opacity=".95"'} stroke-linecap="round"/>`).join('\n')

const knobs = rows.map(r => {
  const cx = r.lane * LANE_W + LANE_W / 2
  const col = color(typeof r.colorIndex === 'number' ? r.colorIndex : r.lane)
  if (r.kind === 'wip') {
    return `<circle cx="${cx}" cy="${r.cy}" r="5.6" fill="none" stroke="${col}" stroke-width="1.6" stroke-dasharray="2.5 2.5"/><circle cx="${cx}" cy="${r.cy}" r="1.9" fill="${col}" opacity=".85"/>`
  }
  const head = r.isHead ? `<circle cx="${cx}" cy="${r.cy}" r="9.4" fill="none" stroke="var(--gg-accent)" stroke-width="1.3" stroke-dasharray="2.4 2.6"/>` : ''
  const merge = r.isMerge ? `<circle cx="${cx}" cy="${r.cy}" r="7.4" fill="none" stroke="${col}" stroke-width="1.3" opacity=".75"/>` : ''
  return head + merge + `<circle cx="${cx}" cy="${r.cy}" r="4.8" fill="${col}" stroke="var(--gg-bg)" stroke-width="1.8"/>`
}).join('\n')

const cards = rows.map(r => {
  const isWip = r.kind === 'wip'
  const col = color(typeof r.colorIndex === 'number' ? r.colorIndex : r.lane)
  const refs = r.refs || []
  const branch = refs.filter(x => x.type === 'branch')[0]
  const tag = refs.filter(x => x.type === 'tag')[0]
  const remote = refs.filter(x => x.type === 'remote')[0]
  const sum = (r.adds || 0) + (r.dels || 0)
  const pills = [
    branch ? `<span class="gg-pill gg-branch">${esc(branch.name)}</span>` : '',
    tag ? `<span class="gg-pill gg-tag">${esc(tag.name)}</span>` : '',
    remote ? `<span class="gg-pill gg-remote">${esc(remote.name)}</span>` : '',
  ].join('')
  const meta = isWip
    ? '点这里去勾选要存档的文件'
    : `${sum > 0 ? `<span class="gg-mini"><span class="gg-mini-a" style="width:${Math.max(6, Math.round((r.adds / sum) * 100))}%"></span><span class="gg-mini-d" style="width:${Math.max(6, Math.round((r.dels / sum) * 100))}%"></span></span>` : ''}<span>+${r.adds || 0}/-${r.dels || 0}</span><span>${String(r.date || '').slice(5, 10).replace('-', '/')}</span>`
  const cls = ['gg-save', isWip ? 'gg-wip' : '', r.isHead ? 'gg-head' : ''].filter(Boolean).join(' ')
  return `<div class="gg-slot gg-slot-abs" style="top:${r.y + 3}px;height:${ROW_H - 8}px;left:${graph.width + 12}px">
    <div class="${cls}" style="border-left-color:${col}">
      <div class="gg-save-top"><span class="gg-save-num">${isWip ? '未存档' : '#' + (commits.length - r.index)}</span>
        <span class="gg-save-sub">${esc(isWip ? '未存档改动（' + ((graph.wip && graph.wip.changed) || 0) + ' 个文件）' : r.subject)}</span>
        ${r.isHead ? '<span class="gg-pill gg-here">你在这里</span>' : ''}
        ${r.isMerge ? '<span class="gg-pill gg-merge">合并点</span>' : ''}</div>
      <div class="gg-save-meta">${pills}${meta}</div>
    </div></div>`
}).join('\n')

const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>Git Guard · 版本树预览</title>
<style>
body{margin:0;background:#0d1117;color:#c9d1d9;font:13px/1.5 "Segoe UI",system-ui,sans-serif;padding:16px}
.gg-root{--gg-bg:#0d1117;--gg-bg1:rgba(255,255,255,.04);--gg-bg2:rgba(255,255,255,.07);--gg-border:rgba(255,255,255,.1);--gg-border2:rgba(255,255,255,.18);--gg-text:#c9d1d9;--gg-text2:#8b949e;--gg-text3:#6e7681;--gg-accent:#3b82f6;--gg-success:#2da44e;--gg-warn:#d29922;--gg-danger:#f85149;--gg-add:#2da44e;--gg-del:#f85149;--gg-add-bg:rgba(46,160,67,.15);--gg-del-bg:rgba(248,81,73,.15);--gg-mono:ui-monospace,Consolas,monospace;max-width:720px;border:1px solid var(--gg-border);border-radius:12px;padding:10px;box-sizing:border-box}
h1{font-size:14px;margin:0 0 10px;font-weight:600}
${css}
.gg-gtrack{height:${graph.height + 6}px}
</style></head><body>
<div class="gg-root">
  <h1>Git Guard · 版本树（真实布局引擎 + 真实样式）</h1>
  <div class="gg-gsum">显示 ${rows.filter(r => r.kind === 'commit').length} 个存档 · 主线锁在 0 轨，分叉各自一轨</div>
  <div class="gg-gtrack">
    <svg class="gg-gsvg" width="${graph.width}" height="${graph.height + 6}" viewBox="0 0 ${graph.width} ${graph.height + 6}" aria-hidden="true">
      <g class="gg-wires">${wires}</g>
      <g class="gg-knobs">${knobs}</g>
    </svg>
    ${cards}
  </div>
</div></body></html>`

const out = path.join(__dirname, 'preview-map.html')
fs.writeFileSync(out, html, 'utf8')
console.log('wrote', out, html.length, 'bytes; rows =', rows.length, 'lanes =', graph.laneCount)
