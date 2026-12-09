'use strict'
// Git Save Point · MCP App 服务。薄协议适配层：每次工具调用都交给已测试的 gsp.cjs CLI
// （用 process.execPath 启动，与宿主运行时一致），业务与安全闸门全部复用原 lib 核心。
const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')

const pluginRoot = path.resolve(__dirname, '..')
const cliPath = path.join(pluginRoot, 'skills', 'git-save-point', 'scripts', 'gsp.cjs')
const resourceUri = 'ui://git-save-point/panel.html'
const pageScript = fs.readFileSync(path.join(__dirname, 'panel.js'), 'utf8').replaceAll('</script', '<\\/script')
const html = fs.readFileSync(path.join(__dirname, 'panel.html'), 'utf8').replace('/* APP_SCRIPT */', () => pageScript)

const cwdProp = { type: 'string', description: '仓库目录的绝对路径；省略时使用当前会话目录。' }
const schema = properties => ({ type: 'object', properties, additionalProperties: false })
const readOnly = { readOnlyHint: true }
const appOnly = { ui: { visibility: ['app'] } }

const tools = [
  { name: 'open_git_panel', title: 'Git 面板', description: '在会话右侧打开 Git Save Point 面板：仓库状态、改动、恢复点与存档记录。',
    inputSchema: schema({ cwd: cwdProp }), annotations: readOnly,
    _meta: { ui: { resourceUri, visibility: ['app'] }, 'qoder/ui': { entrypoints: [{ type: 'thread' }] } } },
  { name: 'git_status', title: '仓库状态', description: '读取分支、HEAD、改动统计和最新 AI 改码前保护点。',
    inputSchema: schema({ cwd: cwdProp }), annotations: readOnly },
  { name: 'git_recoveries', title: '恢复点列表', description: '列出全部恢复点（AI/自动/手动）与最新 AI 保护点。',
    inputSchema: schema({ cwd: cwdProp }), annotations: readOnly },
  { name: 'git_recovery_detail', title: '恢复点详情', description: '查看某个恢复点包含的文件与增删统计。',
    inputSchema: { ...schema({ id: { type: 'string', minLength: 1, maxLength: 200 }, cwd: cwdProp }), required: ['id'] }, annotations: readOnly },
  { name: 'git_diff', title: '文件改动', description: '查看单个文件的工作区或暂存区 diff。',
    inputSchema: { ...schema({ path: { type: 'string', minLength: 1, maxLength: 4096 }, mode: { type: 'string', enum: ['worktree', 'staged'] }, cwd: cwdProp }), required: ['path'] }, annotations: readOnly },
  { name: 'git_log', title: '存档记录', description: '读取提交历史（不含插件恢复点引用）。',
    inputSchema: schema({ limit: { type: 'integer', minimum: 1, maximum: 200 }, cwd: cwdProp }), annotations: readOnly },
  { name: 'git_scan', title: '存档安检', description: '存档前扫描密钥、大文件与构建垃圾。',
    inputSchema: schema({ cwd: cwdProp }), annotations: readOnly },
  { name: 'git_save', title: '存档', description: '安检通过后把当前进度存为一次提交；发现风险先返回 warnings，用户明确同意后才可 force。',
    inputSchema: schema({ message: { type: 'string', maxLength: 500 }, force: { type: 'boolean' }, cwd: cwdProp }),
    annotations: { readOnlyHint: false, destructiveHint: false }, _meta: appOnly },
  { name: 'git_checkpoint', title: '创建保护点', description: '不改工作区，把当前进度另存为一个恢复点。',
    inputSchema: schema({ label: { type: 'string', maxLength: 200 }, cwd: cwdProp }),
    annotations: { readOnlyHint: false, destructiveHint: false }, _meta: appOnly },
  { name: 'git_restore', title: '回档到恢复点', description: '把整个工作区回到恢复点时的样子。不带 confirm 返回 needConfirm 与确认文案；确认后执行，执行前自动保护当前进度。',
    inputSchema: { ...schema({ id: { type: 'string', minLength: 1, maxLength: 200 }, confirm: { type: 'boolean' }, cwd: cwdProp }), required: ['id'] },
    annotations: { readOnlyHint: false, destructiveHint: true }, _meta: appOnly },
  { name: 'git_init', title: '开启版本保护', description: '在当前目录 git init 并生成 .gitignore 模板；已是仓库则跳过。',
    inputSchema: schema({ cwd: cwdProp }), annotations: { readOnlyHint: false, destructiveHint: false }, _meta: appOnly },
]

// 参数规则：string* 必填非空；其余可选。cwd 所有工具通用。
const argRules = {
  open_git_panel: {}, git_status: {}, git_recoveries: {}, git_scan: {}, git_init: {},
  git_recovery_detail: { id: 'string*' },
  git_diff: { path: 'string*', mode: 'enum:worktree,staged' },
  git_log: { limit: 'int' },
  git_save: { message: 'string', force: 'bool' },
  git_checkpoint: { label: 'string' },
  git_restore: { id: 'string*', confirm: 'bool' },
}

