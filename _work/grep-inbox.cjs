const fs=require('node:fs'),p=require('node:path');
const pkg=require.resolve('@deepseek-ai/dsh-agent/package.json',{paths:[process.env.DSH_INSTALL_DIR]});
const dir=p.dirname(pkg);
console.log('DIR', p.relative(process.env.DSH_INSTALL_DIR, dir));
function walk(d){ for(const e of fs.readdirSync(d,{withFileTypes:true})){ const f=p.join(d,e.name);
  if(e.isDirectory()){ if(e.name!=='node_modules') walk(f) } else if(/\.ts$/.test(e.name)){
    const s=fs.readFileSync(f,'utf8');
    if(/inbox|enqueue|steer\(|followUp|deliver\(/.test(s)) { const lines=s.split('\n'); lines.forEach((l,i)=>{ if(/^\s*(async\s+)?[a-zA-Z]+\(.*\)(\s*:\s*.+)?\s*\{?\s*$/.test(l) && /inbox|steer|follow|deliver|send/i.test(l)) console.log(p.relative(dir,f)+':'+(i+1)+': '+l.trim()) }) } } } }
walk(p.join(dir,'src'));
