/** Presentation shared by the admin console and isolated synthetic preview. */
export function auditBins(report){
  const bins=Array.from({length:12},()=>({accepted:0,rejected:0}));
  for(const {at,kind} of report.events){
    const age=report.asOf-at;
    if(age>=0 && age<3600 && (kind==='accepted'||kind==='rejected')){
      bins[11-Math.floor(age/300)][kind]++;
    }
  }
  return bins;
}

export function auditCSV(report,events){
  // @terminal and @unknown would otherwise be spreadsheet formula prefixes.
  const cell=value=>{
    let text=String(value);
    if(/^[=+@-]/.test(text))text="'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  };
  const utc=t=>new Date(t*1000).toISOString();
  return ['time_utc,subject,actor,event,category,as_of_utc,history_limit,at_capacity',
    ...events.map(e=>[utc(e.at),e.subject,e.actor,e.event,e.kind,utc(report.asOf),
      report.historyLimit,report.atCapacity].map(cell).join(','))].join('\r\n')+'\r\n';
}

export function createAudit(doc,{demo=false,submit}={}){
  const $=id=>doc.getElementById('audit-'+id);
  const text=(id,value)=>{$(id).textContent=value;};
  const label=(tag,value,cls='')=>{
    const el=doc.createElement(tag);
    el.textContent=value;
    el.className=cls;
    return el;
  };
  const time=t=>new Date(t*1000).toLocaleString();
  const row=(...children)=>{
    const item=label('div','','audit-line');
    item.append(...children);
    return item;
  };
  const list=(id,items,empty)=>$(id).replaceChildren(...(items.length?items:[label('p',empty)]));
  let data=null, filtered=[], subjectsKey=null;
  let draft=null,dirty=false;
  function values(){
    return {threshold:Number($('threshold').value),windowSeconds:Number($('window').value),
      historyLimit:Number($('retention').value),announce:$('announce').checked,revision:draft.revision};
  }
  function preview(){
    const v=values();
    const count=[1,3,4,8,12,20].filter(age=>age*60<v.windowSeconds).length;
    const valid=Number.isInteger(v.threshold)&&v.threshold>=2&&v.threshold<=10;
    text('example',valid?'Sample rejections 1, 3, 4, 8, 12 and 20 minutes ago. '+count+' in this window · '+
      (count>=v.threshold?'Would alert':'Below threshold')+'.':'Choose a whole number from 2 to 10.');
    $('confirmation').hidden=v.historyLimit>=draft.historyLimit;
    $('trim').required=!$('confirmation').hidden;
  }
  function fill(v){
    $('threshold').value=String(v.threshold);
    $('window').value=String(v.windowSeconds);
    $('retention').value=String(v.historyLimit);
    $('announce').checked=v.announce;
    $('trim').checked=false;
    text('result','');
    preview();
  }
  function setPolicy(v){
    if(!v)return;
    if(!draft || (!dirty&&v.revision!==draft.revision)){
      draft=v;
      dirty=false;
      fill(v);
    }
    if(v.revision!==draft.revision)text('result','Another administrator updated settings. Discard edits to reload.');
    $('total').setAttribute('aria-live',v.announce?'polite':'off');
    $('save').hidden=demo;
    $('save').disabled=v.revision!==draft.revision;
  }
  $('form').oninput=()=>{
    if(!draft)return;
    dirty=true;
    text('result','');
    preview();
  };
  $('defaults').onclick=()=>{
    dirty=true;
    fill({threshold:3,windowSeconds:300,historyLimit:200,announce:true});
    text('result',demo?'Sample defaults loaded.':'Review and save to apply defaults.');
  };
  $('revert').onclick=()=>{
    draft=null;
    setPolicy(data.policy);
  };
  $('form').addEventListener('submit',async event=>{
    event.preventDefault();
    if(!draft||demo)return;
    const pending=draft;
    $('save').disabled=true;
    const result=await submit('policy',{policy:values(),confirmTrim:$('trim').checked});
    if(pending!==draft)return;
    if(result?.ok){
      draft=null;
      setPolicy(result.value);
      text('result','Settings saved.');
    }else if(result)text('result',result.message);
    $('save').disabled=false;
  });
  let activeCase=null,caseChoices='',ownersKey='',caseVersion='';
  function choices(id,items){
    const prior=$(id).value;
    $(id).replaceChildren(...items.map(([value,name])=>{
      const option=label('option',name);
      option.value=value;
      return option;
    }));
    $(id).value=items.some(pair=>pair[0]===prior)?prior:items[0][0];
  }
  function selectCase(){
    const id=$('case').value;
    activeCase=data.cases?.find(c=>c.id===id);
    const last=activeCase?.history.at(-1);
    const closed=!!last?.outcome;
    const version=id+'-'+(activeCase?.revision||0);
    if(caseVersion!==version){
      caseVersion=version;
      $('owner').value=last?.owner||'@terminal';
      $('outcome').value='';
    }
    $('open').hidden=demo||!id.startsWith('alert:');
    $('assign').hidden=$('resolve').hidden=$('outcome-label').hidden=demo||!last||closed;
    $('owner-label').hidden=demo||!id||closed;
    $('resolve').disabled=!$('outcome').value;
    $('assign').disabled=$('owner').value===last?.owner||!$('owner').value;
    text('evidence',last?activeCase.count+' rejections within '+activeCase.windowSeconds/60+
      ' minutes · Threshold '+activeCase.threshold+' · Latest evidence: '+
      activeCase.evidence.map(e=>time(e.at)+(e.event==='mfa_denied'?' (2FA)':'')).join(', '):'');
    $('history').replaceChildren(...(activeCase?.history||[]).slice().reverse().map(h=>
      row(label('strong',h.actor),label('span','Owner · '+h.owner),
          label('span',h.outcome||'Investigating'),label('small',time(h.at)))));
  }
  function renderCases(){
    const cases=data.cases||[];
    const pending=cases.filter(c=>!c.history.at(-1).outcome);
    text('case-count',pending.length+' open');
    const entries=[...data.alerts.filter(a=>!pending.some(c=>c.subject===a.subject))
        .map(a=>['alert:'+a.subject,'Alert · '+a.subject]),
      ...cases.map(c=>[c.id,(c.history.at(-1).outcome?'Closed':'Open')+' · '+c.subject+' · '+c.id.slice(-6)])];
    if(!entries.length)entries.push(['','No alerts or cases']);
    const options=JSON.stringify(entries);
    if(options!==caseChoices){choices('case',entries);caseChoices=options;}
    const owners=[['@terminal','Terminal administrator'],...data.accounts
      .filter(a=>a.role==='admin'&&a.enabled).map(a=>[a.name,a.name])];
    const key=JSON.stringify(owners);
    if(key!==ownersKey){choices('owner',owners);ownersKey=key;}
    selectCase();
  }
  $('case').onchange=()=>{text('case-message','');selectCase();};
  $('owner').onchange=$('outcome').onchange=selectCase;
  for(const action of ['open','assign','resolve']){
    $(action).onclick=async()=>{
      if(!data||demo)return;
      const payload=action==='open'?{action,subject:$('case').value.slice(6)}:
        {action,id:activeCase.id,revision:activeCase.revision};
      if(action==='resolve')payload.outcome=$('outcome').value;
      else payload.owner=$('owner').value;
      const response=await submit('cases',payload);
      if(!data||!response)return;
      if(response.ok){
        const item=response.value;
        data.cases=[item,...data.cases.filter(c=>c.id!==item.id)].slice(0,64);
        renderCases();
        $('case').value=item.id;
        selectCase();
        text('case-message',action==='resolve'?'Resolution recorded.':'Investigation saved.');
      }else text('case-message',response.message);
    };
  }
  function filter(){
    if(!data)return;
    const name=$('subject').value, kind=$('kind').value;
    filtered=data.events.filter(e=>(!name||name===e.subject)&&(!kind||e.kind===kind));
    text('limit',filtered.length+' of '+data.events.length+' retained events · Newest first · Limit '+data.historyLimit+
      (data.atCapacity?' reached. Older activity may be missing from counts and alerts.':'.'));
    $('csv').disabled=!filtered.length;
    list('events',filtered.map(e=>{
      const item=row(label('strong',e.subject),label('b',e.event.replaceAll('_',' ')),
        label('span','By '+e.actor),label('small',time(e.at)));
      item.classList.add(e.kind);
      return item;
    }),'No matching account activity.');
  }
  $('subject').onchange=$('kind').onchange=filter;
  function render(report){
    data=report;
    setPolicy(data.policy);
    renderCases();
    const s=data.summary;
    $('content').hidden=false;
    $('json').disabled=false;
    text('accepted',s.accepted);
    text('rejected',s.rejected);
    text('coverage',s.enabled?s.protected+' / '+s.enabled:'—');
    text('count',data.sessions.length);
    text('status',demo?'Simulated account activity · Offline sample':
      'Updated '+time(data.asOf)+' · Refreshes every 5 seconds while open');
    if(String($('total').textContent)!==String(data.alerts.length))text('total',data.alerts.length);
    $('total').classList.toggle('warn',!!data.alerts.length);
    text('rule',data.threshold+' or more rejections per username in '+data.windowSeconds/60+' minutes. Select an alert to review rejections.');
    const names=[...new Set([...data.accounts.map(a=>a.name),...data.events.map(e=>e.subject)])].sort();
    const selected=$('subject').value;
    if(selected && !names.includes(selected))names.push(selected);
    const nextKey=names.join(',');
    if(subjectsKey!==nextKey){
      subjectsKey=nextKey;
      const options=['',...names].map(name=>{
        const option=label('option',name||'All accounts');
        option.value=name;
        return option;
      });
      $('subject').replaceChildren(...options);
      $('subject').value=selected;
    }
    list('alerts',data.alerts.map(a=>{
      const button=label('button','');
      button.append(label('span',a.subject),label('strong',a.count+' rejected'));
      button.onclick=()=>{
        const match=data.cases?.find(c=>c.subject===a.subject&&!c.history.at(-1).outcome);
        $('case').value=match?.id||'alert:'+a.subject;
        selectCase();
        $('subject').value=a.subject;
        $('kind').value='rejected';
        filter();
        $('events').focus();
      };
      return button;
    }),'No recent sign-in alerts.');
    const bins=auditBins(data);
    const peak=Math.max(1,...bins.map(b=>b.accepted+b.rejected));
    $('bars').replaceChildren(...bins.map((b,i)=>{
      const bar=label('div','');
      bar.title=time(data.asOf-(12-i)*300)+' to '+time(data.asOf-(11-i)*300)+
        ' · '+b.accepted+' successful · '+b.rejected+' rejected';
      bar.setAttribute('role','listitem');
      bar.setAttribute('aria-label',bar.title);
      for(const key of ['accepted','rejected']){
        const part=label('i','');
        part.style.height=(b[key]*100/peak)+'%';
        bar.append(part);
      }
      return bar;
    }));
    list('sessions',data.sessions.map(a=>row(label('strong',a.name+(a.current?' · This session':'')),
      label('span',a.role),label('small','Active '+time(a.lastActive)+' · Expires '+time(a.expires)))),
      'No active named sessions.');
    list('accounts',data.accounts.map(a=>row(label('strong',a.name),label('span',a.role),
      label('small',(a.enabled?'':'Disabled · ')+(a.mfa?'2FA on':'2FA off')))),'No named accounts.');
    filter();
  }
  function clear(){
    data=subjectsKey=draft=activeCase=null;
    caseVersion=caseChoices=ownersKey='';
    $('cases').open=false;
    $('outcome').value='';
    for(const id of ['case','owner','history'])$(id).replaceChildren();
    for(const id of ['case-count','case-message','evidence'])text(id,'');
    dirty=false;
    $('settings').open=false;
    $('trim').checked=$('announce').checked=false;
    for(const id of ['window','retention','threshold'])$(id).value='';
    text('example','');
    text('result','');
    filtered=[];
    $('json').disabled=$('csv').disabled=$('content').hidden=true;
    for(const id of ['bars','subject','sessions','alerts','accounts','events'])$(id).replaceChildren();
    $('kind').value=$('subject').value='';
    for(const id of ['status','limit','accepted','rejected','coverage','count','total','rule'])text(id,'');
  }
  for(const ext of ['csv','json']){
    $(ext).onclick=()=>{
      if(!data || (ext==='csv'&&!filtered.length))return;
      const content=ext==='csv'?auditCSV(data,filtered):JSON.stringify({source:demo?'simulation':'local',...data},null,2);
      const link=doc.createElement('a');
      link.href=URL.createObjectURL(new Blob([content],{type:ext==='csv'?'text/csv':'application/json'}));
      link.download='ImmuneMesh-'+(demo?'sample-':'')+'security-'+data.asOf+'.'+ext;
      doc.body.append(link);
      link.click();
      link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    };
  }
  return {render,clear};
}
