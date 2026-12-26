// ImmuneMesh adapter for the challenge reference browser engine.
// Only declarative internal DAGs and one site-owned read action are enabled.
import {Engine} from './runtime/engine.js';
import {AgentNetwork,validateNetwork} from './runtime/kernel.js';
import {checkSchema,validateData} from './runtime/actions.js';
import {LlmClient} from './runtime/llm.js';
import {registerActions,publicSummary} from './site-actions.js';

const modelRoute = 'https://api.openai.com/v1';
const identifier = s => typeof s==='string' && /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(s);
const only = (obj,fields) => obj && typeof obj==='object' && !Array.isArray(obj)
  && Object.keys(obj).every(k=>fields.includes(k));
const guard = (ok,reason) => { if (!ok) throw new Error(reason); };
export function compileGraph(entry, data) {
  guard(identifier(entry?.name) && identifier(entry.front_man),'Invalid entry point');
  guard(only(data,['metadata','tools','llm_config','max_steps']) && Array.isArray(data.tools)
        && data.tools.length>0 && data.tools.length<=8,'Unsupported network or agent budget');
  const names = new Map();
  for (const agent of data.tools) {
    guard(only(agent,['name','function','instructions','tools','allow','llm_config','max_steps'])
       && identifier(agent.name) && !names.has(agent.name) && !agent.name.startsWith('website_')
       && typeof agent.instructions==='string' && agent.instructions.trim() && agent.instructions.length<=4096
       && typeof agent.function?.description==='string' && agent.function.description.trim()
       && Array.isArray(agent.tools) && agent.tools.length<=7 && agent.tools.every(identifier)
       && new Set(agent.tools).size===agent.tools.length,'Invalid agent or unsupported tool');
    const steps = agent.max_steps ?? data.max_steps ?? 6;
    guard(Number.isInteger(steps) && steps>0 && steps<=8,'Step budget exceeded');
    checkSchema(agent.function.parameters);
    guard(agent.function.parameters.type==='object','Missing input schema');
    names.set(agent.name, agent);
  }
  const active=new Set(), seen=new Set();
  function visit(name, depth) {
    guard(names.has(name),'Missing agent reference');
    guard(!active.has(name),'Composition cycle');
    guard(depth<=4,'Composition depth exceeded');
    active.add(name);
    for (const next of names.get(name).tools) visit(next,depth+1);
    active.delete(name);
    seen.add(name);
  }
  visit(entry.front_man,1);
  guard(seen.size===names.size,'Unreachable agent');
  // Rebuild from allowed fields. No peer-supplied model, links, actions or context.
  const tools = data.tools.map(({name,instructions,tools,function:fn,max_steps})=>({
    name,instructions,tools,function:{description:fn.description,parameters:fn.parameters},
    max_steps:max_steps ?? data.max_steps ?? 6
  }));
  const network = new AgentNetwork({tools},entry.name);
  guard(!validateNetwork(network).errors.length && network.findFrontMan()===entry.front_man,'Invalid front agent');
  return network;
}

function safeUrl(url) {
  guard(!url.username && !url.password && !url.search && !url.hash &&
    (url.protocol==='https:' || (url.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname))),
    'Use an HTTPS network URL without credentials, query or fragment');
  return url;
}

