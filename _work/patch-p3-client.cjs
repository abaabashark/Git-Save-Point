'use strict'
// 阶段 3 客户端补丁：事件驱动刷新、冲突可视化解决、AI 诊断、自动检查点开关、
// 自然语言指令栏、恢复点来源标记。
const fs = require('node:fs')
const path = require('node:path')

const CLIENT = path.join(__dirname, '..', 'client.js')
const INDEX = path.join(__dirname, '..', 'index.js')

function patch(file, edits) {
  let s = fs.readFileSync(file, 'utf8')
  edits.forEach(([name, from, to], i) => {
    if (from instanceof RegExp) {
      if (!from.test(s)) throw new Error(`[${path.basename(file)}] #${i} ${name}: regex not found`)
      s = s.replace(from, to)
      return
    }
    if (!s.includes(from)) throw new Error(`[${path.basename(file)}] #${i} ${name}: anchor not found`)
    const count = s.split(from).length - 1
    if (count > 1) throw new Error(`[${path.basename(file)}] #${i} ${name}: anchor not unique (${count})`)
    s = s.replace(from, to)
  })
  fs.writeFileSync(file, s, 'utf8')
  console.log('patched', path.basename(file), edits.length, 'edits')
}

// ─── index.js: conflicts 路由带上原文（诊断需要） ────────────────────────────
patch(INDEX, [[
  'conflicts route text',
  `        const summary = GCONFLICT.summarize(file.text)
        return { ok: true, cwd, path: file.path, ...summary }`,
  `        const summary = GCONFLICT.summarize(file.text)
        return {
          ok: true, cwd, path: file.path, ...summary,
          // 冲突原文（截断）给「发给 AI 诊断」用，前端不再自己读文件。
          text: file.text.length > 20000 ? file.text.slice(0, 20000) : file.text,
          truncated: file.text.length > 20000,
        }`,
]])

