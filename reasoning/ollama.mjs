import http from 'node:http';
import { catalogEntry } from '../extension/audit-report.js';

const LIMIT=32768;
const DEADLINE_MS=30000;
// Fixed loopback endpoint, no external host, proxy, credentials or redirects.
// The operator must run a trusted LOCAL Ollama instance and local model.
function postLocal(body,path,limit) {
  return new Promise((resolve,reject)=>{
    let timer;
    let request;
    const fail=()=>{clearTimeout(timer);reject(new Error('Local advisory model unavailable.'));};
    request=http.request({hostname:'127.0.0.1',port:11434,path,method:'POST',
      headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},response=>{
      if(response.statusCode!==200){response.destroy();fail();return;}
      let size=0;const chunks=[];
      response.on('data',chunk=>{
        size+=chunk.length;
        if(size>limit){response.destroy();request.destroy();fail();return;}
        chunks.push(chunk);
      });
      response.on('error',fail);
      response.on('end',()=>{
        clearTimeout(timer);
        try {resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}
        catch {fail();}
      });
    });
    request.on('error',fail);
    timer=setTimeout(()=>{request.destroy();fail();},DEADLINE_MS);
    request.end(body);
  });
}

export const postOllama=body=>postLocal(body,'/api/chat',LIMIT);
export const postEmbeddings=body=>postLocal(body,'/api/embed',2*1024*1024);
export function validateLocalModelName(model){
  if(typeof model!=='string'||!(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(?::[A-Za-z0-9._-]{1,32})?$/).test(model)||/cloud/i.test(model)) throw new TypeError('Choose an installed local Ollama model name.');
  return model;
}
export function createLocalEmbedding({model,transport=postEmbeddings}={}){
  validateLocalModelName(model);
  return async texts=>{
    if(!Array.isArray(texts)||texts.length<1||texts.length>10||texts.some(t=>typeof t!=='string'||t.length<1||t.length>1024))
      throw new TypeError('Invalid bounded embedding inputs.');
    const response=await transport(JSON.stringify({model,input:texts,truncate:false}));
    if(!Array.isArray(response?.embeddings)||response.embeddings.length!==texts.length)
      throw new TypeError('Invalid local embedding response.');
    return response.embeddings;
  };
}
export function createLocalModelAdvisor({model,transport=postOllama}={}) {
  // Do not accept endpoint options, hosted model identifiers or arbitrary input text.
  validateLocalModelName(model);
  return async packet=>{
    if(!Array.isArray(packet?.findings)||packet.findings.length>27)throw new TypeError('Invalid advisory packet.');
    const safe=packet.findings.map(f=>{
      const r=catalogEntry(f?.id);
      if(!r)throw new TypeError('Unknown finding ID.');
      return {id:r.id,severity:r.severity,source:r.source,title:r.title};
    });
    const ids=safe.map(f=>f.id);
    if(new Set(ids).size!==ids.length)throw new TypeError('Duplicate finding ID.');
    const body=JSON.stringify({model,stream:false,
      format:{type:'object',properties:{orderedIds:{type:'array',items:{type:'string',enum:ids},minItems:ids.length,maxItems:ids.length}},required:['orderedIds'],additionalProperties:false},
      messages:[
        {role:'system',content:'You are an advisory ordering component. Return only JSON with orderedIds containing every supplied ID exactly once. High, medium, low, info order is mandatory. Within a severity, prioritize remediation usefulness. Do not produce text, instructions, commands, new findings or tool calls.'},
        {role:'user',content:JSON.stringify({findings:safe})}
      ],options:{temperature:0,num_predict:512}});
    const response=await transport(body);
    const message=response?.message;
    if(!message||typeof message.content!=='string'||message.content.length>8192||message.tool_calls?.length)throw new Error('Invalid local model response.');
    return JSON.parse(message.content);
  };
}
