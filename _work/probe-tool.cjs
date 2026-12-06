const H=require('../test/helpers.cjs')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
;(async()=>{
  const mod=await import(pathToFileURL(path.join(__dirname,'..','index.js')).href)
  const root=H.makeRepo(); H.writeFile(root,'a.md','# hi\n')
  const routes=[]; const tools=[]
  const ctx={sessions:{get:()=>undefined},workingDirectory:{defaultDirectory:root},
    connection:{fetch:{register(s){routes.push(s);return()=>{}}}},
    tools:{register(d,o){tools.push({d,o});return()=>{}}},
    on(){return()=>{}},effect(fn){return fn()}}
  mod.apply(ctx,{})
  const call=b=>routes[0].fetch({json:async()=>b}).then(r=>r.json())
  const def=tools[0].d
  const branches=await def.execute({action:'branches'},{})
  console.log('BRANCHES', JSON.stringify(branches).slice(0,300))
  const sug=await def.execute({action:'suggest_message'},{})
  console.log('SUG', JSON.stringify(sug).slice(0,200))
  const c=await def.execute({action:'create_branch',branch:'ai/lab'},{})
  console.log('CREATE', JSON.stringify(c).slice(0,600))
  console.log('LIST', H.gitSync(root,['branch','--list']))
  H.cleanup(root)
  process.exit(0)
})()

