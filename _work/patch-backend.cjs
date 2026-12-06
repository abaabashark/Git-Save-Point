const fs = require('fs')

// ── ① git-model.cjs：新增 parseLogGraph / parseShortstat ──────────────────────
{
  const p = 'lib/git-model.cjs'
  let s = fs.readFileSync(p, 'utf8')
  const anchor = '/** for-each-ref refs/heads'
  const add = `/** 解析 --shortstat 的汇总行：\` 3 files changed, 12 insertions(+), 4 deletions(-)\` */
function parseShortstat(text) {
  const m = /(\\d+) files? changed(?:, (\\d+) insertions?\\(\\+\\))?(?:, (\\d+) deletions?\\(-\\))?/.exec(String(text || ''))
  if (!m) return { files: 0, adds: 0, dels: 0 }
  return { files: Number(m[1]) || 0, adds: Number(m[2]) || 0, dels: Number(m[3]) || 0 }
}

/**
 * 版本树用的 log 解析：比 parseLog 多出 parents/%D/短统计。
 * 每个提交以 \\x1e 开头，字段用 \\x1f 分隔，提交正文之后可跟一行 --shortstat。
 */
function parseLogGraph(out) {
  const text = String(out == null ? '' : out)
  const commits = []
  for (const rec of text.split('\\x1e')) {
    if (!rec.trim()) continue
    const nl = rec.indexOf('\\n')
    const head = nl >= 0 ? rec.slice(0, nl) : rec
    const tail = nl >= 0 ? rec.slice(nl + 1) : ''
    const f = head.split('\\x1f')
    if (f.length < 7 || !f[0]) continue
    const stat = parseShortstat(tail)
    commits.push({
      hash: f[0],
      short: f[1] || f[0].slice(0, 7),
      parents: f[2] ? f[2].trim().split(' ').filter(Boolean) : [],
      author: f[3] || '',
      date: f[4] || '',
      decor: f[5] || '',
      subject: (f[6] || '').trim(),
      files: stat.files,
      adds: stat.adds,
      dels: stat.dels,
    })
  }
  return commits
}

`
  if (!s.includes(anchor)) throw new Error('git-model anchor missing')
  s = s.replace(anchor, add + anchor)
  s = s.replace('  parseLog,\n', '  parseLog,\n  parseLogGraph,\n  parseShortstat,\n')
  fs.writeFileSync(p, s, 'utf8')
  console.log('git-model ok')
}

