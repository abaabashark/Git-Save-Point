const fs = require('fs')
// ① 修复：\x1e 必须在格式串开头，否则 --shortstat 会被切到下一个"提交"里
{
  const p = 'lib/service.cjs'
  let s = fs.readFileSync(p, 'utf8')
  s = s.replace(
    "const LOG_GRAPH_FORMAT = '%H%x1f%h%x1f%P%x1f%an%x1f%aI%x1f%D%x1f%s%x1e'",
    "const LOG_GRAPH_FORMAT = '\\x1e%H%x1f%h%x1f%P%x1f%an%x1f%aI%x1f%D%x1f%s'",
  )
  // ② 提交上的装饰串同时以 refs 字段交给布局引擎；tags 从装饰里取
  s = s.replace(
    `      const g = GG.buildGraph({
        commits: logOut.commits,`,
    `      const commits = (logOut.commits || []).map(c => ({ ...c, refs: c.decor || [] }))
      const g = GG.buildGraph({
        commits,`,
  )
  s = s.replace(
    `      const tags = []
      for (const c of logOut.commits) {
        for (const r of c.refs || []) if (r.type === 'tag') tags.push(r.name)
      }`,
    `      const tags = []
      for (const c of logOut.commits) {
        for (const r of GG.parseRefDecor(c.decor)) if (r.type === 'tag') tags.push(r.name)
      }`,
  )
  s = s.replace(`      return {
        commits: logOut.commits,
        graph: g,`, `      return {
        commits,
        graph: g,`)
  fs.writeFileSync(p, s, 'utf8')
  console.log('service graph fixed')
}
