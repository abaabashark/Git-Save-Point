'use strict'
// 把版本树从"堆叠卡片 + 上方 SVG"改成真正的地铁图：
// 左侧一条连续 SVG 轨道，右侧存档卡片绝对定位，和节点逐行对齐。
const fs = require('node:fs')
const path = require('node:path')
const CLIENT = path.join(__dirname, '..', 'client.js')

let s = fs.readFileSync(CLIENT, 'utf8')
const need = (name, cond) => { if (!cond) throw new Error('anchor missing: ' + name) }

// ── 1. SaveCard：接受 accent 色，去掉 emoji 图形 ──────────────────────────────
const oldSig = '    function SaveCard({ row, total, t, gitMode, active, focus, onOpen, onGoFiles, onCompare, comparing }) {'
need('SaveCard sig', s.includes(oldSig))
s = s.replace(oldSig, '    function SaveCard({ row, total, t, gitMode, active, focus, onOpen, onGoFiles, onCompare, comparing, accent }) {')

const oldRoot = `      return h('div', {
        className: cls.join(' '),
        role: 'button',
        tabIndex: 0,`
need('SaveCard root', s.includes(oldRoot))
s = s.replace(oldRoot, `      return h('div', {
        className: cls.join(' '),
        style: { borderLeftColor: accent || 'transparent' },
        role: 'button',
        tabIndex: 0,`)

s = s.replace(`          here ? h('span', { className: 'gg-pill gg-here' }, fmt(t, 'graph.here')) : null,
          row.isMerge ? h('span', { className: 'gg-pill' }, fmt(t, 'graph.mergeTag')) : null),`,
`          here ? h('span', { className: 'gg-pill gg-here' }, fmt(t, 'graph.here')) : null,
          row.isMerge ? h('span', { className: 'gg-pill gg-merge' }, fmt(t, 'graph.mergeTag')) : null),`)

s = s.replace(`          tags.slice(0, 2).map(r => h('span', { className: 'gg-pill gg-tag', key: 't' + r.name }, '★ ' + r.name)),
          remotes.slice(0, 1).map(r => h('span', { className: 'gg-pill', key: 'r' + r.name }, '☁ ' + r.name)),`,
`          tags.slice(0, 2).map(r => h('span', { className: 'gg-pill gg-tag', key: 't' + r.name }, r.name)),
          remotes.slice(0, 1).map(r => h('span', { className: 'gg-pill gg-remote', key: 'r' + r.name }, r.name)),`)