// ─── client.js ──────────────────────────────────────────────────────────────
const dictExtra = `
    // ── 阶段 3 新增文案（冲突解决 / AI 诊断 / 自动检查点 / 自然语言指令）──────
    Object.assign(DICTS.zh, {
      'nl.placeholder': '用一句话说说你想做什么，例如「存个档」「开个实验分支叫 test-ui」',
      'nl.preview': '预览',
      'nl.run': '就这么做',
      'nl.cancel': '取消',
      'nl.example1': '存个档',
      'nl.example2': '开个实验分支叫 try-ui',
      'nl.example3': '撤销刚才的改动',
      'nl.unknown': '我没听懂这句话，换个说法试试？',
      'nl.failed': '指令没能解析，请检查后重试',
      'nl.title': '自然语言指令',
      'nl.danger': '这条指令会改动文件，执行前请看一遍下面的真实命令。',
      'nl.needInput': '这条指令还缺点信息，我先打开确认卡片让你补全。',
      'conflict.resolveTitle': '这个文件有 {n} 处冲突，挑一边保留即可',
      'conflict.block': '冲突 {n}',
      'conflict.oursLabel': '我的',
      'conflict.theirsLabel': '对方',
      'conflict.baseLabel': '共同祖先',
      'conflict.keepOurs': '保留我的',
      'conflict.keepTheirs': '保留对方的',
      'conflict.keepBoth': '两边都留',
      'conflict.keepAllOurs': '全部保留我的',
      'conflict.keepAllTheirs': '全部保留对方的',
      'conflict.aiDoctor': '让 AI 帮我解决',
      'conflict.noBlocks': '这个文件里没有冲突标记了',
      'diagnose.button': '发给 AI 诊断',
      'diagnose.sent': '已把上下文发给当前会话，切回对话就能看到 AI 的分析',
      'diagnose.copied': '当前会话不可直接写入，提示词已复制到剪贴板，粘贴到对话框即可',
      'diagnose.selectAll': '当前会话不可直接写入，请复制下面的提示词到对话框',
      'diagnose.failed': '诊断请求失败，请稍后重试',
      'config.autoCheckpoint': 'AI 改代码前自动存档',
      'config.autoCheckpointHint': '开启后，Agent 每次动你的文件前都会先拍一张快照，改坏了能一键撤回',
      'config.on': '已开启',
      'config.off': '已关闭',
      'recovery.source.agent': 'AI 自动',
      'recovery.source.manual': '手动',
      'recovery.source.auto': '操作前兜底',
      'live.on': '实时同步中',
      'live.off': '低频同步中',
    })
    Object.assign(DICTS.en, {
      'nl.placeholder': 'Say what you want, e.g. "save my work" or "new branch called test-ui"',
      'nl.preview': 'Preview',
      'nl.run': 'Do it',
      'nl.cancel': 'Cancel',
      'nl.example1': 'save my work',
      'nl.example2': 'new branch called try-ui',
      'nl.example3': 'undo my last change',
      'nl.unknown': "I couldn't understand that — try rephrasing",
      'nl.failed': 'Could not parse that instruction',
      'nl.title': 'Plain-language command',
      'nl.danger': 'This will touch files — read the real command below first.',
      'nl.needInput': 'A few details are missing; opening the confirm card for you.',
      'conflict.resolveTitle': '{n} conflict(s) in this file — pick a side to keep',
      'conflict.block': 'Conflict {n}',
      'conflict.oursLabel': 'Mine',
      'conflict.theirsLabel': 'Theirs',
      'conflict.baseLabel': 'Common ancestor',
      'conflict.keepOurs': 'Keep mine',
      'conflict.keepTheirs': 'Keep theirs',
      'conflict.keepBoth': 'Keep both',
      'conflict.keepAllOurs': 'Keep all mine',
      'conflict.keepAllTheirs': 'Keep all theirs',
      'conflict.aiDoctor': 'Ask AI to fix it',
      'conflict.noBlocks': 'No conflict markers left in this file',
      'diagnose.button': 'Ask AI to diagnose',
      'diagnose.sent': 'Context sent to this session — switch back to the chat to see it',
      'diagnose.copied': 'Session injection unavailable; prompt copied to clipboard',
      'diagnose.selectAll': 'Session injection unavailable; copy the prompt below',
      'diagnose.failed': 'Diagnose request failed',
      'config.autoCheckpoint': 'Snapshot before the AI edits',
      'config.autoCheckpointHint': 'When on, every agent edit is preceded by a snapshot you can restore in one click',
      'config.on': 'on',
      'config.off': 'off',
      'recovery.source.agent': 'AI auto',
      'recovery.source.manual': 'manual',
      'recovery.source.auto': 'pre-action',
      'live.on': 'live',
      'live.off': 'low-frequency',
    })
`

