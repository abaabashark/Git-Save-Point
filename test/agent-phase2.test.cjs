// 阶段 2：AI 交互闭环的宿主路由契约。
// 端到端验证 4 种新 agentTask（askContext / refineProposal / nlOrchestrate /
// summarizeAgentTurn）与「微调后旧提议卡被替换」的真实队列行为。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')

const ENTRY = path.join(__dirname, '..', 'index.js')
const loadMod = () => import(pathToFileURL(ENTRY).href)
process.env.GIT_SAVE_POINT_NO_WATCH = '1'

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' })
}

function makeRepo(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsp-phase2-'))
  git(root, ['init', '-q'])
  git(root, ['config', 'user.name', 'Tester'])
  git(root, ['config', 'user.email', 'tester@example.com'])
  git(root, ['config', 'commit.gpgsign', 'false'])
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content)
  }
  return root
}

function mountHost(root) {
  const routes = []
  const tools = []
  const ctx = {
    sessions: { get: () => undefined },
    workingDirectory: { defaultDirectory: root },
    connection: { fetch: { register(spec) { routes.push(spec); return () => {} } } },
    tools: {
      register(definition) {
        tools.push({ definition })
        return () => {}
      },
    },
    on() { return () => {} },
    agents: { currentInitiator() { return { followup() {} } } },
    effect(fn) { const dispose = fn(); return () => { if (dispose) dispose() } },
  }
  return { ctx, routes, tools }
}

async function startHost(root) {
  const mod = await loadMod()
  const host = mountHost(root)
  mod.apply(host.ctx)
  const call = body => host.routes[0].fetch({ json: async () => body }).then(r => r.json())
  return { mod, call, ...host }
}

test('askContext 预览：带上问题、页面、选中文件与只读约束', async () => {
  const root = makeRepo({ 'a.txt': 'a\n' })
  const { call } = await startHost(root)
  const out = await call({
    action: 'agentTask', kind: 'askContext', preview: true,
    question: '这次改动有漏改吗？', view: 'files', branch: 'main', selectedFiles: ['a.txt', 'b.txt'],
  })
  assert.equal(out.ok, true)
  assert.equal(out.preview, true)
  assert.ok(out.prompt.includes('这次改动有漏改吗？'))
  assert.ok(out.prompt.includes('a.txt'))
  assert.match(out.prompt, /只读/)
})

test('nlOrchestrate 预览：明确要求用 propose_action 推回确认卡', async () => {
  const root = makeRepo({ 'a.txt': 'a\n' })
  const { call } = await startHost(root)
  const out = await call({
    action: 'agentTask', kind: 'nlOrchestrate', preview: true,
    query: '把改动整理成两笔提交，然后推送到云端',
  })
  assert.equal(out.ok, true)
  assert.match(out.prompt, /propose_action/)
  assert.match(out.prompt, /确认卡/)
})

test('summarizeAgentTurn 预览：白话总结本轮改动与风险', async () => {
  const root = makeRepo({ 'a.txt': 'changed\n' })
  const { call } = await startHost(root)
  const out = await call({
    action: 'agentTask', kind: 'summarizeAgentTurn', preview: true,
    diffSnippet: '+changed', recoveryLabel: 'AI 保护点',
  })
  assert.equal(out.ok, true)
  assert.match(out.prompt, /风险/)
  assert.ok(out.prompt.includes('AI 保护点'))
})

test('refineProposal：AI 回推的新提议替换被微调的旧卡，而不是并排两张', async () => {
  const root = makeRepo({ 'base.txt': 'base\n' })
  git(root, ['add', '-A'])
  git(root, ['commit', '-q', '-m', 'chore: base'])
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n')
  fs.writeFileSync(path.join(root, 'b.txt'), 'b\n')
  const { call, tools } = await startHost(root)
  const def = tools[0].definition

  // 提议必须来自同一个会话队列，微调时才能找回它。
  const seed = await call({ action: 'agentTask', kind: 'smartSave', sessionId: 's-phase2' })
  assert.equal(seed.ok, true)
  const execCtx = { sessionId: 's-phase2' }
  const first = await def.execute({
    action: 'propose_commits',
    requestId: seed.requestId,
    summary: '只存 a',
    groups: [{ message: 'feat: a', paths: ['a.txt'] }],
  }, execCtx)
  assert.equal(first.ok, true)

  const task = await call({
    action: 'agentTask', kind: 'refineProposal', sessionId: 's-phase2',
    proposalId: first.proposalId, instruction: '再拆细一点，把 b 也单独一笔',
  })
  assert.equal(task.ok, true)
  assert.ok(task.requestId)
  assert.match(task.prompt, /再拆细一点/)

  const refined = await def.execute({
    action: 'propose_commits',
    requestId: task.requestId,
    summary: '拆成两笔',
    groups: [
      { message: 'feat: a', paths: ['a.txt'] },
      { message: 'feat: b', paths: ['b.txt'] },
    ],
  }, execCtx)
  assert.equal(refined.ok, true)
  assert.notEqual(refined.proposalId, first.proposalId)

  const snap = await call({ action: 'snapshot', sessionId: 's-phase2' })
  const commits = snap.proposals.filter(p => p.kind === 'commits')
  assert.equal(commits.length, 1)
  assert.equal(commits[0].id, refined.proposalId)
  assert.equal(commits[0].summary, '拆成两笔')
  assert.equal(commits[0].groups.length, 2)
})
