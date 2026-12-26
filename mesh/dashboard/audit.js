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

export function createAudit(doc,{demo=false}={}){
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
    const s=data.summary;
    $('content').hidden=false;
    $('json').disabled=false;
    text('accepted',s.accepted);
    text('rejected',s.rejected);
    text('coverage',s.enabled?s.protected+' / '+s.enabled:'—');
    text('count',data.sessions.length);
    text('status',demo?'Simulated account activity · Offline sample':
      'Updated '+time(data.asOf)+' · Refreshes every 5 seconds while open');
    text('total',data.alerts.length);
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
    data=subjectsKey=null;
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
