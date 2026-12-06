const fs=require('node:fs'),p=require('node:path');
const pkg=require.resolve('@deepseek-ai/dsh-tools/package.json',{paths:[process.env.DSH_INSTALL_DIR]});
const dir=p.dirname(pkg);
const f=p.join(dir,'src','contracts.ts');
const s=fs.readFileSync(f,'utf8');
const lines=s.split('\n');
lines.forEach((l,i)=>{ if(/export (interface|type) (ToolDefinition|ToolRegistrationOptions|ToolParameter|ParameterSchema|ToolSchema|ToolGuard|ToolExecution)\b/.test(l)) console.log((i+1)+': '+l) });
console.log('TOTAL', lines.length);