const cssExtra = `
    // ── 阶段 3：冲突卡片 / 诊断 / 指令栏 / 设置行 ─────────────────────────────
    const GG_P3_CSS = \`
.gg-nl{display:flex;gap:6px;align-items:center;padding:6px 10px;border-bottom:1px solid var(--gg-border);flex:none}
.gg-nl input{flex:1;min-width:0;padding:4px 8px;font-size:11px;border:1px solid var(--gg-border);border-radius:6px;background:var(--gg-bg1);color:var(--gg-text);font-family:inherit}
.gg-nl input:focus{outline:1px solid var(--gg-accent);border-color:var(--gg-accent)}
.gg-nl-hint{font-size:10px;color:var(--gg-text3);padding:2px 10px 0;flex:none}
.gg-nl-prev{margin:6px 10px 8px;padding:8px 10px;border:1px solid var(--gg-border);border-radius:8px;background:var(--gg-bg1);flex:none}
.gg-nl-prev .gg-card-title{font-size:11px;font-weight:600;margin-bottom:4px}
.gg-nl-prev code{display:block;font-family:var(--gg-mono);font-size:10.5px;color:var(--gg-text2);word-break:break-all;margin:2px 0}
.gg-conflict-card{margin:8px 0;padding:8px 10px;border:1px solid var(--gg-warn);border-radius:8px;background:var(--gg-warn-bg,rgba(210,153,34,.08))}
.gg-cblock{border-top:1px dashed var(--gg-border);padding:6px 0}
.gg-cblock:first-of-type{border-top:0;padding-top:2px}
.gg-cblock-head{font-size:11px;color:var(--gg-text2)}
.gg-cside{font-size:10.5px;color:var(--gg-text3);margin-top:2px;display:flex;gap:4px;align-items:baseline;white-space:nowrap;overflow:hidden}
.gg-cprev{font-family:var(--gg-mono);font-size:10.5px;color:var(--gg-text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.gg-cbtns{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
.gg-pill.gg-src{font-size:9.5px;padding:0 5px;border-radius:5px;border:1px solid var(--gg-border);color:var(--gg-text3);line-height:14px}
.gg-pill.gg-src.gg-src-agent{color:var(--gg-accent);border-color:var(--gg-accent)}
.gg-cfg{display:flex;align-items:center;gap:6px;padding:4px 10px;font-size:10.5px;color:var(--gg-text3);border-bottom:1px solid var(--gg-border);flex:none;flex-wrap:wrap}
.gg-cfg label{display:flex;align-items:center;gap:4px;cursor:pointer;color:var(--gg-text2)}
.gg-cfg input{accent-color:var(--gg-accent);width:12px;height:12px}
.gg-diag{margin-top:6px}
.gg-diag textarea{width:100%;box-sizing:border-box;min-height:64px;font-family:var(--gg-mono);font-size:10.5px;padding:6px;border:1px solid var(--gg-border);border-radius:6px;background:var(--gg-bg1);color:var(--gg-text2)}
\`
`

