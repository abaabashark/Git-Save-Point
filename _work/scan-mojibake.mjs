import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'

const root = process.argv[2] ?? '.'
// 高频 GBK 误解码残留：这些字在正常简体中文里几乎不会连着出现
const MARKERS = ['锛', '銆', '鐨', '鏄', '鎴', '鍦', '鏂', '鐜', '鍚', '鍐', '鎵', '鍔', '绋', '椤', '璺', '缁', '鍋', '娣', '鏇', '鐢', '瀹', '鍗', '閫', '鍥', '鏃', '姝', '鐩', '绌', '娴', '鍘', '鏋', '鎬', '浣', '鏉', '濂', '鍙', '嬪', '鍨', '鎵ц', '銆傚', '鏂囦', '鐨勮']

const bad = []
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === '_work') continue
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) { walk(p); continue }
    if (!['.js', '.cjs', '.mjs', '.json', '.md', '.yml', '.svg'].includes(extname(name))) continue
    const text = readFileSync(p, 'utf8')
    text.split('\n').forEach((line, i) => {
      const hits = MARKERS.filter((m) => line.includes(m))
      if (hits.length > 0) bad.push(`${p}:${i + 1} [${hits.join(',')}] ${line.trim().slice(0, 100)}`)
    })
  }
}
walk(root)
console.log(bad.length === 0 ? 'OK no mojibake' : bad.slice(0, 40).join('\n'))
console.log('hits:', bad.length)
