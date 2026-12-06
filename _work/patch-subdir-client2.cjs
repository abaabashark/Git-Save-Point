'use strict'
// 面板顶部「切换目录」入口 + 选择器样式。
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')

function once(anchor, next, label) {
  if (!s.includes(anchor)) throw new Error('anchor not found: ' + label)
  if (s.includes(next)) throw new Error('already applied: ' + label)
  s = s.replace(anchor, next)
}

// 1) 新增 GG_DIR_CSS 并挂进 GGStyles
const cssAnchor = `    function GGStyles() {
      return h('style', null, GG_CSS + GG_GRAPH_CSS + GG_P3_CSS + GG_MAP_CSS)
    }`
const cssNew = `    // ── 仓库目录选择器 ─────────────────────────────────────────────────────────
    const GG_DIR_CSS = \`
.gg-dirwrap{padding:0 0 6px}
.gg-dirpick{border:1px solid var(--gg-border);border-radius:10px;background:var(--gg-bg1);padding:8px 10px;margin:0 0 8px}
.gg-dirpick-compact{margin:0 0 6px}
.gg-dir-head{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--gg-text);margin-bottom:4px}
.gg-dir-hint{margin:0 0 6px;font-size:10.5px;line-height:1.5;color:var(--gg-text3)}
.gg-dir-crumb{display:block;font-size:10px;color:var(--gg-text3);margin-bottom:6px;word-break:break-all}
.gg-dir-note{font-size:10.5px;color:var(--gg-text3);padding:2px 0}
.gg-dir-found{color:var(--gg-accent)}
.gg-dir-list{max-height:240px;overflow:auto;display:flex;flex-direction:column;gap:2px;margin:4px 0 6px}
.gg-dir-row{display:flex;align-items:center;gap:6px;width:100%;text-align:left;padding:4px 6px;border:0;border-radius:6px;background:transparent;color:var(--gg-text);font:inherit;font-size:11.5px;cursor:pointer}
.gg-dir-row:hover{background:var(--gg-bg2)}
.gg-dir-row.gg-is-repo{font-weight:600}
.gg-dir-icon{width:8px;height:8px;flex:none;border-radius:1.5px;background:var(--gg-text3);opacity:.7}
.gg-dir-row.gg-is-repo .gg-dir-icon{background:var(--gg-accent);opacity:1}
.gg-dir-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gg-dir-foot{display:flex;justify-content:flex-end;gap:6px}
.gg-mini{padding:2px 6px;font-size:10.5px}
.gg-cwd{display:inline-flex;align-items:center;gap:4px;max-width:120px;padding:1px 7px;border-radius:999px;border:1px solid var(--gg-border);background:transparent;color:var(--gg-text3);font:inherit;font-size:10px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gg-cwd:hover{color:var(--gg-text);border-color:var(--gg-border2)}
\`

    function GGStyles() {
      return h('style', null, GG_CSS + GG_GRAPH_CSS + GG_P3_CSS + GG_MAP_CSS + GG_DIR_CSS)
    }`
once(cssAnchor, cssNew, 'ggstyles')

// 2) 面板状态
once(
  `      const [nlBusy, setNlBusy] = useState(false)`,
  `      const [nlBusy, setNlBusy] = useState(false)
      const [showDir, setShowDir] = useState(false)`,
  'showDir state',
)

// 3) 顶部加“切换目录”按钮（显示当前仓库名）
const headAnchor = `        h('span', { style: { flex: 1 } }),
        h(ModeSwitch, { mode: gitMode ? 'git' : 'plain', onMode: m => setGitMode(m === 'git'), t }),`
const headNew = `        h('span', { style: { flex: 1 } }),
        snap && snap.repo
          ? h('button', {
            className: 'gg-cwd',
            title: (snap.root || '') + '  ·  ' + fmt(t, 'dir.switch'),
            onClick: () => setShowDir(v => !v),
          }, (snap.root || '').split(/[\\\\/]/).filter(Boolean).pop() || fmt(t, 'dir.switch'))
          : null,
        h(ModeSwitch, { mode: gitMode ? 'git' : 'plain', onMode: m => setGitMode(m === 'git'), t }),`
once(headAnchor, headNew, 'head button')

// 4) 面板主体里插入选择器
const bodyAnchor = `      const summary = snap.summary || { changed: 0, staged: 0, untracked: 0, conflicts: 0 }`
const bodyNew = `      const dirPanel = showDir
        ? h('div', { className: 'gg-dirwrap' }, h(RepoPicker, { t, api2, compact: true, onDone: () => { setShowDir(false); refresh() } }))
        : null

      const summary = snap.summary || { changed: 0, staged: 0, untracked: 0, conflicts: 0 }`
once(bodyAnchor, bodyNew, 'dirPanel')

fs.writeFileSync(file, s)
console.log('client patched (head switch + css)')
