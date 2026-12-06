const fs=require('node:fs'),p=require('node:path');
const pkg=require.resolve('@deepseek-ai/dsh-session/package.json',{paths:[process.env.DSH_INSTALL_DIR]});
const dir=p.dirname(pkg);
function walk(d){ for(const e of fs.readdirSync(d,{withFileTypes:true})){ const f=p.join(d,e.name);
  if(e.isDirectory()){ if(e.name!=='node_modules') walk(f) } else if(/\.ts$/.test(e.name)){ const s=fs.readFileSync(f,'utf8'); const i=s.indexOf('interface UserMessage'); if(i>=0){ console.log('FILE', p.relative(dir,f)); console.log(s.slice(i-300,i+900)); return true } } } }
walk(p.join(dir,'src'));
