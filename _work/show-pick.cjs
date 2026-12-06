const fs = require('fs')
const s = fs.readFileSync('lib/intent.cjs', 'utf8')
for (const name of ['pickPaths', 'splitPaths', 'restoreSteps', 'removeStep']) {
  const i = s.indexOf('function ' + name)
  console.log('--- ' + name + ' @' + i + ' ---')
  console.log(s.slice(i, i + 700))
}
