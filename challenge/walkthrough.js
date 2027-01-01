import {reconcile,answerQuestion,reportText,validatePlan} from './studio.js';

const $=id=>document.getElementById(id);
const button=text=>{
  const el=document.createElement('button');
  el.type='button';el.textContent=text;
  return el;
};
const prompts=['What comes first?','Why does it matter?','How do I fix it?','How can I verify it?','Summarize the review'];
export function mountStudio(openEye,patched){
  let run,latest,timer,controller,step=0;
  const local=location.hostname==='127.0.0.1' && location.protocol==='http:' && document.body.hasAttribute('data-local-advisor');
  $('local-choice').hidden=!local;
  function stop(){
    clearInterval(timer);timer=null;
    $('replay').textContent='Replay steps';
    $('studio').classList.remove('playing');
  }
  function reset(){
    stop();controller?.abort();controller=null;run=latest=null;
    $('studio').hidden=$('see-agents').hidden=true;
    $('conversation').replaceChildren();$('focus-id').replaceChildren();
    $('question').value='';$('thinking').textContent='';
    pending(false);$('local-model').checked=false;
  }
  function show(i){
    step=i;
    const phase=run.phases[i];
    for(const [index,el] of Array.from($('phases').children).entries())
      el.setAttribute('aria-pressed',String(i===index));
    $('phase-number').textContent='0'+(i+1)+' / 04   ·   '+phase.state;
    $('phase-title').textContent=phase.title;
    $('phase-body').textContent=phase.body;
    $('phase-detail').textContent=phase.detail;
  }
  $('replay').onclick=()=>{
    if(timer)return stop();
    show(0);$('studio').classList.add('playing');$('replay').textContent='Stop replay';
    timer=setInterval(()=>{show(step+1);if(step===3)stop();},2900);
  };
  $('see-agents').onclick=()=>{$('studio').scrollIntoView();$('studio-title').focus({preventScroll:true});};
  $('open-focus').onclick=()=>openEye($('focus-id').value);
  function present(review,result){
    run=reconcile(review,result);
    $('studio').hidden=$('see-agents').hidden=false;
    $('trace-mode').textContent=run.mode+' · '+run.agents.length+' agent calls · '+run.reads+' site reads';
    $('phases').replaceChildren(...run.phases.map((phase,i)=>{
      const el=button(phase.name);
      el.onclick=()=>{stop();show(i);};
      return el;
    }));
    $('focus-id').replaceChildren(...run.cards.map(c=>new Option(c.id+' · '+c.title,c.id)));
    if(!run.cards.length)$('focus-id').add(new Option('No findings in scope',''));
    $('open-focus').disabled=$('focus-id').disabled=!run.cards.length;
    $('prompts').replaceChildren(...prompts.filter((_,i)=>run.cards.length||i===4).map(text=>{
      const el=button(text); el.onclick=()=>ask(text); return el;
    }));
    show(0);
  }
  function pending(value){
    for(const el of document.querySelectorAll('#ask,#question,#local-model,#prompts button'))el.disabled=value;
    if(run)$('open-focus').disabled=$('focus-id').disabled=value||!run.cards.length;
  }
  async function ask(question){
    if(!run||controller||!question.trim())return;
    const focus=$('focus-id').value;
    const ticket=new AbortController();
    controller=ticket;pending(true);
    const useModel=local && $('local-model').checked;
    $('thinking').textContent=useModel?'Waiting for local inference…':'';
    let response;
    try{
      let plan,engine;
      if(useModel){
        const res=await fetch('/_local/plan',{method:'POST',redirect:'error',credentials:'omit',
          headers:{'Content-Type':'application/json','X-ImmuneMesh':'review'},
          body:JSON.stringify({question}),signal:AbortSignal.any([ticket.signal,AbortSignal.timeout(45000)])});
        if(!res.ok)throw Error('Local advisor unavailable');
        const data=await res.json();
        if(typeof data.engine!=='string'||data.engine.length>100)throw Error('Unexpected engine');
        plan=validatePlan(data.plan);engine=data.engine;
      }
      if(controller!==ticket)return;
      response=answerQuestion(run,question,focus,plan);
      if(engine)response.source+=' · '+engine;
    }catch{
      if(controller!==ticket)return;
      response=answerQuestion(run,question,focus);
      response.source='Browser guide · local model unavailable or invalid response';
    }
    latest=response;
    const block=document.createElement('article');
    for(const [tag,text] of [['b',question],['p',response.text],['small',response.source]]){
      const el=document.createElement(tag);el.textContent=text;block.append(el);
    }
    if(response.ref)$('focus-id').value=response.ref;
    const log=$('conversation');
    log.append(block);
    if(log.childElementCount>8)log.firstElementChild.remove();
    log.scrollTop=log.scrollHeight;
    controller=null;pending(false);$('question').value='';$('thinking').textContent='';
  }
  $('ask-form').onsubmit=e=>{e.preventDefault();ask($('question').value.trim());};
  $('save-brief').onclick=()=>{
    const link=document.createElement('a');
    link.download='ImmuneMesh-'+run.scenario+'-report.md';
    link.href=URL.createObjectURL(new Blob([reportText(run,patched,latest)],{type:'text/markdown'}));
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
  return {reset,present,focus(id){if(run)$('focus-id').value=id;}};
}
