'use strict'
// 存档前安检：只做判断，不碰工作区，也不执行 git。
// 目标是把新手最常踩的三类坑（密钥/隐私文件、超大文件、构建垃圾）在存档前拦下来。
const fs = require('node:fs')
const path = require('node:path')

const LARGE_LIMIT = 10 * 1024 * 1024

const SECRET_BASENAMES = new Set(['id_rsa', 'id_dsa', 'id_ed25519', 'id_ecdsa'])
const JUNK_SEGMENTS = new Set(['node_modules', 'dist', 'build'])
const REASONS = {
  secret: '可能是密钥或隐私配置文件，存档并上传后容易被别人看到。',
  large: '文件超过 10 MB，存进仓库会让之后每次下载都变慢。',
  junk: '这是构建产物或系统临时文件，通常不需要存进仓库。',
}

function normalize(filePath) {
  return String(filePath == null ? '' : filePath)
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .trim()
}

function basenameOf(rel) {
  const parts = rel.split('/')
  return parts[parts.length - 1] || ''
}

function isSecretPath(rel) {
  const base = basenameOf(rel)
  const lowerBase = base.toLowerCase()
  if (lowerBase === '.env') return true
  if (lowerBase.startsWith('.env.') && lowerBase !== '.env.example') return true
  if (/\.(pem|key)$/i.test(base)) return true
  if (SECRET_BASENAMES.has(lowerBase)) return true
  return /secret|credential/i.test(base)
}

function isJunkPath(rel) {
  const parts = rel.split('/')
  if (parts.some(part => JUNK_SEGMENTS.has(part))) return true
  const base = parts[parts.length - 1] || ''
  return base === '.DS_Store' || /\.log$/i.test(base)
}

function fileSize(stat, absPath) {
  try {
    const info = stat(absPath)
    const size = typeof info === 'number' ? info : info && info.size
    return Number.isFinite(size) ? size : null
  } catch {
    return null
  }
}

/**
 * 扫描待存档文件，返回 { safe, warnings }。
 * warnings: [{ path, reason, category: 'secret'|'large'|'junk', sizeBytes }]
 * opts.stat 可注入（测试用），默认 fs.statSync；opts.maxBytes 默认 10 MB。
 */
function scanPreSaveFiles(files, repoRoot, opts = {}) {
  const root = path.resolve(String(repoRoot || process.cwd()))
  const stat = typeof opts.stat === 'function' ? opts.stat : p => fs.statSync(p)
  const maxBytes = Number.isFinite(opts.maxBytes) ? Number(opts.maxBytes) : LARGE_LIMIT
  const seen = new Set()
  const warnings = []

  for (const file of Array.isArray(files) ? files : []) {
    const entry = typeof file === 'string' ? { path: file } : (file || {})
    if (!entry || entry.dir || entry.ignored) continue
    const rel = normalize(entry.path)
    if (!rel || seen.has(rel)) continue
    seen.add(rel)

    const absPath = path.isAbsolute(rel) ? rel : path.join(root, rel)
    const sizeBytes = fileSize(stat, absPath)
    let category = ''
    if (isSecretPath(rel)) category = 'secret'
    else if (sizeBytes !== null && sizeBytes > maxBytes) category = 'large'
    else if (isJunkPath(rel)) category = 'junk'
    if (!category) continue
    warnings.push({ path: rel, reason: REASONS[category], category, sizeBytes })
  }

  return { safe: warnings.length === 0, warnings }
}

module.exports = { scanPreSaveFiles, LARGE_LIMIT, isSecretPath, isJunkPath }
