#!/usr/bin/env node
'use strict'
// Git Save Point · Qoder CLI —— Skill 与 hook 共用的命令入口。
// 输出恒为单个 JSON 对象（stdout）；ok:true → exit 0，否则 exit 1。
// 复用原 DSH 插件的 lib 核心：执行/解析/编排/意图/安检，全部原样保留。

const path = require('path')
const { createGitExecutor } = require('./lib/git-exec.cjs')
const { createRepository } = require('./lib/repository.cjs')
const { createGitSavePointService } = require('./lib/service.cjs')
const GINTENT = require('./lib/intent.cjs')
const GSAFETY = require('./lib/safety-scan.cjs')

const AGENT_RECOVERY_TTL_MS = 24 * 60 * 60 * 1000

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--cwd' || a === '--label' || a === '--source' || a === '--message' ||
        a === '--input' || a === '--limit' || a === '--scope' || a === '--mode') {
      flags[a.slice(2)] = argv[++i]
    } else if (a === '--force' || a === '--confirm' || a === '--pretty') {
      flags[a.slice(2)] = true
    } else {
      positional.push(a)
    }
  }
  return { positional, flags }
}

function parseInput(flags) {
  if (flags.input === undefined) return {}
  try {
    const v = JSON.parse(flags.input)
    return v && typeof v === 'object' && !Array.isArray(v) ? v : { value: v }
  } catch {
    return null
  }
}

/** 最新的「AI 改码前保护点」：24 小时内、且快照父提交仍是当前 HEAD（之后没有新提交）。 */
async function latestAgentRecoveryFor(ex, snap) {
  let list = []
  try { list = await GINTENT.loadRecoveries(ex) } catch { return null }
  const now = Date.now()
  const agents = (Array.isArray(list) ? list : [])
    .filter(item => item && item.source === 'agent')
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
  for (const recovery of agents) {
    const createdAt = Number(recovery.createdAt)
    if (!Number.isFinite(createdAt)) continue
    if (createdAt > now + 5 * 60 * 1000) continue
    if (now - createdAt > AGENT_RECOVERY_TTL_MS) continue
    if (snap && (snap.emptyRepo || !snap.head)) return recovery
    if (recovery.commit) {
      const parent = await ex.runSafe(['rev-parse', '-q', '--verify', `${recovery.commit}^`])
      if (parent.ok && String(parent.stdout || '').trim() !== snap.head.hash) continue
      if (parent.ok) return recovery
    }
    const latestAt = snap && snap.head && snap.head.date ? Date.parse(snap.head.date) : NaN
    if (Number.isFinite(latestAt) && createdAt <= latestAt + 1000) continue
    return recovery
  }
  return null
}

function preSaveFiles(snap) {
  return (snap.entries || []).filter(e => e && !e.dir && !e.ignored && e.state !== 'clean')
}

