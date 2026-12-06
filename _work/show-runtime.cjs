const fs=require('node:fs'),p=require('node:path');
const pkg=require.resolve('@deepseek-ai/dsh-agent/package.json',{paths:[process.env.DSH_INSTALL_DIR]});
const f=p.join(p.dirname(pkg),'src','runtime-types.ts');
const lines=fs.readFileSync(f,'utf8').split('\n');
console.log(lines.slice(215,300).join('\n'));
