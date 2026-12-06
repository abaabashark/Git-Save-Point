const I = require('../lib/intent.cjs')
const snap = { repo:true, root:process.cwd(), branch:'main', branches:[{name:'main',current:true}], remotes:[],
  entries:[{path:'a.txt',untracked:false,ignored:false,state:'modified'},{path:'b.txt',untracked:true,ignored:false,state:'untracked'}] }
console.log('danger clean:', JSON.stringify(I.isDangerous('clean', {})))
console.log('danger resetHard:', JSON.stringify(I.isDangerous('resetHard', {})))
console.log('danger branchDelete force:', JSON.stringify(I.isDangerous('branchDelete', {branchName:'x', force:true})))
const p = I.buildPlan('discard', {}, snap)
console.log('plan:\n' + JSON.stringify(p.steps, null, 1), '\nconfirm:', p.confirm)
