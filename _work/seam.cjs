const fs = require('fs')
let s = fs.readFileSync('client.js', 'utf8')
const need = (a) => { if (!s.includes(a)) throw new Error('miss: ' + a.slice(0, 60)) }
const r = (a, b) => { need(a); s = s.replace(a, b) }

r(`    function CommitGraph({ api2, t, gitMode, snap, onStart, onQuickSave, onMutated, onGoFiles, refreshKey }) {
      const [data, setData] = useState(null)`,
`    function CommitGraph({ api2, t, gitMode, snap, onStart, onQuickSave, onMutated, onGoFiles, refreshKey, __initialData }) {
      // __initialData 仅供 node:test 直接渲染主视图（真实运行时永远为 null，由 useEffect 拉取）
      const [data, setData] = useState(__initialData || null)`)

r(`        Shield, SaveCard, HeatStrip,`,
`        Shield, SaveCard, HeatStrip, CommitGraph, SaveDrawer, ComparePanel,`)
fs.writeFileSync('client.js', s, 'utf8')
console.log('ok')
