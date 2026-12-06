'use strict'
// 客户端：子目录仓库选择器（下钻 + 选中 + 就地初始化）。
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')

function replaceOnce(anchor, next, label) {
  if (!s.includes(anchor)) throw new Error('anchor not found: ' + label)
  if (s.includes(next)) throw new Error('already applied: ' + label)
  s = s.replace(anchor, next)
}

// ── 1. 文案 ────────────────────────────────────────────────────────────────
const dictAnchor = `    // ── per-session snapshot store ───────────────────────────────────────────`
const dictBlock = `    Object.assign(DICTS.zh, {
      'dir.title': '选择要管理的仓库目录',
      'dir.hint': '仓库在下一级？点进子目录，选中它就是当前要管理的仓库。',
      'dir.hintGit': 'Pick the repository directory to manage from this panel.',
      'dir.up': '上一级',
      'dir.use': '管理这个目录',
      'dir.initHere': '在这里开启版本保护',
      'dir.loading': '正在读取目录…',
      'dir.empty': '这里没有子目录',
      'dir.repo': 'Git 仓库',
      'dir.switch': '切换目录',
      'dir.root': '工作区',
      'dir.current': '当前仓库',
      'dir.found': '这个目录下发现 {n} 个仓库',
      'dir.notRepo': '这个目录还不是仓库，可以就地开启版本保护',
      'dir.picked': '已切换到 {name}',
    })
    Object.assign(DICTS.en, {
      'dir.title': 'Choose the repository directory',
      'dir.hint': 'Repository one level down? Step into the folder and pick it.',
      'dir.hintGit': 'Pick the repository directory to manage from this panel.',
      'dir.up': 'Up',
      'dir.use': 'Manage this directory',
      'dir.initHere': 'Start version protection here',
      'dir.loading': 'Reading directory…',
      'dir.empty': 'No subdirectories here',
      'dir.repo': 'Git repo',
      'dir.switch': 'Switch directory',
      'dir.root': 'workspace',
      'dir.current': 'current',
      'dir.found': '{n} repositories found here',
      'dir.notRepo': 'This folder is not a repository yet — you can start protection here',
      'dir.picked': 'Switched to {name}',
    })

    // ── per-session snapshot store ───────────────────────────────────────────`
replaceOnce(dictAnchor, dictBlock, 'dicts')

// ── 2. RepoPicker 组件 ─────────────────────────────────────────────────────
const compAnchor = `    function NotRepoGuide({ t, api2, refresh }) {`
const comp = `    // 子目录仓库选择器：列出当前目录的子目录、标出哪些是仓库，可下钻/选中/就地初始化。
    function RepoPicker({ t, api2, onDone, compact }) {
      const [b, setB] = useState(null)
      const [busy, setBusy] = useState(false)
      const [err, setErr] = useState('')

      const load = useCallback((dir) => {
        setBusy(true)
        api2('browse', dir ? { dir } : {}).then(out => {
          setBusy(false)
          if (out && out.ok) {
            setB(out)
            setErr('')
          } else {
            setErr((out && (out.message || out.error)) || fmt(t, 'common.failed'))
          }
        })
      }, [api2, t])

      useEffect(() => { load('') }, [])

      const crumbs = (b && b.rel && b.rel.length)
        ? h('span', { className: 'gg-dir-crumb' },
          h('span', null, fmt(t, 'dir.root')),
          b.rel.map((seg, i) => h('span', { key: 'c' + i }, ' / ' + seg)))
        : h('span', { className: 'gg-dir-crumb' }, fmt(t, 'dir.root'))

      const action = async (kind) => {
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
      }

      const rows = b ? b.dirs.map(d => h('button', {
        key: d.path,
        className: 'gg-dir-row' + (d.isRepo ? ' gg-is-repo' : ''),
        onClick: () => load(d.path),
        title: d.path,
      },
      h('span', { className: 'gg-dir-icon' }),
      h('span', { className: 'gg-dir-name' }, d.name),
      d.isRepo ? h('span', { className: 'gg-pill gg-repo' }, fmt(t, 'dir.repo')) : null)) : null

      const footer = !b ? null : (b.isRepo
        ? h('button', { className: 'gg-btn gg-go', disabled: busy, onClick: () => action('select') }, fmt(t, 'dir.use'))
        : h('button', { className: 'gg-btn gg-go', disabled: busy, onClick: () => action('init') }, fmt(t, 'dir.initHere')))

      return h('div', { className: 'gg-dirpick' + (compact ? ' gg-dirpick-compact' : '') },
        h('div', { className: 'gg-dir-head' },
          h('strong', null, fmt(t, 'dir.title')),
          h('span', { style: { flex: 1 } }),
          b && b.parent
            ? h('button', { className: 'gg-btn gg-mini', onClick: () => load(b.parent) }, '↑ ' + fmt(t, 'dir.up'))
            : null),
        h('p', { className: 'gg-dir-hint' }, b && b.isRepo ? fmt(t, 'dir.current') + '：' + (b.rel.length ? b.rel.join('/') : fmt(t, 'dir.root')) : fmt(t, 'dir.hint')),
        crumbs,
        err ? h('div', { className: 'gg-err' }, err) : null,
        b && !b.isRepo ? h('div', { className: 'gg-dir-note' }, fmt(t, 'dir.notRepo')) : null,
        b && b.repos && b.repos.length ? h('div', { className: 'gg-dir-note gg-dir-found' }, fmt(t, 'dir.found', { n: b.repos.length })) : null,
        h('div', { className: 'gg-dir-list' }, busy && !b ? h('div', { className: 'gg-loading' }, fmt(t, 'dir.loading')) : (rows && rows.length ? rows : h('div', { className: 'gg-dir-note' }, fmt(t, 'dir.empty')))),
        h('div', { className: 'gg-dir-foot' }, footer))

    }

    function NotRepoGuide({ t, api2, refresh }) {`
replaceOnce(compAnchor, comp, 'repopicker')

// ── 3. NotRepoGuide 换成带选择器的引导 ────────────────────────────────────
const oldGuide = `    function NotRepoGuide({ t, api2, refresh }) {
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
    }`
const newGuide = `    function NotRepoGuide({ t, api2, refresh }) {
      return h('div', { className: 'gg-empty gg-init' },
        h('h4', null, fmt(t, 'common.notRepoTitle')),
        h('p', null, fmt(t, 'common.notRepoBody')),
        h(RepoPicker, { t, api2, onDone: refresh }))
    }`
replaceOnce(oldGuide, newGuide, 'notrepoguide')

fs.writeFileSync(file, s)
console.log('client patched (picker + guide)')
