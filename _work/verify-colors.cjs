const fs = require('fs')
const lines = fs.readFileSync('client.js', 'utf8').split('\n')
lines.forEach((l, i) => {
  if (/#[0-9a-fA-F]{3,8}\b/.test(l) && !/var\(--dsw-alias-[^,]+, ?#[0-9a-fA-F]{3,8}\)/.test(l) && !/STATE_COLOR|modified:|added:|deleted:|untracked:|renamed:|conflict:|ignored:|changed:|clean:/.test(l)) {
    console.log((i + 1) + ': ' + l.trim().slice(0, 140))
  }
})
