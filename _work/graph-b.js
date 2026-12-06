    // ── 版本树：守卫盾牌 ───────────────────────────────────────────────────────
    function Shield({ snap, t }) {
      const s = (snap && snap.summary) || {}
      const changed = s.changed || 0
      const conflicts = s.conflicts || 0
      const files = s.files || 0
      let tint = 'var(--gg-success)'
      let key = 'graph.shield.clean'
      let n = 0
      if (conflicts > 0) { tint = 'var(--gg-warn)'; key = 'graph.shield.conflict'; n = conflicts }
      else if (files >= 8) { tint = 'var(--gg-warn)'; key = 'graph.shield.heavy'; n = files }
      else if (changed > 0) { tint = 'var(--gg-accent)'; key = 'graph.shield.light'; n = changed }
      const label = fmt(t, key, { n })
      return h('svg', {
        className: 'gg-shield', viewBox: '0 0 24 24', role: 'img', 'aria-label': label,
      },
        h('title', null, label),
        h('path', {
          d: 'M12 2.6 4.8 5.4v6.1c0 4.6 3 7.9 7.2 9.9 4.2-2 7.2-5.3 7.2-9.9V5.4L12 2.6Z',
          fill: tint, fillOpacity: 0.16, stroke: tint, strokeWidth: 1.4, strokeLinejoin: 'round',
        }),
        conflicts > 0
          ? h('path', { d: 'M12 8.2v4.4M12 15.7v.1', stroke: tint, strokeWidth: 1.9, strokeLinecap: 'round' })
          : h('path', {
            d: changed > 0 ? 'M8.7 12.3l2.2 2.2 4.4-4.7' : 'M9.2 12.4l2 2 3.9-4.1',
            stroke: tint, strokeWidth: 1.7, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round',
          }))
    }

    // ── 版本树：顶部活跃度条 ────────────────────────────────────────────────────
    function HeatStrip({ heat, t, tags, commits }) {
      const hs = heatScale(heat, 16)
      const peak = (heat || []).reduce((m, d) => Math.max(m, (d && d.count) || 0), 0)
      return h('div', { className: 'gg-heat', title: fmt(t, 'graph.heat') },
        (hs.length ? hs : [2]).map((hgt, i) => {
          const d = (heat || [])[i] || {}
          return h('span', {
            key: 'h' + i,
            className: 'gg-heat-bar' + (d.count && d.count === peak && peak > 0 ? ' gg-hot' : ''),
            style: { height: hgt + 'px' },
            title: (d.date || '') + ' · ' + ((d.count || 0) + ''),
          })
        }),
        h('span', { className: 'gg-heat-meta' },
          fmt(t, 'graph.heat.commits', { n: commits || 0 }) + ' · ' + fmt(t, 'graph.heat.tags', { n: tags || 0 })))
    }

    // ── 版本树：存档槽位卡片 ────────────────────────────────────────────────────
    function SaveCard({ row, total, t, gitMode, active, focus, onOpen, onGoFiles, onCompare, comparing }) {
      const isWip = row.kind === 'wip'
      const cls = ['gg-save']
      if (isWip) cls.push('gg-wip')
      if (row.isHead) cls.push('gg-head')
      if (active) cls.push('gg-on')
      if (focus) cls.push('gg-focus')
      if (row.gap) cls.push('gg-anim')
      const refs = row.refs || []
      const tags = refs.filter(r => r.type === 'tag')
      const branches = refs.filter(r => r.type === 'branch')
      const remotes = refs.filter(r => r.type === 'remote')
      const here = refs.some(r => r.type === 'head' || r.head) || row.isHead
      const adds = row.adds || 0
      const dels = row.dels || 0
      const sum = adds + dels
      const title = isWip ? fmt(t, 'graph.wipTitle', { n: row.changed || 0 }) : (row.subject || fmt(t, 'graph.noSubject'))
      return h('div', {
        className: cls.join(' '),
        role: 'button',
        tabIndex: 0,
        onClick: () => (isWip ? onGoFiles() : onOpen(row)),
        onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); isWip ? onGoFiles() : onOpen(row) } },
      },
        h('div', { className: 'gg-save-top' },
          h('span', { className: 'gg-save-num' },
            isWip ? fmt(t, 'graph.wipNode') : '#' + String((total || 0) - (row.index || 0))),
          h('span', { className: 'gg-save-sub' }, title),
          here ? h('span', { className: 'gg-pill gg-here' }, fmt(t, 'graph.here')) : null,
          row.isMerge ? h('span', { className: 'gg-pill' }, fmt(t, 'graph.mergeTag')) : null),
        h('div', { className: 'gg-save-meta' },
          branches.slice(0, 1).map(r => h('span', { className: 'gg-pill gg-branch', key: 'b' + r.name }, r.name)),
          tags.slice(0, 2).map(r => h('span', { className: 'gg-pill gg-tag', key: 't' + r.name }, '★ ' + r.name)),
          remotes.slice(0, 1).map(r => h('span', { className: 'gg-pill', key: 'r' + r.name }, '☁ ' + r.name)),
          isWip
            ? h('span', null, fmt(t, 'graph.wipGo'))
            : [
              sum > 0 ? h('span', { className: 'gg-mini', key: 'mini' },
                h('span', { className: 'gg-mini-a', style: { width: Math.max(6, Math.round((adds / sum) * 100)) + '%' } }),
                h('span', { className: 'gg-mini-d', style: { width: Math.max(6, Math.round((dels / sum) * 100)) + '%' } })) : null,
              sum > 0 ? h('span', { key: 'stat' }, '+' + adds + '/' + '-' + dels) : null,
              h('span', { key: 'time' }, shortDate(row.date)),
            ],
          comparing ? h('button', {
            className: 'gg-pill gg-branch', type: 'button', style: { cursor: 'pointer' },
            onClick: e => { e.stopPropagation(); onCompare(row) },
          }, fmt(t, 'graph.drawer.compareTo')) : null))
    }

    // ── 版本树：存档操作抽屉 ────────────────────────────────────────────────────
    function SaveDrawer({
      api2, t, gitMode, row, total, snap, base, onStart, onMutated,
      onSetBase, onCompare, onTag, onClose, onRestored,
    }) {
      const [files, setFiles] = useState(null)
      const [openFile, setOpenFile] = useState(null)
      const [busyPath, setBusyPath] = useState(null)
      const [tagName, setTagName] = useState('')
      const [tagErr, setTagErr] = useState('')
      const hash = row.hash
      useEffect(() => {
        let alive = true
        setFiles(null)
        setOpenFile(null)
        api2('commitDetail', { hash }).then(out => {
          if (!alive) return
          setFiles((out && out.detail && out.detail.files) || [])
        })
        return () => { alive = false }
      }, [api2, hash])
      const num = '#' + String((total || 0) - (row.index || 0))
      const restoreOne = async (path) => {
        setBusyPath(path)
        const out = await api2('restoreFile', { hash, path })
        setBusyPath(null)
        if (out && out.ok) {
          onRestored && onRestored(path, num)
          onMutated && onMutated()
        }
      }
      const createTag = async () => {
        setTagErr('')
        const name = String(tagName || '').trim()
        const out = await api2('createTag', { hash, name })
        if (!out || !out.ok) {
          setTagErr(fmt(t, out && out.result && out.result.error === 'bad-tag' ? 'graph.tag.bad' : 'common.error'))
          return
        }
        setTagName('')
        onMutated && onMutated()
      }
      return h('div', { className: 'gg-drawer' },
        h('div', { className: 'gg-drawer-h' },
          h('span', null, num + ' · ' + (row.subject || fmt(t, 'graph.noSubject'))),
          h('span', { style: { flex: 1 } }),
          h('button', { className: 'gg-btn gg-ghost gg-small', onClick: onClose }, fmt(t, 'graph.drawer.close'))),
        h('div', { className: 'gg-note' }, (row.author || '') + ' · ' + shortDate(row.date) + ' · ' + fmt(t, 'graph.fileCount', { n: row.files || 0 })),

        h('div', { className: 'gg-drawer-actions' },
          h('button', {
            className: 'gg-btn gg-dact gg-go',
            onClick: () => onStart('branch', { branchName: 'copy-' + (row.short || 'save') }),
          }, tl(t, gitMode, 'graph.drawer.openCopy'), h('small', null, 'git checkout -b copy-' + (row.short || ''))),
          h('button', {
            className: 'gg-btn gg-dact',
            onClick: () => onStart('rollback', { hash }),
          }, tl(t, gitMode, 'graph.drawer.load'), h('small', null, 'git checkout ' + (row.short || '') + ' -- .')),
          h('button', {
            className: 'gg-btn gg-dact',
            onClick: () => onStart('rollbackSave', { hash }),
          }, tl(t, gitMode, 'graph.drawer.loadSave'), h('small', null, fmt(t, 'graph.drawer.zeroRisk'))),
          h('button', {
            className: 'gg-btn gg-dact',
            onClick: () => onSetBase(row),
          }, tl(t, gitMode, 'graph.drawer.compare'), h('small', null, base ? '…' + base.short : 'git diff')),
          base && base.hash !== hash ? h('button', {
            className: 'gg-btn gg-dact',
            onClick: () => onCompare(row),
          }, fmt(t, 'graph.drawer.compareTo') + ' (' + base.short + ')', h('small', null, 'git diff ' + base.short + '..' + (row.short || ''))) : null),

        h('div', { className: 'gg-drawer-h', style: { marginTop: 8 } }, tl(t, gitMode, 'graph.drawer.files')),
        files === null
          ? h('div', { className: 'gg-note' }, fmt(t, 'common.loading'))
          : (files.length === 0
            ? h('div', { className: 'gg-note' }, fmt(t, 'common.noChanges'))
            : h('div', { className: 'gg-drawer-files' }, files.map(f => h('div', { key: f.path },
              h('div', {
                className: 'gg-hist-file', style: { cursor: 'pointer' },
                onClick: () => setOpenFile(openFile === f.path ? null : f.path),
              },
                h('span', { className: 'gg-stat gg-add' }, f.binary ? '·bin' : '+' + (f.adds || 0)),
                h('span', { className: 'gg-stat gg-del' }, f.binary ? '     ' : '-' + (f.dels || 0)),
                h('span', { className: 'gg-dots2' }, f.path),
                f.binary ? null : h('button', {
                  className: 'gg-viewbtn gg-small', type: 'button',
                  disabled: busyPath === f.path,
                  onClick: (e) => { e.stopPropagation(); restoreOne(f.path) },
                }, busyPath === f.path ? fmt(t, 'common.loading') : fmt(t, 'graph.drawer.restoreFile'))),
              openFile === f.path && !f.binary
                ? h(FileHistoryDiff, { api2, t, hash, path: f.path, parents: row.parents })
                : null)))),

        h('div', { className: 'gg-tagbox' },
          h('input', {
            className: 'gg-input', style: { flex: 1, minWidth: 90 },
            value: tagName, placeholder: fmt(t, 'graph.tag.ph'),
            onChange: e => setTagName(e.target.value),
          }),
          h('button', { className: 'gg-btn gg-small', onClick: createTag }, fmt(t, 'graph.tag.create'))),
        tagErr ? h('div', { className: 'gg-err' }, tagErr) : h('div', { className: 'gg-note' }, fmt(t, 'graph.tag.hint')))
    }

    /** 单文件时光机：parent..hash 的 diff（根提交没有 parent，直接看新增内容）。*/
    function FileHistoryDiff({ api2, t, hash, path, parents }) {
      const [diff, setDiff] = useState(null)
      useEffect(() => {
        let alive = true
        const from = (parents && parents[0]) || hash
        api2('compareFile', { from, to: hash, path }).then(out => { if (alive) setDiff(out) })
        return () => { alive = false }
      }, [api2, hash, path, parents])
      if (!diff) return h('div', { className: 'gg-note' }, fmt(t, 'common.loading'))
      if (!diff.ok) return h('div', { className: 'gg-err' }, (diff.error && diff.error.message) || fmt(t, 'common.error'))
      const view = diff.diff || {}
      if (view.binary) return h('div', { className: 'gg-note' }, fmt(t, 'diff.binary'))
      const hunks = view.hunks || []
      if (hunks.length === 0) return h('div', { className: 'gg-note' }, fmt(t, 'diff.empty'))
      return h('div', { className: 'gg-diff', style: { padding: '2px 0 6px' } }, h(DiffLines, { hunks, t }))
    }

    // ── 版本树：穿越对比 ────────────────────────────────────────────────────────
    function ComparePanel({ api2, t, cmp, onClear }) {
      const [path, setPath] = useState(null)
      const [diff, setDiff] = useState(null)
      useEffect(() => { setPath(null); setDiff(null) }, [cmp])
      useEffect(() => {
        if (!path || !cmp) return undefined
        let alive = true
        setDiff(null)
        api2('compareFile', { from: cmp.from, to: cmp.to, path }).then(out => { if (alive) setDiff(out) })
        return () => { alive = false }
      }, [api2, cmp, path])
      const files = (cmp && cmp.files) || []
      const sum = (cmp && cmp.summary) || { files: 0, adds: 0, dels: 0 }
      return h('div', { className: 'gg-drawer' },
        h('div', { className: 'gg-drawer-h' },
          h('span', null, fmt(t, 'graph.cmp.title')),
          h('span', { className: 'gg-pill' }, cmp.baseLabel || ''),
          h('span', { className: 'gg-pill gg-branch' }, (cmp.targetLabel || '')),
          h('span', { style: { flex: 1 } }),
          h('button', { className: 'gg-btn gg-ghost gg-small', onClick: onClear }, fmt(t, 'graph.cmp.clear'))),
        sum.files === 0
          ? h('div', { className: 'gg-note' }, fmt(t, 'graph.cmp.same'))
          : [
            h('div', { className: 'gg-note', key: 'sum' },
              fmt(t, 'graph.cmp.files', { n: sum.files }) + '  +' + sum.adds + '/-' + sum.dels),
            h('div', { className: 'gg-drawer-files', key: 'files' }, files.map(f => h('div', {
              className: 'gg-hist-file', key: f.path, style: { cursor: 'pointer' },
              onClick: () => setPath(path === f.path ? null : f.path),
            },
              h('span', { className: 'gg-stat gg-add' }, f.binary ? '·bin' : '+' + (f.adds || 0)),
              h('span', { className: 'gg-stat gg-del' }, f.binary ? '     ' : '-' + (f.dels || 0)),
              h('span', { className: 'gg-dots2' }, f.path)))),
            path ? h('div', { className: 'gg-diff', key: 'diff' },
              !diff ? h('div', { className: 'gg-note' }, fmt(t, 'common.loading'))
                : !diff.ok ? h('div', { className: 'gg-err' }, (diff.error && diff.error.message) || fmt(t, 'common.error'))
                  : (diff.diff && diff.diff.hunks && diff.diff.hunks.length
                    ? h(DiffLines, { hunks: diff.diff.hunks, t })
                    : h('div', { className: 'gg-note' }, fmt(t, 'diff.empty')))) : null,
          ])
    }

    // ── 版本树主视图 ────────────────────────────────────────────────────────────
    function CommitGraph({ api2, t, gitMode, snap, onStart, onQuickSave, onMutated, onGoFiles, refreshKey }) {
      const [data, setData] = useState(null)
      const [err, setErr] = useState('')
      const [scope, setScope] = useState('all')
      const [branchFilter, setBranchFilter] = useState('')
      const [query, setQuery] = useState('')
      const [folded, setFolded] = useState(true)
      const [openHash, setOpenHash] = useState(null)
      const [base, setBase] = useState(null)
      const [cmp, setCmp] = useState(null)
      const [focusHash, setFocusHash] = useState(null)
      const [toast, setToast] = useState('')
      const scroller = useRef(null)

      useEffect(() => {
        let alive = true
        api2('graph', { limit: 80, scope }).then(out => {
          if (!alive) return
          if (!out || !out.ok) { setErr((out && out.error && out.error.message) || fmt(t, 'graph.err')); return }
          setErr('')
          setData(out)
        })
        return () => { alive = false }
      }, [api2, scope, refreshKey])

      const commits = (data && data.commits) || []
      const rows = (data && data.graph && data.graph.rows) || []
      const total = commits.length
      const lanes = []
      for (const c of commits) {
        for (const r of c.refs || []) {
          if ((r.type === 'branch' || r.type === 'remote') && lanes.indexOf(r.name) < 0) lanes.push(r.name)
        }
      }

      // 过滤：范围 → 分支可达 → 搜索 → 折叠 → 重新布局
      let visible = rows
      if (branchFilter) {
        const tipRef = commits.filter(c => (c.refs || []).some(r => r.name === branchFilter))[0]
        const tip = tipRef ? tipRef.hash : ''
        const reach = tip ? reachableCommits(commits, tip) : new Set()
        visible = visible.filter(r => r.kind === 'wip' ? true : reach.has(r.hash))
      }
      if (query.trim()) {
        const q = query.trim().toLowerCase()
        visible = visible.filter(r => r.kind === 'wip' ? true : String(r.subject || '').toLowerCase().indexOf(q) >= 0)
      }
      const collapsed = collapseRuns(visible, { force: folded })
      const laid = visibleLayout(collapsed.rows)
      const commitsShown = collapsed.rows.filter(r => r.kind === 'commit').length

      useEffect(() => {
        if (!focusHash || !scroller.current) return
        const el = scroller.current.querySelector('[data-hash="' + focusHash + '"]')
        if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }, [focusHash, laid.rows.length])

      const openRow = (row) => {
        setOpenHash(openHash === row.hash ? null : row.hash)
        setFocusHash(row.hash)
      }
      const setBaseRow = (row) => { setBase({ hash: row.hash, short: row.short, subject: row.subject }); setCmp(null) }
      const compareRow = async (row) => {
        if (!base) { setToast(fmt(t, 'graph.needBase')); return }
        if (base.hash === row.hash) return
        setToast('')
        setCmp(null)
        const out = await api2('compareCommits', { from: base.hash, to: row.hash })
        if (!out || !out.ok) { setToast((out && out.error && out.error.message) || fmt(t, 'common.error')); return }
        setCmp({
          from: base.hash, to: row.hash,
          baseLabel: base.short, targetLabel: row.short,
          files: (out.compare && out.compare.files) || [],
          summary: (out.compare && out.compare.summary) || { files: 0, adds: 0, dels: 0 },
        })
      }
      const restoreDone = (path, num) => {
        setToast(fmt(t, 'graph.restored', { p: path, n: num.replace('#', '') }))
        setFocusHash(openHash)
      }

      if (!data) {
        return h('div', { className: 'gg-body' },
          h('div', { className: 'gg-loading' }, fmt(t, 'graph.loading') + (err ? ' · ' + err : '')))
      }
      if (rows.length === 0) {
        return h('div', { className: 'gg-empty' },
          h('h4', null, tl(t, gitMode, 'history.title')),
          h('p', null, fmt(t, 'graph.empty')),
          h('p', { className: 'gg-note' }, fmt(t, 'graph.emptyHint')),
          h('button', { className: 'gg-btn gg-go', onClick: onQuickSave }, fmt(t, 'graph.quickSave')))
      }
      const openRowData = openHash ? rows.filter(r => r.hash === openHash)[0] : null

      return h('div', { className: 'gg-gwrap' },
        h(HeatStrip, { heat: data.heat, t, tags: (data.tags || []).length, commits: total }),
        h('div', { className: 'gg-gtoolbar' },
          h('button', {
            className: 'gg-viewbtn' + (scope === 'all' ? ' gg-on' : ''),
            onClick: () => setScope('all'),
          }, tl(t, gitMode, 'graph.scopeAll')),
          h('button', {
            className: 'gg-viewbtn' + (scope === 'current' ? ' gg-on' : ''),
            onClick: () => setScope('current'),
          }, tl(t, gitMode, 'graph.scopeCurrent')),
          h('select', {
            className: 'gg-gsel', value: branchFilter,
            onChange: e => setBranchFilter(e.target.value),
          }, [h('option', { value: '', key: '' }, fmt(t, 'graph.allBranches'))].concat(
            lanes.map(n => h('option', { value: n, key: n }, n)))),
          h('input', {
            className: 'gg-gsearch', value: query, placeholder: fmt(t, 'graph.search'),
            onChange: e => setQuery(e.target.value),
          }),
          h('button', {
            className: 'gg-viewbtn' + (folded ? ' gg-on' : ''),
            onClick: () => setFolded(!folded),
          }, folded ? fmt(t, 'graph.fold') : fmt(t, 'graph.unfold'))),
        h('div', { className: 'gg-gbody', ref: scroller },
          h('div', { className: 'gg-note', style: { padding: '0 2px 4px' } },
            fmt(t, 'graph.showing', { n: commitsShown }) + (collapsed.hidden ? ' · ' + fmt(t, 'graph.hidden', { n: collapsed.hidden }) : '')),
          h('svg', {
            className: 'gg-gsvg', width: laid.width, height: laid.height,
            viewBox: '0 0 ' + laid.width + ' ' + laid.height,
          },
            laid.edges.map(e => h('path', {
              key: e.from + '>' + e.to,
              d: e.path, fill: 'none',
              stroke: laneColor(e.colorIndex),
              strokeWidth: e.kind === 'wip' ? 1.5 : 2,
              strokeDasharray: e.kind === 'wip' ? '3 3' : undefined,
              strokeLinecap: 'round',
              opacity: e.kind === 'wip' ? 0.7 : 0.9,
            })),
            laid.rows.map(r => {
              const cx = r.lane * (LANE_W) + LANE_W / 2
              const col = laneColor(typeof r.colorIndex === 'number' ? r.colorIndex : r.lane)
              if (r.kind === 'wip') {
                return h('g', { key: 'n' + r.hash },
                  h('circle', {
                    cx, cy: r.cy, r: 5.2, fill: 'none', stroke: col,
                    strokeWidth: 1.6, strokeDasharray: '2.5 2.5', className: 'gg-wip-ring',
                  }),
                  h('circle', { cx, cy: r.cy, r: 1.8, fill: col, opacity: 0.8 }))
              }
              return h('g', { key: 'n' + r.hash },
                r.isHead ? h('circle', {
                  cx, cy: r.cy, r: 8.4, fill: 'none', stroke: 'var(--gg-accent)',
                  strokeWidth: 1.2, strokeDasharray: '2 2.4', opacity: 0.9,
                }) : null,
                r.isMerge ? h('circle', { cx, cy: r.cy, r: 6.8, fill: 'none', stroke: col, strokeWidth: 1.2, opacity: 0.7 }) : null,
                h('circle', { cx, cy: r.cy, r: 4.6, fill: col, stroke: 'var(--gg-bg)', strokeWidth: 1.6 }))
            })),
          h('div', { className: 'gg-gcards', style: { marginLeft: laid.width + 4 } },
            laid.rows.map(r => h('div', { className: 'gg-slot', key: r.hash, 'data-hash': r.hash },
              r.gap ? h('div', { className: 'gg-gapchip' }, fmt(t, 'graph.hidden', { n: r.gap })) : null,
              r.tail ? h('div', { className: 'gg-gapchip' }, '… ' + fmt(t, 'graph.hidden', { n: r.tail })) : null,
              h(SaveCard, {
                row: r, total, t, gitMode,
                active: openHash === r.hash,
                focus: focusHash === r.hash,
                comparing: !!base,
                onOpen: openRow,
                onGoFiles: onGoFiles || (() => {}),
                onCompare: compareRow,
              })))),
        openRowData
          ? h(SaveDrawer, {
            api2, t, gitMode, row: openRowData, total, snap, base,
            onStart, onMutated,
            onSetBase: setBaseRow,
            onCompare: compareRow,
            onClose: () => setOpenHash(null),
            onRestored: restoreDone,
          })
          : null,
        cmp ? h(ComparePanel, { api2, t, cmp, onClear: () => setCmp(null) }) : null,
        base && !cmp
          ? h('div', { className: 'gg-cmpbar' },
            fmt(t, 'graph.cmp.base') + ': ' + base.short + ' · ' + (base.subject || ''),
            h('span', { style: { flex: 1 } }),
            h('button', { className: 'gg-btn gg-ghost gg-small', onClick: () => setBase(null) }, fmt(t, 'graph.cmp.clear')))
          : null,
        h('div', { className: 'gg-cmpbar' },
          h('button', { className: 'gg-btn gg-small gg-go', onClick: onQuickSave }, fmt(t, 'graph.quickSave')),
          h('span', { className: 'gg-note' }, fmt(t, 'graph.quickSave.git'))),
        toast ? h('div', { className: 'gg-note' }, toast) : null)
    }