const newDiffView = `    function DiffView({ diff, path, onBack, t, mode, onDiffMode, canStage, api2, onMutated }) {
      const [conf, setConf] = useState(null)
      const [busy, setBusy] = useState(false)

      // 冲突信息按「文件 + 模式」重新拉取：切到 staged 就只看暂存区内容。
      const loadConf = useCallback(() => {
        if (!api2 || !path || mode === 'staged') { setConf(null); return Promise.resolve(null) }
        return api2('conflicts', { path })
          .then(out => {
            if (out && out.ok && out.count > 0) setConf({ count: out.count, blocks: out.blocks || [], text: out.text || '' })
            else setConf(null)
            return out
          })
          .catch(() => { setConf(null); return null })
      }, [api2, path, mode])
      useEffect(() => { loadConf() }, [loadConf])

      const resolve = useCallback(async (blockId, choice) => {
        if (!api2 || busy) return
        setBusy(true)
        const out = await api2('resolveConflict', { path, blockId, choice })
        setBusy(false)
        if (!(out && out.ok)) return
        await loadConf()
        if (onMutated) onMutated()
      }, [api2, busy, path, loadConf, onMutated])

      const resolveAll = useCallback(async (choice) => {
        if (!api2 || busy) return
        setBusy(true)
        const out = await api2('resolveAllConflicts', { path, choice })
        setBusy(false)
        if (!(out && out.ok)) return
        await loadConf()
        if (onMutated) onMutated()
      }, [api2, busy, path, loadConf, onMutated])

      const head = [
        h('button', { className: 'gg-btn', onClick: onBack, key: 'back' }, '← ' + fmt(t, 'diff.back')),
        h('span', { className: 'gg-diff-path', key: 'path' }, path),
      ]
      if (diff && diff.error === 'ignored') {
        return h('div', { className: 'gg-body' },
          h('div', { className: 'gg-diff-head' }, head),
          h('div', { className: 'gg-note' }, fmt(t, 'diff.ignored')))
      }
      if (canStage) {
        head.push(h('div', { className: 'gg-toggleset', key: 'modes' },
          h('button', {
            className: 'gg-viewbtn' + (mode !== 'staged' ? ' gg-on' : ''),
            onClick: () => onDiffMode('worktree'),
          }, fmt(t, 'diff.worktreeMode')),
          h('button', {
            className: 'gg-viewbtn' + (mode === 'staged' ? ' gg-on' : ''),
            onClick: () => onDiffMode('staged'),
          }, fmt(t, 'diff.stagedMode'))))
      }
      if (!diff) return h('div', { className: 'gg-body' }, h('div', { className: 'gg-diff-head' }, head), h('div', { className: 'gg-loading' }, fmt(t, 'common.loading')))

      const view = normalizeNewFileDiff(diff)
      const notes = []
      if (view.binary) notes.push(h('div', { className: 'gg-note', key: 'bin' }, fmt(t, 'diff.binary')))
      if (view.truncated) notes.push(h('div', { className: 'gg-note', key: 'trunc' }, fmt(t, 'diff.truncated')))
      if (view.mode === 'new' && !view.binary) {
        notes.push(h('div', { className: 'gg-note', key: 'new' }, fmt(t, 'diff.newFile')))
        if (view.lineCount) notes.push(h('div', { className: 'gg-note', key: 'newn' }, fmt(t, 'diff.newFileTitle', { n: view.lineCount })))
      }
      if (view.error && view.plain) notes.push(h('div', { className: 'gg-err', key: 'err' }, view.plain))

      // 冲突是"选择"，不是"报错"：每个块给三个按钮，选完立刻写回文件。
      const conflictCard = conf && conf.count > 0 ? h('div', { className: 'gg-conflict-card' },
        h('div', { className: 'gg-cblock-head', style: { fontWeight: 600 } }, fmt(t, 'conflict.resolveTitle', { n: conf.count })),
        conf.blocks.map(b => h('div', { className: 'gg-cblock', key: 'cb' + b.id },
          h('div', { className: 'gg-cblock-head' },
            fmt(t, 'conflict.block', { n: (b.id || 0) + 1 }) + ' · L' + b.startLine + '–' + b.endLine),
          h('div', { className: 'gg-cside' },
            h('span', null, fmt(t, 'conflict.oursLabel') + (b.oursLabel ? '（' + b.oursLabel + '）' : '') + '：'),
            h('span', { className: 'gg-cprev' }, b.oursPreview || '⋯')),
          h('div', { className: 'gg-cside' },
            h('span', null, fmt(t, 'conflict.theirsLabel') + (b.theirsLabel ? '（' + b.theirsLabel + '）' : '') + '：'),
            h('span', { className: 'gg-cprev' }, b.theirsPreview || '⋯')),
          h('div', { className: 'gg-cbtns' },
            h('button', { className: 'gg-btn gg-small', disabled: busy, onClick: () => resolve(b.id, 'ours') }, fmt(t, 'conflict.keepOurs')),
            h('button', { className: 'gg-btn gg-small', disabled: busy, onClick: () => resolve(b.id, 'theirs') }, fmt(t, 'conflict.keepTheirs')),
            h('button', { className: 'gg-btn gg-small', disabled: busy, onClick: () => resolve(b.id, 'both') }, fmt(t, 'conflict.keepBoth'))))),
        h('div', { className: 'gg-cbtns' },
          h('button', { className: 'gg-btn gg-small', disabled: busy, onClick: () => resolveAll('ours') }, fmt(t, 'conflict.keepAllOurs')),
          h('button', { className: 'gg-btn gg-small', disabled: busy, onClick: () => resolveAll('theirs') }, fmt(t, 'conflict.keepAllTheirs')),
          h(DiagnoseButton, {
            t, api2, className: 'gg-btn gg-small gg-go',
            label: fmt(t, 'conflict.aiDoctor'),
            payload: { kind: 'conflict', path, count: conf.count, text: conf.text || '' },
          }))) : null

      const hunks = view.hunks || []
      if (!view.error && !view.binary && hunks.length === 0) {
        notes.push(h('div', { className: 'gg-note', key: 'empty' }, fmt(t, 'diff.empty')))
      }
      return h('div', { className: 'gg-body' },
        h('div', { className: 'gg-diff-head' }, head),
        conflictCard,
        notes,
        view.binary || hunks.length === 0 ? null : h(DiffLines, { hunks }))
    }

`

