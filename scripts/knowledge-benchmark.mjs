import {searchPlaybook} from '../extension/knowledge.js';
// Hand-authored query probes, not independently collected retrieval labels.
const cases=[
 ['login credential destination','KB-01'],['media integrity resources','KB-02'],
 ['truncated partial coverage','KB-03'],['nonce hash report only','KB-04'],
 ['hsts max age','KB-05'],['mime embedding framing','KB-06'],
 ['referrer privacy navigation','KB-07'],['cookie httponly samesite','KB-08'],
 ['certificate trust chain legacy','KB-09'],['recipe banana pudding',null],
 ['astronomy telescope planet',null],['password cookie session','KB-08'],
 ['clickjacking defenses','KB-06'],['outdated encryption handshake','KB-09']
];
const results=cases.map(([query,expected])=>{
 const actual=searchPlaybook(query).map(x=>x.knowledgeId);
 return {query,expected,actual,top1:expected===null?actual.length===0:actual[0]===expected,
  top3:expected===null?actual.length===0:actual.includes(expected)};
});
process.stdout.write(JSON.stringify({scope:'Authored local query probes; not independent relevance judgments.',
 cases:results.length,top1:results.filter(r=>r.top1).length,top3:results.filter(r=>r.top3).length,results},null,2)+'\n');
