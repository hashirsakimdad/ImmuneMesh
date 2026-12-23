import {validateFeedback,rankWithFeedback} from './feedback.js';

// Session-only label memory. No localStorage, network, site IDs, or implicit
// training. An authorized caller may snapshot or replace the dataset.
// Imported batches are validated atomically; never silently merged
// across declared bases or duplicate case IDs.
export function createReviewMemory(){
  let current=null;
  return Object.freeze({
    importLabels(raw,{authorized=false}={}){
      if(authorized!==true)throw new Error('Explicit local label authorization required.');
      const incoming=validateFeedback(raw);
      if(current&&current.basis!==incoming.basis)throw new TypeError('Clear history before changing label basis.');
      current=validateFeedback({schemaVersion:1,basis:incoming.basis,cases:[...(current?.cases??[]),...incoming.cases]});
      return this.summary();
    },
    snapshot({authorized=false}={}){
      if(authorized!==true||!current)throw new Error("Load and authorize local feedback first.");
      return current;
    },
    replace(raw,{authorized=false}={}){
      if(authorized!==true)throw new Error("Explicit local label authorization required.");
      current=validateFeedback(raw);
      return this.summary();
    },
    summary(){return Object.freeze({basis:current?.basis??null,cases:current?.cases.length??0});},
    clear(){current=null;},
    rank(audit,{authorized=false}={}){
      if(authorized!==true||!current)throw new Error('Load and authorize local feedback first.');
      return rankWithFeedback(audit,current,{authorized:true});
    }
  });
}
export async function readFeedbackFile(file){
  if(!file||!Number.isSafeInteger(file.size)||file.size<1||file.size>131072||typeof file.text!=='function')
    throw new TypeError('Invalid feedback file.');
  const text=await file.text();
  if(typeof text!=='string'||new TextEncoder().encode(text).length>131072)throw new TypeError('Invalid feedback file.');
  return validateFeedback(JSON.parse(text));
}
