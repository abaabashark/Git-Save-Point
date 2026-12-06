const fs = require('fs')
const p = 'lib/git-model.cjs'
let s = fs.readFileSync(p, 'utf8')

s = s.replace(`    ignored: false,
    dir: type === 'dir',
  }`, `    ignored: false,
    dir: type === 'dir',
    stats: { adds: 0, dels: 0 },
  }`)

s = s.replace(` * @param opts.lazyDirs  额外的懒加载目录名（默认表之外）
 */
function buildTree(entries, tracked, opts = {}) {
  const lazy = new Set([...DEFAULT_LAZY_DIRS, ...(opts.lazyDirs || [])])`,
` * @param opts.lazyDirs  额外的懒加载目录名（默认表之外）
 * @param opts.stats     repository.read().stats（含 byPath），用于把每个文件的
 *                       +adds / -dels 挂到节点上（目录节点为子树求和）
 */
function buildTree(entries, tracked, opts = {}) {
  const lazy = new Set([...DEFAULT_LAZY_DIRS, ...(opts.lazyDirs || [])])
  const byPath = (opts.stats && opts.stats.byPath) || {}`)

s = s.replace(`    if (e.renameFrom) file.renameFrom = e.renameFrom
    if (!e.ignored) bubble(segs.slice(0, -1).join('/'), e)`,
`    if (e.renameFrom) file.renameFrom = e.renameFrom
    const st = byPath[e.path]
    if (st) file.stats = { adds: st.adds || 0, dels: st.dels || 0 }
    if (!e.ignored) bubble(segs.slice(0, -1).join('/'), e)`)

s = s.replace(`  // 3) 排序（目录在前、文件在后，同级按名称）+ 根汇总。
  sortChildren(root)`,
`  // 3) 排序（目录在前、文件在后，同级按名称）+ 目录 stats 求和 + 根汇总。
  sortChildren(root)
  accumulateStats(root, byPath)`)

s = s.replace(`function countFiles(node) {`,
`/** 目录节点 stats = 子树里所有文件 stats 之和；懒加载目录按路径前缀求和。*/
function accumulateStats(node, byPath) {
  if (!node || node.type === 'file') return node && node.stats ? node.stats : { adds: 0, dels: 0 }
  const sum = { adds: 0, dels: 0 }
  if (node.collapsed) {
    const prefix = node.path ? node.path + '/' : ''
    for (const p of Object.keys(byPath || {})) {
      if (p.startsWith(prefix)) {
        sum.adds += byPath[p].adds || 0
        sum.dels += byPath[p].dels || 0
      }
    }
  } else {
    for (const c of node.children || []) {
      const s2 = accumulateStats(c, byPath)
      sum.adds += s2.adds
      sum.dels += s2.dels
    }
  }
  node.stats = sum
  return sum
}

function countFiles(node) {`)

s = s.replace(`  buildTree,
  DEFAULT_LAZY_DIRS,`, `  buildTree,
  accumulateStats,
  DEFAULT_LAZY_DIRS,`)

fs.writeFileSync(p, s, 'utf8')
console.log('git-model patched')
