'use strict'
// ─────────────────────────────────────────────────────────────────────────────
// Git Save Point · host RPC 面 (service.cjs)
//
// client.js 只与本文件的返回值打交道：快照、懒展开、单文件 diff、历史。
// 组合 repository（读）+ executor（diff/log 原始输出）+ hub（变更信号），
// 不 import Cordis —— 宿主接线在 index.js。
//
// 契约：所有方法永不抛出，失败一律返回 { error, plain }（白话）。
// ─────────────────────────────────────────────────────────────────────────────

const fs = require('fs')
const path = require('path')
const { parseLog, parseLogGraph, parseStatusZ, parseNumstatZ, parseNameStatusZ } = require('./git-model.cjs')
const { historyRefs } = require('./storage-names.cjs')
const gitGraph = require('./git-graph.cjs')
const guard = require('./write-guard.cjs')
const { makeRecovery } = require('./intent.cjs')

// 未跟踪文件 diff 内容上限：超出截断并标记（防大文件拖垮 UI）
const CONTENT_CAP = 64 * 1024
const LOG_FORMAT = '%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1f%b%x1e'
// 版本树用：多出 %P（父提交）、%D（分支/标签装饰）
const LOG_GRAPH_FORMAT = '\x1e%H%x1f%h%x1f%P%x1f%an%x1f%aI%x1f%D%x1f%s'

/**
 * 工厂。依赖全部注入（裸 Node 可测）：
 * @param executor  git-exec 实例（runSafe/run）
 * @param repository repository 实例（read/expandDir）
 * @param hub        watcher 实例（可选：有则自动把刷新信号转为快照推送）
 */
