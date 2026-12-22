import {createReviewMemory,readFeedbackFile} from '../extension/review-memory.js';
import {SYNTHETIC_HISTORY} from './feedback-fixture.js';

function el(tag,text,cls){const node=document.createElement(tag);if(text)node.textContent=text;if(cls)node.className=cls;return node;}
export function renderFeedbackPanel(container,audit){
  const memory=createReviewMemory();
  const panel=el('details',null,'knowledge-panel feedback-panel');
  panel.append(el('summary','Feedback-guided review preview'),
    el('p','Local session only. Import authorized labels or load scripted history. This preview does not change the audit, severity, or review decisions.','muted'));
  const controls=el('div',null,'feedback-controls');
  const synthetic=el('button','Load synthetic history','secondary');
  const file=el('input');file.type='file';file.accept='.json,application/json';file.id='feedback-labels';
  const label=el('label','Local label JSON');label.htmlFor=file.id;
  const load=el('button','Import authorized labels','secondary');
  const clear=el('button','Clear history','secondary');
  const state=el('p','No history loaded.','muted');state.setAttribute('role','status');
  const results=el('ol',null,'remediation-list feedback-queue');
  for(const b of [synthetic,load,clear])b.type='button';
  controls.append(synthetic,label,file,load,clear);panel.append(controls,state,results);container.append(panel);
  let busy=false;
  async function update(raw){
    if(busy)return;
    busy=true;synthetic.disabled=load.disabled=clear.disabled=file.disabled=true;
    try{
      const dataset=await raw();
      memory.importLabels(dataset,{authorized:true});
      const preview=await memory.rank(audit,{authorized:true});
      if(!panel.isConnected)return;
      state.textContent=preview.trainingCases+' cases · '+preview.feedbackBasis+' · advisory usefulness only';
      results.replaceChildren();
      for(const action of preview.queue){
        const item=el('li');
        item.append(el('strong',action.findingId+' · '+action.severity+' · '+action.title),
          el('p',action.feedback.eligible?'Usefulness estimate: '+(action.feedback.score*100).toFixed(0)+'% · '+action.feedback.samples+' samples':'Neutral estimate · insufficient history','muted'));
        results.append(item);
      }
    }catch{
      state.textContent='Unable to apply labels. Check the file, duplicate cases, label basis and capacity.';
      results.replaceChildren();
    }finally{busy=false;synthetic.disabled=load.disabled=clear.disabled=file.disabled=false;file.value='';}
  }
  synthetic.addEventListener('click',()=>update(()=>SYNTHETIC_HISTORY));
  load.addEventListener('click',()=>update(()=>readFeedbackFile(file.files[0])));
  clear.addEventListener('click',()=>{memory.clear();results.replaceChildren();state.textContent='History cleared.';file.value='';});
}
