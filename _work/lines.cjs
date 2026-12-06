const fs = require('fs')
const path = require('path')
const root = path.join(__dirname, '..')
const targets = [
  ['index.js', ["function allowedRoot", "case 'browse'", "case 'selectRepo'", 'function insidePath', 'const dirSelections']],
  ['client.js', ['function RepoPicker', 'const GG_DIR_CSS', 'setShowDir', 'function NotRepoGuide']],
  ['test/repo-picker.test.cjs', ['browse：列出子目录']],
  ['test/client-dir.test.cjs', ['未初始化仓库的引导区']],
]
for (const [file, pats] of targets) {
  const lines = fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n/)
  for (const p of pats) {
    const i = lines.findIndex(l => l.indexOf(p) >= 0)
    console.log(file + ':' + (i + 1) + '  ' + p)
  }
}
