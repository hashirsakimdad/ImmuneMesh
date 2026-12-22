import {stat,readFile} from 'node:fs/promises';
import {verifyAuditIntegrity} from '../extension/audit-integrity.js';
import {groundRecommendations} from '../extension/knowledge.js';
try{
 const [file,...rest]=process.argv.slice(2);
 if(!file||rest.length)throw Error('Usage: npm run knowledge -- report.json');
 const info=await stat(file);
 if(!info.isFile()||info.size>131072)throw Error('Invalid file');
 const bytes=await readFile(file);
 if(bytes.length>131072)throw Error('Invalid file');
 const audit=JSON.parse(bytes.toString('utf8'));
 const integrity=await verifyAuditIntegrity(audit);
 if(integrity.status!=='matched')throw Error('Invalid fingerprint');
 process.stdout.write(JSON.stringify({auditDigest:integrity.digest,...groundRecommendations(audit)},null,2)+'\n');
}catch(error){console.error(error.message?.startsWith('Usage:')?error.message:'Unable to retrieve guidance for a valid fingerprinted redacted audit.');process.exitCode=1;}
