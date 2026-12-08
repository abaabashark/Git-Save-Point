// 存档前安检：纯函数测试，不依赖真实文件系统（用 opts.stat 注入体积）。
// 覆盖：密钥/隐私文件、超大文件、构建垃圾、目录/忽略/重复路径、自定义阈值。
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { scanPreSaveFiles } = require('../lib/safety-scan.cjs')

test('安检：识别密钥与隐私文件，同时放过 .env.example', () => {
  const files = [
    '.env',
    '.env.local',
    '.env.example',
    'certs/server.pem',
    'certs/server.key',
    'keys/id_rsa',
    'config/credentials.json',
    'notes/my-secret-plan.txt',
    'src/app.js',
    'README.md',
  ]
  const out = scanPreSaveFiles(files, process.cwd(), { stat: () => ({ size: 10 }) })
  const paths = out.warnings.map(w => w.path)
  assert.equal(out.safe, false)
  for (const p of ['.env', '.env.local', 'certs/server.pem', 'certs/server.key', 'keys/id_rsa', 'config/credentials.json', 'notes/my-secret-plan.txt']) {
    assert.ok(paths.includes(p), '应拦下 ' + p)
  }
  assert.ok(!paths.includes('.env.example'), '.env.example 是模板，不该拦')
  assert.ok(!paths.includes('src/app.js'))
  assert.ok(!paths.includes('README.md'))
  for (const w of out.warnings) {
    assert.equal(w.category, 'secret')
    assert.equal(typeof w.reason, 'string')
    assert.ok(w.reason.length > 0)
  }
})

test('安检：识别超过 10MB 的大文件，恰好 10MB 不报', () => {
  const limit = 10 * 1024 * 1024
  const sizes = {
    'video.mp4': limit + 1,
    'exact.bin': limit,
    'nested.zip': limit + 2048,
  }
  const files = ['video.mp4', 'exact.bin', 'dir/nested.zip']
  const out = scanPreSaveFiles(files, process.cwd(), {
    stat: p => ({ size: sizes[path.basename(p)] ?? 0 }),
  })
  assert.deepEqual(out.warnings.map(w => w.path), ['video.mp4', 'dir/nested.zip'])
  assert.equal(out.warnings[0].category, 'large')
  assert.equal(out.warnings[0].sizeBytes, limit + 1)
  assert.ok(out.warnings[0].reason.includes('10 MB'))
})

test('安检：识别构建垃圾与系统文件', () => {
  const files = [
    'node_modules/pkg/index.js',
    'dist/app.js',
    'build/out.bin',
    '.DS_Store',
    'logs/debug.log',
    'src/index.js',
  ]
  const out = scanPreSaveFiles(files, process.cwd(), { stat: () => ({ size: 5 }) })
  assert.deepEqual(out.warnings.map(w => w.path), [
    'node_modules/pkg/index.js',
    'dist/app.js',
    'build/out.bin',
    '.DS_Store',
    'logs/debug.log',
  ])
  for (const w of out.warnings) assert.equal(w.category, 'junk')
  assert.equal(out.warnings[0].reason.includes('构建'), true)
})

test('安检：干净文件返回 safe=true', () => {
  const out = scanPreSaveFiles(['src/a.js', 'README.md', 'docs/说明.md'], process.cwd(), {
    stat: () => ({ size: 5 }),
  })
  assert.equal(out.safe, true)
  assert.deepEqual(out.warnings, [])
})

test('安检：跳过目录/已忽略/重复项，stat 失败不崩', () => {
  const out = scanPreSaveFiles(
    [
      { path: 'dist', dir: true },
      { path: '.env', ignored: true },
      'a.js',
      './a.js',
      'locked.key',
    ],
    process.cwd(),
    {
      stat: p => {
        if (String(p).endsWith('locked.key')) throw new Error('EACCES')
        return { size: 1 }
      },
    },
  )
  assert.deepEqual(out.warnings.map(w => w.path), ['locked.key'])
  assert.equal(out.warnings[0].sizeBytes, null)
  assert.equal(out.warnings[0].category, 'secret')
})

test('安检：repoRoot 解析相对路径，自定义阈值生效', () => {
  const repo = path.resolve(process.cwd(), 'repo-root-for-test')
  let seen = ''
  const out = scanPreSaveFiles(['big.bin'], repo, {
    maxBytes: 4,
    stat: p => {
      seen = p
      return { size: 5 }
    },
  })
  assert.equal(seen, path.join(repo, 'big.bin'))
  assert.equal(out.warnings.length, 1)
  assert.equal(out.warnings[0].category, 'large')
  assert.equal(out.warnings[0].sizeBytes, 5)
})
