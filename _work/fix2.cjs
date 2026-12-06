const fs = require('fs')
let c = fs.readFileSync('client.js', 'utf8')
// 目录节点 path 必须是仓库相对完整路径（与文件节点一致），否则懒加载目录下
// 的文件点击、展开键、diff 请求都会对不上。
c = c.replace(`        for (const seg of segs) {
          acc = acc ? acc + '/' + seg : seg`, `        for (const seg of segs) {
          acc = acc ? acc + '/' + seg : seg
          const full = cleanBase ? cleanBase + '/' + acc : acc`)
c = c.replace(`          node = dirIndex.get(acc)
          if (!node) {
            node = {
              type: 'dir', dir: true, name: seg, path: acc, state: null,`, `          node = dirIndex.get(full)
          if (!node) {
            node = {
              type: 'dir', dir: true, name: seg, path: full, state: null,`)
c = c.replace(`            parentChildren.push(node)
            dirIndex.set(acc, node)`, `            parentChildren.push(node)
            dirIndex.set(full, node)`)
fs.writeFileSync('client.js', c, 'utf8')

let t = fs.readFileSync('test/client-ui.test.cjs', 'utf8')
t = t.replace(`  assert.equal(dir.path, 'src/lib')`, `  assert.equal(dir.path, 'src/lib')`)
t = t.replace(`  assert.equal(kept.children[1].stats.adds, 0)`, `  assert.equal(kept.children[1].stats.adds, 2)`)
fs.writeFileSync('test/client-ui.test.cjs', t, 'utf8')
console.log('patched')
