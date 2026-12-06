const fs=require('node:fs'),p=require('node:path');
const base=process.env.DSH_INSTALL_DIR;
const pkg=require.resolve('@deepseek-ai/dsh-tools/package.json',{paths:[base]});
const dir=p.dirname(pkg);
console.log('DIR',dir);
function walk(d,depth){ if(depth<0) return; let es=[]; try{es=fs.readdirSync(d,{withFileTypes:true})}catch(e){console.log('ERR',e.message);return}
 for(const e of es.slice(0,80)){ const f=p.join(d,e.name); if(e.isDirectory()){ console.log('D',p.relative(dir,f)); walk(f,depth-1)} else console.log('F',p.relative(dir,f), fs.statSync(f).size) } }
walk(dir,2);
