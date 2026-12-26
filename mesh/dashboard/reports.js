const DAY=86400;
const dateKey=t=>new Date(t*1000).toISOString().slice(0,10);

export function summarize(snapshot,days){
  const now=Math.floor(snapshot.serverTime);
  const today=now-now%DAY;
  const from=today-(days-1)*DAY;
  const rows=(snapshot.incidents||[]).filter(r=>r.created>=from && r.created<=now);
  const counts={open:0,investigating:0,resolved:0},categories={},durations=[];
  const daily=Array.from({length:days},(_,i)=>({day:dateKey(from+i*DAY),count:0}));
  const incidents=rows.map(row=>{
    counts[row.status]++;
    daily[Math.floor((row.created-from)/DAY)].count++;
    for(const code of row.codes)categories[code]=(categories[code]||0)+1;
    const end=row.history.at(-1)?.at;
    const elapsed=row.status==='resolved' && end>=row.created ? end-row.created : null;
    if(elapsed!==null)durations.push(elapsed);
    return {id:row.id,createdUTC:new Date(row.created*1000).toISOString(),status:row.status,
      priority:['urgent','routine'].includes(row.priority?.label)?row.priority.label:'unassigned',
      codes:[...row.codes],resolutionSeconds:elapsed,revision:row.revision};
  });
  durations.sort((a,b)=>a-b);
  const mid=Math.floor(durations.length/2);
  const medianSeconds=durations.length ? (durations[mid]+durations[Math.floor((durations.length-1)/2)])/2 : null;
  return {basis:snapshot.simulated?'simulated':'browser-reports',fromUTC:dateKey(from),
    throughUTC:new Date(now*1000).toISOString(),total:rows.length,counts,medianSeconds,
    activeOver24h:rows.filter(r=>r.status!=='resolved' && now-r.created>=DAY).length,
    daily,categories,incidents};
}

export function incidentCSV(report){
  const header=['basis','id','createdUTC','status','codes','resolutionSeconds','revision','priority'];
  const encode=x=>'"'+String(x??'').replace(/^[\s]*[=+@-]/,m=>"'"+m).replaceAll('"','""')+'"';
  return [header.join(','),...report.incidents.map(r=>[report.basis,r.id,r.createdUTC,r.status,
    r.codes.join(' '),r.resolutionSeconds,r.revision,r.priority].map(encode).join(','))].join('\r\n')+'\r\n';
}

