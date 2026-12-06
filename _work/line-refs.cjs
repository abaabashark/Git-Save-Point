const fs = require('fs')
const want = {
  'lib/intent.cjs': ['async function makeRecovery', 'async function applyRecovery', 'async function recoveryDetail', 'async function pruneToTree', 'function pickChanged', 'async function executePlan', 'function isDangerous', 'function buildPlan'],
  'lib/git-model.cjs': ['function accumulateStats', 'function buildTree'],
  'lib/service.cjs': ['async function stashList', 'async function stashDetail', 'async function repoConfig', 'async function branchSwitchHint'],
  'lib/commit-message.cjs': ['function commitEntries', 'function generateCommitMessage'],
  'lib/git-exec.cjs': ['identity-missing', 'no-push-destination', 'function translateGitError'],
  'index.js': ["case 'plan'", "case 'execute'", "case 'recoveryDetail'", "case 'stashList'", "case 'repoConfig'"],
  'client.js': ['function storeFor', 'function tl(', 'function buildSubTree', 'function normalizeNewFileDiff', 'const CONFLICT_LINE_RE', 'function ActionCard', 'function ActionsBar', 'function StashPanel', 'function BranchBar', 'function ConfigFix', 'function RecoveryPanel', 'const GG_CSS'],
}
for (const [f, names] of Object.entries(want)) {
  const lines = fs.readFileSync(f, 'utf8').split('\n')
  const hits = []
  for (const n of names) {
    const idx = lines.findIndex(l => l.includes(n))
    hits.push(n.replace(/^(async )?function |^case |^const /, '').slice(0, 22) + '@' + (idx + 1))
  }
  console.log(f + ': ' + hits.join(', '))
}