function validateArgs(name, args) {
  const rules = { ...argRules[name], cwd: 'cwd' }
  for (const key of Object.keys(args)) {
    if (!(key in rules)) return `不支持的参数：${key}`
    const value = args[key]
    const rule = rules[key]
    if (rule === 'cwd') {
      if (typeof value !== 'string' || !path.isAbsolute(value) || value.length > 4096) return 'cwd 必须是绝对路径。'
    } else if (rule === 'bool') {
      if (typeof value !== 'boolean') return `${key} 必须是布尔值。`
    } else if (rule === 'int') {
      if (!Number.isInteger(value) || value < 1 || value > 200) return `${key} 必须是 1–200 的整数。`
    } else if (rule.startsWith('enum:')) {
      if (!rule.slice(5).split(',').includes(value)) return `${key} 取值无效。`
    } else {
      if (typeof value !== 'string' || value.length > 4096) return `${key} 必须是字符串。`
      if (rule === 'string*' && !value.trim()) return `${key} 不能为空。`
    }
  }
  for (const key of Object.keys(rules)) {
    if (rules[key] === 'string*' && args[key] === undefined) return `缺少参数：${key}`
  }
  return null
}

function resolveCwd(args, params) {
  if (typeof args.cwd === 'string') return args.cwd
  const meta = params._meta && params._meta['com.qoder/request-context-v1']
  if (meta && typeof meta.cwd === 'string' && path.isAbsolute(meta.cwd)) return meta.cwd
  const env = process.env.QODER_PROJECT_DIR
  if (env && path.isAbsolute(env)) return env
  return process.cwd()
}

// 串行执行 CLI，避免并发 git 操作争抢 index.lock。
let queue = Promise.resolve()
function runCli(argv, cwd) {
  const task = () => new Promise(resolve => {
    const child = spawn(process.execPath, [cliPath, ...argv, '--cwd', cwd], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    let done = false
    const finish = value => { if (!done) { done = true; clearTimeout(timer); resolve(value) } }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish({ ok: false, error: 'timeout', plain: 'Git 操作超过 30 秒已中止。仓库可能较大，请稍后重试。' })
    }, 30000)
    child.stdout.on('data', chunk => {
      out += chunk
      if (out.length > 16 * 1024 * 1024) { child.kill('SIGKILL'); finish({ ok: false, error: 'too-large', plain: 'Git 输出超过 16MB，已中止。' }) }
    })
    child.stderr.on('data', chunk => { if (err.length < 65536) err += chunk })
    child.on('error', e => finish({ ok: false, error: 'spawn', plain: `无法启动 Git 命令：${e.message}` }))
    child.on('close', () => {
      try { finish(JSON.parse(out)) }
      catch { finish({ ok: false, error: 'bad-output', plain: err.trim() || out.trim().slice(0, 300) || 'Git 命令没有返回有效结果。' }) }
    })
  })
  const run = queue.then(task, task)
  queue = run.then(() => {}, () => {})
  return run
}

function buildArgv(name, args) {
  switch (name) {
    case 'git_status': return ['status']
    case 'git_recoveries': return ['recoveries']
    case 'git_recovery_detail': return ['recovery-detail', args.id]
    case 'git_diff': return args.mode === 'staged' ? ['diff', args.path, '--mode', 'staged'] : ['diff', args.path]
    case 'git_log': return args.limit ? ['log', '--limit', String(args.limit)] : ['log']
    case 'git_scan': return ['scan']
    case 'git_save': {
      const argv = ['save']
      if (args.message) argv.push('--message', args.message)
      if (args.force) argv.push('--force')
      return argv
    }
    case 'git_checkpoint': {
      const argv = ['checkpoint', '--source', 'manual']
      if (args.label) argv.push('--label', args.label)
      return argv
    }
    case 'git_restore': return args.confirm ? ['restore', args.id, '--confirm'] : ['restore', args.id]
    case 'git_init': return ['init']
    default: return ['help']
  }
}

function summarize(r) {
  if (r.plain) return r.plain
  if (r.needConfirm) return r.confirm
  if (!r.ok) return r.reason || r.error || '操作未完成。'
  switch (r.command) {
    case 'status':
    case 'open_git_panel': {
      const snap = r.snapshot || {}
      const branch = snap.branch || (snap.detached ? '游离 HEAD' : '未知分支')
      const files = snap.summary ? snap.summary.files : 0
      return `${branch} · ${files} 个文件有改动${r.latestAgentRecovery ? ' · 存在 AI 改码前保护点' : ''}`
    }
    case 'recoveries': return `${(r.recoveries || []).length} 个恢复点`
    case 'recovery-detail': return `恢复点包含 ${(r.files || []).length} 个文件`
    case 'diff': return r.diff && r.diff.empty ? `${r.diff.path} 没有改动` : `${(r.diff && r.diff.path) || ''} 的改动`
    case 'log': return `${(r.commits || []).length} 条存档记录`
    case 'scan': return r.safe ? '安检通过，可以存档。' : `安检发现 ${(r.warnings || []).length} 项风险。`
    case 'save': return r.forced ? '已强制存档。' : '已存档。'
    case 'checkpoint': return `已创建保护点${r.recovery ? '：' + (r.recovery.label || r.recovery.id) : ''}`
    case 'restore': return '已回档；回档前的进度已自动另存为保护点。'
    case 'init': return '已开启版本保护。'
    default: return '完成。'
  }
}