export function createReports(doc,{guidance,openIncident}){
  const $=id=>doc.getElementById(id);
  const node=(tag,text)=>{
    const el=doc.createElement(tag);el.textContent=text;return el;
  };
  let state,report,selected=null,key=null;
  let focus=null;
  function selectGroup(group){
    focus=group;
    for(const button of $('review-matrix').querySelectorAll('button')){
      button.setAttribute('aria-pressed',String(button.dataset.group===group));
    }
    const matches=report.incidents.filter(r=>r.priority+' '+r.status===group);
    $('matrix-title-detail').textContent=matches.length?group+' · '+matches.length:'No cases in this period';
    $('matrix-results').replaceChildren(...matches.map(r=>{
      const btn=node('button','#'+r.id.slice(-6)+' · '+guidance[r.codes[0]][0]);
      btn.className='secondary';
      btn.onclick=()=>openIncident(r.id);
      return btn;
    }));
  }
  function matrix(){
    const grid=$('review-matrix');
    const states=['open','investigating','resolved'];
    const cap=x=>x[0].toUpperCase()+x.slice(1);
    const groups=new Map();
    for(const r of report.incidents){
      const key=r.priority+' '+r.status;
      groups.set(key,(groups.get(key)||0)+1);
    }
    const max=Math.max(1,...groups.values());
    grid.replaceChildren(node('span','Priority'),...states.map(s=>node('span',cap(s))));
    let first=null;
    for(const label of ['urgent','routine','unassigned']){
      grid.append(node('strong',cap(label)));
      for(const status of states){
        const group=label+' '+status;
        const n=groups.get(group)||0;
        if(n && !first)first=group;
        const btn=node('button',String(n));
        btn.dataset.group=group;
        btn.className=label+' level-'+Math.ceil(3*n/max);
        btn.disabled=!n;
        btn.setAttribute('aria-label',n+' '+label+' cases with status '+status);
        btn.onclick=()=>selectGroup(group);
        grid.append(btn);
      }
    }
    selectGroup(groups.has(focus)?focus:first);
  }
  function details(day){
    selected=day;
    const rows=report.incidents.filter(r=>r.createdUTC.slice(0,10)===day);
    $('day-list').replaceChildren();
    $('day-label').textContent=day?day+' UTC · '+rows.length+' received':'Select a day to inspect reports';
    for(const button of $('daily-bars').children)button.setAttribute('aria-pressed',String(button.dataset.day===day));
    for(const row of rows){
      const btn=node('button','#'+row.id.slice(-6)+' · '+row.status);
      btn.className='secondary';
      btn.onclick=()=>openIncident(row.id);
      $('day-list').append(btn);
    }
  }
  function draw(){
    if(!state)return;
    const days=Number($('period').value)||7;
    report=summarize(state,days);
    matrix();
    $('received').textContent=report.total;
    $('closed').textContent=report.counts.resolved+' / '+report.total;
    $('aging').textContent=report.activeOver24h;
    const t=report.medianSeconds;
    $('median').textContent=t==null?'—':t<60?Math.round(t)+'s':t<3600?Math.round(t/60)+'m':(t/3600).toFixed(1)+'h';
    $('daily-bars').replaceChildren();
    const maximum=Math.max(1,...report.daily.map(d=>d.count));
    for(const {day,count} of report.daily){
      const btn=node('button','');
      btn.dataset.day=day;
      const label=day+' UTC · '+count+' received';
      btn.setAttribute('aria-label',label);btn.title=label;
      const bar=doc.createElement('progress');
      bar.value=count;bar.max=maximum;bar.setAttribute('aria-hidden','true');
      btn.append(node('b',String(count)),bar,node('small',day.slice(5)));
      btn.onclick=()=>details(day);
      $('daily-bars').append(btn);
    }
    $('daily-bars').className=days>7?'dense':'';
    const codes=Object.entries(report.categories).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
    $('top-codes').replaceChildren();
    if(!codes.length)$('top-codes').append(node('p','No reports in this period.'));
    for(const [code,count] of codes.slice(0,4)){
      const row=node('div','');
      row.append(node('span',guidance[code][0]),node('b',String(count)));
      const bar=doc.createElement('progress');
      bar.max=report.total;bar.value=count;bar.setAttribute('aria-label',code+' reports');
      row.append(bar);
      $('top-codes').append(row);
    }
    details(report.daily.some(d=>d.day===selected)?selected:null);
  }
  function render(s){
    state=s;
    const next=JSON.stringify([s.meshId,Math.floor(s.serverTime/60),s.incidents]);
    if(next!==key){key=next;draw();}
    const health={active:0,idle:0,disconnected:0,revoked:0};
    for(const a of s.agents){
      const status=s.agentStatus?.[a.agentId]||(a.revoked?'revoked':a.publishing?'active':'idle');
      if(Object.hasOwn(health,status))health[status]++;
    }
    $('health').textContent=Object.entries(health).map(([name,n])=>n+' '+name).join(' · ');
  }
  $('period').onchange=()=>{selected=null;draw();};
  for(const ext of ['csv','json']){
    $('export-'+ext).onclick=()=>{
      if(!state)return;
      const snapshot=summarize(state,Number($('period').value)||7);
      const text=ext==='csv'?incidentCSV(snapshot):JSON.stringify(snapshot,null,2);
      const link=doc.createElement('a');
      link.href=URL.createObjectURL(new Blob([text],{type:ext==='csv'?'text/csv':'application/json'}));
      link.download='ImmuneMesh-'+snapshot.basis+'-'+snapshot.fromUTC+'.'+ext;
      doc.body.append(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    };
  }
  function clear(){
    state=report=key=selected=focus=null;
    $('matrix-title-detail').textContent='';
    $('review-matrix').replaceChildren();
    $('matrix-results').replaceChildren();
    $('period').value='7';
    for(const name of ['day-list','daily-bars','top-codes'])$(name).replaceChildren();
    for(const name of ['day-label','health','received','closed','aging','median'])$(name).textContent='';
  }
  return {render,clear};
}
