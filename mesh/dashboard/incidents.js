// Local advisory agents use only the retained indicator sets and review labels.
function evidenceAgent(row, guidance){
  const first=['IM-002','IM-003','IM-004','IM-008','IM-001','IM-005','IM-007','IM-009','IM-006','IM-010']
    .find(code=>row.codes.includes(code));
  return {first,action:guidance[first][1],sensitive:['IM-002','IM-003'].includes(first),
    incomplete:row.codes.includes('IM-010')};
}

function historyAgent(item, rows){
  const signals=new Set(item.codes.filter(code=>code!=='IM-010'));
  const related=[];
  for(const row of rows){
    if(row.id===item.id || row.codes.includes('IM-010'))continue;
    const common=row.codes.filter(code=>signals.has(code)).length;
    if(!common)continue;
    const similarity=common/(signals.size+row.codes.length-common);
    if(similarity>=0.5)related.push({id:row.id,created:row.created,similarity,label:row.priority?.label});
  }
  return related.sort((a,b)=>b.similarity-a.similarity || b.created-a.created || a.id.localeCompare(b.id));
}

// Similarity-weighted k-nearest neighbours. The vote share is not a risk probability.
function priorityAgent(related){
  const voters=related.filter(r=>r.label==='urgent'||r.label==='routine').slice(0,5);
  const total=voters.reduce((sum,r)=>sum+r.similarity,0);
  const urgent=voters.reduce((sum,r)=>sum+(r.label==='urgent'?r.similarity:0),0);
  const share=total?urgent/total:0;
  const label=voters.length<3?null:share>=0.75?'urgent':share<=0.25?'routine':null;
  return {voters,label,reason:voters.length<3?'Need at least 3 similar labeled cases.':
    !label?'Reviewers disagree. No clear majority.':
    Math.round(100*(label==='urgent'?share:1-share))+'% of the weighted vote favors '+label+' review.'};
}

// Repeat the actual neighbor selection with one voter left out, allowing
// the sixth neighbor to enter the five-case window. Never change a case.
export function explainVote({evidence,related,vote}){
  if(evidence.incomplete)return 'Coverage is partial. Complete the review before relying on similar cases.';
  if(evidence.sensitive)return 'The password form finding takes priority over the case vote.';
  if(!vote.label)return vote.voters.length<3
    ? 'There are too few comparable labels to suggest a priority.'
    : 'Neither priority reached 75% of the weighted vote.';
  const changed=vote.voters.filter(voter=>
    priorityAgent(related.filter(r=>r.id!==voter.id)).label!==vote.label).length;
  return changed
    ? 'Removing one case changes the suggestion in '+changed+' of '+vote.voters.length+' checks. Review the examples before assigning priority.'
    : 'The suggestion holds when each voting case is left out in turn.';
}

export function investigate(item,rows,guidance){
  const evidence=evidenceAgent(item,guidance);
  const related=historyAgent(item,rows);
  const vote=priorityAgent(related);
  const recommendation=evidence.incomplete?'Partial report · verify coverage':
    evidence.sensitive?'Review credential handling first':
    vote.label==='urgent'?'Prioritize this review':
    vote.label==='routine'?'Routine review suggested':'Manual review needed';
  return {evidence,related,vote,recommendation};
}

