// The local edition transmits only authorized DOM indicator codes.
const codePattern=/^[0-9a-f]{32}$/;
const indicatorPattern=/^IM-0(0[1-9]|10)$/;
export function browserCodes(audit) {
  return [...new Set(audit.findings.filter(f=>f.source==='dom' && typeof f.id==='string' &&
    indicatorPattern.test(f.id)).map(f=>f.id))].sort();
}
function approvedCodes(codes){
  return Array.isArray(codes) && codes.length>0 && codes.length<=10 &&
    codes.every(id=>typeof id==='string' && indicatorPattern.test(id)) &&
    new Set(codes).size===codes.length;
}
function acknowledges(raw,key){
  if(typeof raw!=='string' || raw.length>128)return false;
  try{
    const value=JSON.parse(raw);
    return value?.[key]===true && Object.keys(value).length===1;
  }catch{return false;}
}

export function sendOnce(code,codes,Socket=WebSocket) {
  return new Promise((resolve,reject)=>{
    if(typeof code!=='string' || !codePattern.test(code) || !approvedCodes(codes)){
      reject(new Error('Invalid handoff'));return;
    }
    // Freeze the approved payload before waiting for the network.
    const report=JSON.stringify({authorized:true,codes:[...codes]});
    const socket=new Socket('ws://127.0.0.1:8767/console/handoff');
    let phase='opening';
    const finish=ok=>{
      if(phase==='done')return;
      phase='done';
      clearTimeout(timer);
      socket.close();
      if(ok)resolve();else reject(new Error('Handoff was not confirmed'));
    };
    const timer=setTimeout(()=>finish(false),8000);
    socket.onopen=()=>{
      if(phase!=='opening')return;
      phase='pairing';
      try{socket.send(JSON.stringify({code}));}catch{finish(false);}
    };
    socket.onmessage=e=>{
      if(phase==='done')return;
      if(phase==='pairing' && acknowledges(e.data,'ready')){
        phase='confirming';
        try{socket.send(report);}catch{finish(false);}
      }else finish(phase==='confirming' && acknowledges(e.data,'accepted'));
    };
    socket.onerror=socket.onclose=()=>finish(false);
  });
}
export function attachHandoff(container,audit){
  const codes=browserCodes(audit);
  if(!codes.length)return;
  const panel=document.createElement('details');
  panel.className='evidence-controls';
  const summary=document.createElement('summary');
  summary.textContent='Send to local incident desk';
  const note=document.createElement('p');
  note.textContent='Only these page indicator codes will be stored locally. '+codes.join(', ')+'.';
  const field=document.createElement('input');
  field.type='password';field.placeholder='Single-use pairing code';field.maxLength=256;
  field.autocomplete='off';field.setAttribute('aria-label',field.placeholder);
  const send=document.createElement('button');
  send.type='button';send.textContent='Authorize and send once';
  const status=document.createElement('p');
  status.setAttribute('role','status');
  send.onclick=async()=>{
    if(send.disabled)return;
    const key=field.value.trim();
    field.value='';
    if(!codePattern.test(key)){
      status.textContent='Enter the 32-character code from Pair browser. Keep your operator token private.';
      return;
    }
    send.disabled=field.disabled=true;
    status.textContent='Connecting to your local console…';
    try{await sendOnce(key,codes);status.textContent='Incident accepted. Review it in the local console.';}
    catch{status.textContent='Delivery unconfirmed. Check the desk before requesting another code.';send.disabled=field.disabled=false;}
  };
  panel.append(summary,note,field,send,status);
  container.prepend(panel);
}
