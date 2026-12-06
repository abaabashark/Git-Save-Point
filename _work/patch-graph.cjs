const fs = require('fs')
const p = 'client.js'
let s = fs.readFileSync(p, 'utf8')
const A = fs.readFileSync('_work/graph-a.js', 'utf8').replace(/\r\n/g, '\n')
const B = fs.readFileSync('_work/graph-b.js', 'utf8').replace(/\r\n/g, '\n')
s = s.replace(/\r\n/g, '\n')
const need = (cond, msg) => { if (!cond) throw new Error('ANCHOR MISS: ' + msg) }
const repl = (from, to, label) => {
  need(s.includes(from), label)
  s = s.replace(from, to)
}

// ① 图形字典 + 图形 CSS + 纯函数，插在 leaf components 之前（DICTS 之后）
const LEAF = `    // ── leaf components`
repl(LEAF, A + '\n' + LEAF, 'leaf components marker')

// ② 用版本树替换旧的历史列表（HistoryPanel 整块删除）
const HV = '    // ── history view'
const P3 = '    // ── Phase 3: action flow'
const hi = s.indexOf(HV)
const pj = s.indexOf(P3)
need(hi > 0 && pj > hi, 'history block bounds')
s = s.slice(0, hi) + B + '\n\n' + s.slice(pj)

// ③ 样式表合并
repl(`    function GGStyles() {\n      return h('style', null, GG_CSS)\n    }`,
  `    function GGStyles() {\n      return h('style', null, GG_CSS + GG_GRAPH_CSS)\n    }`, 'GGStyles')

// ④ 顶栏加入守卫盾牌
repl(`        h('span', { className: 'gg-head-title' }, fmt(t, 'tab.title')),`,
  `        h(Shield, { snap, t }),\n        h('span', { className: 'gg-head-title' }, fmt(t, 'tab.title')),`, 'head title')

// ⑤ 历史视图改为版本树
repl(`        body = h(HistoryPanel, { api2, t, gitMode, onStart: startAction })`,
  `        body = h('div', { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } },\n          h(CommitGraph, {\n            api2, t, gitMode, snap, refreshKey: snap && snap.timestamp,\n            onStart: startAction, onQuickSave, onMutated,\n            onGoFiles: () => { setView('files'); setDiffPath(null) },\n          }))`, 'history body')

// ⑥ 幕后翻译官：执行成功后的命令回显
repl(`      const onQuickSave = useCallback(() => { executeAction('save', {}) }, [executeAction])`,
  `      const [echo, setEcho] = useState(null)
      useEffect(() => {
        if (!echo) return undefined
        const timer = setTimeout(() => setEcho(null), 12000)
        return () => clearTimeout(timer)
      }, [echo])

      const onQuickSave = useCallback(() => { executeAction('save', {}) }, [executeAction])`, 'echo state')

repl(`        if (out && out.ok && out.result && out.result.ok) onMutated()`,
  `        if (out && out.ok && out.result && out.result.ok) {
          onMutated()
          const cmds = ((out && out.logs) || []).map(l => l && l.cmd).filter(Boolean)
          if (cmds.length) setEcho(cmds[cmds.length - 1])
        }`, 'echo capture')

repl(`      return h('div', { className: 'gg-root' },
        h(GGStyles), head, summaryBar, conflictGuide, actionsBar, card, resultCard,
        h(BranchBar, { t, gitMode, snap, onStart: startAction }), nav, body)`,
  `      const echoBar = echo && !gitMode ? h('div', { className: 'gg-echo' },
        h('span', null, fmt(t, 'graph.echo')),
        h('code', { title: echo }, echo),
        h('span', { style: { flex: 1 } }),
        h('button', { className: 'gg-echo-x', onClick: () => setEcho(null) }, fmt(t, 'graph.echoClose'))) : null

      return h('div', { className: 'gg-root' },
        h(GGStyles), head, summaryBar, conflictGuide, actionsBar, card, resultCard,
        h(BranchBar, { t, gitMode, snap, onStart: startAction }), nav, echoBar, body)`, 'root return')

// ⑦ composer 提醒条：盾牌 + 快速存档
repl(`      const open = () => {
        const ctx = ctxRef.current`,
  `      const api2 = makeApi(sessionId)
      const quick = async (e) => {
        if (e && e.stopPropagation) e.stopPropagation()
        const out = await api2('execute', { actionKey: 'save', input: {}, confirmed: true })
        refreshSnapshot(sessionId, 'banner-quicksave')
      }
      const open = () => {
        const ctx = ctxRef.current`, 'banner api')

repl(`        h('span', { className: 'gg-banner-main' },`,
  `        h(Shield, { snap, t }),
        h('span', { className: 'gg-banner-main' },`, 'banner shield')

repl(`        h('span', { className: 'gg-banner-btn' }, fmt(t, 'banner.view')))`,
  `        h('button', {
          className: 'gg-banner-btn', type: 'button',
          onClick: quick, title: fmt(t, 'graph.quickSave.git'),
        }, fmt(t, 'graph.quickSave')),
        h('span', { className: 'gg-banner-btn' }, fmt(t, 'banner.view')))`, 'banner buttons')

// ⑧ ActionCard：存档分类前缀
repl(`      if (isSave || isStash) {`,
  `      if (isSave) {
        rows.push(h('div', { className: 'gg-cats', key: 'cats' },
          h('span', { className: 'gg-note', style: { fontSize: 10 } }, fmt(t, 'graph.cat.hint')),
          SAVE_CATS.map(c => h('button', {
            className: 'gg-pill gg-cat' + (String(input.message || '').indexOf(c.emoji) === 0 ? ' gg-on' : ''),
            type: 'button', key: c.key,
            onClick: () => {
              const rest = String(input.message || '').replace(CAT_PREFIX_RE, '')
              onInput({ message: String(input.message || '').indexOf(c.emoji) === 0 ? rest : (c.emoji + ' ' + rest).trim() })
            },
          }, fmt(t, c.key)))))
      }

      if (isSave || isStash) {`, 'action card cats')

// ⑨ 测试钩子
repl(`      __test: {
        DICTS, fmt, tl, buildSubTree, pruneChanged, normalizeNewFileDiff,`,
  `      __test: {
        DICTS, fmt, tl, buildSubTree, pruneChanged, normalizeNewFileDiff,
        laneColor, heatScale, reachableCommits, collapseRuns, visibleLayout, lanePath, SAVE_CATS,`,
  '__test exports')

fs.writeFileSync(p, s, 'utf8')
console.log('patched ->', s.split('\n').length, 'lines,', s.length, 'bytes')
