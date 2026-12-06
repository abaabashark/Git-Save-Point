const fs=require('node:fs'),p=require('node:path');
const pkg=require.resolve('@deepseek-ai/dsh-llm/package.json',{paths:[process.env.DSH_INSTALL_DIR]});
const dir=p.dirname(pkg);
function find(d,depth){ if(depth<0) return; for(const e of fs.readdirSync(d,{withFileTypes:true})){ const f=p.join(d,e.name); if(e.isDirectory()) find(f,depth-1); else if(/\.ts$/.test(e.name)){ const s=fs.readFileSync(f,'utf8'); const i=s.indexOf('interface ToolSchema'); if(i>=0){ console.log('FILE',p.relative(dir,f)); console.log(s.slice(i-200, i+700)) } } } }
find(p.join(dir,'src'),2);
