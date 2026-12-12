'use strict'
// ─────────────────────────────────────────────────────────────────────────────
// Git Save Point · 冲突解析层 (conflict.cjs)
//
// 纯函数：识别合并冲突标记块，并把用户的选择结构化写回文本。
// 不碰文件系统、不碰 git —— 便于单测，也便于在宿主里到处复用。
//
// 支持两种常见形态：
//   1) 两段式
//        <<<<<<< HEAD
//        ours
//        =======
//        theirs
//        >>>>>>> feature
//   2) diff3 / merge.conflictStyle=diff3 三段式
//        <<<<<<< HEAD
//        ours
//        ||||||| merged common ancestors
//        base
//        =======
//        theirs
//        >>>>>>> feature
// ─────────────────────────────────────────────────────────────────────────────

const MARKERS = {
  ours: /^<{7}(?:\s(.*))?$/,
  base: /^\|{7}(?:\s(.*))?$/,
  sep: /^={7}\s*$/,
  theirs: /^>{7}(?:\s(.*))?$/,
}

const CHOICES = ['ours', 'theirs', 'both', 'base', 'custom']

/**
 * 解析文本中的全部冲突块。
 * 行号为 1 起始（与编辑器一致），`body` 行数组保留原文（不含标记行）。
 */
function parseConflicts(text) {
  const lines = String(text == null ? '' : text).split('\n')
  const blocks = []
  let cur = null

  function finish(endLine, unclosed = false) {
    cur.endLine = endLine
    cur.kind = cur.base ? 'diff3' : 'two-way'
    if (unclosed) cur.unclosed = true
    cur.oursText = cur.ours.join('\n')
    cur.theirsText = cur.theirs.join('\n')
    cur.baseText = cur.base ? cur.base.join('\n') : ''
    cur.lines = cur.endLine - cur.startLine + 1
    blocks.push(cur)
    cur = null
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].replace(/\r$/, '')
    const m = MARKERS.ours.exec(line)
    if (m) {
      // 不能用下一块的结束标记闭合上一块，否则两块之间的正文也会被替换。
      if (cur) finish(i, true)
      cur = {
        id: blocks.length,
        index: blocks.length,
        startLine: i + 1,
        endLine: 0,
        oursLabel: (m[1] || '').trim(),
        baseLabel: '',
        theirsLabel: '',
        ours: [],
        base: null,
        theirs: [],
        state: 'ours',
      }
      continue
    }
    if (!cur) continue
    if (cur.state === 'ours') {
      const mb = MARKERS.base.exec(line)
      if (mb) {
        cur.state = 'base'
        cur.base = []
        cur.baseLabel = (mb[1] || '').trim()
        continue
      }
      if (MARKERS.sep.test(line)) {
        cur.state = 'theirs'
        continue
      }
      cur.ours.push(line)
      continue
    }
    if (cur.state === 'base') {
      if (MARKERS.sep.test(line)) {
        cur.state = 'theirs'
        continue
      }
      cur.base.push(line)
      continue
    }
    const mt = MARKERS.theirs.exec(line)
    if (mt) {
      cur.theirsLabel = (mt[1] || '').trim()
      finish(i + 1)
      continue
    }
    cur.theirs.push(line)
  }

  // 未闭合的块也报出来（文件被截断/手写错误时很有用）。
  if (cur) finish(lines.length, true)

  return { count: blocks.length, blocks, hasConflict: blocks.length > 0 }
}

function unclosedError(parsed) {
  const block = parsed.blocks.find(b => b.unclosed)
  return block && { reason: 'unclosed', blockId: block.id, startLine: block.startLine }
}

/** 只回答"这个文件还有没有冲突"，用于列表徽标。 */
function conflictCount(text) {
  return parseConflicts(text).count
}

function pick(block, choice) {
  const ours = block.ours || []
  const theirs = block.theirs || []
  const base = block.base || []
  switch (choice) {
    case 'ours':
      return ours
    case 'theirs':
      return theirs
    case 'both':
      return ours.concat(theirs)
    case 'base':
      return base
    default:
      return ours
  }
}

/** 把 AI 融合后的代码规范成行数组：空字符串代表整块删除。 */
function customLines(customText) {
  const normalized = String(customText).replace(/\r\n/g, '\n')
  return normalized === '' ? [] : normalized.split('\n')
}

/**
 * 把第 `blockId` 个冲突块替换为所选内容，返回新文本。
 * 找不到该块时原样返回（并带上 `changed:false`）。
 *
 * `choice` 额外支持 `'custom'`：用 `customText` 作为整块内容（AI 融合结果）。
 */
function resolveBlock(text, blockId, choice, customText) {
  if (!CHOICES.includes(choice)) {
    return { ok: false, text, changed: false, reason: 'bad-choice' }
  }
  if (choice === 'custom' && typeof customText !== 'string') {
    return { ok: false, text, changed: false, reason: 'bad-custom' }
  }
  const source = String(text == null ? '' : text)
  const parsed = parseConflicts(source)
  const error = unclosedError(parsed)
  if (error) return { ok: false, text: source, changed: false, ...error }
  const block = parsed.blocks.find(b => b.id === Number(blockId))
  if (!block) return { ok: false, text: source, changed: false, reason: 'not-found' }

  const lines = source.split('\n')
  const start = block.startLine - 1
  const end = block.endLine // 独占
  const replacement = choice === 'custom' ? customLines(customText) : pick(block, choice)
  const next = lines.slice(0, start).concat(replacement, lines.slice(end))
  return {
    ok: true,
    text: next.join('\n'),
    changed: true,
    resolved: { id: block.id, choice, removedLines: end - start, addedLines: replacement.length },
    remaining: conflictCount(next.join('\n')),
  }
}