// ── ② service.cjs：log 支持 scope + 新增 graph/compare/restore/tag ───────────
{
  const p = 'lib/service.cjs'
  let s = fs.readFileSync(p, 'utf8')
  s = s.replace(
    "const { parseLog } = require('./git-model.cjs')",
    "const { parseLog, parseLogGraph } = require('./git-model.cjs')\nconst GG = require('./git-graph.cjs')",
  )
  s = s.replace(
    "const LOG_FORMAT = '%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1f%b%x1e'",
    "const LOG_FORMAT = '%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1f%b%x1e'\n" +
    "// 版本树用：多出 %P（父提交）、%D（分支/标签装饰）\n" +
    "const LOG_GRAPH_FORMAT = '%H%x1f%h%x1f%P%x1f%an%x1f%aI%x1f%D%x1f%s%x1e'",
  )

  const oldLog = s.match(/  async function log\(limit = 30\) \{[\s\S]*?\n  \}\n/)[0]
  const newLog = `  async function log(limit = 30, scope = 'all') {
    try {
      const n = Math.max(1, Math.min(200, Math.floor(Number(limit) || 30)))
      const args = ['log', \`-n\${n}\`, '--topo-order', '--shortstat', '--pretty=format:' + LOG_GRAPH_FORMAT]
      if (scope === 'current') args.push('HEAD')
      else args.push('--all')
      const res = await executor.runSafe(args)
      if (!res.ok) {
        // 空仓库：log 报错是正常态
        const empty = await repository.isRepo()
        return { commits: [], scope, empty: !!empty, plain: empty ? null : plainOf(res) }
      }
      const commits = parseLogGraph(res.stdout)
      return { commits, scope, empty: commits.length === 0 }
    } catch (err) {
      return { commits: [], error: true, plain: plainOf(err) }
    }
  }

  /**
   * 版本时空树：提交 + 泳道布局 + 热度条，一次拿全，前端只负责画。
   */
  async function graph(limit = 60, scope = 'all') {
    try {
      const snap = await repository.read()
      if (!snap.repo) return { error: 'not-repo', plain: '当前目录不是 Git 仓库。' }
      const logOut = await log(limit, scope)
      const stash = await stashList()
      const primary = pickPrimaryBranch(snap)
      const g = GG.buildGraph({
        commits: logOut.commits,
        head: snap.head,
        wip: ((snap.summary && snap.summary.changed) || 0) > 0,
        changed: (snap.summary && snap.summary.changed) || 0,
        stashes: stash.items || [],
        primaryBranch: primary.name,
        primaryTip: primary.hash,
      })
      const tags = []
      for (const c of logOut.commits) {
        for (const r of c.refs || []) if (r.type === 'tag') tags.push(r.name)
      }
      return {
        commits: logOut.commits,
        graph: g,
        branch: snap.branch,
        head: snap.head,
        changed: (snap.summary && snap.summary.changed) || 0,
        aheadBehind: snap.aheadBehind || { ahead: 0, behind: 0 },
        heat: GG.heatBuckets(logOut.commits, 21),
        tags,
        empty: logOut.empty === true,
      }
    } catch (err) {
      return { error: 'internal', plain: plainOf(err) }
    }
  }

  /** 任意两个存档之间的差异（"穿越对比"）。 */
  async function compareCommits(fromHash, toHash) {
    try {
      const a = checkHash(fromHash)
      const b = checkHash(toHash)
      if (!a || !b) return { error: 'bad-hash', plain: '存档编号不合法。' }
      const [statRes, nameRes] = await Promise.all([
        executor.runSafe(['diff', '--numstat', a, b]),
        executor.runSafe(['diff', '--name-status', a, b]),
      ])
      if (!statRes.ok) return { error: 'git', plain: plainOf(statRes) }
      const states = parseNameStatus(nameRes.ok ? nameRes.stdout : '')
      const files = []
      let adds = 0
      let dels = 0
      for (const row of parseNumstat(statRes.stdout)) {
        files.push({
          path: row.path,
          adds: row.adds,
          dels: row.dels,
          binary: row.binary,
          state: stateOfCode(states.get(row.path) || 'M'),
        })
        adds += row.adds || 0
        dels += row.dels || 0
      }
      return { from: a, to: b, files, summary: { files: files.length, adds, dels } }
    } catch (err) {
      return { error: 'internal', plain: plainOf(err) }
    }
  }

  /** 两个存档之间单个文件的 diff。 */
  async function compareFile(fromHash, toHash, filePath) {
    try {
      const a = checkHash(fromHash)
      const b = checkHash(toHash)
      const p = String(filePath || '')
      if (!a || !b) return { error: 'bad-hash', plain: '存档编号不合法。' }
      if (!p) return { error: 'bad-path', plain: '没有指定文件。' }
      const res = await executor.runSafe(['diff', '--unified=3', a, b, '--', p])
      if (!res.ok) return { error: 'git', plain: plainOf(res) }
      const text = res.stdout
      return { from: a, to: b, path: p, mode: 'compare', empty: !text.trim(), text, hunks: parseUnified(text) }
    } catch (err) {
      return { error: 'internal', plain: plainOf(err) }
    }
  }

  /** 单文件时光机：把某个文件还原到指定存档的版本（调用方负责先拍快照）。 */
  async function restoreFile(hash, filePath) {
    try {
      const h = checkHash(hash)
      const p = String(filePath || '')
      if (!h) return { error: 'bad-hash', plain: '存档编号不合法。' }
      if (!p) return { error: 'bad-path', plain: '没有指定文件。' }
      const snap = await repository.read()
      if (!snap.repo) return { error: 'not-repo', plain: '当前目录不是 Git 仓库。' }
      const exists = await executor.runSafe(['cat-file', '-e', h + ':' + p])
      if (exists.ok) {
        const res = await executor.runSafe(['checkout', h, '--', p])
        if (!res.ok) return { error: 'git', plain: plainOf(res) }
        return { ok: true, path: p, hash: h, action: 'restored' }
      }
      // 目标存档里没有这个文件 = 那次之后才新建的：还原就是把它删掉
      const abs = path.resolve(snap.root, p)
      if (!abs.startsWith(path.resolve(snap.root) + path.sep)) {
        return { error: 'bad-path', plain: '这个路径不在仓库里。' }
      }
      try { fs.rmSync(abs, { force: true }) } catch { /* 已经不存在 */ }
      await executor.runSafe(['rm', '--cached', '--ignore-unmatch', '--', p])
      return { ok: true, path: p, hash: h, action: 'removed' }
    } catch (err) {
      return { error: 'internal', plain: plainOf(err) }
    }
  }

  /** 打里程碑。 */
  async function createTag(hash, name) {
    try {
      const h = checkHash(hash)
      const tag = String(name || '').trim()
      if (!h) return { error: 'bad-hash', plain: '存档编号不合法。' }
      const ok = await checkTagName(tag)
      if (!ok) return { error: 'bad-tag', plain: '里程碑名字不合法（不能有空格、~ ^ : ? * [ \\\\ 等字符）。' }
      const res = await executor.runSafe(['tag', tag, h])
      if (!res.ok) return { error: 'git', plain: plainOf(res) }
      return { ok: true, tag, hash: h }
    } catch (err) {
      return { error: 'internal', plain: plainOf(err) }
    }
  }

  async function deleteTag(name) {
    try {
      const tag = String(name || '').trim()
      const ok = await checkTagName(tag)
      if (!ok) return { error: 'bad-tag', plain: '里程碑名字不合法。' }
      const res = await executor.runSafe(['tag', '-d', tag])
      if (!res.ok) return { error: 'git', plain: plainOf(res) }
      return { ok: true, tag }
    } catch (err) {
      return { error: 'internal', plain: plainOf(err) }
    }
  }

  async function checkTagName(tag) {
    if (!tag) return false
    const res = await executor.runSafe(['check-ref-format', 'refs/tags/' + tag])
    return res.ok
  }

  function pickPrimaryBranch(snap) {
    const list = (snap && snap.branches) || []
    const main = list.find(b => b && (b.name === 'main' || b.name === 'master'))
    if (main) return { name: main.name, hash: main.hash || null }
    const cur = list.find(b => b && b.current) || list[0]
    return cur ? { name: cur.name, hash: cur.hash || null } : { name: null, hash: null }
  }
`
  s = s.replace(oldLog, newLog)

  s = s.replace(`  return {
    snapshot,`, `  return {
    snapshot,
    graph,
    compareCommits,
    compareFile,
    restoreFile,
    createTag,
    deleteTag,`)

  // 模块级小工具
  const helperAnchor = '/** unified diff 文本 → hunk 结构'
  const helpers = `const GIT_STATUS_STATE = {
  M: 'modified', A: 'added', D: 'deleted', T: 'changed', R: 'renamed', C: 'copied', U: 'conflict',
}
function stateOfCode(code) {
  return GIT_STATUS_STATE[String(code || 'M')[0]] || 'modified'
}
function checkHash(hash) {
  const h = String(hash == null ? '' : hash).trim()
  return /^[0-9a-f]{4,40}$/i.test(h) ? h : null
}
function parseNameStatus(text) {
  const map = new Map()
  for (const line of String(text || '').split('\\n')) {
    if (!line.trim()) continue
    const parts = line.split('\\t')
    if (parts.length < 2) continue
    map.set(parts[parts.length - 1], parts[0][0])
  }
  return map
}

`
  if (!s.includes(helperAnchor)) throw new Error('service helper anchor missing')
  s = s.replace(helperAnchor, helpers + helperAnchor)
  fs.writeFileSync(p, s, 'utf8')
  console.log('service ok')
}
