// 阶段 2：AI 上下文 Prompt 构建器 + 提议「原地微调」替换规则。
// 这里只测纯函数：不启动宿主、不碰 git。
const test = require('node:test')
const assert = require('node:assert/strict')

const P = require('../lib/proposals.cjs')

const LIMIT = 8000

function longText(n = 30000) {
  return '长文本'.repeat(Math.ceil(n / 3)).slice(0, n)
}

test('buildAskContextPrompt：带上问题、页面、分支、选中文件与 diff 片段', () => {
  const prompt = P.buildAskContextPrompt({
    question: '这段改动有没有漏掉关联文件？',
    view: 'files',
    branch: 'feat/login',
    selectedFiles: ['src/a.js', 'src/b.js'],
    diffSnippet: '+ const token = loadToken()',
    commitHash: 'abc1234',
    requestId: 'req-1',
  })
  assert.ok(prompt.includes('这段改动有没有漏掉关联文件？'))
  assert.ok(prompt.includes('feat/login'))
  assert.ok(prompt.includes('src/a.js'))
  assert.ok(prompt.includes('src/b.js'))
  assert.ok(prompt.includes('loadToken'))
  assert.ok(prompt.includes('abc1234'))
  assert.ok(prompt.includes('req-1'))
  assert.ok(prompt.length <= LIMIT)
})

test('buildAskContextPrompt：缺字段时有兜底，超长输入被截断到 8000 内', () => {
  const prompt = P.buildAskContextPrompt({ question: longText(20000), diffSnippet: longText(20000) })
  assert.ok(prompt.length <= LIMIT)
  assert.ok(prompt.includes('（未知）'))
  assert.ok(prompt.includes('只读') || prompt.includes('不要直接执行'))
})

test('buildRefineProposalPrompt：带上原提议、微调要求，并要求整份替换', () => {
  const commits = P.buildRefineProposalPrompt({
    proposalId: 'p-1',
    proposalType: 'commits',
    originalSummary: '后端接口 + 前端页面两组',
    instruction: '合并成一笔提交',
    requestId: 'req-2',
  })
  assert.ok(commits.includes('p-1'))
  assert.ok(commits.includes('后端接口 + 前端页面两组'))
  assert.ok(commits.includes('合并成一笔提交'))
  assert.ok(commits.includes('propose_commits'))
  assert.ok(commits.includes('req-2'))
  assert.ok(commits.includes('完整') || commits.includes('整份'))
  assert.ok(commits.length <= LIMIT)

  const conflict = P.buildRefineProposalPrompt({
    proposalId: 'p-2',
    proposalType: 'conflict',
    originalSummary: '保留双方',
    instruction: '换保守方案，宁可少改',
  })
  assert.ok(conflict.includes('propose_conflict_resolution'))
  assert.ok(conflict.includes('换保守方案，宁可少改'))
  assert.ok(conflict.length <= LIMIT)
})

test('buildRefineProposalPrompt：未知类型与超长输入也不越界', () => {
  const prompt = P.buildRefineProposalPrompt({
    proposalId: 'p-3',
    proposalType: 'action',
    originalSummary: longText(12000),
    instruction: longText(12000),
  })
  assert.ok(prompt.length <= LIMIT)
  assert.ok(prompt.includes('p-3'))
})

test('buildNlOrchestratePrompt：要求用 propose_action 推回确认卡，可多步', () => {
  const prompt = P.buildNlOrchestratePrompt({
    query: '先把改动收起来，然后切到 main 拉一下最新代码',
    branch: 'feat/a',
    summary: { changed: 3, staged: 1, conflicts: 0, untracked: 2 },
    requestId: 'req-3',
  })
  assert.ok(prompt.includes('先把改动收起来'))
  assert.ok(prompt.includes('feat/a'))
  assert.ok(prompt.includes('propose_action'))
  assert.ok(prompt.includes('req-3'))
  assert.ok(prompt.includes('确认'))
  assert.ok(/多步|多次|几步/.test(prompt))
  assert.ok(prompt.length <= LIMIT)
})

test('buildNlOrchestratePrompt：超长指令截断', () => {
  const prompt = P.buildNlOrchestratePrompt({ query: longText(20000), branch: 'main', summary: {} })
  assert.ok(prompt.length <= LIMIT)
})

test('buildSummarizeTurnPrompt：白话总结本轮改动与风险，附恢复点名称', () => {
  const prompt = P.buildSummarizeTurnPrompt({
    branch: 'feat/b',
    summary: { changed: 2, staged: 1, conflicts: 1, untracked: 0 },
    diffSnippet: '- old\n+ new',
    recoveryLabel: 'AI 改码前自动保护点',
  })
  assert.ok(prompt.includes('feat/b'))
  assert.ok(prompt.includes('AI 改码前自动保护点'))
  assert.ok(prompt.includes('+ new'))
  assert.ok(/风险/.test(prompt))
  assert.ok(prompt.length <= LIMIT)
})

