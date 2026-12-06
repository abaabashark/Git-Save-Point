'use strict'
// 阶段 4：把「当前正在管理哪个仓库」直接写在面板上，并在切换成功后给出结果条，
// 避免"选了仓库但看不出是否生效"。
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

// 1) 路径短写工具 + 当前仓库行
rep(
  'repopath-helper',
  "      if (!snap) {",
  [
    "      const shortPath = (p) => {",
    "        const parts = String(p || '').replace(/\\\\/g, '/').split('/').filter(Boolean)",
    "        if (!parts.length) return ''",
    "        return parts.length <= 2 ? parts.join('/') : parts.slice(-2).join('/')",
    "      }",
    "      const repoPathLine = snap && snap.repo && snap.root",
    "        ? h('div', { className: 'gg-repopath', title: snap.root },",
    "          h('span', { className: 'gg-repopath-label' }, fmt(t, 'dir.managing') + '：'),",
    "          h('span', { className: 'gg-repopath-value' }, shortPath(snap.root)))",
    "        : null",
    "",
    "      if (!snap) {",
  ].join('\n'),
)

// 2) 切换成功后给出显式结果
rep(
  'switch-result',
  "            if (out && out.snapshot) applySnapshot(sessionId, out.snapshot, out.version, out.config)",
  [
    "            if (out && out.snapshot) applySnapshot(sessionId, out.snapshot, out.version, out.config)",
    "            if (out && out.ok !== false && out.cwd) {",
    "              setResult({",
    "                ok: true,",
    "                result: { ok: true, repo: out.cwd },",
    "                logs: [{ cmd: 'git-guard repo', code: 0, stdout: fmt(t, 'dir.managing') + '：' + out.cwd }],",
    "              })",
    "            }",
  ].join('\n'),
)

// 3) 渲染顺序加入 repoPathLine
rep(
  'render',
  '        h(GGStyles), head, dirPanel, nlBar, nlCard, summaryBar, cfgRow, conflictGuide, actionsBar, card, resultCard,',
  '        h(GGStyles), head, dirPanel, repoPathLine, nlBar, nlCard, summaryBar, cfgRow, conflictGuide, actionsBar, card, resultCard,',
)

// 4) 样式
rep(
  'css',
  '.gg-dirwrap{padding:0 0 6px}',
  [
    '.gg-dirwrap{padding:0 0 6px}',
    '.gg-repopath{display:flex;align-items:center;gap:4px;margin:0 2px 6px;padding:3px 8px;border-radius:6px;background:var(--gg-bg1);border:1px solid var(--gg-border);font-size:11px;color:var(--gg-text2);min-width:0}',
    '.gg-repopath-label{flex:none;color:var(--gg-text3)}',
    '.gg-repopath-value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--gg-mono);color:var(--gg-text)}',
  ].join('\n'),
)

fs.writeFileSync(file, s)
console.log('patched: ' + steps.join(', '))
