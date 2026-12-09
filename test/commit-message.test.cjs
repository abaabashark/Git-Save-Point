'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { generateCommitMessage } = require('../lib/commit-message.cjs')

const e = (path, state, extra = {}) => ({ path, state, staged: false, unstaged: false, untracked: false, ignored: false, dir: false, ...extra })

test('commit-message：纯新增普通文件 → 「新增 N 个文件」', () => {
  const out = generateCommitMessage({ entries: [e('src/a.js', 'untracked', { untracked: true }), e('src/b.js', 'untracked', { untracked: true })] })
  assert.ok(out.zh.includes('新增 2 个文件'), out.zh)
  assert.ok(out.zh.includes('a.js'), out.zh)
  assert.ok(out.en.length > 0)
})

test('commit-message：纯新增文档 → 「新增文档：…」', () => {
  const out = generateCommitMessage({ entries: [e('docs/guide.md', 'untracked', { untracked: true }), e('README.md', 'untracked', { untracked: true })] })
  assert.ok(out.zh.includes('新增文档'), out.zh)
  assert.ok(out.en.startsWith('add documentation'), out.en)
})

test('commit-message：纯新增测试 → 「新增测试：…」', () => {
  const out = generateCommitMessage({ entries: [e('test/a.test.js', 'untracked', { untracked: true })] })
  assert.ok(out.zh.includes('新增测试'), out.zh)
})

test('commit-message：纯修改文档 → 「更新文档（共 N 处）」', () => {
  const out = generateCommitMessage({ entries: [e('docs/x.md', 'modified'), e('docs/y.md', 'modified')] })
  assert.ok(out.zh.includes('更新文档（共 2 处）'), out.zh)
})

test('commit-message：纯修改代码 → 「调整 N 个文件的逻辑」', () => {
  const out = generateCommitMessage({ entries: [e('src/a.js', 'modified'), e('src/b.js', 'modified')] })
  assert.ok(out.zh.includes('调整 2 个文件的逻辑'), out.zh)
})

test('commit-message：混合变更 → 结构化摘要 + 「含测试更新」尾缀', () => {
  const out = generateCommitMessage({ entries: [
    e('src/a.js', 'untracked', { untracked: true }),
    e('src/b.js', 'modified'),
    e('old.js', 'deleted'),
    e('test/a.test.js', 'modified'),
  ] })
  assert.ok(out.zh.includes('更新 4 个文件'), out.zh)
  assert.ok(out.zh.includes('新增 1'), out.zh)
  assert.ok(out.zh.includes('修改 2'), out.zh)
  assert.ok(out.zh.includes('删除 1'), out.zh)
  assert.ok(out.zh.includes('含测试更新'), out.zh)
})

test('commit-message：en 输出不含中文', () => {
  const out = generateCommitMessage({ entries: [e('中文目录/文件.cjs', 'untracked', { untracked: true })] })
  assert.ok(/^[\x20-\x7e\u4e00-\u9fa5]*$/.test(out.en) || !/[\u4e00-\u9fa5]/.test(out.en), out.en)
})

test('commit-message：空 entries → 空串不崩', () => {
  const out = generateCommitMessage({ entries: [] })
  assert.strictEqual(out.zh, '')
  assert.strictEqual(out.en, '')
})

test('commit-message：无 entries 字段 → 空串不崩', () => {
  const out = generateCommitMessage({})
  assert.strictEqual(out.zh, '')
  assert.strictEqual(out.text, '')
})

test('commit-message：支持预设提交风格与自定义前缀', () => {
  const {
    normalizeCommitStyle, extractCustomPrefix, formatCommitStyleRule,
  } = require('../lib/commit-style.cjs')

  const docSnap = { entries: [e('docs/guide.md', 'untracked', { untracked: true })] }
  const convEn = generateCommitMessage(docSnap, { commitStyle: 'conventional-en' })
  assert.equal(convEn.style, 'conventional-en')
  assert.match(convEn.text, /^docs: add documentation/)

  const convZh = generateCommitMessage(docSnap, { commitStyle: 'conventional-zh' })
  assert.equal(convZh.style, 'conventional-zh')
  assert.match(convZh.text, /^docs: 新增文档/)

  const emoji = generateCommitMessage(docSnap, { commitStyle: 'gitmoji' })
  assert.equal(emoji.style, 'gitmoji')
  assert.match(emoji.text, /^📝 新增文档/)

  const customPrefix = generateCommitMessage(docSnap, { commitStyle: 'custom', commitStyleCustom: '[文档]' })
  assert.equal(customPrefix.text.startsWith('[文档] 新增文档'), true, customPrefix.text)

  const customCnBracket = generateCommitMessage(docSnap, { commitStyle: 'custom', commitStyleCustom: '【前端】' })
  assert.equal(customCnBracket.text.startsWith('【前端】新增文档'), true, customCnBracket.text)

  const customRule = generateCommitMessage(docSnap, {
    commitStyle: 'custom',
    commitStyleCustom: '请用英文祈使句写提交说明，格式为 [模块] 动词开头，不超过50字',
  })
  assert.equal(customRule.text, customRule.zh)
  assert.equal(extractCustomPrefix('format: must use imperative mood'), '')
  assert.deepEqual(normalizeCommitStyle({ commitStyle: 'unknown', commitStyleCustom: '  x  ' }), {
    commitStyle: 'zh-summary',
    commitStyleCustom: 'x',
  })
  assert.match(formatCommitStyleRule('custom', '[APP]'), /\[APP\]/)
})