test('buildSummarizeTurnPrompt：没有 diff / 恢复点时仍可用', () => {
  const prompt = P.buildSummarizeTurnPrompt({ branch: 'main', summary: { changed: 0 } })
  assert.ok(prompt.includes('main'))
  assert.ok(prompt.length <= LIMIT)
  assert.ok(prompt.length > 0)
})

// ── 原地微调替换：新提议入队时要删掉哪张旧卡 ────────────────────────────────
test('replaceForProposal：普通存档提议替换同任务类型的旧卡', () => {
  const replace = P.replaceForProposal('commits', { taskKind: 'smartSave' })
  assert.equal(replace({ id: 'o1', kind: 'commits', taskKind: 'smartSave' }), true)
  assert.equal(replace({ id: 'o2', kind: 'commits', taskKind: 'reviewChanges' }), false)
  assert.equal(replace({ id: 'o3', kind: 'conflict', path: 'a.js' }), false)
})

test('replaceForProposal：微调后的存档提议删掉被微调的旧卡与其它微调卡', () => {
  const replace = P.replaceForProposal('commits', { refineOf: 'old-1', taskKind: 'refineProposal' })
  assert.equal(replace({ id: 'old-1', kind: 'commits', taskKind: 'smartSave' }), true)
  assert.equal(replace({ id: 'r1', kind: 'commits', taskKind: 'refineProposal' }), true)
  assert.equal(replace({ id: 'other', kind: 'commits', taskKind: 'smartSave' }), false)
  assert.equal(replace({ id: 'cf', kind: 'conflict', path: 'a.js' }), false)
})

test('replaceForProposal：冲突微调即使换了文件也要关掉旧卡，并替换同文件卡', () => {
  const replace = P.replaceForProposal('conflict', { refineOf: 'old-c', path: 'src/a.js' })
  assert.equal(replace({ id: 'old-c', kind: 'conflict', path: 'src/b.js' }), true)
  assert.equal(replace({ id: 'same', kind: 'conflict', path: 'src/a.js' }), true)
  assert.equal(replace({ id: 'other', kind: 'conflict', path: 'src/c.js' }), false)
  assert.equal(replace({ id: 'cm', kind: 'commits', taskKind: 'smartSave' }), false)
})

test('replaceForProposal：没有微调来源时冲突卡只替换同路径', () => {
  const replace = P.replaceForProposal('conflict', { path: 'src/a.js' })
  assert.equal(replace({ id: 'x', kind: 'conflict', path: 'src/a.js' }), true)
  assert.equal(replace({ id: 'y', kind: 'conflict', path: 'src/b.js' }), false)
})

test('replaceForProposal：直连工具的未标记提议仍按仓库覆写旧卡', () => {
  // 有些调用不经过 agentTask（比如测试直接调 git_save_point 工具），没有 taskKind。
  // 旧行为是「同任务类型」即两者都为空，仍然覆盖，避免队列里堆两张互斥的存档卡。
  const replace = P.replaceForProposal('commits', { taskKind: undefined })
  assert.equal(replace({ id: 'u1', kind: 'commits' }), true)
  assert.equal(replace({ id: 'u2', kind: 'commits', taskKind: 'smartSave' }), false)
})

test('commitStyle 注入：smartSave / review / refine(commits) 带上风格规范，conflict 不带', () => {
  const entries = [{ path: 'src/a.js', state: 'modified', adds: 2, dels: 1 }]
  const enPrompt = P.buildSmartSavePrompt({
    cwd: '/repo', branch: 'main', entries, diffSnippets: '+1',
    commitStyle: 'conventional-en',
  })
  assert.match(enPrompt, /Conventional Commits/)
  assert.match(enPrompt, /feat\(auth\)/)

  const customPrompt = P.buildReviewPrompt({
    cwd: '/repo', branch: 'main', entries, diffSnippets: '+1',
    commitStyle: 'custom', commitStyleCustom: '每条以【订单模块】开头',
  })
  assert.match(customPrompt, /用户自定义/)
  assert.match(customPrompt, /每条以【订单模块】开头/)

  const refineCommits = P.buildRefineProposalPrompt({
    proposalId: 'p-1', proposalType: 'commits', originalSummary: '一组', instruction: '重写',
    commitStyle: 'gitmoji',
  })
  assert.match(refineCommits, /Emoji 分类前缀/)

  const refineConflict = P.buildRefineProposalPrompt({
    proposalId: 'p-2', proposalType: 'conflict', originalSummary: '冲突', instruction: '保守',
    commitStyle: 'conventional-en',
  })
  assert.doesNotMatch(refineConflict, /提交说明风格/)
})
