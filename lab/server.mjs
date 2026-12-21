import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

// This lab serves only inert, non-submittable pages and synthetic header sets.
// It never listens on a public interface and does not implement a login endpoint.
const body='<!doctype html><html lang="en"><meta charset="utf-8"><title>ImmuneMesh authorized local lab</title><main><h1>Inert security header fixture</h1><p>No submissions, credentials, scripts, or external resources.</p></main></html>';
export function createLabServer() {
  return createServer((req,res)=>{
    if (req.method!=='GET' || !['/healthy','/review'].includes(req.url)) {
      res.writeHead(404,{'Content-Type':'text/plain','Cache-Control':'no-store'});res.end('Not found');return;
    }
    const healthy=req.url==='/healthy';
    const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'};
    if(healthy) Object.assign(headers,{
      'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; form-action 'none'",
      'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'
    });
    else Object.assign(headers,{'Content-Security-Policy-Report-Only':"default-src 'none'",'Referrer-Policy':'unsafe-url'});
    res.writeHead(200,headers);res.end(body);
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const server=createLabServer();
  server.listen(8766,'127.0.0.1',()=>console.log('Local lab: http://127.0.0.1:8766/healthy and /review'));
}
