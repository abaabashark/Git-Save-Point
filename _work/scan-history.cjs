const fs = require('fs')
for (const f of ['client.js']) {
  const lines = fs.readFileSync(f, 'utf8').split('\n')
  lines.forEach((l, i) => {
    if (/HistoryPanel|nav === 'history'|nav ===|GGStyles\(\)|h\(GGStyles/.test(l)) console.log(f + ':' + (i + 1) + ': ' + l.trim().slice(0, 150))
  })
}
