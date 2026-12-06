const fs = require('fs')
const p = 'client.js'
let s = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
const need = (a, m) => { if (!s.includes(a)) throw new Error('ANCHOR MISS: ' + (m || a.slice(0, 70))) }
const r = (a, b, m) => { need(a, m); s = s.replace(a, b) }

// ① 字典：窄宽下的短标题
r(`        'banner.view': '查看变更',`,
  `        'banner.view': '查看变更',
        'banner.pendingShort': '{n} 个文件待存',`, 'zh banner short')
r(`        'banner.view': 'Review changes',`,
  `        'banner.view': 'View changes',
        'banner.pendingShort': '{n} files to save',`, 'en banner short')

// ② 提示条样式：单行定高、不换行、文字省略；空间不够时自动降级
r(`.gg-banner{display:flex;align-items:center;gap:8px;margin:6px 0 2px;padding:6px 10px;border:1px solid var(--gg-success);border-radius:8px;background:var(--gg-bg1);cursor:pointer;color:var(--dsw-alias-label-primary,#1f2328)}
.gg-banner:hover{background:var(--gg-bg2)}
.gg-banner-main{flex:1;min-width:0}
.gg-banner-title{font-size:12px;color:var(--dsw-alias-label-primary,#1f2328)}
.gg-banner-sub{font-size:11px;color:var(--dsw-alias-label-secondary,#59636e)}
.gg-banner-btn{flex:none;font-size:11px;color:var(--dsw-alias-state-success-primary,#1a7f37);border:1px solid var(--dsw-alias-state-success-primary,#1a7f37);border-radius:6px;padding:2px 8px}`,
`.gg-banner{display:flex;align-items:center;flex-wrap:nowrap;gap:6px;height:30px;min-height:30px;max-height:30px;box-sizing:border-box;margin:4px 0 2px;padding:0 8px;border:1px solid var(--gg-success);border-radius:8px;background:var(--gg-bg1);cursor:pointer;color:var(--gg-text);overflow:hidden}
.gg-banner:hover{background:var(--gg-bg2)}
.gg-banner-title{flex:1 1 auto;min-width:0;font-size:12px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gg-banner-acts{display:flex;align-items:center;gap:4px;flex:0 0 auto}
.gg-banner-btn{flex:0 0 auto;white-space:nowrap;font-size:11px;line-height:1.5;color:var(--gg-success);border:1px solid var(--gg-success);border-radius:6px;padding:0 7px;background:transparent;cursor:pointer;font-family:inherit}
.gg-banner-btn:hover{background:var(--gg-bg2)}
.gg-banner-btn.gg-primary{color:var(--dsw-alias-bg-base,#fff);background:var(--gg-success);border-color:var(--gg-success)}`, 'banner css')

// ③ 纯函数：按可用宽度决定层级（窄到一定程度只留一个图标按钮）
r(`    // ── leaf components`,
`    /**
     * composer 提示条的响应式档位：右侧栏拉宽 → 输入区变窄 → 提示条不能变成竖排。
     * 宽 ≥340 显示盾牌+完整文案；≥220 去掉盾牌并缩短文案；更窄只保留图标按钮。
     */
    function bannerLayout(width) {
      const w = Number(width) || 0
      if (w <= 0) return { tier: 'full', shield: true, short: false, quickLabel: true }
      if (w >= 340) return { tier: 'full', shield: true, short: false, quickLabel: true }
      if (w >= 220) return { tier: 'compact', shield: false, short: true, quickLabel: true }
      return { tier: 'tiny', shield: false, short: true, quickLabel: false }
    }

    // ── leaf components`, 'bannerLayout')

// ④ 提示条组件：单行 + ResizeObserver 自适应
const oldBanner = `      const st = useGGStore(sessionId)
      const snap = st.snap
      if (!snap || !snap.repo) return null
      const changed = (snap.summary && snap.summary.changed) || 0
      if (changed === 0) return null
      const api2 = makeApi(sessionId)
      const quick = async (e) => {
        if (e && e.stopPropagation) e.stopPropagation()
        const out = await api2('execute', { actionKey: 'save', input: {}, confirmed: true })
        refreshSnapshot(sessionId, 'banner-quicksave')
      }
      const open = () => {
        const ctx = ctxRef.current
        try { ctx && ctx.sidebarRight && ctx.sidebarRight.openTab(TAB_KIND) } catch { /* host version drift */ }
      }
      return h('div', { className: 'gg-banner', onClick: open, role: 'button', tabIndex: 0 },
        h(GGStyles),
        h(Shield, { snap, t }),
        h('span', { className: 'gg-banner-main' },
          h('div', { className: 'gg-banner-title' }, fmt(t, 'banner.pending', { n: changed })),
          h('div', { className: 'gg-banner-sub' }, fmt(t, 'banner.view'))),
        h('button', {
          className: 'gg-banner-btn', type: 'button',
          onClick: quick, title: fmt(t, 'graph.quickSave.git'),
        }, fmt(t, 'graph.quickSave')),
        h('span', { className: 'gg-banner-btn' }, fmt(t, 'banner.view')))`
const newBanner = `      const st = useGGStore(sessionId)
      const [width, setWidth] = useState(0)
      const boxRef = useRef(null)
      useEffect(() => {
        const el = boxRef.current
        if (!el || typeof ResizeObserver === 'undefined') return undefined
        const ro = new ResizeObserver(list => {
          const w = list && list[0] && list[0].contentRect ? list[0].contentRect.width : 0
          if (w > 0) setWidth(w)
        })
        ro.observe(el)
        return () => ro.disconnect()
      }, [])
      const snap = st.snap
      if (!snap || !snap.repo) return null
      const changed = (snap.summary && snap.summary.changed) || 0
      if (changed === 0) return null
      const api2 = makeApi(sessionId)
      const quick = async (e) => {
        if (e && e.stopPropagation) e.stopPropagation()
        await api2('execute', { actionKey: 'save', input: {}, confirmed: true })
        refreshSnapshot(sessionId, 'banner-quicksave')
      }
      const open = (e) => {
        if (e && e.stopPropagation) e.stopPropagation()
        const ctx = ctxRef.current
        try { ctx && ctx.sidebarRight && ctx.sidebarRight.openTab(TAB_KIND) } catch { /* host version drift */ }
      }
      const L = bannerLayout(width)
      const full = fmt(t, 'banner.pending', { n: changed })
      return h('div', {
        className: 'gg-banner', 'data-tier': L.tier, ref: boxRef, onClick: open, role: 'button', tabIndex: 0,
        title: full,
      },
        h(GGStyles),
        L.shield ? h(Shield, { snap, t }) : null,
        h('span', { className: 'gg-banner-title' }, L.short ? fmt(t, 'banner.pendingShort', { n: changed }) : full),
        h('span', { className: 'gg-banner-acts' },
          h('button', {
            className: 'gg-banner-btn', type: 'button',
            onClick: quick, title: fmt(t, 'graph.quickSave.git'),
          }, L.quickLabel ? fmt(t, 'graph.quickSave') : '💾'),
          h('button', {
            className: 'gg-banner-btn gg-primary', type: 'button',
            onClick: open,
          }, fmt(t, 'banner.view'))))`
r(oldBanner, newBanner, 'banner component')

// ⑤ 测试钩子
r(`        Shield, SaveCard, HeatStrip, CommitGraph, SaveDrawer, ComparePanel,`,
  `        Shield, SaveCard, HeatStrip, CommitGraph, SaveDrawer, ComparePanel, bannerLayout,`, '__test')

fs.writeFileSync(p, s, 'utf8')
console.log('patched', s.split('\n').length, 'lines')
