const fs = require('fs')
const p = 'lib/intent.cjs'
let s = fs.readFileSync(p, 'utf8')
const before = s

// ① pickPaths 之外再给"丢弃/还原"一组：不传路径=把快照里全部改动展开成具体文件，
//    这样才能把未跟踪文件也纳入（git restore -- . 不会删未跟踪文件）。
const oldPick = `  const pickPaths = () => (input.paths && input.paths.length ? input.paths.map(String) : ['.'])`
const newPick = `  const pickPaths = () => (input.paths && input.paths.length ? input.paths.map(String) : ['.'])
  // 丢弃/还原类的"不传路径"要展开成具体文件：git restore -- . 不会处理未跟踪文件，
  // 只给 '.' 会让用户以为"全部丢弃了"，新文件其实还在。
  const pickChanged = () => {
    if (input.paths && input.paths.length) return input.paths.map(String)
    const list = ((snap && snap.entries) || [])
      .filter(e => e && !e.ignored && e.state !== 'clean')
      .map(e => e.path)
    return [...new Set(list)]
  }`
if (!s.includes(oldPick)) throw new Error('pickPaths not found')
s = s.replace(oldPick, newPick)

// ② discard / revert 用 pickChanged，并在没有改动时给出明确结果
s = s.split(`    case 'discard': {
      const paths = pickPaths()`).join(`    case 'discard': {
      const paths = pickChanged()
      if (!paths.length) return need(action, 'need-paths', ['paths'], '当前没有可丢弃的改动')`)

s = s.replace(`      const label = paths.length === 1 ? paths[0] : paths.length + ' 个文件'
      return {
        action, ok: true, title: NL_ACTIONS.discard.label, titleGit: NL_ACTIONS.discard.gitLabel,
        steps, scripts, destructive: true, paths, input,
        confirm: \`将丢弃 \${label} 的未存档修改，无法直接找回。\`,
      }`,
`      const label = paths.length === 1 ? paths[0] : paths.length + ' 个文件'
      const extra = untracked.length ? \`（其中 \${untracked.length} 个是新建文件，会被直接删掉）\` : ''
      return {
        action, ok: true, title: NL_ACTIONS.discard.label, titleGit: NL_ACTIONS.discard.gitLabel,
        steps, scripts, destructive: true, paths, input,
        confirm: \`将丢弃 \${label} 的未存档修改\${extra}。执行前会自动拍一张快照，反悔了能从这里找回。\`,
      }`)

// ③ revert 的 pickPaths → pickChanged
s = s.replace(`    case 'revert': {
      const paths = pickPaths()`, `    case 'revert': {
      const paths = pickChanged()
      if (!paths.length) return need(action, 'need-paths', ['paths'], '当前没有可撤销的改动')`)

// ④ 强制上传：sync --force 也要拦（它内部就是 push）
s = s.replace(`    actions: ['push'],
    when: input => input && input.force,`, `    actions: ['push', 'sync'],
    when: input => input && input.force,`)

fs.writeFileSync(p, s, 'utf8')
console.log('changed', before.length, '->', s.length)