export async function discover(address,{caller,approve=()=>false,fetcher=fetch}={}) {
  const url=safeUrl(new URL(address));
  const name=url.pathname.split('/').at(-1);
  guard(identifier(name),'Expected a network name at the end of the URL');
  const base=new URL('./',url);
  const peer=base.href!==new URL('./',caller).href;
  async function read(target, purpose) {
    guard(target.origin===base.origin && target.pathname.startsWith(base.pathname),'Out-of-scope graph location');
    if (peer) guard(await approve(target.href,purpose)===true,'Peer contact declined');
    const res=await fetcher(target.href,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
      cache:'no-store',signal:AbortSignal.timeout(8000)});
    guard(res.ok && res.body,'Public file unavailable');
    const reader=res.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
    let bytes=0,raw='';
    for (;;) {
      const {value,done}=await reader.read();
      if (done) break;
      bytes+=value.byteLength;
      if (bytes>65536) {await reader.cancel();throw Error('Artifact size budget exceeded');}
      raw+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(raw+decoder.decode(),(key,value)=>{
      guard(!['__proto__','constructor','prototype'].includes(key),'Unsupported metadata key');
      return value;
    });
  }
  const manifest=await read(new URL('agent-manifest.json',base),'Read the network index');
  guard(Array.isArray(manifest?.networks) && !manifest.coded_tools,'Expected a data-only manifest');
  const matches=manifest.networks.filter(x=>x?.name===name);
  guard(matches.length===1 && typeof matches[0].hocon==='string','No unique exact network match');
  const entry=matches[0];
  const graph=await read(safeUrl(new URL(entry.hocon,base)),'Read the declarative agent graph');
  const network=compileGraph(entry,graph);
  if (!peer) {
    guard(manifest.actions?.module==='./site-actions.js' && manifest.actions.agentTools?.join() === 'read_review'
      && manifest.llm_router?.base_url==='browser://mock' && manifest.llm_router.mock===true
      && manifest.llm_router.byok_router===modelRoute,'Unsupported site configuration');
  }
  return {network,peer,base:base.href.slice(0,-1),entry};
}

export async function executeGraph(site,review,{key='',model='',approve=()=>false,onStep=()=>{},onDelta=()=>{}}={}) {
  const {network,base,peer}=site;
  const live=!!(model||key);
  if (live) guard(typeof key==='string' && /^[!-~]{12,512}$/.test(key)
    && /^[a-zA-Z0-9._-]{1,80}$/.test(model),'Enter a model and a valid provider key');
  const engine=new Engine({originUrl:base,modelOverride:live?model:'neuro-san-mock-browser'});
  const client=new LlmClient({baseUrl:live?modelRoute:'browser://mock',apiKey:key,trace:engine.trace,mock:!live});
  const manifest=peer ? {} : {actions:{agentTools:['read_review']}};
  if (!peer) registerActions({register:action=>engine.actions.register({base,network:network.name},action)},review);
  const deadline=AbortSignal.timeout(60000);
  let calls=0;
  const llm={baseUrl:client.baseUrl,mock:!live,async chat(options){
    guard(++calls<=18,'Model call budget exceeded');
    deadline.throwIfAborted();
    if (live) guard(await approve(modelRoute,'Send synthetic review context and agent instructions for model inference')===true,
      'Model contact declined');
    const signal=options.signal?AbortSignal.any([deadline,options.signal]):deadline;
    signal.throwIfAborted();
    const result=await client.chat({...options,signal});
    guard(result.finishReason===(result.toolCalls.length?'tool_calls':'stop'),'Incomplete model stream');
    guard(result.toolCalls.length<=4,'Too many tool calls');
    for (const {function:fn} of result.toolCalls) {
      const tool=options.tools.find(t=>t.function.name===fn.name);
      guard(tool,'Unknown tool');
      validateData(tool.function.parameters,JSON.parse(fn.arguments||'{}'));
    }
    return result;
  }};
  engine.top={base,network,llm,manifest};
  engine.onConsent=async()=> 'decline';
  engine.onAnswerDelta=onDelta;
  const steps=[];
  engine.trace.addEventListener('event',({detail:e})=>{
    if (e.phase==='start' && ['agent','tool'].includes(e.kind)) {
      const step={kind:e.kind,name:e.agent||e.tool};
      steps.push(step);onStep(step);
    }
  });
  const summary=publicSummary(review);
  const request='Review the highest priority items in this synthetic example. '+JSON.stringify(summary.counts);
  const result=await engine.runTurn(request);
  deadline.throwIfAborted();
  guard(result.text && !engine.trace.events.some(e=>e.kind==='composition_limit'||e.status==='error'
      || (e.kind==='tool' && e.resultPreview?.includes('"status":"unknown"'))),'Network execution incomplete');
  return {steps,mode:live?'provider':'browser-mock',answer:result.text,modelCalls:calls};
}
