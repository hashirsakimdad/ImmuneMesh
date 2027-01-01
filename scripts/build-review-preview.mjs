// Optional single-file edition of the sign-in demo. Build from the checked
// distribution and keep the same graph validator, agents and mock router.
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';

const dir=fileURLToPath(new URL('../artifacts/challenge/',import.meta.url));
const read=path=>readFileSync(resolve(dir,path),'utf8');
const inline=text=>text.replace(/<\/script/gi,'<\\/script');
const escape=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;');
const data=Object.fromEntries(['agent-manifest.json','immunemesh.network.json'].map(file=>[file,read(file)]));
const entry=read('app.js');
const setup="const caller=new URL('./',import.meta.url).href;";
const call="site=await discover(new URL('immunemesh',caller),{caller});";
if(!entry.includes(setup)||!entry.includes(call))throw Error('Review bootstrap changed');
const input=entry.replace(setup,()=>{
  return `const caller='https://offline.invalid/';
  const localFiles=new Map(Object.entries(${JSON.stringify(data)}).map(([key,text])=>[caller+key,text]));
  const embeddedRead=async url=>{
    if(!localFiles.has(url))throw Error('Offline edition');
    return new Response(localFiles.get(url));
  };`;
}).replace(call,"site=await discover(new URL('immunemesh',caller),{caller,fetcher:embeddedRead});");
const bundled=execFileSync(process.env.ESBUILD_BINARY_PATH||'esbuild',
  ['--bundle','--external:./generated/agent-runner.bundle.js','--format=esm','--platform=browser','--target=es2022','--charset=utf8','--minify'],
  {cwd:dir,input,encoding:'utf8',maxBuffer:4000000});
const script=inline(bundled);
const hash=createHash('sha256').update(script).digest('base64');
const policy=`default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`;
const css=read('site.css').replace(/url\(\.\/(extension\/[\w-]+\.woff2)\)/g,(_,name)=>
  'url(data:font/woff2;base64,'+readFileSync(resolve(dir,name)).toString('base64')+')');
const licenses=['NOTICE.txt','runtime/LICENSE.txt','extension/FONT-LICENSE.txt'].map(read).join('\n');
const result=read('index.html')
  .replace(/content="default-src [^"]+"/,()=>`content="${policy}"`)
  .replace('<link rel="stylesheet" href="./site.css">',()=>`<style>${css}</style>`)
  .replace(/<link rel="alternate"[^>]*>/,'')
  .replace('<script type="module" src="./app.js"></script>',()=>`<script type="module">${script}</script>`)
  .replace('<a class="brand" href="./">','<a class="brand" href="#stage">')
  .replace(/<nav[^>]*>.*?<\/nav>/,'<span>Offline demo · Sample data</span>')
  .replace(/<details><summary>(Model settings|Run a peer network)/g,'<details hidden><summary>$1')
  .replace('<option value="live">OpenAI API (api.openai.com)</option>','')
  .replace('</footer>',()=>`<details><summary>Licenses</summary><pre>${escape(licenses)}</pre></details></footer>`);
if(!result.includes(policy)||result.includes('src="./app.js"')||result.includes('<option value="live">'))throw Error('Offline build mismatch');
writeFileSync(resolve(dir,'../ImmuneMesh-12-Review.html'),result);