/**
 * 批量解决多个冲突块。
 *
 * 关键点：按 blockId 降序应用。先替换文件末尾的块，前面块的行号就不会漂移。
 * 同一 blockId 重复出现时以最后一条为准；非法 decision 记入 failed，不影响其余块。
 */
function resolveBlocks(text, decisions) {
  const source = String(text == null ? '' : text)
  const parsed = parseConflicts(source)
  const initialRemaining = parsed.count
  const error = unclosedError(parsed)
  if (error) return { ok: false, text: source, applied: [], failed: [error], remaining: initialRemaining, ...error }
  if (!Array.isArray(decisions) || decisions.length === 0) {
    return {
      ok: false,
      text: source,
      applied: [],
      failed: [{ blockId: null, reason: 'bad-decisions' }],
      remaining: initialRemaining,
    }
  }

  const failed = []
  const byId = new Map()
  for (const raw of decisions) {
    const decision = raw && typeof raw === 'object' ? raw : {}
    const blockId = Number(decision.blockId)
    if (!Number.isInteger(blockId) || blockId < 0) {
      failed.push({ blockId: decision.blockId, reason: 'bad-block-id' })
      continue
    }
    if (!CHOICES.includes(decision.choice)) {
      failed.push({ blockId, reason: 'bad-choice' })
      continue
    }
    if (decision.choice === 'custom' && typeof decision.customText !== 'string') {
      failed.push({ blockId, reason: 'bad-custom' })
      continue
    }
    byId.set(blockId, {
      blockId,
      choice: decision.choice,
      customText: decision.customText,
    })
  }

  const applied = []
  let out = source
  const ordered = [...byId.values()].sort((a, b) => b.blockId - a.blockId)
  for (const decision of ordered) {
    const result = resolveBlock(out, decision.blockId, decision.choice, decision.customText)
    if (!result.ok) {
      failed.push({ blockId: decision.blockId, reason: result.reason })
      continue
    }
    out = result.text
    applied.push({
      blockId: decision.blockId,
      choice: decision.choice,
      addedLines: result.resolved.addedLines,
      removedLines: result.resolved.removedLines,
    })
  }

  return {
    ok: failed.length === 0,
    text: out,
    applied,
    failed,
    remaining: conflictCount(out),
  }
}

/** 一次性把全部冲突块按同一选择解决（"全保留我的"这种懒人按钮）。 */
function resolveAll(text, choice) {
  let out = String(text == null ? '' : text)
  let guard = 0
  while (conflictCount(out) > 0 && guard < 500) {
    const r = resolveBlock(out, 0, choice)
    if (!r.ok) return { ...r, rounds: guard, remaining: conflictCount(out) }
    out = r.text
    guard += 1
  }
  return { ok: true, text: out, remaining: conflictCount(out), rounds: guard }
}

/** 给 UI 用的摘要：每块的首行预览 + 行数。 */
function summarize(text) {
  const parsed = parseConflicts(text)
  return {
    count: parsed.count,
    blocks: parsed.blocks.map(b => ({
      id: b.id,
      startLine: b.startLine,
      endLine: b.endLine,
      lines: b.lines,
      kind: b.kind,
      oursLabel: b.oursLabel,
      theirsLabel: b.theirsLabel,
      oursLines: b.ours.length,
      theirsLines: b.theirs.length,
      baseLines: b.base ? b.base.length : 0,
      oursPreview: (b.ours[0] || '').slice(0, 120),
      theirsPreview: (b.theirs[0] || '').slice(0, 120),
      unclosed: Boolean(b.unclosed),
    })),
  }
}

/** 生成一段给 AI 的诊断材料：文件路径 + 冲突块原文（截断到安全长度）。 */
function buildDiagnosisPrompt(input = {}) {
  const path = String(input.path || '（未知文件）')
  const count = Number(input.count || 0)
  const text = String(input.text || '')
  const excerpt = text.length > 4000 ? `${text.slice(0, 4000)}\n…（已截断）` : text
  return [
    `我在合并时遇到 Git 冲突，需要你帮我解决。文件：${path}`,
    count > 0 ? `一共 ${count} 个冲突块。` : '',
    '下面是带冲突标记的原文（<<<<<<< 是我的当前进度，======= 之后是对方分支，||||||| 是共同祖先）：',
    '```',
    excerpt,
    '```',
    '请告诉我每个冲突块应该保留哪一边（或怎么合并），并给出最终可以直接写入文件的完整内容。',
    '注意：保留文件里与本次冲突无关的部分，不要顺带改动其他代码。',
  ]
    .filter(Boolean)
    .join('\n')
}

module.exports = {
  parseConflicts,
  conflictCount,
  resolveBlock,
  resolveBlocks,
  resolveAll,
  summarize,
  buildDiagnosisPrompt,
  CHOICES,
}
