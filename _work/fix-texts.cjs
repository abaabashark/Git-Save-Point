const fs = require('fs')
let t = fs.readFileSync('test/git-graph-ui.test.cjs', 'utf8')
const from = `  if (typeof node === 'object') {
    const own = node.type === 'title' ? ['@title:' + (node.children || []).join('')] : []
    return own.concat(texts(node.children || []))
  }`
const to = `  if (typeof node === 'object') {
    // 无状态子组件（SaveCard / Shield / HeatStrip）在测试里直接展开，真实渲染由 React 负责
    if (typeof node.type === 'function' && EXPAND.has(node.type.name)) {
      return texts(node.type(Object.assign({}, node.props)))
    }
    const own = node.type === 'title' ? ['@title:' + (node.children || []).join('')] : []
    return own.concat(texts(node.children || []))
  }`
if (!t.includes(from)) throw new Error('miss')
t = t.replace(from, to)
t = t.replace(`/** 把 React 元素树里的文本收集出来（测试用，不需要真实渲染）。*/`,
  `const EXPAND = new Set(['SaveCard', 'Shield', 'HeatStrip'])

/** 把 React 元素树里的文本收集出来（测试用，不需要真实渲染）。*/`)
fs.writeFileSync('test/git-graph-ui.test.cjs', t, 'utf8')
console.log('ok')