// Filters affect the queue, never the context used to explain a recommendation.
export function reviewQueue(rows, guidance, {query='', status='all', priority='all', order='recent'}={}){
  const needle=query.trim().toLowerCase().replace(/^#/,'');
  const shown=rows.filter(row=>{
    if(status!=='all' && row.status!==status)return false;
    const label=row.priority?.label;
    const assigned=label && label!=='clear'?label:'unassigned';
    if(priority!=='all' && priority!==assigned)return false;
    return !needle || String(row.id).toLowerCase().includes(needle) ||
      row.codes.some(code=>[code,guidance[code][0]].some(text=>text.toLowerCase().includes(needle)));
  });
  if(order!=='review')return shown.map(row=>({row}));
  function rank(row){
    if(row.status==='resolved')return [6,'Resolved'];
    if(row.priority?.label==='urgent')return [0,'Marked urgent'];
    const {evidence,vote}=investigate(row,rows,guidance);
    if(evidence.incomplete)return [1,'Partial report'];
    if(evidence.sensitive)return [2,'Credential handling'];
    if(row.priority?.label==='routine')return [5,'Marked routine'];
    if(vote.label==='urgent')return [3,'Similar cases suggest urgent review'];
    return [4,'Awaiting review'];
  }
  return shown.map(row=>{
    const [group,reason]=rank(row);
    return {row,group,reason};
  }).sort((a,b)=>a.group-b.group || a.row.created-b.row.created || String(a.row.id).localeCompare(String(b.row.id)));
}

// Local incident desk. Keep the browser inbox independent of the synthetic registry.
const statusLabels={open:'Open',investigating:'Investigating',resolved:'Resolved'};
const transition={open:['Investigate','investigating'],investigating:['Resolve','resolved'],resolved:['Reopen','open']};
const stamp=t=>new Date(t*1000).toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});