async function run() {
  const { positional, flags } = parseArgs(process.argv.slice(2))
  const command = positional[0] || 'help'
  const cwd = flags.cwd ? path.resolve(flags.cwd) : process.cwd()
  const ex = createGitExecutor({ cwd })
  const repository = createRepository({ executor: ex, cwd })
  const service = createGitSavePointService({ executor: ex, repository })

  const needSnap = ['status', 'plan', 'exec', 'intent', 'scan', 'save', 'recoveries']
  let snap = null
  if (needSnap.includes(command)) {
    snap = await service.snapshot()
    if (!snap || !snap.repo) {
      return { ok: false, command, error: 'not-a-repo', plain: '当前目录不是 Git 仓库。可以先用 init 开启版本保护（会生成 .gitignore 模板）。' }
    }
  }

  switch (command) {
    case 'status': {
      const latestAgentRecovery = await latestAgentRecoveryFor(ex, snap)
      return { ok: true, command, snapshot: snap, latestAgentRecovery }
    }
    case 'init':
      return { ok: true, command, ...(await GINTENT.initRepo(ex)) }
    case 'checkpoint': {
      const source = ['agent', 'auto', 'manual'].includes(flags.source) ? flags.source : 'manual'
      const r = await GINTENT.makeRecovery(ex, { label: flags.label || '', source })
      return { ok: !!r.ok, command, ...r }
    }
    case 'recoveries': {
      const recoveries = await GINTENT.loadRecoveries(ex)
      const latestAgentRecovery = await latestAgentRecoveryFor(ex, snap)
      return { ok: true, command, recoveries, latestAgentRecovery }
    }
    case 'recovery-detail': {
      const id = positional[1]
      const list = await GINTENT.loadRecoveries(ex)
      const recovery = list.find(r => r && r.id === id)
      if (!recovery) return { ok: false, command, error: 'not-found', plain: `没有编号为 ${id} 的恢复点。` }
      return { ok: true, command, ...(await GINTENT.recoveryDetail(ex, recovery)) }
    }
    case 'restore': {
      const id = positional[1]
      const list = await GINTENT.loadRecoveries(ex)
      const recovery = list.find(r => r && r.id === id)
      if (!recovery) return { ok: false, command, error: 'not-found', plain: `没有编号为 ${id} 的恢复点。` }
      if (!flags.confirm) {
        return {
          ok: false, command, needConfirm: true,
          confirm: `工作区将整体回到恢复点「${recovery.label || recovery.id}」时的样子：未存档的修改会被覆盖，之后新增的文件会被清理。执行前会先把当前进度另存一个恢复点，随时可以再回来。`,
        }
      }
      const r = await GINTENT.applyRecovery(ex, recovery)
      return { ok: !!r.ok, command, ...r }
    }
    case 'plan':
    case 'exec': {
      const action = positional[1]
      if (!action) return { ok: false, command, error: 'need-action', plain: '缺少动作名，例如 save / revert / rollback。' }
      const input = parseInput(flags)
      if (input === null) return { ok: false, command, error: 'bad-input', plain: '--input 不是合法 JSON。' }
      const plan = await GINTENT.buildActionPlan(ex, action, input, snap)
      if (command === 'plan') return { ok: !!plan.ok, command, plan }
      if (!plan.ok) return { ok: false, command, plan }
      const r = await GINTENT.executePlan(ex, plan, { confirmed: !!flags.confirm })
      return { ok: !!r.ok, command, plan, ...r }
    }
    case 'intent': {
      const text = positional.slice(1).join(' ')
      const intent = GINTENT.classifyIntent(text)
      if (!intent) return { ok: false, command, error: 'unrecognized', plain: '没听懂这句操作请求，请换个说法或直接指定动作。' }
      if (intent.action === 'delegateAI') return { ok: true, command, delegateAI: true, text, hint: '复合指令（筛选/排除/整理类）：由 Agent 直接理解并分步执行，不要盲目整仓提交。' }
      const plan = await GINTENT.buildActionPlan(ex, intent.action, intent.params || {}, snap)
      return { ok: !!plan.ok, command, intent, plan }
    }
    case 'scan': {
      const result = GSAFETY.scanPreSaveFiles(preSaveFiles(snap), snap.root)
      return { ok: true, command, safe: result.safe, warnings: result.warnings }
    }
    case 'save': {
      const scan = GSAFETY.scanPreSaveFiles(preSaveFiles(snap), snap.root)
      if (!scan.safe && !flags.force) {
        return {
          ok: false, command, blocked: true, safe: false, warnings: scan.warnings,
          plain: '存档前安检发现风险文件，本次存档已拦下。请逐条向用户确认处理方式（忽略/移出/仍要提交），用户明确同意后才可用 --force 重试。',
        }
      }
      const input = {}
      if (flags.message) input.message = flags.message
      const plan = await GINTENT.buildActionPlan(ex, 'save', input, snap)
      const r = await GINTENT.executePlan(ex, plan, { confirmed: true })
      return { ok: !!r.ok, command, scanned: true, forced: !!flags.force, warnings: scan.warnings, plan, ...r }
    }
    case 'log':
      return { ok: true, command, ...(await service.log(Number(flags.limit) || 30, flags.scope === 'branch' ? 'branch' : 'all')) }
    case 'diff': {
      const p = positional[1]
      if (!p) return { ok: false, command, error: 'need-path', plain: '缺少文件路径。' }
      return { ok: true, command, diff: await service.fileDiff(p, flags.mode === 'staged' ? 'staged' : 'worktree') }
    }
    case 'compare': {
      const [from, to] = positional.slice(1)
      if (!from || !to) return { ok: false, command, error: 'need-hashes', plain: '需要两个存档编号：compare <from> <to>。' }
      return { ok: true, command, ...(await service.compareCommits(from, to)) }
    }
    case 'commit-detail': {
      const hash = positional[1]
      if (!hash) return { ok: false, command, error: 'need-hash', plain: '缺少存档编号。' }
      return { ok: true, command, ...(await service.commitDetail(hash)) }
    }
    case 'stash-list':
      return { ok: true, command, ...(await service.stashList()) }
    case 'config':
      return { ok: true, command, ...(await service.repoConfig()) }
    case 'help':
    default:
      return {
        ok: true, command: 'help',
        usage: 'node gsp.cjs <command> [args] [--cwd DIR] [--pretty]',
        commands: {
          status: '完整状态快照（分支/HEAD/改动/统计）',
          init: 'git init + .gitignore 模板（已是仓库则跳过）',
          checkpoint: '创建恢复点 [--label L] [--source manual|agent|auto]',
          recoveries: '列出恢复点 + 最新 AI 保护点',
          'recovery-detail': 'recovery-detail <id> 查看恢复点包含的文件',
          restore: 'restore <id> --confirm 应用恢复点（先自动保护当前进度）',
          plan: 'plan <action> [--input JSON] 预览命令计划（不执行）',
          exec: 'exec <action> [--input JSON] [--confirm] 执行计划（高危需确认，破坏性先建恢复点）',
          intent: 'intent "<自然语言>" 口语 → 动作计划预览',
          scan: '存档前安检（密钥/大文件/构建垃圾）',
          save: 'save [--message M] [--force] 安检闸门 + 存档',
          log: 'log [--limit N] [--scope all|branch]',
          diff: 'diff <path> [--mode worktree|staged]',
          compare: 'compare <from> <to> 两次存档对比',
          'commit-detail': 'commit-detail <hash>',
          'stash-list': '草稿箱列表',
          config: '提交身份与远程配置',
        },
      }
  }
}

run()
  .then(result => {
    const pretty = process.argv.includes('--pretty')
    process.stdout.write(JSON.stringify(result, null, pretty ? 2 : 0) + '\n')
    process.exit(result && result.ok ? 0 : 1)
  })
  .catch(err => {
    process.stdout.write(JSON.stringify({ ok: false, error: 'internal', plain: String(err && err.message || err) }) + '\n')
    process.exit(1)
  })