function toResult(r, cwd) {
  const result = { content: [{ type: 'text', text: summarize(r) }], structuredContent: { ...r, cwd } }
  if (!r.ok) result.isError = true
  return result
}

async function callTool(name, args, params) {
  const bad = validateArgs(name, args)
  if (bad) return { isError: true, content: [{ type: 'text', text: bad }], structuredContent: { ok: false, error: 'invalid-args', plain: bad } }
  const cwd = resolveCwd(args, params)
  if (name === 'open_git_panel') {
    const status = await runCli(['status'], cwd)
    if (!status.ok) return toResult(status, cwd)
    const rec = await runCli(['recoveries'], cwd)
    return toResult({
      ok: true, command: 'open_git_panel', snapshot: status.snapshot,
      latestAgentRecovery: status.latestAgentRecovery, recoveries: Array.isArray(rec.recoveries) ? rec.recoveries : [],
    }, cwd)
  }
  return toResult(await runCli(buildArgv(name, args), cwd), cwd)
}

let offersApps = false
const reply = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

function handle(request) {
  if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    reply({ id: null, error: { code: -32600, message: 'Invalid request' } }); return
  }
  if (request.id === undefined) return
  if (typeof request.id !== 'string' && typeof request.id !== 'number') {
    reply({ id: null, error: { code: -32600, message: 'Invalid request identifier' } }); return
  }
  const { id, method, params = {} } = request
  const fail = (code, message) => reply({ id, error: { code, message } })
  if (!params || typeof params !== 'object' || Array.isArray(params)) return fail(-32602, 'Parameters must be an object')
  switch (method) {
    case 'initialize': {
      const mimeTypes = params.capabilities && params.capabilities.extensions &&
        params.capabilities.extensions['io.modelcontextprotocol/ui'] && params.capabilities.extensions['io.modelcontextprotocol/ui'].mimeTypes
      offersApps = Array.isArray(mimeTypes) && mimeTypes.includes('text/html;profile=mcp-app')
      const supported = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']
      return reply({ id, result: {
        protocolVersion: supported.includes(params.protocolVersion) ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'git-save-point', version: '0.2.1' },
      } })
    }
    case 'ping': return reply({ id, result: {} })
    case 'tools/list':
      // 普通 CLI 宿主只暴露只读工具；入口与写操作仅面向声明 MCP Apps 的宿主。
      return reply({ id, result: { tools: offersApps ? tools : tools.filter(tool => !tool._meta) } })
    case 'resources/list':
      return reply({ id, result: { resources: [{ uri: resourceUri, name: 'Git Save Point 面板', mimeType: 'text/html;profile=mcp-app' }] } })
    case 'resources/read': {
      if (params.uri !== resourceUri) return fail(-32602, 'Resource not found')
      return reply({ id, result: { contents: [{ uri: resourceUri, mimeType: 'text/html;profile=mcp-app', text: html,
        _meta: { 'qoder/ui': { availableDisplayModes: ['fullscreen'], preferredDisplayMode: 'fullscreen' } },
      }] } })
    }
    case 'tools/call': {
      const tool = tools.find(item => item.name === params.name)
      if (!tool) return reply({ id, result: { isError: true, content: [{ type: 'text', text: `未知工具：${params.name}` }] } })
      if (tool._meta && !offersApps) {
        return reply({ id, result: { isError: true, content: [{ type: 'text', text: '此操作仅在 Git Save Point 面板中可用。' }] } })
      }
      const args = params.arguments === undefined ? {} : params.arguments
      if (!args || typeof args !== 'object' || Array.isArray(args)) return fail(-32602, 'Tool arguments must be an object')
      callTool(params.name, args, params)
        .then(result => reply({ id, result }))
        .catch(err => reply({ id, result: { isError: true, content: [{ type: 'text', text: String(err && err.message || err) }] } }))
      return
    }
    default: return fail(-32601, 'Method not supported')
  }
}

// stdio 按行承载 JSON；限制输入缓冲，stdout 只走协议输出。
const maxLineBytes = 64 * 1024
let buffer = Buffer.alloc(0)
process.stdin.on('data', chunk => {
  buffer = Buffer.concat([buffer, chunk])
  let end
  while ((end = buffer.indexOf(10)) !== -1) {
    const line = buffer.subarray(0, end)
    buffer = buffer.subarray(end + 1)
    if (line.length > maxLineBytes) { process.stderr.write('Request exceeds the line budget\n'); process.exit(1) }
    if (!line.toString('utf8').trim()) continue
    try { handle(JSON.parse(line.toString('utf8'))) }
    catch { reply({ id: null, error: { code: -32700, message: 'Invalid JSON' } }) }
  }
  if (buffer.length > maxLineBytes) { process.stderr.write('Request exceeds the line budget\n'); process.exit(1) }
})