'use strict'
const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(file, 'utf8')

function rep(from, to) {
  if (!s.includes(from)) throw new Error('anchor missing:\n' + from.slice(0, 160))
  s = s.replace(from, to)
}

// 1. 新增 applySnapshot（放在 refreshSnapshot 之前）
rep(
  "async function refreshSnapshot(sessionId, reason = 'poll') {",
  `// 直接把接口返回的快照写进 store：切换/初始化仓库后马上生效，
  // 不用等下一轮刷新（点了就该立刻看到新仓库的文件）。
function applySnapshot(sessionId, snap, version, config) {
  if (!snap) return
  const st = storeFor(sessionId)
  st.snap = snap
  if (version != null) st.version = version
  if (config) st.config = config
  notify(st)
}

async function refreshSnapshot(sessionId, reason = 'poll') {`,
)

// 2. 顶部 chip：动作语义
rep(
  "}, (snap.root || '').split(/[\\\\/]/).filter(Boolean).pop() || fmt(t, 'dir.switch'))",
  "}, fmt(t, 'dir.changeRepo'), h('span', { className: 'gg-cwd-caret' }, '\\u25be'))",
)
rep(
  "title: (snap.root || '') + '  ·  ' + fmt(t, 'dir.switch'),",
  "title: (snap.root || '') + '  ·  ' + fmt(t, 'dir.changeRepo'),",
)

// 3. 目录面板：成功后先落快照再关面板
rep(
  "h(RepoPicker, { t, api2, compact: true, onDone: () => { setShowDir(false); refresh() } })",
  `h(RepoPicker, {
          t,
          api2,
          compact: true,
          onDone: (out) => {
            if (out && out.snapshot) applySnapshot(sessionId, out.snapshot, out.version, out.config)
            setShowDir(false)
            refresh()
          },
        })`,
)

// 4. 未初始化引导：同样先落快照
rep(
  "function NotRepoGuide({ t, api2, refresh }) {",
  "function NotRepoGuide({ t, api2, refresh, apply }) {",
)
rep(
  "h(RepoPicker, { t, api2, onDone: refresh }))",
  `h(RepoPicker, {
          t,
          api2,
          onDone: (out) => {
            if (apply && out && out.snapshot) apply(out)
            refresh()
          },
        }))`,
)

// 5. 文案
rep("'dir.switch': '切换目录',", "'dir.switch': '切换目录',\n      'dir.changeRepo': '更换代码仓',")
rep("'dir.switch': 'Switch directory',", "'dir.switch': 'Switch directory',\n      'dir.changeRepo': 'Switch repo',")

fs.writeFileSync(file, s)
console.log('ok')