// 1) dicts
patch(CLIENT, [
  ['dict extra', '    // ── per-session snapshot store', dictExtra + '\n    // ── per-session snapshot store'],
])

// 2) store: version/config fields + long poll
patch(CLIENT, [
  ['store fields', 'const stores = new Map() // sessionId -> { snap, inflight, tick, listeners }',
    'const stores = new Map() // sessionId -> { snap, version, config, inflight, watching, listeners }'],
  ['refresh records version', `        if (out && out.ok && stores.get(st.sessionId) === st) {
          st.snap = out.snapshot
          notify(st)
        }`, `        if (out && out.ok && stores.get(st.sessionId) === st) {
          st.snap = out.snapshot
          if (out.version != null) st.version = out.version
          if (out.config) st.config = out.config
          notify(st)
        }`],
  ['watch loop + fallback poll', `    function ensurePolling() {
      if (pollTimer.id) return
      pollTimer.id = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return
        for (const st of stores.values()) {
          if (st.listeners.size > 0) refreshSnapshot(st.sessionId, 'poll')
        }
      }, 8000)
    }`, `    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

    // 事件驱动：宿主用一个版本号长轮询把「有变化」推过来，毫秒级刷新。
    // 下面的 8 秒轮询只是老宿主 / 断线时的兜底，不再承担主力。
    async function watchLoop(sessionId) {
      const st = stores.get(sessionId)
      if (!st || st.watching) return
      st.watching = true
      try {
        let misses = 0
        while (stores.get(sessionId) === st && st.listeners.size > 0) {
          if (typeof document !== 'undefined' && document.hidden) { await sleep(1500); continue }
          let out = null
          try {
            out = await api(sessionId, 'waitChange', { version: st.version || 0, timeoutMs: 20000 })
          } catch (err) {
            out = null
          }
          if (!out || out.ok === false) {
            misses += 1
            await sleep(misses > 2 ? 20000 : 3000)
            continue
          }
          misses = 0
          if (out.version != null) st.version = out.version
          if (out.config) st.config = out.config
          if (out.changed) await refreshSnapshot(sessionId, 'push')
        }
      } finally {
        st.watching = false
      }
    }

    function ensurePolling() {
      if (pollTimer.id) return
      pollTimer.id = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return
        for (const st of stores.values()) {
          if (st.listeners.size > 0) refreshSnapshot(st.sessionId, 'poll')
        }
      }, 8000)
    }`],
  ['start watch loop', `        cur.listeners.add(fn)
        ensurePolling()
        if (!cur.snap) refreshSnapshot(sessionId, 'mount')`, `        cur.listeners.add(fn)
        ensurePolling()
        watchLoop(sessionId)
        if (!cur.snap) refreshSnapshot(sessionId, 'mount')`],
])

