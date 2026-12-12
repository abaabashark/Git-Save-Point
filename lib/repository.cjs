'use strict'
// ─────────────────────────────────────────────────────────────────────────────
// Git Save Point · 仓库读取编排 (repository.cjs)
//
// 组合 git-exec（执行）+ git-model（解析）为一个对 UI 友好的只读快照：
//   read()      → 完整状态快照（是否仓库/分支/HEAD/状态条目/目录树/行统计/汇总）
//   expandDir() → 懒加载展开折叠目录（未跟踪目录 / 忽略目录 / 普通目录）
//
// 性能约定（用户批准）：read() 只做 O(1) 次 git 调用 + 未跟踪【文件】的行数
// 采样（64KB 上限）；未跟踪/忽略目录的内部内容一律推迟到 expandDir。
// ─────────────────────────────────────────────────────────────────────────────

const fs = require('fs')
const { createGitExecutor } = require('./git-exec.cjs')
const { gitDirPath } = require('./storage-names.cjs')
const {
  parseStatusZ, parseNumstatZ, parseLog, parseBranches, parseAheadBehind, buildTree,
} = require('./git-model.cjs')
const { literal } = require('./write-guard.cjs')

// 未跟踪文件行数采样上限（字节）：超出按截断内容计数，二进制跳过。
const UNTRACKED_SAMPLE_CAP = 64 * 1024
const BINARY_SNIFF = 8 * 1024

const LOG_FORMAT = '%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1f%b%x1e'
const BRANCH_FORMAT = '%(refname:short)%00%(HEAD)%00%(objectname:short)%00%(committerdate:iso8601)%00%(subject)'

/** 读取未跟踪文本文件的行数（截断采样；二进制 → {binary:true}）。 */
function countUntrackedLines(absPath) {
  return new Promise(resolve => {
    fs.open(absPath, 'r', (err, fd) => {
      if (err) { resolve(null); return }
      const buf = Buffer.alloc(UNTRACKED_SAMPLE_CAP)
      fs.read(fd, buf, 0, buf.length, 0, (err2, bytesRead) => {
        fs.close(fd, () => {})
        if (err2) { resolve(null); return }
        const sample = buf.subarray(0, bytesRead)
        const sniffLen = Math.min(bytesRead, BINARY_SNIFF)
        if (sample.subarray(0, sniffLen).includes(0)) {
          resolve({ binary: true, adds: 0 })
          return
        }
        // 统计换行数；结尾无换行符的残行按 1 行计
        let lines = 0
        for (let i = 0; i < bytesRead; i++) if (sample[i] === 0x0a) lines++
        if (bytesRead > 0 && sample[bytesRead - 1] !== 0x0a) lines++
        resolve({ adds: bytesRead >= UNTRACKED_SAMPLE_CAP ? lines + 1 : lines, sampled: bytesRead < UNTRACKED_SAMPLE_CAP })
      })
    })
  })
}

function fileExistsSafe(filePath) {
  try { return fs.existsSync(filePath) } catch { return false }
}

/**
 * 仓库是否停在某个「未完成操作」里。
 * 只看标记文件：MERGE_HEAD / REBASE_HEAD（rebase-merge|rebase-apply）/ CHERRY_PICK_HEAD。
 * 返回 mode 或 null；调用方再用 symbolic-ref 区分 attached / detached。
 */
async function inProgressMode(ex) {
  const gitDir = await gitDirPath(ex)
  if (!gitDir) return null
  if (fileExistsSafe(gitDir + '/MERGE_HEAD')) return 'merging'
  if (fileExistsSafe(gitDir + '/REBASE_HEAD') ||
      fileExistsSafe(gitDir + '/rebase-merge') ||
      fileExistsSafe(gitDir + '/rebase-apply')) return 'rebasing'
  if (fileExistsSafe(gitDir + '/CHERRY_PICK_HEAD')) return 'cherry-picking'
  return null
}

