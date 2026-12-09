#!/usr/bin/env node
'use strict'
// Git Save Point · PreToolUse hook —— AI 改码前自动保护点。
// 契约（与原 DSH 插件一致）：同步拍完快照再放行工具；任何失败都 exit 0，绝不阻断 Agent。
// 冷却 20 秒：状态存在 <gitDir>/git-save-point/checkpoint-state.json，跨进程共享。

const fs = require('fs')
const path = require('path')
const { createGitExecutor } = require('./lib/git-exec.cjs')
const { makeRecovery } = require('./lib/intent.cjs')

const COOLDOWN_MS = 20000

function readStdin() {
  return new Promise(resolve => {
    if (process.stdin.isTTY) { resolve(''); return }
    let data = ''
    const timer = setTimeout(() => resolve(data), 2000)
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', c => { data += c })
    process.stdin.on('end', () => { clearTimeout(timer); resolve(data) })
    process.stdin.on('error', () => { clearTimeout(timer); resolve(data) })
    process.stdin.resume()
  })
}

async function main() {
  const raw = await readStdin()
  let input = {}
  try { input = JSON.parse(raw) } catch { /* 无 stdin/坏 JSON → 走环境兜底 */ }
  const ti = input.tool_input || {}

  // 目标目录：优先被编辑文件所在目录（可能是子仓库），其次会话 cwd。
  let cwd = ''
  const filePath = typeof ti.file_path === 'string' ? ti.file_path
    : typeof ti.notebook_path === 'string' ? ti.notebook_path : ''
  if (filePath && path.isAbsolute(filePath)) cwd = path.dirname(filePath)
  if (!cwd && typeof input.cwd === 'string' && input.cwd) cwd = input.cwd
  if (!cwd) cwd = process.env.QODER_PROJECT_DIR || process.cwd()

  const ex = createGitExecutor({ cwd })
  const gd = await ex.runSafe(['rev-parse', '--absolute-git-dir'])
  if (!gd.ok) return // 不是仓库：静默跳过
  const gitDir = gd.stdout.trim()
  if (!gitDir) return

  const statePath = path.join(gitDir, 'git-save-point', 'checkpoint-state.json')
  const now = Date.now()
  try {
    const st = JSON.parse(fs.readFileSync(statePath, 'utf8'))
    if (now - Number(st.lastAt || 0) < COOLDOWN_MS) return
  } catch { /* 没有状态文件 → 继续 */ }

  // 先记冷却再拍快照（与原版一致：失败的尝试也计入冷却，避免反复重试拖慢 Agent）。
  try {
    fs.mkdirSync(path.dirname(statePath), { recursive: true })
    fs.writeFileSync(statePath, JSON.stringify({ lastAt: now }))
  } catch { /* 状态写失败不阻断快照 */ }

  await makeRecovery(ex, { label: 'AI 改码前自动保护点', source: 'agent' })
}

main()
  .catch(() => { /* 检查点失败绝不阻断 Agent */ })
  .finally(() => process.exit(0))