export function createDesk(doc,{guidance,operate,explainFindings}){
  const $=id=>doc.getElementById(id);
  const node=(tag,text,cls='')=>{
    const el=doc.createElement(tag);
    el.textContent=text;
    el.className=cls;
    return el;
  };
  let state=null,selected=null,ready=false,last=null,expires=0;
  function clearMessage(){
    $('send-message').hidden=true;
    $('send-message').onclick=null;
    $('message-text').textContent='';
  }
  $('channel').onchange=clearMessage;
  function prepareMessage(item){
    clearMessage();
    $('send-panel').hidden=state.role!=='admin';
    $('preview-message').onclick=()=>operate('/console/api/notify','POST',{
      channel:$('channel').value,id:item.id,revision:item.revision,version:item.priority?.version||0});
  }
  function notification(data,result){
    clearMessage();
    if(selected!==data.id || $('channel').value!==data.channel)return;
    const item=state.incidents.find(r=>r.id===selected);
    if(item?.revision!==data.revision || (item.priority?.version||0)!==data.version)return;
    $('message-text').textContent=result.accepted?'Accepted by the notification service.':
      result.message+(result.confirmation?' · Confirm within 60 seconds.':' · Preview only. Delivery is disabled or unconfigured.');
    if(result.confirmation){
      $('send-message').hidden=false;
      $('send-message').onclick=()=>{
        clearMessage();
        return operate('/console/api/notify','POST',{...data,confirmation:result.confirmation});
      };
    }
  }
  const labels=['urgent','routine','clear'];
  function showAdvice(item, rows){
    const {evidence,related,vote,recommendation}=investigate(item,rows,guidance);
    $('assist-title').textContent=recommendation;
    $('assist-action').textContent=evidence.first+' · '+evidence.action;
    $('assist-matches').textContent=related.length+' similar cases · '+vote.voters.length+' votes';
    $('assist-vote').textContent=vote.reason;
    $('assist-basis').textContent=explainVote({evidence,related,vote});
    const examples=vote.voters.length?vote.voters:related.slice(0,3);
    $('assist-related').replaceChildren(...examples.map(r=>{
      const label=r.label && r.label!=='clear'?r.label:'unlabeled';
      const btn=node('button','#'+r.id.slice(-6)+' · '+Math.round(100*r.similarity)+'% match · '+label,'secondary');
      btn.onclick=()=>openIncident(r.id);
      return btn;
    }));
    const priority=item.priority;
    const assigned=priority && priority.label!=='clear';
    $('assigned').textContent=assigned?'Assigned '+priority.label+' · '+priority.role+' · '+stamp(priority.at):'No priority assigned';
    $('label-actions').hidden=state.role==='viewer';
    for(const label of labels){
      const btn=$('label-'+label);
      btn.setAttribute('aria-pressed',String(!!assigned && priority.label===label));
      btn.hidden=label==='clear' && !assigned;
      btn.onclick=()=>operate('/console/api/priority','POST',{id:item.id,revision:item.revision,
        version:priority?.version||0,label});
    }
  }
  function controls(value){
    ready=value;
    $('cancel-pair').disabled=!ready;
    $('channel').disabled=$('preview-message').disabled=$('send-message').disabled=!ready||state?.role!=='admin';
    $('pair').disabled=!ready || (state?.incidents?.length>=128 && (state.simulated || !state.incidents.some(i=>i.status==='resolved')));
    $('advance').disabled=!ready || !selected;
    for(const label of labels)$('label-'+label).disabled=!ready || !selected || state?.role==='viewer';
  }
  function pairing(result){
    $('pair-code').value=result.code||'';
    expires=result.expires||0;
    $('pair-box').hidden=!expires;
    $('pair').textContent=expires?'Replace code':'Pair browser';
    $('pair-ttl').textContent=expires?'Single use · expires '+stamp(expires):'';
  }
  $('pair').onclick=()=>operate('/console/api/pair','POST',{enable:true});
  $('cancel-pair').onclick=()=>operate('/console/api/pair','POST',{enable:false});
  $('pair-code').onclick=()=>$('pair-code').select();
  function draw(){
    const rows=state.incidents||[];
    const shown=reviewQueue(rows,guidance,{
      query:$('desk-search').value, status:$('incident-filter').value||'all',
      priority:$('desk-priority').value||'all',order:$('desk-order').value
    });
    $('desk-matches').textContent=shown.length+' of '+rows.length+' shown';
    const item=(shown.find(entry=>entry.row.id===selected)||shown[0])?.row;
    selected=item?.id||null;
    $('desk-count').textContent=rows.filter(r=>r.status!=='resolved').length+' active · '+rows.length+' / 128 retained';
    $('desk-limit').hidden=rows.length<128;
    $('desk-limit').textContent=state.simulated?'Preview full. Reset to start again.':rows.some(i=>i.status==='resolved')?
      'The next report replaces the oldest resolved incident. Export reports first if needed.':
      'All slots are active. Resolve an incident to accept a new report.';
    $('incident-list').replaceChildren();
    $('incident-detail').hidden=!item;
    $('incident-empty').hidden=!!item;
    $('incident-empty').textContent=rows.length?'No incidents match this filter.':'No browser reports yet. Pair the local extension after an authorized inspection.';
    for(const [position,{row,reason}] of shown.entries()){
      const btn=node('button','','incident-row');
      btn.setAttribute('aria-pressed',String(row.id===selected));
      btn.append(node('small','#'+row.id.slice(-6)+' · '+stamp(row.created)),
        node('strong',guidance[row.codes[0]][0]+(row.codes.length>1?' +'+(row.codes.length-1):'')),
        node('span',statusLabels[row.status],'badge '+row.status));
      if(row.priority && row.priority.label!=='clear' && !reason?.startsWith('Marked ')){
        btn.append(node('small',row.priority.label,'review-'+row.priority.label));
      }
      if(reason && row.status!=='resolved')btn.append(node('small',reason,'order-reason'));
      btn.onclick=()=>{
        selected=row.id;
        draw();
        $('incident-list').querySelectorAll('button')[position]?.focus?.({preventScroll:true});
      };
      $('incident-list').append(btn);
    }
    controls(ready);
    if(!item){
      $('incident-evidence').replaceChildren();
      $('assist-basis').textContent='';
      clearMessage();
      $('advance').onclick=$('preview-message').onclick=null;
      return;
    }
    prepareMessage(item);
    showAdvice(item,rows);
    $('incident-title').textContent='#'+item.id.slice(-6)+' · '+statusLabels[item.status];
    $('incident-meta').textContent=stamp(item.created)+' · '+item.codes.length+' page indicator'+(item.codes.length===1?'':'s');
    const steps=Object.keys(statusLabels);
    const index=steps.indexOf(item.status);
    $('incident-path').replaceChildren(...steps.map((step,i)=>{
      const cell=node('li',statusLabels[step],i<index?'done':i===index?'current':'');
      if(i===index)cell.setAttribute('aria-current','step');
      return cell;
    }));
    $('incident-evidence').replaceChildren();
    const notes=explainFindings(item.codes);
    const first=evidenceAgent(item,guidance).first;
    const lead=notes.find(note=>note.id===first);
    for(const note of [lead,...notes.filter(n=>n!==lead)]){
      const code=note.id;
      const line=node('li',''), detail=node('details','','incident-advice');
      detail.open=note===lead;
      detail.append(node('summary',code+' · '+guidance[code][0]),node('p',note.why));
      if(note.context)detail.append(node('strong','Review together · '+note.context.codes.join(' + ')),
        node('p',note.context.advice));
      detail.append(node('strong','Suggested fix'),node('p',guidance[code][1]),
        node('strong','Check the fix'),node('p',note.verify));
      line.append(detail);
      $('incident-evidence').append(line);
    }
    $('incident-history').replaceChildren(...item.history.map(e=>node('li',stamp(e.at)+' · '+e.role+' · '+statusLabels[e.status])));
    const [label,status]=transition[item.status];
    $('advance').textContent=label;
    $('advance').onclick=()=>operate('/console/api/incidents','POST',{id:item.id,revision:item.revision,status});
  }
  function resetFilters(){
    $('incident-filter').value='all';
    $('desk-priority').value='all';
    $('desk-search').value='';
    $('desk-order').value='recent';
  }
  const refilter=()=>{if(state)draw();};
  $('incident-filter').onchange=$('desk-priority').onchange=$('desk-search').oninput=refilter;
  $('desk-order').onchange=()=>{selected=null;refilter();};
  $('desk-reset').onclick=()=>{resetFilters();selected=null;refilter();};
  function render(s){
    const first=!state||s.meshId!==state.meshId;
    const newest=s.incidents?.[0]?.id;
    if(first){selected=null;last=null;pairing({});$('desk-alert').hidden=true;}
    if(expires && (s.pairUntil!==expires || s.serverTime>=expires))pairing({});
    if(!first && newest && newest!==state.incidents?.[0]?.id){
      $('desk-alert').textContent='New browser report #'+newest.slice(-6)+' · Review';
      $('desk-alert').hidden=false;
      $('desk-alert').onclick=()=>openIncident(newest);
    }
    state=s;
    const key=JSON.stringify(s.incidents||[]);
    if(key!==last){last=key;draw();}
  }
  function clear(){
    last=state=selected=null;
    clearMessage();
    $('send-panel').open=false;
    $('preview-message').onclick=null;
    pairing({});controls(false);
    $('desk-alert').hidden=$('incident-detail').hidden=true;
    $('advance').onclick=$('desk-alert').onclick=null;
    for(const label of labels)$('label-'+label).onclick=null;
    $('assist-related').replaceChildren();
    for(const id of ['assist-title','assist-action','assist-basis','assist-matches','assist-vote','assigned'])$(id).textContent='';
    resetFilters();
    $('desk-matches').textContent='';
    for(const name of ['incident-list','incident-evidence','incident-history','incident-path'])$(name).replaceChildren();
    for(const name of ['incident-title','incident-meta','desk-count','desk-alert'])$(name).textContent='';
  }
  function openIncident(id){
    resetFilters();
    selected=id;
    draw();
    $('desk-alert').hidden=true;
    $('incidents').scrollIntoView();
  }
  return {render,controls,clear,pairing,openIncident,notification};
}