function createGitSavePointService({ executor, repository, hub } = {}) {
  let version = 0
  const listeners = new Set()

  /** 广播一次新快照给订阅者（host→client 推送通道由 index.js 接管）。 */
  async function pushSnapshot(reason) {
    const snap = await snapshot()
    version += 1
    const payload = { reason: reason || 'refresh', version, snapshot: snap }
    for (const cb of listeners) {
      try { cb(payload) } catch { /* 订阅者异常不阻断广播 */ }
    }
    return payload
  }

  /**
   * 完整快照。hub 存在时顺带把版本号递增（读即"最新"）。
   */
  async function snapshot() {
    try {
      const snap = await repository.read()
      return snap
    } catch (err) {
      return { repo: false, error: true, plain: plainOf(err) }
    }
  }

  /**
   * 单文件 diff。mode: 'worktree'（默认，工作区 vs 暂存）| 'staged'（暂存 vs HEAD）。
   * 未跟踪文件 → 直接读内容（截断采样）作为"新文件" diff。
   */
  async function fileDiff(path, mode = 'worktree') {
    try {
      if (!guard.validPath(path)) return { error: 'bad-path', plain: '无法安全识别文件路径。' }
      const snap = await repository.read()
      if (!snap.repo) return { error: 'not-repo', plain: '当前目录不是 Git 仓库。' }
      const entry = (snap.entries || []).find(e => e.path === path)
      // 目录节点：让 UI 先展开再取单文件
      if (entry && entry.dir) {
        return { error: 'dir', plain: '这是一个目录，请先展开后再查看具体文件。' }
      }
      if (entry && entry.ignored) {
        return { error: 'ignored', plain: '该文件被 .gitignore 忽略，没有需要审查的改动。' }
      }

      // 暂存页始终比较 HEAD 和索引。git rm 后索引中已无此项，磁盘上
      // 甚至可能有同名的新文件，只有工作区页才需要读它。
      const staged = mode === 'staged'
      if (!staged && !(snap.tracked || []).includes(path)) {
        if (entry?.x === 'D' && !guard.checkFile(snap.root, path)) {
          return { path, mode, text: '', empty: true, hunks: [] }
        }
        const ig = await executor.runSafe(['check-ignore', '-q', '--', './' + path])
        if (ig.ok) {
          return { error: 'ignored', plain: '该文件被 .gitignore 忽略，没有需要审查的改动。' }
        }
        return readNewFile(snap.root, path)
      }

      const renameFrom = (staged ? entry?.x : entry?.y) === 'R' && entry.renameFrom
      const args = ['diff', '--no-color', '--no-ext-diff', '-M', '--unified=3']
      if (staged) args.push('--cached')
      args.push('--', ...(renameFrom ? [renameFrom, path] : [path]))
      const res = await executor.runSafe(args, { env: guard.literal })
      if (!res.ok) return { error: 'git', plain: plainOf(res) }
      const text = res.stdout || ''
      const diff = { path, mode, text, empty: false, hunks: [] }
      if (renameFrom) diff.renameFrom = renameFrom
      if (/^(?:Binary files(?: .+)? differ|GIT binary patch)$/m.test(text)) {
        return { ...diff, binary: true }
      }
      const { hunks, invalid } = parsePatch(text)
      if (invalid) return { ...diff, error: 'parse', plain: '无法完整解析 Git 差异，请检查原始输出。' }
      return { ...diff, empty: !renameFrom && hunks.length === 0, hunks }
    } catch (err) {
      return { error: 'internal', plain: plainOf(err) }
    }
  }

  /** 未跟踪文件内容读取（二进制探测 + 截断标记）。 */
  function readNewFile(root, path) {
    return new Promise(resolve => {
      const abs = root ? root + '/' + path : path
      fs.open(abs, 'r', (err, fd) => {
        if (err) {
          resolve({ error: 'gone', plain: '文件刚刚被移动或删除了，刷新一下即可。' })
          return
        }
        const buf = Buffer.alloc(CONTENT_CAP + 1)
        fs.read(fd, buf, 0, buf.length, 0, (err2, n) => {
          fs.close(fd, () => {})
          if (err2) { resolve({ error: 'read', plain: '文件暂时无法读取。' }); return }
          const sample = buf.subarray(0, n)
          if (sample.subarray(0, Math.min(n, 8192)).includes(0)) {
            resolve({ path, mode: 'new', binary: true, empty: false })
            return
          }
          resolve({
            path,
            mode: 'new',
            binary: false,
            empty: n === 0,
            text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(
              sample.subarray(0, CONTENT_CAP), { stream: n > CONTENT_CAP }),
            truncated: n > CONTENT_CAP,
          })
        })
      })
    })
  }

  /**
   * 提交历史（时间轴）。limit 默认 30。附带每条提交改动的文件数与增删行。
   */
  async function log(limit = 30, scope = 'all') {
    try {
      const n = Math.max(1, Math.min(200, Math.floor(Number(limit) || 30)))
      const args = ['log', `-n${n}`, '--topo-order', '--shortstat', '--pretty=format:' + LOG_GRAPH_FORMAT]
      if (scope === 'current') args.push('HEAD')
      // refs/git-save-point/* 是插件自己的恢复点，refs/stash 由草稿箱单独展示：
      // 它们混进 --all 都会变成幽灵世界线。
      else args.push(...historyRefs)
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
   * 代码内容考古：git log -S <keyword>，找出真正改变关键词出现次数的存档。
   * 只返回提交元数据 + hash 列表，补丁正文不往 UI 传（避免大块文本）。
   */
  async function searchLog(keyword, limit = 80, scope = 'all') {
    try {
      const kw = String(keyword == null ? '' : keyword).trim()
      const n = Math.max(1, Math.min(200, Math.floor(Number(limit) || 80)))
      const normalizedScope = scope === 'current' ? 'current' : 'all'
      if (!kw) return { ok: true, keyword: '', scope: normalizedScope, commits: [], hashes: [], empty: true }
      const args = ['log', `-n${n}`, '--topo-order', '-S' + kw, '--pretty=format:' + LOG_GRAPH_FORMAT]
      if (normalizedScope === 'current') args.push('HEAD')
      else args.push(...historyRefs)
      const res = await executor.runSafe(args)
      if (!res.ok) {
        const isRepo = await repository.isRepo()
        return {
          ok: true,
          keyword: kw,
          scope: normalizedScope,
          commits: [],
          hashes: [],
          empty: true,
          plain: isRepo ? plainOf(res) : '当前目录不是 Git 仓库。',
        }
      }
      const commits = parseLogGraph(res.stdout)
      return {
        ok: true,
        keyword: kw,
        scope: normalizedScope,
        commits,
        hashes: commits.map(c => c.hash),
        empty: commits.length === 0,
      }
    } catch (err) {
      return { ok: false, keyword: String(keyword == null ? '' : keyword), commits: [], hashes: [], empty: true, plain: plainOf(err) }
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
      // 分支列表里只有短 hash，布局引擎要用全 hash 才能把主线钉在 0 号轨道
      if (primary.name) {
        const tip = await executor.runSafe(['rev-parse', '--verify', primary.name])
        if (tip.ok) primary.hash = tip.stdout.trim()
      }
      const commits = (logOut.commits || []).map(c => ({ ...c, refs: gitGraph.parseRefDecor(c.decor) }))
      const headHash = snap.head ? (typeof snap.head === 'string' ? snap.head : snap.head.hash) : null
      const g = gitGraph.buildGraph({
        commits,
        head: headHash,
        wip: ((snap.summary && snap.summary.changed) || 0) > 0,
        changed: (snap.summary && snap.summary.changed) || 0,
        stashes: stash.items || [],
        primaryBranch: primary.name,
        primaryTip: primary.hash,
      })
      const tags = []
      for (const c of logOut.commits) {
        for (const r of gitGraph.parseRefDecor(c.decor)) if (r.type === 'tag') tags.push(r.name)
      }
      return {
        commits,
        graph: g,
        branch: snap.branch,
        head: snap.head,
        changed: (snap.summary && snap.summary.changed) || 0,
        aheadBehind: snap.aheadBehind || { ahead: 0, behind: 0 },
        heat: gitGraph.heatBuckets(logOut.commits, 21),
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
        executor.runSafe(['diff', '-M', '--numstat', '-z', a, b, '--']),
        executor.runSafe(['diff', '-M', '--name-status', '-z', a, b, '--']),
      ])
      if (!statRes.ok) return { error: 'git', plain: plainOf(statRes) }
      if (!nameRes.ok) return { error: 'git', plain: plainOf(nameRes) }
      const states = parseNameStatusZ(nameRes.stdout)
      const files = []
      let adds = 0
      let dels = 0
      for (const row of parseNumstatZ(statRes.stdout)) {
        files.push({ ...row, state: stateOfCode(states.get(row.path)?.code) })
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
      if (!guard.validPath(p)) return { error: 'bad-path', plain: '无法安全识别文件路径。' }
      // 根提交没有父提交时 from===to，对比 Git 空树对象即可看到新增内容。
      const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
      const left = a === b ? EMPTY_TREE : a
      // Git 先按 pathspec 过滤，再识别重命名。先从完整范围取配对，
      // 只传新路径会把一次纯改名错误显示成整份文件新增。
      const names = await executor.runSafe(['diff', '-M', '--name-status', '-z', '--diff-filter=R', left, b, '--'])
      if (!names.ok) return { error: 'git', plain: plainOf(names) }
      const renameFrom = parseNameStatusZ(names.stdout).get(p)?.renameFrom
      const paths = renameFrom ? [renameFrom, p] : [p]
      const res = await executor.runSafe(['diff', '-M', '--unified=3', left, b, '--', ...paths], { env: guard.literal })
      if (!res.ok) return { error: 'git', plain: plainOf(res) }
      const text = res.stdout
      return { from: a, to: b, path: p, renameFrom, mode: 'compare', empty: !text.trim(), text, hunks: parseUnified(text) }
    } catch (err) {
      return { error: 'internal', plain: plainOf(err) }
    }
  }

  /** 只有查询成功并证实目标树没有这个文件，才允许进入删除分支。 */
  async function restoreFile(hash, p) {
    const h = checkHash(hash)
    if (!h) return { error: 'bad-hash', plain: '存档编号不合法。' }
    if (!guard.validPath(p)) return { error: 'bad-path', plain: '无法安全识别文件路径。' }
    try {
      return await guard.withLockedIndex(executor, env => restoreLocked(h, p, env))
    } catch (err) {
      return { error: err.code === 'missing-commit' ? err.code : 'git', plain: err.message }
    }
  }

  async function restoreLocked(h, p, env) {
    const target = await guard.resolveCommit(executor, h)
    const names = await guard.treePaths(executor, target)
    const files = await guard.inventory(executor)
    const exists = files.inspect(p)
    const restore = names.has(p)
    if (!restore && (!files.tracked.has(p) && !exists || [...names].some(name => name.startsWith(p + '/')))) {
      return { error: 'bad-path', plain: '找不到对应文件，已取消还原。' }
    }
    const protect = await makeRecovery(executor, { label: '还原文件前：' + p, source: 'auto' })
    if (!protect.ok) return { error: 'recovery-failed', plain: '还原前保护失败：' + protect.reason }
    const opts = { env }
    if (restore) {
      await guard.git(executor, ['checkout', target, '--', p], opts)
    } else if (files.tracked.has(p)) {
      await guard.git(executor, ['rm', '-f', '--', p], opts)
    } else {
      fs.unlinkSync(path.join(files.root, p))
    }
    return { ok: true, path: p, hash: h, action: restore ? 'restored' : 'removed', recoveryId: protect.recovery?.id || null }
  }

  /** 打里程碑。 */
  async function createTag(hash, name) {
    try {
      const h = checkHash(hash)
      const tag = String(name || '').trim()
      if (!h) return { error: 'bad-hash', plain: '存档编号不合法。' }
      const ok = await checkTagName(tag)
      if (!ok) return { error: 'bad-tag', plain: '里程碑名字不合法（不能有空格、~ ^ : ? * [ \\ 等字符）。' }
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

  /**
   * 提交详情：点击历史节点时的完整改动（文件清单 + 增删行 + 完整 unified diff）。
   */
  async function commitDetail(hash) {
    try {
      if (!/^[0-9a-f]{6,40}$/i.test(String(hash || ''))) {
        return { error: 'bad-hash', plain: '提交编号不合法。' }
      }
      const statRes = await executor.runSafe(
        ['show', '-M', '--numstat', '-z', '--format=', String(hash), '--'])
      if (!statRes.ok) return { error: 'git', plain: plainOf(statRes) }
      const diffRes = await executor.runSafe(
        ['show', '-M', '--unified=3', '--format=', String(hash), '--'])
      return {
        hash: String(hash),
        files: parseNumstatZ(statRes.stdout),
        text: diffRes.ok ? diffRes.stdout : '',
        hunks: diffRes.ok ? parseUnified(diffRes.stdout) : [],
      }
    } catch (err) {
      return { error: 'internal', plain: plainOf(err) }
    }
  }

  /** hub 订阅（可选注入）。返回退订函数。 */
  function onSnapshot(cb) {
    listeners.add(cb)
    return () => listeners.delete(cb)
  }

  // ── 草稿箱（stash）闭环 ────────────────────────────────────────────────────
  const STASH_FORMAT = '%gd%x1f%gs%x1f%aI%x1e'

  /** 草稿箱列表：每条草稿的条目名、说明、时间与文件数/增删行。 */
  async function stashList() {
    try {
      const res = await executor.runSafe(['stash', 'list', '-n', '30', '--format=' + STASH_FORMAT])
      if (!res.ok) return { items: [], plain: plainOf(res) }
      const items = []
      for (const chunk of String(res.stdout || '').split('\x1e')) {
        const rec = chunk.trim()
        if (!rec) continue
        const [ref, subject, date] = rec.split('\x1f')
        if (!ref) continue
        const rows = await stashFiles(ref)
        const adds = rows.reduce((n, row) => n + (row.adds || 0), 0)
        const dels = rows.reduce((n, row) => n + (row.dels || 0), 0)
        items.push({ ref, subject: subject || '', date: date || '', files: rows.length, adds, dels })
      }
      return { items, count: items.length }
    } catch (err) {
      return { items: [], error: true, plain: plainOf(err) }
    }
  }

  async function stashFiles(ref) {
    const ns = await executor.runSafe(['stash', 'show', '-u', '-M', '--numstat', '-z', '--format=', ref])
    return ns.ok ? parseNumstatZ(ns.stdout) : []
  }

  /** 单条草稿的改动内容（文件清单 + unified diff），供预览。 */
  async function stashDetail(ref) {
    try {
      const r = String(ref || 'stash@{0}')
      if (!/^stash@\{\d+\}$/.test(r)) return { error: 'bad-ref', plain: '草稿编号不合法。' }
      const files = await stashFiles(r)
      const p = await executor.runSafe(['stash', 'show', '-u', '-p', '--format=', r])
      const text = p.ok ? String(p.stdout || '') : ''
      return { ref: r, files, text, hunks: p.ok ? parseUnified(text) : [] }
    } catch (err) {
      return { error: 'internal', plain: plainOf(err) }
    }
  }

  /** 仓库身份与远程：给新手报错卡的内嵌配置表单用（一次调用拿全）。*/
  async function repoConfig() {
    try {
      const nameR = await executor.runSafe(['config', '--get', 'user.name'])
      const emailR = await executor.runSafe(['config', '--get', 'user.email'])
      const remoteR = await executor.runSafe(['remote', '-v'])
      const remotes = []
      if (remoteR.ok) {
        for (const line of String(remoteR.stdout || '').split('\n')) {
          const m = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line.trim())
          if (m && m[3] === 'fetch') remotes.push({ name: m[1], url: m[2] })
        }
      }
      return {
        name: nameR.ok ? nameR.stdout.trim() : '',
        email: emailR.ok ? emailR.stdout.trim() : '',
        remotes,
        needsIdentity: !(nameR.ok && nameR.stdout.trim() && emailR.ok && emailR.stdout.trim()),
      }
    } catch (err) {
      return { name: '', email: '', remotes: [], needsIdentity: true, plain: plainOf(err) }
    }
  }

  /** 分支切换前检查：有未存档改动时给出可选策略说明（供 UI 提示）。*/
  async function branchSwitchHint(name) {
    try {
      const snap = await repository.read()
      if (!snap.repo) return { dirty: false }
      const dirty = (snap.summary.changed || 0) > 0
      const current = snap.branch
      return {
        dirty,
        current,
        target: String(name || ''),
        changed: snap.summary.changed || 0,
        untracked: snap.summary.untracked || 0,
        exists: (snap.branches || []).some(b => b.name === name),
      }
    } catch (err) {
      return { dirty: false, plain: plainOf(err) }
    }
  }

  // ── 撤回刚才这次存档 ──────────────────────────────────────────────────────
  // 契约：git reset --soft <parent>。只退分支指针，索引与工作区原样保留。
  // 同一服务的请求串行执行；每个请求进入时都重新读取真实 Git 状态。
  const UNDO_STALE = '存档记录有变化，请刷新后重试'
  const UNDO_REMOTE_FAILED = '无法查询本地已知的远端分支，为避免撤错已停止撤回。请检查 Git 状态后重试。'
  let undoChain = Promise.resolve()

  function undoSameDir(a, b) {
    if (!a || !b) return false
    const norm = p => {
      try { return fs.realpathSync.native(path.resolve(p)) } catch { return path.resolve(p) }
    }
    const x = norm(a)
    const y = norm(b)
    return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y
  }

  function undoFail(error, plain) {
    return { ok: false, error, plain }
  }

  async function undoLastSaveNow(input) {
    const expectedRepo = typeof input.repo === 'string' ? input.repo.trim() : ''
    const expectedBranch = typeof input.branch === 'string' ? input.branch.trim() : ''
    const expectedHead = typeof input.head === 'string' ? input.head.trim().toLowerCase() : ''
    // 打开抽屉时的仓库、分支、提交必须齐全；任何一项过期都按「记录有变化」处理。
    if (!expectedRepo || !expectedBranch || !/^[0-9a-f]{40}$/.test(expectedHead)) {
      return undoFail('stale', UNDO_STALE)
    }

    const snap = await repository.read()
    if (!snap || !snap.repo) return undoFail('not-repo', '当前目录不是 Git 仓库，无法撤回存档。')
    if (snap.emptyRepo || !snap.head || !snap.head.hash) {
      return undoFail('empty-repo', '这个仓库还没有提交，没有可撤回的存档。')
    }
    if (!undoSameDir(snap.root, expectedRepo)) return undoFail('stale', UNDO_STALE)
    if (snap.detached) return undoFail('detached', '当前不在任何分支上（游离 HEAD），不能撤回存档。')
    if (snap.headState && snap.headState.mode !== 'attached') {
      return undoFail('in-progress', '仓库里有未完成的 Git 操作（合并、变基等），请先处理完再撤回。')
    }
    if (!snap.branch || snap.branch !== expectedBranch) return undoFail('stale', UNDO_STALE)
    if (String(snap.head.hash).toLowerCase() !== expectedHead) return undoFail('stale', UNDO_STALE)

    // 唯一父提交：根提交没有父提交，合并提交有两个以上父提交，都不支持。
    const parentsRes = await executor.runSafe(['rev-list', '--parents', '-n', '1', expectedHead])
    if (!parentsRes.ok) return undoFail('stale', UNDO_STALE)
    const parts = String(parentsRes.stdout || '').trim().split(/\s+/).filter(Boolean)
    if (parts.length === 0 || parts[0].toLowerCase() !== expectedHead) return undoFail('stale', UNDO_STALE)
    const parents = parts.slice(1)
    if (parents.length === 0) {
      return undoFail('no-parent', '这次存档没有父提交（首次提交或父提交缺失），不能撤回。')
    }
    if (parents.length > 1) {
      return undoFail('merge-commit', '这是一次合并提交，不支持撤回。')
    }
    const parent = parents[0]
    const parentCheck = await executor.runSafe(['cat-file', '-e', parent + '^{commit}'])
    if (!parentCheck.ok) {
      return undoFail('no-parent', '找不到可读取的父提交，无法撤回。')
    }

    // 所有本地已知的远端跟踪分支只要包含该提交，就认为「已推送」。
    // 查询失败必须显式报错，不能当成空结果继续 reset。
    const remoteRes = await executor.runSafe([
      'for-each-ref',
      '--contains=' + expectedHead,
      '--format=%(refname)',
      'refs/remotes/',
    ])
    if (!remoteRes.ok) return undoFail('remote-check-failed', UNDO_REMOTE_FAILED)
    const remoteRefs = String(remoteRes.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    if (remoteRefs.length > 0) {
      return undoFail('pushed', '这次存档已经存在于本地已知的远端分支上，不能只在本地撤回。')
    }

    // 执行前复核：分支、HEAD 和进行中的操作都必须是刚核对过的状态。
    const recheck = await repository.read()
    if (!recheck || !recheck.repo || !undoSameDir(recheck.root, expectedRepo)) {
      return undoFail('stale', UNDO_STALE)
    }
    if (recheck.detached) return undoFail('detached', '当前不在任何分支上（游离 HEAD），不能撤回存档。')
    if (recheck.headState && recheck.headState.mode !== 'attached') {
      return undoFail('in-progress', '仓库里有未完成的 Git 操作（合并、变基等），请先处理完再撤回。')
    }
    if (!recheck.branch || recheck.branch !== expectedBranch) return undoFail('stale', UNDO_STALE)
    if (!recheck.head || String(recheck.head.hash).toLowerCase() !== expectedHead) {
      return undoFail('stale', UNDO_STALE)
    }

    // 先取完整说明，再退指针；成功响应带回原说明与父哈希，供宿主/客户端提示和刷新。
    const msgRes = await executor.runSafe(['show', '-s', '--format=%B', expectedHead])
    if (!msgRes.ok) return undoFail('stale', UNDO_STALE)
    const message = String(msgRes.stdout || '').replace(/\r\n/g, '\n').replace(/\s+$/, '')

    const resetRes = await executor.runSafe(['reset', '--soft', parent])
    if (!resetRes.ok) {
      return undoFail('reset-failed', '撤回失败：' + plainOf(resetRes.error))
    }
    return { ok: true, undone: { hash: expectedHead, message, parent, branch: expectedBranch } }
  }

  /** 串行化同一仓库的撤回；双击/重试只会有一个请求真正执行。 */
  function undoLastSave(input = {}) {
    const run = () => undoLastSaveNow(input)
    const next = undoChain.then(run, run)
    undoChain = next.then(() => undefined, () => undefined)
    return next
  }

  // ── 并入刚才这次存档 ──────────────────────────────────────────────────────
  // 契约：git commit --amend。改写 HEAD 而不新增提交；暂存区、工作区与说明按 scope 组合。
  // 同一服务的请求串行执行；每个请求进入时都重新读取真实 Git 状态。
  let amendChain = Promise.resolve()

  /**
   * 由「暂存改动数 / 是否有工作区改动 / 是否改了说明」推出唯一生效方式。
   * 预演与执行共用这个纯函数，避免两处判断漂移。
   */
  function amendScopeOf({ staged, dirty, messageChanged }) {
    if (staged > 0) return 'staged'
    if (dirty) return 'all'
    if (messageChanged) return 'message'
    return 'nothing'
  }

  /** 解析 git status --porcelain，区分已暂存与未暂存（含未跟踪）的路径。 */
  function amendStatusOf(text) {
    const stagedFiles = []
    const changedFiles = []
    for (const entry of parseStatusZ(text).entries) {
      if (entry.staged) stagedFiles.push(entry.path)
      if (entry.untracked || entry.unstaged) changedFiles.push(entry.path)
    }
    return { stagedFiles, changedFiles }
  }

  /** 预演与执行共享的静态守卫：只读，不写盘。 */
  async function amendCheck(input) {
    const expectedRepo = typeof input.repo === 'string' ? input.repo.trim() : ''
    const expectedBranch = typeof input.branch === 'string' ? input.branch.trim() : ''
    const expectedHead = typeof input.head === 'string' ? input.head.trim().toLowerCase() : ''
    // 打开抽屉时的仓库、分支、提交必须齐全；任何一项过期都按「记录有变化」处理。
    if (!expectedRepo || !expectedBranch || !/^[0-9a-f]{40}$/.test(expectedHead)) {
      return undoFail('stale', UNDO_STALE)
    }

    const snap = await repository.read()
    if (!snap || !snap.repo) return undoFail('not-repo', '当前目录不是 Git 仓库，无法并入存档。')
    if (snap.emptyRepo || !snap.head || !snap.head.hash) {
      return undoFail('empty-repo', '这个仓库还没有提交，没有可并入的存档。')
    }
    if (!undoSameDir(snap.root, expectedRepo)) return undoFail('stale', UNDO_STALE)
    if (snap.detached) return undoFail('detached', '当前不在任何分支上（游离 HEAD），不能并入存档。')
    if (snap.headState && snap.headState.mode !== 'attached') {
      return undoFail('in-progress', '仓库里有未完成的 Git 操作（合并、变基等），请先处理完再并入。')
    }
    if (!snap.branch || snap.branch !== expectedBranch) return undoFail('stale', UNDO_STALE)
    if (String(snap.head.hash).toLowerCase() !== expectedHead) return undoFail('stale', UNDO_STALE)

    // 合并提交必须留在这里；根提交允许并入（父提交为空）。
    const parentsRes = await executor.runSafe(['rev-list', '--parents', '-n', '1', expectedHead])
    if (!parentsRes.ok) return undoFail('stale', UNDO_STALE)
    const parts = String(parentsRes.stdout || '').trim().split(/\s+/).filter(Boolean)
    if (parts.length === 0 || parts[0].toLowerCase() !== expectedHead) return undoFail('stale', UNDO_STALE)
    const parents = parts.slice(1)
    if (parents.length > 1) {
      return undoFail('merge-commit', '这是一次合并提交，插件不提供并入，请改用新的存档。')
    }

    // 所有本地已知的远端跟踪分支只要包含该提交，就认为「已推送」。
    const remoteRes = await executor.runSafe([
      'for-each-ref',
      '--contains=' + expectedHead,
      '--format=%(refname)',
      'refs/remotes/',
    ])
    if (!remoteRes.ok) return undoFail('remote-check-failed', UNDO_REMOTE_FAILED)
    const remoteRefs = String(remoteRes.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    if (remoteRefs.length > 0) {
      return undoFail(
        'pushed',
        '这次存档已经存在于本地已知的远端分支上，并入会改写已推送的历史；请改用新的存档。'
      )
    }

    return {
      ok: true,
      repo: expectedRepo,
      branch: expectedBranch,
      head: expectedHead,
      parent: parents[0] || '',
    }
  }

  /** 统一换行并去掉尾部空白，保证「原说明」与「新说明」按同一口径比较。 */
  function amendMessageOf(text) {
    return String(text || '').replace(/\r\n/g, '\n').replace(/\s+$/, '')
  }

  /** 读取预演/执行共用的工作区状态与原说明。 */
  async function amendInspect(expectedHead) {
    const statusRes = await executor.runSafe(['status', '--porcelain=v1', '-z', '--renames'])
    if (!statusRes.ok) return undoFail('stale', UNDO_STALE)
    const { stagedFiles, changedFiles } = amendStatusOf(statusRes.stdout)

    const msgRes = await executor.runSafe(['show', '-s', '--format=%B', expectedHead])
    if (!msgRes.ok) return undoFail('stale', UNDO_STALE)
    const message = amendMessageOf(msgRes.stdout)
    return { ok: true, stagedFiles, changedFiles, message }
  }

  /** 预演与执行共用的说明判定和生效方式。 */
  function amendPlanOf(inspected, message) {
    const next = amendMessageOf(message)
    const messageChanged = !!next && next !== inspected.message
    return {
      message: next,
      messageChanged,
      scope: amendScopeOf({
        staged: inspected.stagedFiles.length,
        dirty: inspected.changedFiles.length > 0,
        messageChanged,
      }),
    }
  }

  /** 只读预演：告诉客户端「并入这笔」将按哪种方式生效，不写盘。 */
  async function amendPreview(input = {}) {
    const checked = await amendCheck(input)
    if (!checked.ok) return checked
    const inspected = await amendInspect(checked.head)
    if (!inspected.ok) return inspected
    const plan = amendPlanOf(inspected, input.message)
    return {
      ok: true,
      scope: plan.scope,
      stagedFiles: inspected.stagedFiles,
      changedFiles: inspected.changedFiles,
      message: inspected.message,
      messageChanged: plan.messageChanged,
    }
  }

  async function amendLastSaveNow(input) {
    const checked = await amendCheck(input)
    if (!checked.ok) return checked

    // 执行前复核：分支、HEAD 和进行中的操作都必须是刚核对过的状态。
    const recheck = await repository.read()
    if (!recheck || !recheck.repo || !undoSameDir(recheck.root, checked.repo)) {
      return undoFail('stale', UNDO_STALE)
    }
    if (recheck.detached) return undoFail('detached', '当前不在任何分支上（游离 HEAD），不能并入存档。')
    if (recheck.headState && recheck.headState.mode !== 'attached') {
      return undoFail('in-progress', '仓库里有未完成的 Git 操作（合并、变基等），请先处理完再并入。')
    }
    if (!recheck.branch || recheck.branch !== checked.branch) return undoFail('stale', UNDO_STALE)
    if (!recheck.head || String(recheck.head.hash).toLowerCase() !== checked.head) {
      return undoFail('stale', UNDO_STALE)
    }

    const inspected = await amendInspect(checked.head)
    if (!inspected.ok) return inspected
    const plan = amendPlanOf(inspected, input.message)
    const { scope } = plan
    // 宿主用预演 scope 护航：执行时工作区又变了就拒绝，避免新改动绕过恢复点。
    const expectedScope = typeof input.expectedScope === 'string' ? input.expectedScope.trim() : ''
    if (expectedScope && expectedScope !== scope) {
      return undoFail(
        'scope-changed',
        '并入范围发生了变化（工作区在预演后被改动过），请重新打开面板再试。'
      )
    }
    if (scope === 'nothing') return undoFail('nothing-to-amend', '没有可并入的改动。')

    // 暂存区为空时把工作区改动（含未跟踪文件）全部并入。
    let stagedAll = false
    if (scope === 'all') {
      const addRes = await executor.runSafe(['add', '-A'])
      if (!addRes.ok) return undoFail('amend-failed', '并入失败：' + plainOf(addRes.error))
      stagedAll = true
    }

    const commitArgs = scope === 'message' || plan.message
      ? ['commit', '--amend', '-m', plan.message]
      : ['commit', '--amend', '--no-edit']
    const commitRes = await executor.runSafe(commitArgs)
    if (!commitRes.ok) return undoFail('amend-failed', '并入失败：' + plainOf(commitRes.error))

    const newHashRes = await executor.runSafe(['rev-parse', 'HEAD'])
    const newHash = newHashRes.ok ? String(newHashRes.stdout || '').trim() : ''
    return {
      ok: true,
      amended: {
        hash: checked.head,
        newHash,
        parent: checked.parent,
        message: plan.message || inspected.message,
        messageChanged: scope === 'message' || plan.messageChanged,
        filesChanged: scope !== 'message',
        stagedAll,
        scope,
      },
      snapshot: await snapshot(),
      graph: await graph(),
    }
  }

  /**
   * 串行化同一仓库的并入；双击/重试只会有一个请求真正执行。
   * input.expectedScope 是宿主用 amendPreview 得到的范围；执行时复核不一致
   * 会直接返回 scope-changed，避免预演后新出现的改动绕过恢复点。
   */
  function amendLastSave(input = {}) {
    const run = () => amendLastSaveNow(input)
    const next = amendChain.then(run, run)
    amendChain = next.then(() => undefined, () => undefined)
    return next
  }

  // hub → 自动快照推送（防抖已在 hub 内完成）
  let unlistenHub = null
  if (hub && typeof hub.onRefresh === 'function') {
    unlistenHub = hub.onRefresh(reason => {
      pushSnapshot(reason).catch(() => {})
    })
  }

  return {
    snapshot,
    graph,
    undoLastSave,
    amendPreview,
    amendLastSave,
    compareCommits,
    compareFile,
    restoreFile,
    createTag,
    deleteTag,
    expandDir: (dirPath) => safeWrap(() => repository.expandDir(dirPath)),
    fileDiff,
    log,
    searchLog,
    commitDetail,
    stashList,
    stashDetail,
    repoConfig,
    branchSwitchHint,
    onSnapshot,
    pushSnapshot,
    dispose() {
      listeners.clear()
      if (unlistenHub) unlistenHub()
    },
  }

  function safeWrap(fn) {
    return fn().then(
      v => v,
      err => ({ files: [], error: true, plain: plainOf(err) })
    )
  }
}

const GIT_STATUS_STATE = {
  M: 'modified', A: 'added', D: 'deleted', T: 'changed', R: 'renamed', C: 'copied', U: 'conflict',
}
function stateOfCode(code) {
  return GIT_STATUS_STATE[String(code || 'M')[0]] || 'modified'
}
function checkHash(hash) {
  const h = String(hash == null ? '' : hash).trim()
  return /^[0-9a-f]{4,40}$/i.test(h) ? h : null
}

/** 历史等多文件视图只取可展示的块。 */
function parseUnified(text) {
  return parsePatch(text).hunks
}

/** 普通差异每行有一列前缀，联合差异每个父版本占一列，保留原文供核对。 */
function parsePatch(text) {
  const hunks = []
  let cur = null
  let invalid = false
  let resultLeft = 0
  let parentsLeft = []
  const incomplete = () => resultLeft !== 0 || parentsLeft.some(n => n !== 0)
  for (const ln of String(text).split('\n')) {
    if (!ln) continue
    if (ln.startsWith('diff ') || ln.startsWith('@@')) {
      if (incomplete()) invalid = true
      cur = null
      if (/^diff --(?:git|cc|combined) /.test(ln)) continue
      const hm = /^(@{2,}) ((?:-\d+(?:,\d+)? )+)\+(\d+)(?:,(\d+))? \1(?:\s|$)/.exec(ln)
      if (!hm) { invalid = true; continue }
      const ranges = hm[2].trim().split(' ').map(range => range.slice(1).split(',').map(Number))
      const parentStarts = ranges.map(([start]) => start)
      if (parentStarts.length !== hm[1].length - 1) { invalid = true; continue }
      cur = { header: ln, oldStart: parentStarts[0], newStart: Number(hm[3]), lines: [] }
      if (parentStarts.length > 1) Object.assign(cur, { combined: true, parentStarts })
      parentsLeft = ranges.map(([, count = 1]) => count)
      resultLeft = Number(hm[4] ?? 1)
      hunks.push(cur)
      continue
    }
    if (!cur) {
      // 仅模式、文件名变化，或未合并索引没有单一版本，都可能只有元数据。
      if (!/^(?:index |--- |\+\+\+ |(?:(?:old|new|new file|deleted file) )?mode |(?:rename|copy) (?:from|to) |(?:dis)?similarity index |\* Unmerged path )/.test(ln)) invalid = true
      continue
    }
    if (!ln.startsWith('\\')) {
      const width = parentsLeft.length
      const prefix = ln.slice(0, width)
      if (prefix.length !== width || /[^ +-]/.test(prefix)) { invalid = true; continue }
      // 删除行只占用标 '-' 的父版本行号，其余行在前缀为空格的父版本中存在。
      const deleted = prefix.includes('-')
      if (!deleted) resultLeft -= 1
      for (let i = 0; i < width; i++) {
        if (prefix[i] === (deleted ? '-' : ' ')) parentsLeft[i] -= 1
      }
    }
    cur.lines.push(ln)
  }
  return { hunks, invalid: invalid || incomplete() }
}

/** 把 GitError/结果对象转白话（git-exec 已翻译，这里兜底防漏）。 */
function plainOf(err) {
  if (!err) return '操作未完成。'
  if (err.error) return plainOf(err.error) // runSafe 失败形态 { ok:false, error: GitError }
  if (err.plain) return err.plain
  if (err.stderr) return String(err.stderr).split('\n')[0]
  if (err.message) return err.message
  return '操作未完成。'
}

module.exports = { createGitSavePointService }