// ── 2. 渲染：轨道 + 绝对定位卡片 ────────────────────────────────────────────
const oldRender = /        h\('div', \{ className: 'gg-gbody', ref: scroller \},[\s\S]*?\n        openRowData/
need('gbody render', oldRender.test(s))
const newRender = `        h('div', { className: 'gg-gbody', ref: scroller },
          h('div', { className: 'gg-gsum' },
            fmt(t, 'graph.showing', { n: commitsShown }) + (collapsed.hidden ? ' · ' + fmt(t, 'graph.hidden', { n: collapsed.hidden }) : '')),
          // 真正的地铁图：一条连续 SVG 轨道画到底，卡片用绝对定位逐行贴到节点上。
          h('div', { className: 'gg-gtrack', style: { height: laid.height + 6 } },
            h('svg', {
              className: 'gg-gsvg', width: laid.width, height: laid.height + 6,
              viewBox: '0 0 ' + laid.width + ' ' + (laid.height + 6),
              'aria-hidden': 'true',
            },
              h('g', { className: 'gg-wires' }, laid.edges.map(e => h('path', {
                key: e.from + '>' + e.to,
                d: e.path, fill: 'none',
                stroke: laneColor(e.colorIndex),
                strokeWidth: e.kind === 'wip' ? 1.6 : 2.2,
                strokeDasharray: e.kind === 'wip' ? '4 4' : undefined,
                strokeLinecap: 'round',
                opacity: e.kind === 'wip' ? 0.65 : 0.95,
              }))),
              h('g', { className: 'gg-knobs' }, laid.rows.map(r => {
                const cx = r.lane * LANE_W + LANE_W / 2
                const col = laneColor(typeof r.colorIndex === 'number' ? r.colorIndex : r.lane)
                if (r.kind === 'wip') {
                  return h('g', { key: 'n' + r.hash },
                    h('circle', {
                      cx, cy: r.cy, r: 5.6, fill: 'none', stroke: col,
                      strokeWidth: 1.6, strokeDasharray: '2.5 2.5', className: 'gg-wip-ring',
                    }),
                    h('circle', { cx, cy: r.cy, r: 1.9, fill: col, opacity: 0.85 }))
                }
                return h('g', { key: 'n' + r.hash },
                  r.isHead ? h('circle', {
                    cx, cy: r.cy, r: 9.4, fill: 'none', stroke: 'var(--gg-accent)',
                    strokeWidth: 1.3, strokeDasharray: '2.4 2.6', opacity: 0.95,
                  }) : null,
                  r.isMerge ? h('circle', { cx, cy: r.cy, r: 7.4, fill: 'none', stroke: col, strokeWidth: 1.3, opacity: 0.75 }) : null,
                  h('circle', { cx, cy: r.cy, r: 4.8, fill: col, stroke: 'var(--gg-bg)', strokeWidth: 1.8 }))
              }))),
            laid.rows.map(r => h('div', {
              className: 'gg-slot gg-slot-abs', key: r.hash, 'data-hash': r.hash,
              style: { top: r.y + 3, height: ROW_H - 8, left: laid.width + 12 },
            },
              r.gap ? h('div', { className: 'gg-gapchip' }, fmt(t, 'graph.hidden', { n: r.gap })) : null,
              r.tail ? h('div', { className: 'gg-gapchip' }, '… ' + fmt(t, 'graph.hidden', { n: r.tail })) : null,
              h(SaveCard, {
                row: r, total, t, gitMode,
                accent: laneColor(typeof r.colorIndex === 'number' ? r.colorIndex : r.lane),
                active: openHash === r.hash,
                focus: focusHash === r.hash,
                comparing: !!base,
                onOpen: openRow,
                onGoFiles: onGoFiles || (() => {}),
                onCompare: compareRow,
              }))))
        openRowData`
s = s.replace(oldRender, newRender)

// ── 3. 样式：地铁图与紧凑存档条 ─────────────────────────────────────────────
const cssAnchor = '    function GGStyles() {'
need('GGStyles', s.includes(cssAnchor))
const mapCss = `    // ── 阶段 3.5：真正的地铁图版式 ───────────────────────────────────────────
    const GG_MAP_CSS = \`
.gg-gsum{padding:0 2px 6px;font-size:10px;color:var(--gg-text3);flex:none}
.gg-gtrack{position:relative;width:100%}
.gg-gsvg{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
.gg-wires path{transition:opacity .15s ease}
.gg-slot-abs{position:absolute;right:0;display:flex;align-items:center;min-width:0}
.gg-slot-abs .gg-save{flex:1;min-width:0}
.gg-gtrack .gg-save{padding:4px 8px;border:1px solid transparent;border-left-width:2px;border-left-style:solid;border-radius:8px;background:transparent;display:flex;flex-direction:column;justify-content:center;gap:2px;box-sizing:border-box;cursor:pointer}
.gg-gtrack .gg-save:hover{background:var(--gg-bg1);border-color:var(--gg-border)}
.gg-gtrack .gg-save.gg-on{background:var(--gg-bg2);border-color:var(--gg-border2)}
.gg-gtrack .gg-save.gg-wip{border-style:dashed}
.gg-gtrack .gg-save.gg-head .gg-save-sub{font-weight:600}
.gg-gtrack .gg-save-top{gap:6px}
.gg-gtrack .gg-save-sub{font-size:11.5px;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1}
.gg-gtrack .gg-save-num{font-size:10px;color:var(--gg-text3);flex:none;font-family:var(--gg-mono)}
.gg-gtrack .gg-save-meta{gap:6px;font-size:10px;color:var(--gg-text3);flex-wrap:nowrap;overflow:hidden}
.gg-gtrack .gg-save-meta .gg-pill{flex:none}
.gg-gapchip{margin-right:6px;font-size:9.5px;color:var(--gg-text3);border:1px dashed var(--gg-border2);border-radius:6px;padding:1px 5px;flex:none}
.gg-pill.gg-tag::before{content:'';display:inline-block;width:5px;height:5px;margin-right:4px;background:currentColor;transform:rotate(45deg);vertical-align:1px}
.gg-pill.gg-remote::before{content:'';display:inline-block;width:5px;height:5px;margin-right:4px;border-radius:50%;border:1.2px solid currentColor;vertical-align:1px}
.gg-pill.gg-merge::before{content:'';display:inline-block;width:5px;height:5px;margin-right:4px;border-radius:50%;border:1.4px solid currentColor;box-shadow:0 0 0 1.5px var(--gg-bg),0 0 0 2.6px currentColor;vertical-align:1px}
.gg-pill.gg-here{background:var(--gg-accent);color:var(--gg-bg);border-color:transparent}
\`
`
s = s.replace(cssAnchor, mapCss + cssAnchor)
s = s.replace("return h('style', null, GG_CSS + GG_GRAPH_CSS + GG_P3_CSS)", "return h('style', null, GG_CSS + GG_GRAPH_CSS + GG_P3_CSS + GG_MAP_CSS)")

// __test 导出
s = s.replace('sleep, GG_P3_CSS, DiagnoseButton,', 'sleep, GG_P3_CSS, GG_MAP_CSS, DiagnoseButton, CommitGraph,')

fs.writeFileSync(CLIENT, s, 'utf8')
console.log('metro-map patch applied')