// 3) DiffView 全量替换
patch(CLIENT, [[
  'diffview',
  /    function DiffView\(\{ diff, path, onBack, t, mode, onDiffMode, canStage \}\) \{[\s\S]*?\n    \/\/ ── 版本树：守卫盾牌/,
  newDiffView + '    // ── 版本树：守卫盾牌',
]])

// 4) DiagnoseButton 组件（放在 RunResult 之前）
patch(CLIENT, [[
  'diagnose component',
  '    function RunResult({ out, t, api2, onClose, onRetry }) {',
  `    /** 「发给 AI 诊断」：宿主能把上下文塞进当前会话就塞，不能就退化成剪贴板。*/
    function DiagnoseButton({ api2, t, payload, label, className }) {
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState('')
      const [prompt, setPrompt] = useState('')
      const run = useCallback(async () => {
        if (!api2 || busy) return
        setBusy(true)
        let out = null
        try { out = await api2('diagnose', payload || {}) } catch (err) { out = null }
        setBusy(false)
        if (!out || !out.ok) { setNote(fmt(t, 'diagnose.failed')); return }
        if (out.injected) { setNote(fmt(t, 'diagnose.sent')); setPrompt(''); return }
        let copied = false
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard) {
            await navigator.clipboard.writeText(out.prompt || '')
            copied = true
          }
        } catch (err) { copied = false }
        setPrompt(out.prompt || '')
        setNote(copied ? fmt(t, 'diagnose.copied') : fmt(t, 'diagnose.selectAll'))
      }, [api2, busy, payload, t])
      return h('div', { className: 'gg-diag' },
        h('div', { className: 'gg-cbtns' },
          h('button', { className: className || 'gg-btn gg-small', disabled: busy, onClick: run },
            (busy ? '⋯ ' : '') + (label || fmt(t, 'diagnose.button')))),
        note ? h('div', { className: 'gg-note' }, note) : null,
        prompt ? h('textarea', { readOnly: true, value: prompt, onFocus: e => { try { e.target.select() } catch (err) { /* no-op */ } } }) : null)
    }

    function RunResult({ out, t, api2, onClose, onRetry }) {`,
]])

// 5) RunResult 里挂诊断按钮
patch(CLIENT, [[
  'result diagnose',
  `        needs ? h(ConfigFix, { t, api2, needs, onRetry }) : null,`,
  `        needs ? h(ConfigFix, { t, api2, needs, onRetry }) : null,
        !ok ? h(DiagnoseButton, {
          t, api2,
          payload: {
            kind: 'error',
            raw: String((r.error || (out.error && out.error.message) || '')).slice(0, 2000),
            plain: String(r.hint || ''),
            action: String(out._actionKey || ''),
          },
        }) : null,`,
]])

// 6) 恢复点来源徽标
patch(CLIENT, [[
  'recovery source pill',
  `            h('span', { className: 'gg-hist-subj' }, r.label || tl(t, gitMode, 'recovery.title')),`,
  `            h('span', { className: 'gg-hist-subj' }, r.label || tl(t, gitMode, 'recovery.title')),
            h('span', { className: 'gg-pill gg-src' + (r.source === 'agent' ? ' gg-src-agent' : '') },
              fmt(t, 'recovery.source.' + (r.source === 'agent' ? 'agent' : r.source === 'auto' ? 'auto' : 'manual'))),`,
]])

// 7) CSS
patch(CLIENT, [
  ['css extra', '    function GGStyles() {', cssExtra + '\n    function GGStyles() {'],
  ['style concat', "return h('style', null, GG_CSS + GG_GRAPH_CSS)", "return h('style', null, GG_CSS + GG_GRAPH_CSS + GG_P3_CSS)"],
])

// 8) 面板：状态、设置行、指令栏、DiffView 传参
patch(CLIENT, [
  ['panel state', `      const [flow, setFlow] = useState(null)
      const [result, setResult] = useState(null)`, `      const [flow, setFlow] = useState(null)
      const [result, setResult] = useState(null)
      const [nl, setNl] = useState('')
      const [nlPrev, setNlPrev] = useState(null)
      const [nlBusy, setNlBusy] = useState(false)`],
  ['panel headline cfg', `      const head = h('div', { className: 'gg-head' },`, `      const autoCp = !(st.config && st.config.autoCheckpointBeforeAgent === false)
      const toggleAutoCp = async () => {
        const out = await api2('config', { autoCheckpointBeforeAgent: !autoCp })
        if (out && out.config) { st.config = out.config; notify(st) }
      }

      const head = h('div', { className: 'gg-head' },`],
  ['panel diffview props', `        body = h(DiffView, {
          diff, path: diffPath, t, mode: diffMode, onDiffMode: setDiffMode, canStage: true,
          onBack: () => { setView('files'); setDiffPath(null) },
        })`, `        body = h(DiffView, {
          diff, path: diffPath, t, mode: diffMode, onDiffMode: setDiffMode, canStage: true,
          api2, onMutated,
          onBack: () => { setView('files'); setDiffPath(null) },
        })`],
])

// 9) 指令栏 + 设置行：插入到 return 的 root 里（summaryBar 之前）
patch(CLIENT, [[
  'panel nl bar',
  `      return h('div', { className: 'gg-root' },
        h(GGStyles), head, summaryBar, conflictGuide, actionsBar, card, resultCard,
        h(BranchBar, { t, gitMode, snap, onStart: startAction }), nav, echoBar, body)`,
  `      const runNl = async () => {
        const text = String(nl || '').trim()
        if (!text || nlBusy) return
        setNlBusy(true)
        const out = await api2('nlIntent', { text })
        setNlBusy(false)
        if (!out || !out.ok) { setNlPrev({ error: (out && out.error && out.error.message) || fmt(t, 'nl.failed') }); return }
        if (!out.classified || !out.plan) { setNlPrev({ error: fmt(t, 'nl.unknown') }); return }
        setNlPrev({
          text,
          actionKey: out.classified.action,
          plan: out.plan,
          danger: out.danger,
          needInput: !out.plan.ok,
          missing: (out.plan && out.plan.missing) || [],
        })
      }

      const nlBar = h('div', { className: 'gg-nl' },
        h('input', {
          value: nl,
          placeholder: fmt(t, 'nl.placeholder'),
          onChange: e => setNl(e.target.value),
          onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); runNl() } },
          'aria-label': fmt(t, 'nl.title'),
        }),
        h('button', { className: 'gg-btn', disabled: nlBusy || !String(nl || '').trim(), onClick: runNl },
          nlBusy ? '⋯' : fmt(t, 'nl.preview')))

      const nlCard = nlPrev ? h('div', { className: 'gg-nl-prev' },
        nlPrev.error
          ? h('div', { className: 'gg-err' }, nlPrev.error)
          : [
            h('div', { className: 'gg-card-title', key: 't' },
              gitMode && nlPrev.plan && nlPrev.plan.titleGit ? nlPrev.plan.titleGit : ((nlPrev.plan && nlPrev.plan.title) || nlPrev.actionKey)),
            ((nlPrev.plan && nlPrev.plan.scripts) || []).map((sc, i) => h('code', { key: 's' + i }, '$ ' + sc)),
            nlPrev.needInput ? h('div', { className: 'gg-note', key: 'ni' }, fmt(t, 'nl.needInput')) : null,
            nlPrev.danger ? h('div', { className: 'gg-err', key: 'dg' }, nlPrev.danger.why) : null,
            h('div', { className: 'gg-cbtns', key: 'b' },
              h('button', {
                className: 'gg-btn gg-go',
                onClick: () => {
                  const payload = nlPrev
                  setNlPrev(null)
                  setNl('')
                  startAction(payload.actionKey, (payload.plan && payload.plan.input) || {})
                },
              }, fmt(t, 'nl.run')),
              h('button', { className: 'gg-btn', onClick: () => { setNlPrev(null); setNl('') } }, fmt(t, 'nl.cancel'))),
          ]) : null

      const cfgRow = h('div', { className: 'gg-cfg' },
        h('label', null,
          h('input', { type: 'checkbox', checked: autoCp, onChange: toggleAutoCp }),
          h('span', null, fmt(t, 'config.autoCheckpoint'))),
        h('span', null, autoCp ? fmt(t, 'config.on') : fmt(t, 'config.off')),
        h('span', { className: 'gg-note', style: { fontSize: 10, padding: 0, border: 0 } }, fmt(t, 'config.autoCheckpointHint')))

      return h('div', { className: 'gg-root' },
        h(GGStyles), head, nlBar, nlCard, summaryBar, cfgRow, conflictGuide, actionsBar, card, resultCard,
        h(BranchBar, { t, gitMode, snap, onStart: startAction }), nav, echoBar, body)`,
]])

// 10) __test 导出补充
patch(CLIENT, [[
  'test exports',
  '        api, storeFor, makeApi, refreshSnapshot,',
  '        api, storeFor, makeApi, refreshSnapshot, watchLoop, sleep, GG_P3_CSS, DiagnoseButton,',
]])

console.log('client.js phase-3 patch applied')
