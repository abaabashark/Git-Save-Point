// 冲突解析层单测：纯函数，不碰文件系统。
const test = require('node:test')
const assert = require('node:assert/strict')
const C = require('../lib/conflict.cjs')

const TWO_WAY = [
  'line one',
  '<<<<<<< HEAD',
  'my change',
  '=======',
  'their change',
  '>>>>>>> feature/other',
  'line two',
].join('\n')

const DIFF3 = [
  'a',
  '<<<<<<< HEAD',
  'ours-1',
  'ours-2',
  '||||||| merged common ancestors',
  'base-1',
  '=======',
  'theirs-1',
  '>>>>>>> topic',
  'b',
].join('\n')

test('解析两段式冲突：行号、标签、两侧内容', () => {
  const parsed = C.parseConflicts(TWO_WAY)
  assert.equal(parsed.count, 1)
  assert.equal(parsed.hasConflict, true)
  const b = parsed.blocks[0]
  assert.equal(b.startLine, 2)
  assert.equal(b.endLine, 6)
  assert.equal(b.kind, 'two-way')
  assert.equal(b.oursLabel, 'HEAD')
  assert.equal(b.theirsLabel, 'feature/other')
  assert.deepEqual(b.ours, ['my change'])
  assert.deepEqual(b.theirs, ['their change'])
})

test('解析 diff3 三段式：base 段被单独保留', () => {
  const b = C.parseConflicts(DIFF3).blocks[0]
  assert.equal(b.kind, 'diff3')
  assert.deepEqual(b.ours, ['ours-1', 'ours-2'])
  assert.deepEqual(b.base, ['base-1'])
  assert.deepEqual(b.theirs, ['theirs-1'])
  assert.equal(b.baseLabel, 'merged common ancestors')
})

test('没有冲突标记时 count 为 0', () => {
  assert.equal(C.parseConflicts('just a normal file\n').count, 0)
  assert.equal(C.conflictCount('=======\nnot a marker\n'), 0)
  // 六个等号不是合法分隔行（必须是 7 个）
  assert.equal(C.parseConflicts('<<<<<<< HEAD\nx\n======\ny\n>>>>>>> b\n').blocks[0].unclosed, true)
})

test('未闭合的冲突块也会报出来（文件被截断）', () => {
  const parsed = C.parseConflicts('<<<<<<< HEAD\nonly ours\n')
  assert.equal(parsed.count, 1)
  assert.equal(parsed.blocks[0].unclosed, true)
})

test('resolveBlock：保留我的 / 保留对方 / 两者都留', () => {
  const ours = C.resolveBlock(TWO_WAY, 0, 'ours')
  assert.equal(ours.ok, true)
  assert.equal(ours.text, 'line one\nmy change\nline two')
  assert.equal(ours.remaining, 0)

  const theirs = C.resolveBlock(TWO_WAY, 0, 'theirs')
  assert.equal(theirs.text, 'line one\ntheir change\nline two')

  const both = C.resolveBlock(TWO_WAY, 0, 'both')
  assert.equal(both.text, 'line one\nmy change\ntheir change\nline two')
})

test('resolveBlock：diff3 还能选共同祖先', () => {
  const r = C.resolveBlock(DIFF3, 0, 'base')
  assert.equal(r.text, 'a\nbase-1\nb')
})

test('resolveBlock：非法选择与不存在的块都安全失败', () => {
  const bad = C.resolveBlock(TWO_WAY, 0, 'nonsense')
  assert.equal(bad.ok, false)
  assert.equal(bad.reason, 'bad-choice')
  const missing = C.resolveBlock(TWO_WAY, 9, 'ours')
  assert.equal(missing.ok, false)
  assert.equal(missing.reason, 'not-found')
})

test('resolveAll 一次解决多个块并报告剩余', () => {
  const text = `${TWO_WAY}\nmid\n${TWO_WAY}`
  const all = C.resolveAll(text, 'theirs')
  assert.equal(all.remaining, 0)
  assert.equal(all.text.includes('<<<<<<<'), false)
  assert.equal(all.text.match(/their change/g).length, 2)
})

test('summarize 给 UI 的摘要包含预览与行数', () => {
  const s = C.summarize(DIFF3)
  assert.equal(s.count, 1)
  const b = s.blocks[0]
  assert.equal(b.oursLines, 2)
  assert.equal(b.theirsLines, 1)
  assert.equal(b.baseLines, 1)
  assert.equal(b.oursPreview, 'ours-1')
  assert.equal(b.kind, 'diff3')
})

test('buildDiagnosisPrompt 带上路径、块数与原文，并截断超长内容', () => {
  const prompt = C.buildDiagnosisPrompt({ path: 'src/中文 文件.js', count: 2, text: TWO_WAY })
  assert.match(prompt, /src\/中文 文件\.js/)
  assert.match(prompt, /一共 2 个冲突块/)
  assert.match(prompt, /<<<<<<< HEAD/)
  assert.match(prompt, /不要顺带改动其他代码/)

  const huge = C.buildDiagnosisPrompt({ path: 'a.js', count: 1, text: 'x'.repeat(6000) })
  assert.ok(huge.length < 6000)
  assert.match(huge, /已截断/)
})
