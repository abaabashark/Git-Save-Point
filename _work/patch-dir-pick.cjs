'use strict'
// 目录选择器交互修正：点仓库行 = 立即切换；点普通行 = 选中（底部按钮在该目录开启）；
// 行尾「进入 ›」才下钻。解决"点了但不切换"的体验问题。
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')

function rep(from, to) {
  if (!s.includes(from)) throw new Error('anchor missing:\n' + from.slice(0, 120))
  s = s.replace(from, to)
}

// 1) 增加 sel 状态
rep(
  `      const [b, setB] = useState(null)
      const [busy, setBusy] = useState(false)
      const [err, setErr] = useState('')`,
  `      const [b, setB] = useState(null)
      const [busy, setBusy] = useState(false)
      const [err, setErr] = useState('')
      // 被点中的目录（普通目录需要再点底部按钮；仓库目录点了就直接切换）
      const [sel, setSel] = useState(null)`,
)

// 2) action 支持指定目录
rep(
  `      const action = async (kind) => {
        if (!b) return
        setBusy(true)
        const out = kind === 'init'
          ? await api2('initRepo', { dir: b.dir })
          : await api2('selectRepo', { dir: b.dir })
        setBusy(false)
        if (out && out.ok) {
          if (onDone) onDone(out)
        } else {
          setErr((out && (out.message || out.error)) || fmt(t, 'common.failed'))
        }
      }`,
  `      const action = async (kind, dir) => {
        const target = dir || (sel && sel.dir) || (b && b.dir)
        if (!target) return
        setBusy(true)
        setErr('')
        const out = kind === 'init'
          ? await api2('initRepo', { dir: target })
          : await api2('selectRepo', { dir: target })
        setBusy(false)
        if (out && out.ok) {
          if (onDone) onDone(out)
        } else {
          setErr((out && (out.message || out.error)) || fmt(t, 'common.failed'))
        }
      }`,
)

// 3) 行：仓库行单击即切换；普通行单击选中；行尾按钮下钻
rep(
  `      const rows = b ? b.dirs.map(d => h('button', {
        key: d.path,
        className: 'gg-dir-row' + (d.isRepo ? ' gg-is-repo' : ''),
        onClick: () => load(d.path),
        title: d.path,
      },
      h('span', { className: 'gg-dir-icon' }),
      h('span', { className: 'gg-dir-name' }, d.name),
      d.isRepo ? h('span', { className: 'gg-pill gg-repo' }, fmt(t, 'dir.repo')) : null)) : null`,
  `      const rows = b ? b.dirs.map(d => {
        const picked = !!(sel && sel.dir === d.path)
        return h('div', {
          key: d.path,
          className: 'gg-dir-row' + (d.isRepo ? ' gg-is-repo' : '') + (picked ? ' gg-sel' : ''),
          title: d.path,
        },
        h('button', {
          className: 'gg-dir-main',
          type: 'button',
          disabled: busy,
          // 已经是仓库 → 立刻切过去；普通目录 → 选中它，底部按钮在该目录开启版本保护
          onClick: () => {
            setSel({ dir: d.path, isRepo: d.isRepo })
            if (d.isRepo) action('select', d.path)
          },
        },
        h('span', { className: 'gg-dir-icon' }),
        h('span', { className: 'gg-dir-name' }, d.name),
        d.isRepo ? h('span', { className: 'gg-pill gg-repo' }, fmt(t, 'dir.repo')) : null),
        h('button', {
          className: 'gg-dir-enter',
          type: 'button',
          title: fmt(t, 'dir.enter'),
          disabled: busy,
          onClick: () => { setSel(null); load(d.path) },
        }, fmt(t, 'dir.enter')))
      }) : null`,
)

// 4) 底部按钮跟着"选中的目录"走
rep(
  `      const footer = !b ? null : (b.isRepo
        ? h('button', { className: 'gg-btn gg-go', disabled: busy, onClick: () => action('select') }, fmt(t, 'dir.use'))
        : h('button', { className: 'gg-btn gg-go', disabled: busy, onClick: () => action('init') }, fmt(t, 'dir.initHere')))`,
  `      const target = sel || (b ? { dir: b.dir, isRepo: b.isRepo } : null)
      const footer = !b ? null : h('div', { className: 'gg-dir-actions' },
        sel ? h('button', {
          className: 'gg-btn gg-ghost gg-small',
          disabled: busy,
          onClick: () => setSel(null),
        }, fmt(t, 'dir.clearSel')) : null,
        h('button', {
          className: 'gg-btn gg-go',
          disabled: busy || !target,
          onClick: () => action(target && target.isRepo ? 'select' : 'init', target && target.dir),
        }, target && target.isRepo ? fmt(t, 'dir.use') : fmt(t, 'dir.initHere')))`,
)

fs.writeFileSync(file, s)
console.log('RepoPicker interaction updated')
