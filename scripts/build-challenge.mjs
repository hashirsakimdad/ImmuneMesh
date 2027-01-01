// Assemble a fresh static-only directory. Never publish the repository root.
import {mkdir,rm,readFile,writeFile,lstat} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const root=fileURLToPath(new URL('../',import.meta.url));
const out=resolve(root,'artifacts/challenge');
execFileSync(process.execPath,['challenge/vendor/build_network.mjs','challenge/immunemesh.hocon',
  '--manifest','challenge/agent-manifest.json','--check'],{cwd:root,stdio:'inherit'});
const files=[
  'index.html','site.css','app.js','site-actions.js','runtime.js','NOTICE.txt','_headers',
  'agent-manifest.json','immunemesh.network.json','links.json','agent-mcp.json',
  '.well-known/nsdeploy.json','.well-known/nsdeploy-agent.json','runtime/LICENSE.txt','runtime/README.md',
  'runtime/generated/validation.gen.mjs','runtime/generated/graph.gen.mjs',
  ...'action-transport actions cruse discovered-actions engine execution-stream form-actions hocon kernel llm mcp model remote runner sandbox trace turn-control web-crypto'.split(' ').map(s=>'runtime/'+s+'.js'),
  ...'agent audit-integrity audit-report bundled-packs collaboration evidence explanations knowledge observe reasoning review rule-pack'.split(' ').map(s=>'extension/'+s+'.js'),
  'globe.js','studio.js','walkthrough.js','extension/baloo-2.woff2','extension/atkinson-mono.woff2','extension/FONT-LICENSE.txt',
  'demo/fixtures.js','demo/evidence-fixtures.js'
];
await rm(out,{recursive:true,force:true});
for (const path of files) {
  const source=resolve(root,/^(extension|demo)\//.test(path)?path:'challenge/'+path);
  if (!(await lstat(source)).isFile()) throw Error('Expected file: '+path);
  let text=await readFile(source,path.endsWith('.woff2')?null:'utf8');
  if(path==='site-actions.js'||path==='studio.js') text=text.replaceAll("from '../","from './");
  const dest=resolve(out,path);
  await mkdir(dirname(dest),{recursive:true});
  await writeFile(dest,text);
}
console.log('Built '+files.length+' static assets in artifacts/challenge');