/** 工厂：spawn 可注入（测试/宿主），cwd 为默认仓库根。 */
function createRepository({ spawn, cwd, executor } = {}) {
  const ex = executor || createGitExecutor({ spawn, cwd })
  let repoRoot = null // 解析后缓存，read() 内复用

  async function resolveRoot() {
    if (!repoRoot) {
      const res = await ex.runSafe(['rev-parse', '--show-toplevel'])
      repoRoot = res.ok ? res.stdout.trim() : null
    }
    return repoRoot
  }

  /** 是否在 git 仓库内（任何一层祖先）。 */
  async function isRepo(opts = {}) {
    const res = await ex.runSafe(['rev-parse', '--is-inside-work-tree'], opts)
    return res.ok && res.stdout.trim() === 'true'
  }

  /** 快照主入口。绝不抛出（非仓库/空仓库都返回结构化结果）。 */
  async function read() {
    // 0) 仓库探测
    if (!(await isRepo())) return { repo: false, notRepo: true }
    const rootRes = await ex.runSafe(['rev-parse', '--show-toplevel'])
    repoRoot = rootRes.ok ? rootRes.stdout.trim() : null
    const root = repoRoot || ''

    // 1) 分支（空仓库 rev-parse HEAD 失败 → symbolic-ref 兜底）
    let branch = null
    let detached = false
    const abbr = await ex.runSafe(['rev-parse', '--abbrev-ref', 'HEAD'])
    if (abbr.ok) {
      const name = abbr.stdout.trim()
      if (name === 'HEAD') detached = true
      else branch = name
    }
    if (!branch && !detached) {
      const sym = await ex.runSafe(['symbolic-ref', '--short', 'HEAD'])
      if (sym.ok) branch = sym.stdout.trim()
    }

    // 2) HEAD 提交（空仓库 → null）
    const headLog = await ex.runSafe(['log', '-1', '--pretty=format:' + LOG_FORMAT])
    const head = headLog.ok ? (parseLog(headLog.stdout)[0] || null) : null
    const emptyRepo = head == null

    // 2.5) HEAD 状态：游离 / 合并中 / 变基中 / 拣选中
    // 未完成操作优先于 detached：变基时 HEAD 本来就是游离的，但真正要提示的是「变基停在半路」。
    const midway = await inProgressMode(ex)
    let headState
    if (midway) {
      headState = { mode: midway }
    } else {
      const sym = await ex.runSafe(['symbolic-ref', '-q', 'HEAD'])
      headState = { mode: sym.ok ? 'attached' : 'detached' }
    }

    // 3) 状态条目（仓库内不会失败）
    const statusRes = await ex.runSafe(['status', '--porcelain=v1', '-z', '--ignored', '--renames'])
    const statusOut = statusRes.ok ? statusRes.stdout : ''
    const { entries } = parseStatusZ(statusOut)

    // 4) 跟踪文件清单
    const lsRes = await ex.runSafe(['ls-files', '-z'])
    const tracked = lsRes.ok ? lsRes.stdout.split('\0').filter(Boolean) : []

    // 5) 行统计：暂存 + 未暂存 numstat，未跟踪文件采样计数
    const stats = { byPath: Object.create(null), adds: 0, dels: 0 }
    const collect = rows => {
      for (const r of rows) {
        if (r.binary) { stats.byPath[r.path] = { binary: true, adds: 0, dels: 0 }; continue }
        const cur = stats.byPath[r.path] || { adds: 0, dels: 0 }
        cur.adds += r.adds || 0
        cur.dels += r.dels || 0
        stats.byPath[r.path] = cur
      }
    }
    const cached = await ex.runSafe(['diff', '--cached', '-M', '--numstat', '-z'])
    if (cached.ok) collect(parseNumstatZ(cached.stdout))
    const worktree = await ex.runSafe(['diff', '-M', '--numstat', '-z'])
    if (worktree.ok) collect(parseNumstatZ(worktree.stdout))

    const untrackedFiles = entries.filter(e => e.untracked && !e.dir)
    for (const e of untrackedFiles) {
      const abs = root ? root + '/' + e.path : e.path
      const counted = await countUntrackedLines(abs) // eslint-disable-line no-await-in-loop
      if (!counted) continue // 读取失败（刚被删等）→ 跳过
      const before = stats.byPath[e.path]
      stats.byPath[e.path] = { adds: counted.adds, dels: before?.dels || 0, binary: !!(counted.binary || before?.binary) }
    }
    for (const v of Object.values(stats.byPath)) {
      stats.adds += v.adds || 0
      stats.dels += v.dels || 0
    }

    // 6) 分支列表（空仓库为空 → 合成当前分支占位）
    const refRes = await ex.runSafe(['for-each-ref', 'refs/heads', '--format=' + BRANCH_FORMAT])
    let branches = refRes.ok ? parseBranches(refRes.stdout) : []
    if (branches.length === 0 && branch && !detached) {
      branches = [{ name: branch, current: true, hash: '', date: '', subject: '' }]
    }

    // 7) ahead/behind（无 upstream → null）
    const abRes = await ex.runSafe(['rev-list', '--left-right', '--count', '@{upstream}...HEAD'])
    const aheadBehind = abRes.ok ? parseAheadBehind(abRes.stdout) : null

    // 7.5) 远程列表（绑定远程仓库的表单用它决定 add 还是 set-url）
    const remoteRes = await ex.runSafe(['remote', '-v'])
    const remotes = []
    if (remoteRes.ok) {
      for (const line of String(remoteRes.stdout || '').split('\n')) {
        const m = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line.trim())
        if (m && m[3] === 'fetch') remotes.push({ name: m[1], url: m[2] })
      }
    }

    // 8) 汇总 + 目录树
    const summary = {
      changed: entries.filter(e => !e.ignored).length,
      staged: entries.filter(e => e.staged && !e.ignored).length,
      unstaged: entries.filter(e => e.unstaged && !e.ignored).length,
      untracked: entries.filter(e => e.untracked).length,
      untrackedDirs: entries.filter(e => e.untracked && e.dir).length,
      conflicts: entries.filter(e => e.state === 'conflict').length,
      ignored: entries.filter(e => e.ignored).length,
      files: entries.filter(e => !e.dir && !e.ignored).length,
    }
    // stats 一并下发给树模型：TreeRow 直接读 node.stats 显示 +adds / -dels。
    const tree = buildTree(entries, tracked, { stats })

    return {
      repo: true,
      notRepo: false,
      root,
      branch,
      detached,
      headState,
      head,
      emptyRepo,
      branches,
      aheadBehind,
      remotes,
      entries,
      tracked,
      stats,
      summary,
      tree,
      timestamp: Date.now(),
    }
  }

  /**
   * 懒加载展开折叠目录。
   * 忽略目录 → ls-files 枚举；其余 → status -uall（未跟踪内容逐文件展开）+
   * ls-files（干净跟踪文件兜底）。返回 { files: [{path,state,…}] }。
   */
  async function expandDir(dirPath) {
    if (!(await isRepo())) return { files: [] }
    if (!repoRoot) await resolveRoot()
    const clean = dirPath.replace(/\/+$/, '')

    // 目录本身被忽略？check-ignore 精确判定，不靠输出猜
    // check-ignore 只接收路径，不支持 literal pathspec 魔法。./ 避免前导冒号被解释。
    const ig = await ex.runSafe(['check-ignore', '-q', '--', './' + clean])
    if (ig.ok) {
      // 忽略目录：ls-files --others --ignored --exclude-standard（探测实证可用）
      const igRes = await ex.runSafe(
        ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', clean], { env: literal })
      const seen = new Set()
      const files = []
      if (igRes.ok) {
        for (const p of igRes.stdout.split('\0')) {
          if (!p || seen.has(p)) continue
          seen.add(p)
          files.push({
            path: p,
            state: 'ignored',
            ignored: true,
            untracked: false,
            staged: false,
            unstaged: false,
          })
        }
      }
      files.sort((a, b) => (a.path < b.path ? -1 : 1))
      return { files }
    }

    // 普通目录：status -uall 逐文件 + ls-files 干净文件
    const stRes = await ex.runSafe(['status', '--porcelain=v1', '-z', '-uall', '--renames', '--', clean], { env: literal })
    const { entries: st } = stRes.ok ? parseStatusZ(stRes.stdout) : { entries: [] }
    const lsRes = await ex.runSafe(['ls-files', '-z', '--', clean], { env: literal })
    const tracked = lsRes.ok ? lsRes.stdout.split('\0').filter(Boolean) : []

    const byPath = new Map()
    for (const e of st) {
      if (e.ignored) continue // 展开普通目录时忽略项仍在折叠列表里
      byPath.set(e.path, {
        path: e.path,
        state: e.state,
        staged: e.staged,
        unstaged: e.unstaged,
        untracked: e.untracked,
        ignored: false,
        dir: e.dir,
        renameFrom: e.renameFrom || undefined,
      })
    }
    for (const p of tracked) {
      if (!byPath.has(p)) {
        byPath.set(p, { path: p, state: 'clean', staged: false, unstaged: false, untracked: false, ignored: false })
      }
    }
    const files = [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
    return { files }
  }

  return { read, expandDir, isRepo }
}

module.exports = { createRepository, inProgressMode }
