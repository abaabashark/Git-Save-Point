    // ── 版本时空树（Commit DAG）文案 ────────────────────────────────────────────
    // 与 DICTS 合并；沿用同样的 "plain / .git" 成对约定，切换模式时整块联动。
    const GRAPH_DICTS = {
      zh: {
        'graph.scopeAll': '全部世界线',
        'graph.scopeAll.git': '--all',
        'graph.scopeCurrent': '仅当前分支',
        'graph.scopeCurrent.git': 'HEAD only',
        'graph.search': '搜索存档说明…',
        'graph.branchFilter': '按分支筛选',
        'graph.allBranches': '全部分支',
        'graph.fold': '折叠长线',
        'graph.fold.git': '折叠线性段',
        'graph.unfold': '展开全部',
        'graph.showing': '显示 {n} 颗存档',
        'graph.hidden': '已收起 {n} 颗',
        'graph.empty': '还没有任何存档',
        'graph.emptyHint': '点上面的「保存当前进度（存档）」，这里会长出你的第一颗存档节点。',
        'graph.noMatch': '没有匹配的存档',
        'graph.wipTitle': '进行中 · {n} 处未存档改动',
        'graph.wipNode': '进行中',
        'graph.wipGo': '去处理',
        'graph.here': '你在这里',
        'graph.mergeTag': '合并点',
        'graph.noSubject': '（没有说明）',
        'graph.fileCount': '{n} 个文件',
        'graph.drawer': '这颗存档能做什么',
        'graph.drawer.openCopy': '从此处开新副本',
        'graph.drawer.openCopy.git': 'git checkout -b',
        'graph.drawer.load': '回档到此版本',
        'graph.drawer.load.git': 'git checkout <存档> -- .',
        'graph.drawer.loadSave': '回档并记为新存档',
        'graph.drawer.loadSave.git': '回档 + 提交',
        'graph.drawer.compare': '设为对比基准',
        'graph.drawer.compare.git': 'git diff <基准>..<目标>',
        'graph.drawer.compareTo': '与此对比',
        'graph.drawer.compareTo.git': 'git diff',
        'graph.drawer.tag': '打里程碑',
        'graph.drawer.tag.git': 'git tag',
        'graph.drawer.files': '这次存档改了什么',
        'graph.drawer.files.git': 'git show --stat',
        'graph.drawer.restoreFile': '恢复到这一版',
        'graph.drawer.restoreFile.git': 'git checkout <存档> -- <文件>',
        'graph.drawer.zeroRisk': '推荐 · 零风险',
        'graph.drawer.close': '收起',
        'graph.cmp.title': '穿越对比',
        'graph.cmp.base': '基准',
        'graph.cmp.target': '对比',
        'graph.cmp.clear': '取消对比',
        'graph.cmp.same': '这两颗存档的内容完全一样',
        'graph.cmp.pick': '先点一颗存档的「设为对比基准」，再点另一颗的「与此对比」。',
        'graph.cmp.files': '{n} 个文件不同',
        'graph.tag.title': '给这颗存档起个里程碑名字',
        'graph.tag.ph': '例如 v1.0-可以交付',
        'graph.tag.create': '创建里程碑',
        'graph.tag.hint': '里程碑只是给存档贴个好看的标签，随时能删，不影响代码。',
        'graph.tag.bad': '名字不合法：不能有空格、斜杠等特殊字符。',
        'graph.heat': '最近三周的推进节奏',
        'graph.heat.tags': '{n} 个里程碑',
        'graph.heat.commits': '{n} 次存档',
        'graph.shield.clean': '一切安好，没有待存改动',
        'graph.shield.light': '有 {n} 处改动，随时可以存个档',
        'graph.shield.heavy': '改动不少了（{n} 个文件），建议先存个档',
        'graph.shield.conflict': '有 {n} 个文件冲突，别担心，下面有提示',
        'graph.quickSave': '快速存档',
        'graph.quickSave.git': 'git add -A && git commit',
        'graph.cat.hint': '给存档加个分类前缀（可选）',
        'graph.cat.feature': '✨ 新功能',
        'graph.cat.fix': '🐛 修问题',
        'graph.cat.exp': '🧪 做实验',
        'graph.cat.chore': '🧹 整理',
        'graph.echo': '刚刚替你执行了：',
        'graph.echoClose': '知道了',
        'graph.needBase': '先选一颗存档作为基准',
        'graph.restored': '已把 {p} 恢复到 #{n}',
        'graph.loading': '正在读取存档树…',
        'graph.err': '读取存档树失败',
      },
      en: {
        'graph.scopeAll': 'All timelines',
        'graph.scopeAll.git': '--all',
        'graph.scopeCurrent': 'Current branch only',
        'graph.scopeCurrent.git': 'HEAD only',
        'graph.search': 'Search saves…',
        'graph.branchFilter': 'Filter by lane',
        'graph.allBranches': 'All lanes',
        'graph.fold': 'Fold linear runs',
        'graph.fold.git': 'fold linear runs',
        'graph.unfold': 'Expand all',
        'graph.showing': '{n} saves',
        'graph.hidden': '{n} folded',
        'graph.empty': 'No saves yet',
        'graph.emptyHint': 'Hit “Save progress” above and your first save node will grow here.',
        'graph.noMatch': 'No matching saves',
        'graph.wipTitle': 'In progress · {n} uncommitted changes',
        'graph.wipNode': 'WIP',
        'graph.wipGo': 'Review',
        'graph.here': 'You are here',
        'graph.mergeTag': 'merge',
        'graph.noSubject': '(no subject)',
        'graph.fileCount': '{n} files',
        'graph.drawer': 'What you can do with this save',
        'graph.drawer.openCopy': 'New save slot from here',
        'graph.drawer.openCopy.git': 'git checkout -b',
        'graph.drawer.load': 'Load this save',
        'graph.drawer.load.git': 'git checkout <save> -- .',
        'graph.drawer.loadSave': 'Load and keep as new save',
        'graph.drawer.loadSave.git': 'load + commit',
        'graph.drawer.compare': 'Set as compare base',
        'graph.drawer.compare.git': 'git diff <base>..<target>',
        'graph.drawer.compareTo': 'Compare with this',
        'graph.drawer.compareTo.git': 'git diff',
        'graph.drawer.tag': 'Mark milestone',
        'graph.drawer.tag.git': 'git tag',
        'graph.drawer.files': 'What this save changed',
        'graph.drawer.files.git': 'git show --stat',
        'graph.drawer.restoreFile': 'Restore this version',
        'graph.drawer.restoreFile.git': 'git checkout <save> -- <file>',
        'graph.drawer.zeroRisk': 'recommended · zero risk',
        'graph.drawer.close': 'Collapse',
        'graph.cmp.title': 'Time-travel compare',
        'graph.cmp.base': 'base',
        'graph.cmp.target': 'target',
        'graph.cmp.clear': 'Clear compare',
        'graph.cmp.same': 'These two saves are identical',
        'graph.cmp.pick': 'Set one save as the base, then hit “Compare with this” on another.',
        'graph.cmp.files': '{n} files differ',
        'graph.tag.title': 'Name this save as a milestone',
        'graph.tag.ph': 'e.g. v1.0-shippable',
        'graph.tag.create': 'Create milestone',
        'graph.tag.hint': 'A milestone is just a pretty label on a save — safe to delete.',
        'graph.tag.bad': 'Invalid name: no spaces or special characters.',
        'graph.heat': 'Last three weeks of progress',
        'graph.heat.tags': '{n} milestones',
        'graph.heat.commits': '{n} saves',
        'graph.shield.clean': 'All good, nothing to save',
        'graph.shield.light': '{n} changes ready to save',
        'graph.shield.heavy': 'Quite a few changes ({n} files) — save soon',
        'graph.shield.conflict': '{n} conflicted files — see the hint below',
        'graph.quickSave': 'Quicksave',
        'graph.quickSave.git': 'git add -A && git commit',
        'graph.cat.hint': 'Prefix this save with a category (optional)',
        'graph.cat.feature': '✨ feature',
        'graph.cat.fix': '🐛 fix',
        'graph.cat.exp': '🧪 experiment',
        'graph.cat.chore': '🧹 cleanup',
        'graph.echo': 'Just ran for you:',
        'graph.echoClose': 'Got it',
        'graph.needBase': 'Pick a save as the compare base first',
        'graph.restored': 'Restored {p} to #{n}',
        'graph.loading': 'Reading the save tree…',
        'graph.err': 'Failed to read the save tree',
      },
    }
    Object.assign(DICTS.zh, GRAPH_DICTS.zh)
    Object.assign(DICTS.en, GRAPH_DICTS.en)

    // ── 版本树样式（纯 CSS 动效，尊重 prefers-reduced-motion）──────────────────────
    const GG_GRAPH_CSS = `
.gg-shield{width:16px;height:16px;flex:none;display:block}
.gg-echo{display:flex;align-items:center;gap:6px;margin:6px 8px 0;padding:3px 8px;border-radius:8px;background:var(--gg-bg2);color:var(--gg-text2);font-size:10.5px;flex:none}
.gg-echo code{font-family:var(--gg-mono);color:var(--gg-text);font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gg-echo-x{border:0;background:transparent;color:var(--gg-text3);cursor:pointer;font-size:11px;padding:0 2px}
.gg-gwrap{display:flex;flex-direction:column;min-height:0;flex:1}
.gg-gtoolbar{display:flex;gap:5px;align-items:center;padding:6px 6px 5px;flex-wrap:wrap;flex:none;border-bottom:1px solid var(--gg-border)}
.gg-gsearch{font:11px/1.4 inherit;background:var(--gg-bg1);border:1px solid var(--gg-border);border-radius:6px;padding:2px 7px;color:var(--gg-text);flex:1;min-width:90px}
.gg-gsearch:focus{outline:none;border-color:var(--gg-accent)}
.gg-gsel{font:11px/1.4 inherit;background:var(--gg-bg1);border:1px solid var(--gg-border);border-radius:6px;padding:2px 4px;color:var(--gg-text);max-width:110px}
.gg-heat{display:flex;align-items:flex-end;gap:2px;height:24px;padding:3px 6px 4px;border-bottom:1px dashed var(--gg-border);flex:none;overflow:hidden}
.gg-heat-bar{flex:1;min-width:2px;max-width:9px;border-radius:2px 2px 0 0;background:var(--gg-accent);opacity:.4}
.gg-heat-bar.gg-hot{opacity:.95}
.gg-heat-meta{font-size:9.5px;color:var(--gg-text3);white-space:nowrap;padding-left:5px;line-height:1.3}
.gg-gbody{position:relative;padding:8px 6px 12px 4px;overflow:auto;flex:1;min-height:0}
.gg-gsvg{position:absolute;left:4px;top:8px;pointer-events:none;overflow:visible}
.gg-gcards{position:relative}
.gg-slot{height:52px;display:flex;align-items:center;min-width:0}
.gg-save{border:1px solid var(--gg-border);border-radius:10px;background:var(--gg-bg1);padding:4px 8px;display:flex;flex-direction:column;gap:3px;cursor:pointer;position:relative;overflow:hidden;width:100%;height:46px;justify-content:center;transition:background .12s ease,border-color .12s ease}
.gg-save:hover{background:var(--gg-bg2);border-color:var(--gg-border2)}
.gg-save.gg-wip{border-style:dashed;background:var(--gg-bg)}
.gg-save.gg-head{border-color:var(--gg-accent)}
.gg-save.gg-on{border-color:var(--gg-accent);background:var(--gg-bg2)}
.gg-save.gg-focus{animation:gg-pulse .9s ease-out 2}
.gg-save.gg-anim{animation:gg-pop .18s ease-out}
.gg-save-top{display:flex;align-items:center;gap:5px;min-width:0}
.gg-save-num{font-family:var(--gg-mono);font-size:9.5px;color:var(--gg-text3);flex:none}
.gg-save-sub{font-size:11.5px;font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--gg-text)}
.gg-save-meta{display:flex;align-items:center;gap:5px;font-size:9.5px;color:var(--gg-text3);min-width:0}
.gg-mini{display:flex;height:3px;border-radius:2px;overflow:hidden;background:var(--gg-bg2);flex:1;min-width:24px;max-width:70px;flex:none}
.gg-mini-a{background:var(--gg-add)}
.gg-mini-d{background:var(--gg-del)}
.gg-pill{font-size:9px;line-height:1.5;padding:0 5px;border-radius:8px;border:1px solid var(--gg-border);color:var(--gg-text2);white-space:nowrap;flex:none;background:transparent}
.gg-pill.gg-branch{color:var(--gg-accent);border-color:var(--gg-accent)}
.gg-pill.gg-tag{color:var(--gg-warn);border-color:var(--gg-warn)}
.gg-pill.gg-here{color:var(--gg-success);border-color:var(--gg-success);font-weight:600}
.gg-gapchip{font-size:10px;color:var(--gg-text3);padding:1px 4px;border-left:2px dashed var(--gg-border2);margin:0 0 2px 2px}
.gg-drawer{border:1px solid var(--gg-border2);border-radius:10px;background:var(--gg-bg1);padding:8px 9px;margin:8px 0 10px;flex:none}
.gg-drawer-h{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:600;color:var(--gg-text);margin-bottom:5px}
.gg-drawer-actions{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}
.gg-dact{display:flex;flex-direction:column;align-items:flex-start;line-height:1.3;text-align:left;padding:3px 7px}
.gg-dact small{font-size:8.5px;color:var(--gg-text3);font-weight:400}
.gg-drawer-files{max-height:180px;overflow:auto;margin-top:6px}
.gg-cmpbar{display:flex;gap:6px;align-items:center;padding:4px 8px;background:var(--gg-bg2);border-radius:8px;margin:6px 0;font-size:10.5px;color:var(--gg-text2);flex-wrap:wrap}
.gg-tagbox{display:flex;gap:6px;align-items:center;padding:4px 0;flex-wrap:wrap}
.gg-cats{display:flex;gap:4px;align-items:center;flex-wrap:wrap;margin:4px 0}
.gg-cat{cursor:pointer}
.gg-cat:hover{border-color:var(--gg-accent);color:var(--gg-accent)}
.gg-cat.gg-on{border-color:var(--gg-accent);color:var(--gg-accent);background:var(--gg-bg2)}
@keyframes gg-pop{0%{opacity:0;transform:translateY(-4px) scale(.985)}100%{opacity:1;transform:none}}
@keyframes gg-pulse{0%{box-shadow:0 0 0 0 rgba(35,134,224,.35)}100%{box-shadow:0 0 0 9px rgba(35,134,224,0)}}
@keyframes gg-breathe{0%,100%{opacity:.35}50%{opacity:1}}
.gg-wip-ring{animation:gg-breathe 2.6s ease-in-out infinite}
.gg-shield{animation:none}
@media (prefers-reduced-motion: reduce){
  .gg-save.gg-anim,.gg-save.gg-focus,.gg-wip-ring{animation:none}
  .gg-save{transition:none}
}
`

    // 存档分类前缀（轻量、可取消：再点一次就去掉前缀）
    const SAVE_CATS = [
      { emoji: '✨', key: 'graph.cat.feature' },
      { emoji: '🐛', key: 'graph.cat.fix' },
      { emoji: '🧪', key: 'graph.cat.exp' },
      { emoji: '🧹', key: 'graph.cat.chore' },
    ]
    const CAT_PREFIX_RE = /^(?:✨|🐛|🧪|🧹)\s*/

    // ── 版本树纯函数（无副作用，便于单测）────────────────────────────────────────
    const ROW_H = 52
    const LANE_W = 16
    const LANE_COLORS = ['#3b82f6', '#a371f7', '#f0883e', '#2da44e', '#db61a2', '#1fb6c8', '#d29922', '#8b949e']

    /** 泳道颜色：只用图形语义色，浅深背景都可读；索引天然回绕。*/
    function laneColor(index) {
      const n = LANE_COLORS.length
      const i = ((Number(index) || 0) % n + n) % n
      return LANE_COLORS[i]
    }

    /** 把提交热力值映射成 1..maxH 的柱高（0 也给 2px，看起来像一条基线）。*/
    function heatScale(heat, maxH) {
      const h = maxH || 16
      const counts = (heat || []).map(d => (d && typeof d.count === 'number' ? d.count : 0))
      const max = counts.reduce((a, b) => Math.max(a, b), 0)
      return counts.map(c => (max <= 0 ? 2 : Math.max(2, Math.round((c / max) * h))))
    }

    /** 从某颗存档沿父链能走到的全部存档（用于"仅当前分支"过滤）。*/
    function reachableCommits(commits, tipHash) {
      const byHash = new Map()
      for (const c of commits || []) byHash.set(c.hash, c)
      const seen = new Set()
      const stack = tipHash && byHash.has(tipHash) ? [tipHash] : []
      while (stack.length) {
        const h = stack.pop()
        if (seen.has(h)) continue
        seen.add(h)
        const c = byHash.get(h)
        if (!c) continue
        for (const p of c.parents || []) if (byHash.has(p)) stack.push(p)
      }
      return seen
    }

    /**
     * 折叠线性段：只保留"有意义的节点"（WIP / HEAD / 合并点 / 带 refs / 合并的父），
     * 其余连续提交收进一个小标记，交给卡片显示"已收起 N 颗"。
     */
    function collapseRuns(rows, opts) {
      const list = rows || []
      if (list.length < 3) return { rows: list.map(r => ({ ...r })), hidden: 0 }
      const force = !!(opts && opts.force)
      if (!force) return { rows: list.map(r => ({ ...r })), hidden: 0 }
      const keep = new Set()
      list.forEach((r, i) => {
        const hasRefs = !!(r.refs && r.refs.length)
        if (r.kind === 'wip' || r.isHead || r.isMerge || hasRefs) keep.add(i)
        if ((r.parents || []).length > 1) keep.add(i + 1)
        if (i === 0) keep.add(0)
      })
      if (!keep.size) { keep.add(0); keep.add(list.length - 1) }
      keep.add(list.length - 1)
      const out = []
      let pending = 0
      list.forEach((r, i) => {
        if (keep.has(i)) {
          out.push(pending > 0 ? { ...r, gap: pending } : { ...r })
          pending = 0
        } else {
          pending += 1
        }
      })
      if (pending > 0 && out.length) out[out.length - 1] = { ...out[out.length - 1], tail: pending }
      return { rows: out, hidden: list.length - out.length }
    }

    function lanePath(x1, y1, x2, y2) {
      if (x1 === x2) return 'M' + x1 + ' ' + y1 + 'L' + x2 + ' ' + y2
      const my = (y1 + y2) / 2
      return 'M' + x1 + ' ' + y1 + 'C' + x1 + ' ' + my + ' ' + x2 + ' ' + my + ' ' + x2 + ' ' + y2
    }

    /**
     * 可见行布局：过滤/折叠后重新分配 y 坐标，并只画"两端都可见"的连线。
     * 返回 { rows(带 y/cy), edges(带 path), width, height, laneCount }。
     */
    function visibleLayout(rows, opts) {
      const rowH = (opts && opts.rowHeight) || ROW_H
      const laneW = (opts && opts.laneWidth) || LANE_W
      const list = rows || []
      const placed = new Map()
      const out = []
      list.forEach((r, i) => {
        const y = i * rowH
        const node = { ...r, y, cy: y + rowH / 2 }
        placed.set(r.hash, node)
        out.push(node)
      })
      const edges = []
      for (const r of out) {
        for (const p of r.parents || []) {
          const to = placed.get(p)
          if (!to) continue
          const kind = r.kind === 'wip' ? 'wip' : ((r.parents || []).length > 1 ? 'merge' : 'normal')
          const x1 = r.lane * laneW + laneW / 2
          const x2 = to.lane * laneW + laneW / 2
          edges.push({
            from: r.hash, to: p, kind,
            x1, y1: r.cy, x2, y2: to.cy,
            colorIndex: typeof r.colorIndex === 'number' ? r.colorIndex : r.lane,
            path: lanePath(x1, r.cy, x2, to.cy),
          })
        }
      }
      const laneCount = out.reduce((m, r) => Math.max(m, (Number(r.lane) || 0) + 1), 1)
      return { rows: out, edges, laneCount, width: laneCount * laneW + 8, height: Math.max(out.length * rowH, 1) }
    }
