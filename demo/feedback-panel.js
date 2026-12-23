import {createReviewMemory,readFeedbackFile} from '../extension/review-memory.js';
import {SYNTHETIC_HISTORY} from './feedback-fixture.js';

function el(tag,text,cls){const node=document.createElement(tag);if(text)node.textContent=text;if(cls)node.className=cls;return node;}
function button(text){const node=el('button',text,'secondary');node.type='button';return node;}
export function renderFeedbackPanel(container,audit){
  const memory=createReviewMemory();
  const panel=el('details',null,'knowledge-panel feedback-panel');
  panel.append(el('summary','Feedback-guided review preview'),
    el('p','Import authorized labels or load scripted history. This preview never changes the audit, severity, or review decisions. History is session-only unless you explicitly save it below.','muted'));
  const controls=el('div',null,'feedback-controls');
  const synthetic=button('Load synthetic history');
  const file=el('input');file.type='file';file.accept='.json,application/json';file.id='feedback-labels';
  const label=el('label','Local label JSON');label.htmlFor=file.id;
  const load=button('Import authorized labels');
  const clear=button('Clear history');
  const state=el('p','No history loaded.','muted');state.setAttribute('role','status');
  const results=el('ol',null,'remediation-list feedback-queue');
  controls.append(synthetic,label,file,load,clear);panel.append(controls,state,results);container.append(panel);

  const storage=el('details',null,'persistent-memory');
  storage.append(el('summary','Persistent feedback memory'),
    el('p','Optional local SQLite storage. Only catalog IDs, case IDs and usefulness labels are retained. Saving replaces the previous dataset and resets its expiry. Load previous labels before importing more cases.','muted'));
  const token=el('input');token.type='password';token.id='feedback-token';token.autocomplete='off';token.spellcheck=false;token.maxLength=64;token.placeholder='Token printed by npm run demo';
  const tokenLabel=el('label','Feedback-memory token');tokenLabel.htmlFor=token.id;
  const consent=el('input');consent.type='checkbox';consent.id='feedback-consent';
  const consentLabel=el('label',null,'consent');consentLabel.append(consent,document.createTextNode(' I authorize this local feedback-memory operation.'));
  const retention=el('select');retention.id='feedback-retention';
  for(const days of [1,7,30]){const option=el('option',days+' day'+(days===1?'':'s'));option.value=String(days);retention.append(option);}
  retention.value='7';
  const retentionLabel=el('label','Retention for next save');retentionLabel.htmlFor=retention.id;
  const save=button('Save / replace stored history'),restore=button('Load saved history'),remove=button('Delete saved history');
  const persistentControls=el('div',null,'feedback-controls');
  persistentControls.append(save,restore,remove);
  storage.append(tokenLabel,token,retentionLabel,retention,consentLabel,persistentControls,
    el('p','Loading replaces this session’s history. Deletion clears this session and the saved copy, not files or other open tabs.','muted'));
  panel.append(storage);

  let busy=false;
  const inputs=[synthetic,load,clear,file,token,consent,retention,save,restore,remove];
  async function perform(action){
    if(busy)return;
    busy=true;for(const input of inputs)input.disabled=true;
    try{await action();}
    catch(error){
      if(panel.isConnected)state.textContent=error.message==='Authorization required'
        ? 'Enter the local feedback-memory token and check authorization.'
        : 'Unable to apply feedback. Check authorization, label schema, case duplicates, capacity and local service.';
    }finally{busy=false;for(const input of inputs)input.disabled=false;file.value='';}
  }
  async function renderPreview(suffix=''){
    const preview=await memory.rank(audit,{authorized:true});
    if(!panel.isConnected)return;
    state.textContent=preview.trainingCases+' cases · '+preview.feedbackBasis+' · advisory usefulness only'+suffix;
    results.replaceChildren();
    for(const action of preview.queue){
      const item=el('li');
      item.append(el('strong',action.findingId+' · '+action.severity+' · '+action.title),
        el('p',action.feedback.eligible?'Usefulness estimate: '+(action.feedback.score*100).toFixed(0)+'% · '+action.feedback.samples+' samples':'Neutral estimate · insufficient history','muted'));
      results.append(item);
    }
  }
  async function importLabels(raw){
    memory.importLabels(await raw(),{authorized:true});
    await renderPreview();
  }
  async function request(method,payload){
    if(!consent.checked||!/^([a-f0-9]{64})$/.test(token.value))throw Error('Authorization required');
    const headers={'X-ImmuneMesh-Token':token.value,'X-ImmuneMesh-Consent':'feedback-memory'};
    // Require fresh consent for each operation; the token stays in this panel only.
    consent.checked=false;
    const options={method,headers,credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)};
    if(payload){headers['Content-Type']='application/json';options.body=JSON.stringify(payload);}
    const response=await fetch('/demo/api/feedback',options);
    if(!response.ok)throw Error('Storage request failed');
    return response.json();
  }
  function expiryText(expiry){
    return ' · Saved until '+new Date(expiry*1000).toLocaleString();
  }
  synthetic.addEventListener('click',()=>perform(()=>importLabels(()=>SYNTHETIC_HISTORY)));
  load.addEventListener('click',()=>perform(()=>importLabels(()=>readFeedbackFile(file.files[0]))));
  clear.addEventListener('click',()=>{memory.clear();results.replaceChildren();state.textContent='History cleared.';file.value='';});
  save.addEventListener('click',()=>perform(async()=>{
    const dataset=memory.snapshot({authorized:true});
    const saved=await request('POST',{dataset,retentionDays:Number(retention.value)});
    await renderPreview(expiryText(saved.expiresAt));
  }));
  restore.addEventListener('click',()=>perform(async()=>{
    const saved=await request('GET');
    if(!saved.dataset){memory.clear();results.replaceChildren();state.textContent='No saved history (empty or expired).';return;}
    memory.replace(saved.dataset,{authorized:true});
    await renderPreview(expiryText(saved.expiresAt));
  }));
  remove.addEventListener('click',()=>perform(async()=>{
    await request('DELETE');
    memory.clear();results.replaceChildren();state.textContent='Saved and session history deleted.';
  }));
}
