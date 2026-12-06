    function GGStyles() {
      return h('style', null, GG_CSS)
    }

    // ── leaf components ────────────────────────────────────────────────────────
    function StatusBadge({ state, t, gitMode }) {
      if (!state || state === 'clean') return null
      const label = gitMode ? state : fmt(t, 'status.' + state)
      return h('span', {
        className: 'gg-badge',
        style: {
          color: STATE_COLOR[state] || 'var(--gg-text2)',
          border: '1px solid ' + (STATE_COLOR[state] || 'var(--gg-border)'),
        },
      }, label)
    }

    function ModeSwitch({ mode, onMode, t }) {
      return h('div', { className: 'gg-mode', title: fmt(t, mode === 'plain' ? 'mode.plainHint' : 'mode.gitHint') },
        h('button', {
          className: 'gg-mode-btn' + (mode === 'plain' ? ' gg-on' : ''),
          onClick: () => onMode('plain'),
        }, fmt(t, 'mode.plain')),
        h('button', {
          className: 'gg-mode-btn' + (mode === 'git' ? ' gg-on' : ''),
          onClick: () => onMode('git'),
        }, fmt(t, 'mode.git')))
    }

    /** 分支选择器 + 新建 / 合并 / 删除（P2-7 完整闭环）。*/
    function BranchBar({ t, gitMode, snap, onStart }) {
      const branches = (snap && snap.branches) || []
      const current = (snap && snap.branch) || ''
      const others = branches.filter(b => b.name !== current)
      return h('div', { className: 'gg-branchbar' },
        h('span', { className: 'gg-branchbar-label' }, tl(t, gitMode, 'branch.label')),
        h('span', { className: 'gg-chip' }, current || '—'),
        others.length > 0 ? h('select', {
          className: 'gg-select',
          title: tl(t, gitMode, 'branch.select'),
          value: '',
          onChange: e => {
            const name = e.target.value
            e.target.value = ''
            if (name) onStart('switchBranch', { branchName: name })
          },
        },
          h('option', { value: '' }, tl(t, gitMode, 'branch.select')),
          others.map(b => h('option', { key: b.name, value: b.name }, b.name))) : null,
        h('span', { style: { flex: 1 } }),
        h('button', { className: 'gg-btn gg-act', onClick: () => onStart('branch', {}) },
          tl(t, gitMode, 'branch.new')),
        h('button', { className: 'gg-btn gg-act', disabled: others.length === 0, onClick: () => onStart('merge', { branchName: others[0] ? others[0].name : '' }) },
          tl(t, gitMode, 'branch.merge')),
        h('button', { className: 'gg-btn gg-act gg-risk', disabled: others.length === 0, onClick: () => onStart('branchDelete', { branchName: others[0] ? others[0].name : '' }) },
          tl(t, gitMode, 'branch.delete')))
    }

    function TreeRow({ node, depth, expanded, lazy, onToggleDir, onOpenFile, t, gitMode, showChangedOnly, picked, onPick }) {
      const pad = { paddingLeft: (6 + depth * 13) + 'px' }
      const adds = node.stats && node.stats.adds
      const dels = node.stats && node.stats.dels
      if (node.type === 'dir') {
        const isOpen = expanded.has(node.path)
        const lazyState = lazy.get(node.path)
        const caret = node.collapsed ? '·' : isOpen ? '▾' : '▸'
        const rowChildren = [
          h('span', { className: 'gg-tree-caret', key: 'c' }, caret),
          h('span', { className: 'gg-tree-name', key: 'n' }, node.name + (node.collapsed && node.fileCount ? ' (' + node.fileCount + ')' : '')),
        ]
        if (node.state && node.state !== 'clean' && node.state !== 'ignored') {
          rowChildren.push(h(StatusBadge, { key: 'b', state: node.state, t, gitMode }))
        }
        if (node.ignored) rowChildren.push(h(StatusBadge, { key: 'i', state: 'ignored', t, gitMode }))
        if (Number.isFinite(adds) && adds > 0) rowChildren.push(h('span', { className: 'gg-stat gg-add', key: 'a' }, '+' + adds))
        if (Number.isFinite(dels) && dels > 0) rowChildren.push(h('span', { className: 'gg-stat gg-del', key: 'd' }, '-' + dels))
        return h('div', null,
          h('div', {
            className: 'gg-tree-row gg-click',
            style: pad,
            onClick: () => onToggleDir(node),
          }, rowChildren),
          lazyState && lazyState.loading
            ? h('div', { className: 'gg-tree-row gg-dim', style: { paddingLeft: (19 + depth * 13) + 'px' } }, fmt(t, 'tree.loading'))
            : null)
      }
      const rowChildren = [
        h('input', {
          key: 'k',
          type: 'checkbox',
          className: 'gg-check',
          checked: !!(picked && picked.has(node.path)),
          onClick: e => e.stopPropagation(),
          onChange: () => onPick && onPick(node.path),
        }),
        h('span', { className: 'gg-tree-caret', key: 'c' }, ''),
        h('span', {
          key: 'n',
          className: 'gg-tree-name' + (node.state === 'clean' || node.ignored ? ' gg-dim' : ''),
        }, node.name + (node.renameFrom && !showChangedOnly ? ' ← ' + node.renameFrom.split('/').pop() : '')),
      ]
      if (node.state !== 'clean') rowChildren.push(h(StatusBadge, { key: 'b', state: node.state, t, gitMode }))
      if (Number.isFinite(adds) && adds > 0) rowChildren.push(h('span', { className: 'gg-stat gg-add', key: 'a' }, '+' + adds))
      if (Number.isFinite(dels) && dels > 0) rowChildren.push(h('span', { className: 'gg-stat gg-del', key: 'd' }, '-' + dels))
      return h('div', {
        className: 'gg-tree-row gg-click',
        style: pad,
        onClick: () => onOpenFile(node),
      }, rowChildren)
    }

    function renderTreeChildren(node, depth, ctx2) {
      const out = []
      const { expanded, lazy } = ctx2
      const isOpen = expanded.has(node.path)
      // 懒加载结果优先于 buildTree 的折叠 children
      const lazyState = lazy.get(node.path)
      if (isOpen) {
        if (lazyState && lazyState.children) {
          for (const c of lazyState.children) out.push(renderTreeNode(c, depth + 1, ctx2))
        } else if (node.collapsed) {
          out.push(h('button', {
            className: 'gg-dots',
            style: { paddingLeft: (19 + depth * 13) + 'px' },
            onClick: () => ctx2.onToggleDir(node),
          }, fmt(ctx2.t, 'tree.more')))
        } else {
          for (const c of node.children || []) out.push(renderTreeNode(c, depth + 1, ctx2))
        }
      }
      return out
    }

    function renderTreeNode(node, depth, ctx2) {
      return h('div', { key: (node.type === 'dir' ? 'd:' : 'f:') + node.path },
        h(TreeRow, { node, depth, ...ctx2 }),
        node.type === 'dir' ? renderTreeChildren(node, depth, ctx2) : null)
    }

    // ── diff view ──────────────────────────────────────────────────────────────
    function DiffLines({ hunks }) {
      const out = []
      for (const hk of hunks || []) {
        if (hk.header) {
          out.push(h('div', { className: 'gg-hunk-h', key: 'h' + hk.oldStart + '-' + hk.newStart }, hk.header))
        }
        let oldNo = hk.oldStart
        let newNo = hk.newStart
        for (const ln of hk.lines || []) {
          // 冲突标记行（<<<<<<< / ======= / >>>>>>> / |||||||）整行高亮，
          // 行首可能带 unified/combined diff 的前缀，先剥掉再判定。
          const conflictLn = isConflictLine(ln)
          const cls = conflictLn ? 'gg-conflict' : ln.startsWith('+') ? 'gg-add' : ln.startsWith('-') ? 'gg-del' : ''
          const oldCol = ln.startsWith('+') ? '' : String(oldNo)
          const newCol = ln.startsWith('-') ? '' : String(newNo)
          if (!ln.startsWith('+')) oldNo += 1
          if (!ln.startsWith('-')) newNo += 1
          out.push(h('div', { className: 'gg-dl ' + cls, key: out.length },
            h('span', { className: 'gg-dl-no' }, oldCol),
            h('span', { className: 'gg-dl-no' }, newCol),
            h('span', { className: 'gg-dl-c' }, ln)))
        }
      }
      return h('div', { className: 'gg-diff' }, out)
    }

    function DiffView({ diff, path, onBack, t, mode, onDiffMode, canStage }) {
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
      const hunks = view.hunks || []
      if (!view.error && !view.binary && hunks.length === 0) {
        notes.push(h('div', { className: 'gg-note', key: 'empty' }, fmt(t, 'diff.empty')))
      }
      return h('div', { className: 'gg-body' },
        h('div', { className: 'gg-diff-head' }, head),
        notes,
        view.binary || hunks.length === 0 ? null : h(DiffLines, { hunks }))
    }

    // ── history view ───────────────────────────────────────────────────────────
    function HistoryPanel({ api2, t, gitMode, onStart }) {
      const [log, setLog] = useState(null)
      const [open, setOpen] = useState(null) // hash of expanded commit
      const [detail, setDetail] = useState(null) // { hash, files }
      useEffect(() => {
        let alive = true
        api2('log', { limit: 30 }).then(out => { if (alive) setLog(out) })
        return () => { alive = false }
      }, [api2])
      if (!log) return h('div', { className: 'gg-body' }, h('div', { className: 'gg-loading' }, fmt(t, 'common.loading')))
      const commits = (log.log && log.log.commits) || []
      if (commits.length === 0) {
        return h('div', { className: 'gg-empty' },
          h('h4', null, tl(t, gitMode, 'history.title')),
          h('p', null, fmt(t, 'history.empty')))
      }
      return h('div', { className: 'gg-body gg-hist' },
        h('h4', { className: 'gg-sec-h' }, tl(t, gitMode, 'history.title')),
        commits.map(c => {
          const isOpen = open === c.hash
          return h('div', { className: 'gg-hist-item', key: c.hash },
            h('div', {
              className: 'gg-hist-row',
              onClick: async () => {
                if (isOpen) { setOpen(null); return }
                setOpen(c.hash)
                setDetail({ hash: c.hash, files: null })
                const out = await api2('commitDetail', { hash: c.hash })
                setDetail(prev => (prev && prev.hash === c.hash)
                  ? { hash: c.hash, files: (out && out.detail && out.detail.files) || [] }
                  : prev)
              },
            },
              h('span', { className: 'gg-hist-hash' }, c.short),
              h('span', { className: 'gg-hist-subj' }, c.subject || '(no subject)'),
              h('span', { className: 'gg-hist-meta' }, (c.author || '') + ' · ' + shortDate(c.date))),
            isOpen ? h('div', { className: 'gg-hist-detail' },
              (!detail || detail.hash !== c.hash || detail.files === null)
                ? h('div', { className: 'gg-note' }, fmt(t, 'history.loadingDetail'))
                : [
                  ...detail.files.map(f => h('div', { className: 'gg-hist-file', key: f.path },
                    h('span', { className: 'gg-stat gg-add' }, f.binary ? '·bin' : '+' + (f.adds || 0)),
                    h('span', { className: 'gg-stat gg-del' }, f.binary ? '     ' : '-' + (f.dels || 0)),
                    h('span', { className: 'gg-dots2' }, f.path))),
                  h('div', { key: 'btns', style: { display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' } },
                    h('button', {
                      className: 'gg-btn gg-act gg-risk',
                      onClick: () => onStart('rollback', { hash: c.hash }),
                    }, tl(t, gitMode, 'history.rollback')),
                    h('button', {
                      className: 'gg-btn gg-act',
                      onClick: () => onStart('rollbackSave', { hash: c.hash }),
                    }, tl(t, gitMode, 'history.rollbackSave'))),
                ]) : null)
        }))
    }

    // ── Phase 3: action flow (plan → confirm → execute → result) ───────────────
    // 自然语言按钮的白话副标题（与 host 侧 NL_ACTIONS 同步维护）。
    const GIT_NL_HINTS = {
      save: '把当前全部修改记录为一次安全存档',
      revert: '把文件恢复到上一次存档时的样子',
      branch: '复制当前进度到新分支，随便折腾不影响主线',
      sync: '先拉取远程更新，再上传你的存档',
      stash: '把没写完的修改先收起来，稍后可再取出',
      discard: '勾选文件的未存档修改将被删除（会先建安全回退点）',
      restore: '勾选文件回到最近一次存档的样子',
      unstage: '把勾选文件移出待存档清单，修改内容保留',
      stage: '把勾选文件放进待存档清单（git add）',
    }

    // 立刻执行（无需确认）的动作：只读或只动索引/工作区、不丢内容。
    const IMMEDIATE = new Set(['stage', 'unstage', 'pull'])

    /** 内嵌配置小表单：身份 / 远程地址，保存后自动重试原操作。*/
    function ConfigFix({ t, api2, needs, onRetry }) {
      const [name, setName] = useState('')
      const [email, setEmail] = useState('')
      const [url, setUrl] = useState('')
      const [busy, setBusy] = useState(false)
      const [err, setErr] = useState('')
      const isRemote = needs && (needs.kind === 'remote' || (needs.fields || []).includes('remote.url'))
      async function apply() {
        setBusy(true)
        setErr('')
        const out = isRemote
          ? await api2('execute', { actionKey: 'setRemote', input: { name: 'origin', url: url.trim() }, confirmed: true })
          : await api2('execute', { actionKey: 'setIdentity', input: { name: name.trim(), email: email.trim() }, confirmed: true })
        setBusy(false)
        if (out && out.ok && out.result && out.result.ok) {
          onRetry()
        } else {
          setErr((out && out.result && out.result.error) || (out && out.error && out.error.message) || fmt(t, 'result.failed'))
        }
      }
      const canApply = busy ? false : (isRemote ? !!url.trim() : !!name.trim() && !!email.trim())
      return h('div', { className: 'gg-config' },
        h('div', { className: 'gg-config-title' }, fmt(t, isRemote ? 'error.remoteTitle' : 'error.identityTitle')),
        h('div', { className: 'gg-note' }, fmt(t, isRemote ? 'error.remoteBody' : 'error.identityBody')),
        isRemote
          ? h('label', { className: 'gg-param' }, fmt(t, 'config.remoteUrl'),
            h('input', { className: 'gg-input', value: url, placeholder: 'https://github.com/you/repo.git', onChange: e => setUrl(e.target.value) }))
          : [
            h('label', { className: 'gg-param', key: 'n' }, fmt(t, 'params.identityName'),
              h('input', { className: 'gg-input', value: name, onChange: e => setName(e.target.value) })),
            h('label', { className: 'gg-param', key: 'e' }, fmt(t, 'params.identityEmail'),
              h('input', { className: 'gg-input', value: email, placeholder: 'you@example.com', onChange: e => setEmail(e.target.value) })),
          ],
        err ? h('div', { className: 'gg-err' }, err) : null,
        h('div', { className: 'gg-card-actions' },
          h('button', { className: 'gg-btn gg-go', disabled: !canApply, onClick: apply },
            busy ? fmt(t, 'config.saving') : fmt(t, 'config.apply'))))
    }

    /** 把执行结果渲染成新手可读的结果卡 + 终端输出日志 + 内嵌配置表单。*/
    function RunResult({ out, t, api2, onClose, onRetry }) {
      if (!out) return null
      const ok = !!(out.ok && out.result && out.result.ok)
      const r = (out.result || {})
      const logs = out.logs || []
      const notes = []
      const needs = (!ok && (r.needsConfig || out.needsConfig)) || null
      if (ok && r.recoveryId) notes.push(h('div', { className: 'gg-note gg-ok', key: 'rec' }, fmt(t, 'result.recoveryNote')))
      if (ok && r.recoveryFailed) notes.push(h('div', { className: 'gg-err', key: 'recf' }, fmt(t, 'result.recoveryFailed')))
      if (!ok) {
        const why = r.error || (out.error && out.error.message) || fmt(t, 'result.failed')
        notes.push(h('div', { className: 'gg-err', key: 'why' }, fmt(t, 'result.failed') + '：' + why))
        if (r.failedStep) notes.push(h('div', { className: 'gg-note', key: 'step' }, '✗ ' + r.failedStep))
        if (r.hint && !needs) notes.push(h('div', { className: 'gg-note', key: 'hint' }, r.hint))
      }
      return h('div', { className: 'gg-runresult' },
        h('div', { className: 'gg-runresult-head' },
          h('span', { className: ok ? 'gg-ok' : 'gg-bad' }, ok ? '✔ ' + fmt(t, 'result.ok') : '✖ ' + fmt(t, 'result.failed')),
          h('span', { style: { flex: 1 } }),
          !ok && onRetry ? h('button', { className: 'gg-btn gg-small', onClick: onRetry }, fmt(t, 'result.retry')) : null,
          h('button', { className: 'gg-btn gg-small', onClick: onClose }, '×')),
        notes,
        needs ? h(ConfigFix, { t, api2, needs, onRetry }) : null,
        logs.length > 0 ? h('div', { className: 'gg-term' }, logs.map((l, i) => h('div', { key: i },
          h('div', { className: 'gg-term-cmd' }, '$ ' + l.cmd),
          l.stdout ? h('pre', { className: 'gg-term-out' }, l.stdout) : null,
          l.stderr ? h('pre', { className: 'gg-term-err' }, l.stderr) : null))) : null)
    }

    /** 操作确认卡：白话后果 + 参数编辑 + 可折叠命令预览 + 双模式教学。*/
    function ActionCard({ flow, t, gitMode, snap, api2, onInput, onConfirm, onCancel }) {
      const plan = flow.plan || {}
      const danger = flow.danger
      const actionKey = flow.actionKey
      const input = flow.input || {}
      const [showScripts, setShowScripts] = useState(!!gitMode)
      const [suggesting, setSuggesting] = useState(false)
      const isBranch = actionKey === 'branch' || actionKey === 'switchBranch' || actionKey === 'merge' || actionKey === 'branchDelete'
      const isSave = actionKey === 'save' || actionKey === 'rollbackSave'
      const isStash = actionKey === 'stash'
      const paths = input.paths || []
      const branches = ((snap && snap.branches) || []).filter(b => !b.current)
      const hint = flow.hint || null

      const missing = []
      if ((actionKey === 'branch' || actionKey === 'merge' || actionKey === 'branchDelete' || actionKey === 'switchBranch') && !String(input.branchName || '').trim()) missing.push(fmt(t, 'params.branchName'))
      if (actionKey === 'setIdentity') {
        if (!String(input.name || '').trim()) missing.push(fmt(t, 'params.identityName'))
        if (!String(input.email || '').trim()) missing.push(fmt(t, 'params.identityEmail'))
      }
      if (actionKey === 'setRemote' && !String(input.url || '').trim()) missing.push(fmt(t, 'config.remoteUrl'))

      async function suggest() {
        if (!api2 || suggesting) return
        setSuggesting(true)
        const out = await api2('suggestMessage')
        setSuggesting(false)
        if (out && out.ok && out.suggestion && out.suggestion.zh) {
          // 空输入直接采用；已有内容则询问是否覆盖（新手不打架，进阶不丢稿）。
          if (!input.message || confirm(fmt(t, 'confirm.overwriteMsg'))) {
            onInput({ message: out.suggestion.zh })
          }
        }
      }

      const rows = []
      rows.push(h('div', { className: 'gg-card-title', key: 'title' },
        fmt(t, 'confirm.title') + ' · ' + (gitMode && plan.titleGit ? plan.titleGit : (plan.title || actionKey))))

      if (actionKey === 'switchBranch' && hint) {
        rows.push(h('div', { className: 'gg-note', key: 'hint' },
          (hint.dirty ? fmt(t, 'branch.dirtyTitle') + ' ' + fmt(t, 'branch.dirtyBody', { n: hint.changed || 0, name: input.branchName || '' }) : fmt(t, 'branch.cleanTitle', { name: input.branchName || '' }))))
        const modes = [
          { id: 'stash', label: 'branch.mode.stash', hintKey: 'branch.mode.stashHint' },
          { id: 'save', label: 'branch.mode.save', hintKey: 'branch.mode.saveHint' },
          { id: 'carry', label: 'branch.mode.carry', hintKey: 'branch.mode.carryHint' },
        ]
        rows.push(h('div', { key: 'modes' }, modes.map(m => h('label', { className: 'gg-opt', key: m.id },
          h('input', {
            type: 'radio',
            name: 'gg-switch-mode',
            checked: (input.mode || 'carry') === m.id,
            onChange: () => onInput({ mode: m.id }),
          }),
          h('span', null,
            fmt(t, m.label),
            h('span', { className: 'gg-opt-hint' }, fmt(t, m.hintKey)))))))
      }

      if (danger) {
        rows.push(h('div', { className: 'gg-err', key: 'why' }, danger.why))
        rows.push(h('div', { className: 'gg-note', key: 'advice' }, danger.advice))
      }
      if (!danger && plan.confirm) rows.push(h('div', { className: 'gg-note', key: 'confirm' }, plan.confirm))
      if (paths.length > 0) rows.push(h('div', { className: 'gg-note', key: 'pf' }, fmt(t, 'params.files', { n: paths.length })))

      if (isSave || isStash) {
        rows.push(h('label', { className: 'gg-param', key: 'msg' },
          tl(t, gitMode, isStash ? 'params.stashMessage' : 'params.message'),
          h('div', { className: 'gg-msg-row' },
            h('input', {
              className: 'gg-input', value: input.message || '',
              placeholder: tl(t, gitMode, isStash ? 'params.stashMessage' : 'params.message'),
              onChange: e => onInput({ message: e.target.value }),
            }),
            isSave ? h('button', {
              className: 'gg-viewbtn', type: 'button',
              disabled: suggesting,
              onClick: suggest,
              title: fmt(t, 'actions.aiSuggestHint'),
            }, suggesting ? fmt(t, 'common.loading') : fmt(t, 'actions.aiSuggest')) : null)))
      }

      if (actionKey === 'branch') {
        rows.push(h('label', { className: 'gg-param', key: 'bn' },
          tl(t, gitMode, 'params.branchName'),
          h('input', {
            className: 'gg-input', value: input.branchName || '', placeholder: fmt(t, 'params.branchPh'),
            onChange: e => onInput({ branchName: e.target.value }),
          })))
      }

      if ((actionKey === 'merge' || actionKey === 'branchDelete' || actionKey === 'switchBranch') && branches.length > 0) {
        rows.push(h('label', { className: 'gg-param', key: 'pick' }, fmt(t, 'params.pickBranch'),
          h('select', {
            className: 'gg-select',
            style: { width: '100%', maxWidth: '100%' },
            value: input.branchName || '',
            onChange: e => onInput({ branchName: e.target.value }),
          },
            h('option', { value: '' }, fmt(t, 'params.pickBranch')),
            branches.map(b => h('option', { key: b.name, value: b.name }, b.name)))))
      }

      if (actionKey === 'setIdentity') {
        rows.push(h('label', { className: 'gg-param', key: 'in' }, fmt(t, 'params.identityName'),
          h('input', { className: 'gg-input', value: input.name || '', onChange: e => onInput({ name: e.target.value }) })))
        rows.push(h('label', { className: 'gg-param', key: 'ie' }, fmt(t, 'params.identityEmail'),
          h('input', { className: 'gg-input', value: input.email || '', onChange: e => onInput({ email: e.target.value }) })))
      }

      if (actionKey === 'setRemote') {
        rows.push(h('label', { className: 'gg-param', key: 'ru' }, fmt(t, 'config.remoteUrl'),
          h('input', { className: 'gg-input', value: input.url || '', placeholder: 'https://github.com/you/repo.git', onChange: e => onInput({ url: e.target.value }) })))
      }

      if (actionKey === 'sync' || actionKey === 'push') {
        rows.push(h('label', { className: 'gg-param', key: 'force' },
          h('label', { className: 'gg-opt' },
            h('input', {
              type: 'checkbox',
              checked: !!input.force,
              onChange: e => onInput({ force: e.target.checked }),
            }),
            h('span', null, fmt(t, 'params.force')))))
      }

      if (missing.length > 0) {
        rows.push(h('div', { className: 'gg-note', key: 'miss' }, fmt(t, 'confirm.needInfo', { what: missing.join(' / ') })))
      }

      rows.push(h('button', {
        className: 'gg-viewbtn', key: 'scripts',
        onClick: () => setShowScripts(s => !s),
      }, fmt(t, showScripts ? 'confirm.scriptsHide' : 'confirm.scriptsShow')))

      if (showScripts) {
        rows.push(h('div', { className: 'gg-term', key: 'preview' },
          h('div', { className: 'gg-note' }, fmt(t, 'confirm.scriptsTitle')),
          (plan.scripts || []).length > 0
            ? (plan.scripts || []).map((s, i) => h('pre', { className: 'gg-term-cmd', key: i }, '$ ' + s))
            : h('div', { className: 'gg-note' }, fmt(t, 'common.loading')),
          flow.tutor ? h('div', { className: 'gg-note' },
            fmt(t, 'confirm.tutor') + '：' + flow.tutor.cmd + ' — ' + flow.tutor.teach) : null))
      }

      rows.push(h('div', { className: 'gg-card-actions', key: 'acts' },
        h('button', { className: 'gg-btn gg-ghost', onClick: onCancel }, fmt(t, 'confirm.cancel')),
        h('button', {
          className: 'gg-btn gg-go',
          disabled: flow.busy || missing.length > 0,
          onClick: onConfirm,
        }, flow.busy ? fmt(t, 'common.loading') : fmt(t, 'confirm.execute'))))

      return h('div', { className: 'gg-actioncard' + (danger ? ' gg-danger' : '') }, rows)
    }

    /** 自然语言 / Git 命令 双模式等价的操作条。*/
    function ActionsBar({ t, gitMode, snap, selected, busy, onStart, onQuickSave }) {
      const summary = (snap && snap.summary) || {}
      const hasChanges = (summary.changed || 0) > 0 || (summary.staged || 0) > 0
      const btn = (key, cls) => h('button', {
        key,
        className: 'gg-btn gg-act' + (cls || ''),
        disabled: busy,
        onClick: () => onStart(key, {}),
        title: GIT_NL_HINTS[key] || '',
      }, tl(t, gitMode, 'actions.' + key))

      return h('div', { className: 'gg-actions' },
        h('button', {
          key: 'quick',
          className: 'gg-btn gg-act gg-go',
          disabled: busy || !hasChanges,
          onClick: onQuickSave,
          title: GIT_NL_HINTS.save,
        }, tl(t, gitMode, 'actions.quickSave')),
        btn('save'),
        btn('revert'),
        btn('branch'),
        btn('sync'),
        btn('stash'),
        selected.size > 0 ? h('span', { className: 'gg-act-sep', key: 'sep' }) : null,
        selected.size > 0 ? btn('stage') : null,
        selected.size > 0 ? btn('discard', ' gg-risk') : null,
        selected.size > 0 ? btn('restore') : null,
        selected.size > 0 ? btn('unstage') : null)
    }

    // ── drafts (stash) box ─────────────────────────────────────────────────────
    function StashPanel({ t, gitMode, api2, onStart, onMutated }) {
      const [items, setItems] = useState(null)
      const [detail, setDetail] = useState(null)
      const [busy, setBusy] = useState('')
      const load = useCallback(async () => {
        const out = await api2('stashList')
        setItems((out && out.stashes && out.stashes.items) || [])
      }, [api2])
      useEffect(() => { load() }, [load])

      async function preview(ref) {
        setDetail({ ref, loading: true })
        const out = await api2('stashDetail', { ref })
        setDetail({ ref, loading: false, detail: (out && out.detail) || null })
      }

      if (detail) {
        const d = detail.detail || {}
        return h('div', { className: 'gg-body' },
          h('div', { className: 'gg-diff-head' },
            h('button', { className: 'gg-btn', onClick: () => { setDetail(null); load() } }, '← ' + fmt(t, 'stash.back')),
            h('span', { className: 'gg-diff-path' }, detail.ref)),
          !detail.loading && d.files && d.files.length > 0
            ? d.files.map(f => h('div', { className: 'gg-hist-file', key: f.path },
              h('span', { className: 'gg-stat gg-add' }, f.binary ? '·bin' : '+' + (f.adds || 0)),
              h('span', { className: 'gg-stat gg-del' }, f.binary ? '     ' : '-' + (f.dels || 0)),
              h('span', { className: 'gg-dots2' }, f.path)))
            : null,
          detail.loading
            ? h('div', { className: 'gg-loading' }, fmt(t, 'stash.loading'))
            : (d.hunks && d.hunks.length > 0
              ? h(DiffLines, { hunks: d.hunks })
              : h('div', { className: 'gg-note' }, fmt(t, 'diff.empty'))))
      }

      if (!items) return h('div', { className: 'gg-body' }, h('div', { className: 'gg-loading' }, fmt(t, 'common.loading')))

      const run = async (actionKey, input) => {
        setBusy(actionKey)
        await onStart(actionKey, input)
        setBusy('')
        load()
      }

      return h('div', { className: 'gg-body' },
        h('h4', { className: 'gg-sec-h' }, tl(t, gitMode, 'stash.title')),
        items.length === 0
          ? h('div', { className: 'gg-empty' },
            h('p', null, fmt(t, 'stash.empty')),
            h('p', null, fmt(t, 'stash.hint')),
            h('button', { className: 'gg-btn gg-go', onClick: () => onStart('stash', {}) }, fmt(t, 'stash.saveFirst')))
          : items.map(it => h('div', { className: 'gg-stash-item', key: it.ref },
            h('span', { className: 'gg-stash-ref' }, it.ref),
            h('span', { className: 'gg-stash-subj' }, it.subject || fmt(t, 'stash.title')),
            h('span', { className: 'gg-stash-meta' },
              fmt(t, 'stash.files', { n: it.files || 0 }) + ' +' + (it.adds || 0) + ' -' + (it.dels || 0) + ' · ' + shortDate(it.date)),
            h('button', { className: 'gg-btn gg-small', onClick: () => preview(it.ref) }, fmt(t, 'stash.preview')),
            h('button', { className: 'gg-btn gg-small', disabled: busy === 'stashPop', onClick: () => run('stashPop', { ref: it.ref }) }, fmt(t, 'stash.pop')),
            h('button', { className: 'gg-btn gg-small', onClick: () => run('stashApply', { ref: it.ref }) }, fmt(t, 'stash.apply')),
            h('button', { className: 'gg-btn gg-small gg-act gg-risk', onClick: () => run('stashDrop', { ref: it.ref }) }, fmt(t, 'stash.drop')))))
    }

    /** 恢复点面板：列出安全回退点，可看内容、一键找回。*/
    function RecoveryPanel({ api2, t, gitMode, onMutated }) {
      const [list, setList] = useState(null)
      const [busyId, setBusyId] = useState('')
      const [detail, setDetail] = useState(null)
      const load = useCallback(async () => {
        const out = await api2('recoveries')
        setList((out && out.list) || [])
      }, [api2])
      useEffect(() => { load() }, [load])
      if (!list) return h('div', { className: 'gg-body' }, h('div', { className: 'gg-loading' }, fmt(t, 'common.loading')))
      if (list.length === 0) {
        return h('div', { className: 'gg-empty' },
          h('h4', null, tl(t, gitMode, 'recovery.title')),
          h('p', null, fmt(t, 'recovery.empty')))
      }
      const restore = async (id) => {
        setBusyId(id)
        const out = await api2('restoreRecovery', { id })
        setBusyId('')
        if (out && out.ok) { onMutated(); load() } else alertFallback((out && out.applied && (out.applied.reason + (out.applied.hint ? '\n' + out.applied.hint : ''))) || fmt(t, 'result.failed'))
      }
      const showDetail = async (id) => {
        if (detail && detail.id === id) { setDetail(null); return }
        setDetail({ id, loading: true })
        const out = await api2('recoveryDetail', { id })
        setDetail({ id, loading: false, detail: (out && out.detail) || null })
      }
      return h('div', { className: 'gg-body gg-hist' },
        h('h4', { className: 'gg-sec-h' }, tl(t, gitMode, 'recovery.title')),
        list.slice().reverse().map(r => h('div', { className: 'gg-hist-item', key: r.id },
          h('div', { className: 'gg-hist-row' },
            h('span', { className: 'gg-hist-hash' }, '⎇'),
            h('span', { className: 'gg-hist-subj' }, r.label || tl(t, gitMode, 'recovery.title')),
            h('span', { className: 'gg-hist-meta' },
              (r.kind === 'stash' ? fmt(t, 'recovery.legacy') + ' · ' : '') +
              fmt(t, 'recovery.at', { time: shortDate(new Date(r.createdAt).toISOString()) }))),
          h('div', { className: 'gg-hist-detail' },
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              h('button', { className: 'gg-btn gg-go', disabled: busyId === r.id, onClick: () => restore(r.id) },
                busyId === r.id ? fmt(t, 'recovery.restoring') : fmt(t, 'recovery.restore')),
              h('button', { className: 'gg-btn gg-small', onClick: () => showDetail(r.id) }, fmt(t, 'recovery.detail'))),
            detail && detail.id === r.id
              ? (detail.loading
                ? h('div', { className: 'gg-note' }, fmt(t, 'recovery.detailLoading'))
                : (detail.detail && detail.detail.files
                  ? h('div', { style: { marginTop: 6 } },
                    h('div', { className: 'gg-note' }, fmt(t, 'recovery.files', { n: detail.detail.summary ? detail.detail.summary.files : detail.detail.files.length }) + ' +' + ((detail.detail.summary && detail.detail.summary.adds) || 0) + ' -' + ((detail.detail.summary && detail.detail.summary.dels) || 0)),
                    detail.detail.files.map(f => h('div', { className: 'gg-hist-file', key: f.path },
                      h('span', { className: 'gg-stat gg-add' }, '+' + (f.adds || 0)),
                      h('span', { className: 'gg-stat gg-del' }, '-' + (f.dels || 0)),
                      h('span', { className: 'gg-dots2' }, f.path))))
                  : h('div', { className: 'gg-note' }, (detail.detail && detail.detail.plain) || fmt(t, 'recovery.empty'))))
              : null)))
    }

    /** 弹不了原生 alert 时的兜底（面板内提示由调用方处理）。*/
    function alertFallback(msg) {
      try { window.alert(msg) } catch { /* no-op */ }
    }

    // ── not-a-repo guide ───────────────────────────────────────────────────────
    function NotRepoGuide({ t, api2, refresh }) {
      const [busy, setBusy] = useState(false)
      return h('div', { className: 'gg-empty gg-init' },
        h('h4', null, fmt(t, 'common.notRepoTitle')),
        h('p', null, fmt(t, 'common.notRepoBody')),
        h('button', {
          className: 'gg-btn gg-go',
          disabled: busy,
          onClick: async () => {
            setBusy(true)
            const out = await api2('initRepo')
            setBusy(false)
            if (out && out.ok) refresh()
          },
        }, busy ? fmt(t, 'initRepo.busy') : fmt(t, 'common.initRepo')))
    }

    // ── main panel ─────────────────────────────────────────────────────────────
    function GitGuardPanel(props) {
      const t = (props && props.t) || fallbackT
      const sessionId = props && props.ggSessionId
      const st = useGGStore(sessionId)
      const api2 = useMemo(() => makeApi(sessionId), [sessionId])
      const [gitMode, setGitMode] = useState(false)
      const [showChangedOnly, setShowChangedOnly] = useState(true)
      const [view, setView] = useState('files')
      const [diffPath, setDiffPath] = useState(null)
      const [diffMode, setDiffMode] = useState('worktree')
      const [diff, setDiff] = useState(null)
      const [expanded, setExpanded] = useState(() => new Set())
      const [lazy, setLazy] = useState(() => new Map())
      const [selected, setSelected] = useState(() => new Set())
      const [flow, setFlow] = useState(null)
      const [result, setResult] = useState(null)
      const selectedRef = useRef(selected)
      selectedRef.current = selected

      const snap = st.snap
      const rootKey = (snap && snap.root) || ''
      const refresh = useCallback(() => { refreshSnapshot(sessionId, 'manual') }, [sessionId])

      // 仓库换了才清缓存：8 秒轮询的新快照（timestamp 变化）不再打断展开状态。
      const prevRoot = useRef(rootKey)
      useEffect(() => {
        if (prevRoot.current === rootKey) return
        prevRoot.current = rootKey
        setExpanded(new Set())
        setLazy(new Map())
        setSelected(new Set())
        setDiffPath(null)
        setView('files')
      }, [rootKey])

      // 切换 worktree/staged 时重新取 diff：不再永久卡在"加载中…"。
      useEffect(() => {
        if (view !== 'diff' || !diffPath) return undefined
        let alive = true
        setDiff(null)
        api2('fileDiff', { path: diffPath, mode: diffMode }).then(out => {
          if (!alive) return
          if (out && out.ok) setDiff(out.diff)
          else setDiff({ error: 'api', plain: (out && out.error && out.error.message) || 'API error' })
        })
        return () => { alive = false }
      }, [view, diffPath, diffMode, api2])

      const openFile = useCallback((node) => {
        setDiffPath(node.path)
        setView('diff')
      }, [])

      const loadDir = useCallback(async (node) => {
        setLazy(prev => {
          const next = new Map(prev)
          next.set(node.path, { ...(prev.get(node.path) || {}), loading: true })
          return next
        })
        const out = await api2('expandDir', { dir: node.path })
        setLazy(prev => {
          const next = new Map(prev)
          const entry = { ...(prev.get(node.path) || {}), loading: false }
          entry.children = (out && out.ok && out.result && out.result.files)
            ? buildSubTree(out.result.files, node.path)
            : []
          next.set(node.path, entry)
          return next
        })
      }, [api2])

      const toggleDir = useCallback((node) => {
        const isOpen = expanded.has(node.path)
        setExpanded(prev => {
          const next = new Set(prev)
          if (next.has(node.path)) next.delete(node.path)
          else next.add(node.path)
          return next
        })
        if (isOpen) return // 收起不需要拉取
        const cached = lazy.get(node.path)
        if (node.collapsed && !(cached && cached.children)) loadDir(node)
      }, [expanded, lazy, loadDir])

      const pickFile = useCallback((path) => {
        setSelected(prev => {
          const next = new Set(prev)
          if (next.has(path)) next.delete(path)
          else next.add(path)
          return next
        })
      }, [])

      const onMutated = useCallback(() => {
        setSelected(new Set())
        setLazy(new Map())
        refreshSnapshot(sessionId, 'mutation')
      }, [sessionId])

      const executeAction = useCallback(async (actionKey, input) => {
        setFlow(f => (f ? { ...f, busy: true } : f))
        const out = await api2('execute', { actionKey, input, confirmed: true })
        if (out && out.needInput) {
          setFlow(f => ({
            ...(f || {}), actionKey, input,
            plan: out.plan, needInput: true, missing: out.missing || [], busy: false,
          }))
          return
        }
        setFlow(null)
        setResult({ ...(out || {}), _actionKey: actionKey, _input: input })
        if (out && out.ok && out.result && out.result.ok) onMutated()
        else refreshSnapshot(sessionId, 'after-execute')
      }, [api2, sessionId, onMutated])

      const startAction = useCallback(async (actionKey, input0) => {
        setResult(null)
        const input = { ...(input0 || {}) }
        if (!input.paths && ['revert', 'discard', 'restore', 'unstage', 'stage'].includes(actionKey)) {
          input.paths = [...selectedRef.current]
        }
        const out = await api2('plan', { actionKey, input })
        if (!out || !out.ok) {
          setResult({ ok: false, result: {}, logs: [], error: (out && out.error) || { message: 'plan failed' } })
          return
        }
        let hint = null
        if (actionKey === 'switchBranch') {
          const hOut = await api2('branchSwitchHint', { branchName: input.branchName })
          hint = (hOut && hOut.hint) || null
          if (!input.mode) input.mode = hint && hint.dirty ? 'stash' : 'carry'
        }
        if (IMMEDIATE.has(actionKey) && !out.needInput && !out.danger) {
          await executeAction(actionKey, input)
          return
        }
        setFlow({
          actionKey, input, plan: out.plan, danger: out.danger, tutor: out.tutor,
          needInput: out.needInput, missing: out.missing || [], busy: false, hint,
        })
      }, [api2, executeAction])

      const onQuickSave = useCallback(() => { executeAction('save', {}) }, [executeAction])

      const onCardInput = useCallback((patch) => {
        setFlow(f => (f ? { ...f, input: { ...(f.input || {}), ...patch } } : f))
      }, [])

      // switchBranch 的模式/分支变化后重算计划，让命令预览与真正执行保持一致。
      useEffect(() => {
        if (!flow || flow.actionKey !== 'switchBranch' || flow.busy) return undefined
        let alive = true
        const input = flow.input || {}
        if (!input.branchName) return undefined
        api2('plan', { actionKey: 'switchBranch', input }).then(out => {
          if (!alive || !out || !out.ok) return
          setFlow(f => (f && f.actionKey === 'switchBranch' ? { ...f, plan: out.plan, danger: out.danger } : f))
        })
        return () => { alive = false }
      }, [flow && flow.actionKey === 'switchBranch' ? (flow.input.branchName || '') + '|' + (flow.input.mode || '') : '', api2])

      const treeCtx = { expanded, lazy, t, gitMode, showChangedOnly, onToggleDir: toggleDir, onOpenFile: openFile, picked: selected, onPick: pickFile }

      const head = h('div', { className: 'gg-head' },
        h('span', { className: 'gg-head-title' }, fmt(t, 'tab.title')),
        snap && snap.repo && snap.branch
          ? h('span', { className: 'gg-head-sub' }, (gitMode ? 'on ' : fmt(t, 'status.branch') + ' ') + snap.branch)
          : null,
        h('span', { style: { flex: 1 } }),
        h(ModeSwitch, { mode: gitMode ? 'git' : 'plain', onMode: m => setGitMode(m === 'git'), t }),
        h('button', { className: 'gg-btn', onClick: refresh }, fmt(t, 'common.refresh')))

      if (!snap) {
        return h('div', { className: 'gg-root' }, h(GGStyles), head,
          h('div', { className: 'gg-loading' }, fmt(t, 'common.loading')))
      }
      if (!snap.repo) {
        return h('div', { className: 'gg-root' }, h(GGStyles), head, h(NotRepoGuide, { t, api2, refresh }))
      }

      const summary = snap.summary || { changed: 0, staged: 0, untracked: 0, conflicts: 0 }
      const stats = snap.stats || { adds: 0, dels: 0 }

      // 分支领先/落后提示
      const ab = snap.aheadBehind
      const chips = []
      if (summary.conflicts > 0) chips.push(h('span', { className: 'gg-chip gg-bad', key: 'conf' }, fmt(t, 'status.conflict') + ' ×' + summary.conflicts))
      if (ab && ab.ahead > 0) chips.push(h('span', { className: 'gg-chip', key: 'ahead' }, fmt(t, 'status.ahead', { n: ab.ahead })))
      if (ab && ab.behind > 0) chips.push(h('span', { className: 'gg-chip gg-warn', key: 'behind' }, fmt(t, 'status.behind', { n: ab.behind })))

      const nav = h('div', { className: 'gg-nav' },
        h('button', {
          className: 'gg-viewbtn' + (view === 'files' ? ' gg-on' : ''),
          onClick: () => { setView('files'); setDiffPath(null) },
        }, tl(t, gitMode, 'nav.files')),
        h('button', {
          className: 'gg-viewbtn' + (view === 'history' ? ' gg-on' : ''),
          onClick: () => setView('history'),
        }, tl(t, gitMode, 'nav.history')),
        h('button', {
          className: 'gg-viewbtn' + (view === 'stash' ? ' gg-on' : ''),
          onClick: () => setView('stash'),
        }, tl(t, gitMode, 'nav.stash')),
        h('button', {
          className: 'gg-viewbtn' + (view === 'recovery' ? ' gg-on' : ''),
          onClick: () => setView('recovery'),
        }, tl(t, gitMode, 'nav.recovery')),
        h('span', { className: 'gg-nav-sp' }),
        view === 'files' && !diffPath ? h('div', { className: 'gg-toggleset' },
          h('button', {
            className: 'gg-viewbtn' + (showChangedOnly ? ' gg-on' : ''),
            onClick: () => setShowChangedOnly(true),
          }, tl(t, gitMode, 'tree.viewChanged')),
          h('button', {
            className: 'gg-viewbtn' + (!showChangedOnly ? ' gg-on' : ''),
            onClick: () => setShowChangedOnly(false),
          }, tl(t, gitMode, 'tree.viewAll'))) : null)

      const summaryBar = h('div', { className: 'gg-summary' },
        h('span', { className: 'gg-summary-num' }, String(summary.changed || 0)),
        h('span', { className: 'gg-summary-sub' }, fmt(t, 'common.changedFiles') + ' · ' + fmt(t, 'common.files', { n: summary.files || 0 })),
        h('span', { className: 'gg-stat gg-add' }, '+' + (stats.adds || 0)),
        h('span', { className: 'gg-stat gg-del' }, '-' + (stats.dels || 0)),
        chips)

      // 冲突白话引导：有冲突时在操作条上方展开一段新手可懂的说明与两步自救。
      const conflictGuide = (summary.conflicts || 0) > 0 ? h('div', { className: 'gg-conflict-guide' },
        h('div', { className: 'gg-err' }, fmt(t, 'conflict.title', { n: summary.conflicts })),
        h('div', { className: 'gg-note' }, fmt(t, 'conflict.body')),
        h('div', { className: 'gg-note' }, fmt(t, 'conflict.steps'))) : null

      const busy = !!(flow && flow.busy)
      const actionsBar = h(ActionsBar, {
        t, gitMode, snap, selected, busy,
        onStart: startAction,
        onQuickSave,
      })

      let body
      if (view === 'recovery') {
        body = h(RecoveryPanel, { api2, t, gitMode, onMutated })
      } else if (view === 'stash') {
        body = h(StashPanel, { api2, t, gitMode, onStart: startAction, onMutated })
      } else if (view === 'history') {
        body = h(HistoryPanel, { api2, t, gitMode, onStart: startAction })
      } else if (view === 'diff' && diffPath) {
        body = h(DiffView, {
          diff, path: diffPath, t, mode: diffMode, onDiffMode: setDiffMode, canStage: true,
          onBack: () => { setView('files'); setDiffPath(null) },
        })
      } else {
        const root = snap.tree || { children: [] }
        const shown = showChangedOnly ? pruneChanged(root) : root
        const rows = shown && shown.children && shown.children.length > 0
          ? shown.children.map(c => renderTreeNode(c, 0, treeCtx))
          : [h('div', { className: 'gg-empty', key: 'empty' }, h('p', null, fmt(t, summary.changed > 0 ? 'tree.empty' : 'common.noChanges')))]
        body = h('div', { className: 'gg-body' }, rows)
      }

      const card = flow ? h(ActionCard, {
        flow, t, gitMode, snap, api2, onInput: onCardInput,
        onCancel: () => setFlow(null),
        onConfirm: () => executeAction(flow.actionKey, flow.input || {}),
      }) : null

      const resultCard = result ? h(RunResult, {
        out: result, t, api2,
        onClose: () => setResult(null),
        onRetry: result._actionKey
          ? () => { setResult(null); executeAction(result._actionKey, result._input || {}) }
          : null,
      }) : null

      return h('div', { className: 'gg-root' },
        h(GGStyles), head, summaryBar, conflictGuide, actionsBar, card, resultCard,
        h(BranchBar, { t, gitMode, snap, onStart: startAction }), nav, body)
    }

    function GitGuardTitle(props) {
      const t = (props && props.t) || fallbackT
      return h('span', null, fmt(t, 'tab.title'))
    }

    // ── composer dock banner ────────────────────────────────────────────────────
    function PendingBanner(props, ctxRef) {
      // banner 挂在 composer.dock（session 范围）；props 由 inject 工厂供给
      const t = (props && props.t) || fallbackT
      const sessionId = props && props.ggSessionId
      const st = useGGStore(sessionId)
      const snap = st.snap
      if (!snap || !snap.repo) return null
      const changed = (snap.summary && snap.summary.changed) || 0
      if (changed === 0) return null
      const open = () => {
        const ctx = ctxRef.current
        try { ctx && ctx.sidebarRight && ctx.sidebarRight.openTab(TAB_KIND) } catch { /* host version drift */ }
      }
      return h('div', { className: 'gg-banner', onClick: open, role: 'button', tabIndex: 0 },
        h(GGStyles),
        h('span', { className: 'gg-banner-main' },
          h('div', { className: 'gg-banner-title' }, fmt(t, 'banner.pending', { n: changed })),
          h('div', { className: 'gg-banner-sub' }, fmt(t, 'banner.view'))),
        h('span', { className: 'gg-banner-btn' }, fmt(t, 'banner.view')))
    }

    // ── module wiring ──────────────────────────────────────────────────────────
    let fallbackT = key => key
    const ctxRef = { current: null }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'sessions'],
      apply(ctx) {
        ctxRef.current = ctx
        const T = ctx.locale.bind(NS)
        fallbackT = T // components use props.t when the host provides it

        ctx.effect(() => ctx.locale.register(NS, DICTS), 'git-guard: locale')

        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: TAB_ID,
          kind: TAB_KIND,
          title: () => fmt(T, 'tab.title'),
          guide: [{
            id: 'git-guard',
            order: 50,
            title: () => fmt(T, 'guide.title'),
            description: () => fmt(T, 'guide.description'),
          }],
          keepMounted: true,
        }), 'git-guard: sidebar tab')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
          locale: NS,
          inject: (sessionId) => ({ ggSessionId: sessionId }),
        }, GitGuardPanel)), 'git-guard: panel body')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab.title',
          key: TAB_ID,
          locale: NS,
        }, GitGuardTitle)), 'git-guard: panel title')

        ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'git-guard-banner',
          order: 40,
          label: () => fmt(T, 'tab.title'),
          inject: (sessionId) => ({ ggSessionId: sessionId }),
        }, function BannerP(props) {
          // thin wrapper: docked components receive inject() results as props
          return PendingBanner(props, ctxRef)
        })), 'git-guard: composer banner')
      },

      // 仅供自动化测试（不影响宿主装载）：纯函数 + 字典 + 冲突行组件。
      __test: {
        DICTS, fmt, tl, buildSubTree, pruneChanged, normalizeNewFileDiff,
        CONFLICT_LINE_RE, isConflictLine, DiffLines, GG_CSS, stores, API_PATH,
      },
    }
  },
})
