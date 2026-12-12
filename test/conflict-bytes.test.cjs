'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const C = require('../lib/conflict.cjs')

const diff3 = '<<<<<<< HEAD\r\n本地1\r\n本地2\r\n||||||| common\r\n原1\r\n原2\r\n=======\r\n对方1\r\n对方2\r\n>>>>>>> side'

test('diff3 各选择保留 CRLF 和文件末尾是否换行，融合文本不额外添加空行', () => {
  for (const suffix of ['', '\r\n', '\r\n尾行']) {
    for (const [choice, expected] of [
      ['ours', '本地1\r\n本地2'],
      ['theirs', '对方1\r\n对方2'],
      ['both', '本地1\r\n本地2\r\n对方1\r\n对方2'],
      ['base', '原1\r\n原2'],
      ['custom', '合并1\r\n合并2'],
    ]) {
      const source = '头部\r\n' + diff3 + suffix
      const result = C.resolveBlock(source, 0, choice, '合并1\n合并2\n')
      assert.deepEqual(Buffer.from(result.text), Buffer.from('头部\r\n' + expected + suffix), choice)
    }
  }
  assert.equal(C.resolveBlock('头部\r\n' + diff3, 0, 'custom', '').text, '头部')
})

test('混合行尾逐行保留，批量融合按各块本地的行尾写回', () => {
  const mixed = diff3.replace('本地1\r\n', '本地1\n').replace('对方2\r\n', '对方2\n')
  const source = 'start\n' + mixed + '\r\n中间\r\n' + diff3.replaceAll('\r\n', '\n') + '\nend'
  const result = C.resolveBlocks(source, [
    { blockId: 0, choice: 'both' },
    { blockId: 1, choice: 'custom', customText: 'A\r\nB' },
  ])
  assert.equal(result.text, 'start\n本地1\n本地2\r\n对方1\r\n对方2\n中间\r\nA\nB\nend')
})

test('摘要包含完整的双方与祖先，块标识依赖原始内容和行尾，不依赖位置', () => {
  const block = C.summarize('start\n' + diff3).blocks[0]
  assert.equal(block.oursText, '本地1\n本地2')
  assert.equal(block.theirsText, '对方1\n对方2')
  assert.equal(block.baseLabel, 'common')
  assert.equal(block.baseText, '原1\n原2')
  const key = text => C.parseConflicts(text).blocks[0].blockKey
  assert.equal(block.blockKey, key(diff3))
  for (const other of [diff3 + '\n', diff3.replace('原2', '原3'), diff3.replace('side', 'branch'), diff3.replace('\r\n', '\n')]) {
    assert.notEqual(key(other), block.blockKey)
  }
})

test('批次中块内容已变或融合又生成冲突时，整批不应用且保留原始字节', () => {
  const source = diff3 + '\n' + diff3
  for (const second of [
    { blockId: 1, choice: 'theirs', blockKey: C.parseConflicts(diff3.replace('原1', '过期')).blocks[0].blockKey },
    { blockId: 1, choice: 'custom', customText: diff3 },
    { blockId: 1, choice: 'custom', customText: '<<<<<<< HEAD\r' },
  ]) {
    const out = C.resolveBlocks(source, [{ blockId: 0, choice: 'ours' }, second])
    assert.equal(out.ok, false)
    assert.equal(out.remaining, 2)
    assert.equal(out.text, source)
    assert.deepEqual(out.applied, [])
    assert.equal(out.failed[0].blockId, 1)
  }
})

test('非法块编号不隐式转换为首块或抛异常', () => {
  for (const blockId of [null, false, '', { toString: null }]) {
    const result = C.resolveBlock(diff3, blockId, 'ours')
    assert.equal(result.ok, false)
    assert.equal(result.text, diff3)
  }
})

test('501 块分两轮处理，第一轮精确保留第 501 块并能继续选择另一侧', () => {
  const first500 = '<<<<<<< HEAD\r\nkeep\r\n=======\r\ndrop\r\n>>>>>>> side\r\n'.repeat(500)
  const first = C.resolveAll(first500 + diff3, 'ours')
  assert.equal(first.partial, true)
  assert.equal(first.rounds, 500)
  assert.equal(first.remaining, 1)
  assert.equal(first.text, 'keep\r\n'.repeat(500) + diff3)
  const last = C.resolveAll(first.text, 'theirs')
  assert.equal(last.partial, false)
  assert.equal(last.rounds, 1)
  assert.equal(last.remaining, 0)
  assert.equal(last.text, 'keep\r\n'.repeat(500) + '对方1\r\n对方2')
})

test('变基诊断不颠倒上游与正在重放的本地提交', () => {
  const prompt = C.buildDiagnosisPrompt({ text: diff3, rebasing: true })
  assert.match(prompt, /<<<<<<<.*上游.*=======.*重放.*本地提交/)
  assert.doesNotMatch(prompt, /我的当前进度|对方分支/)
})
