const fs=require('node:fs'),p=require('node:path');
const pkg=require.resolve('@deepseek-ai/dsh-tools/package.json',{paths:[process.env.DSH_INSTALL_DIR]});
const f=p.join(p.dirname(pkg),'src','contracts.ts');
const lines=fs.readFileSync(f,'utf8').split('\n');
console.log(lines.slice(0,140).join('\n'));
