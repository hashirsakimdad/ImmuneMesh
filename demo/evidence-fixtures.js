// Hand-authored synthetic evidence, not actual page response metadata.
export const EVIDENCE_FIXTURES = Object.freeze({
  healthy:{version:1,headers:{
    'content-security-policy':"default-src 'self'; script-src 'self'; frame-ancestors 'none'",
    'strict-transport-security':'max-age=31536000','x-content-type-options':'nosniff',
    'referrer-policy':'strict-origin-when-cross-origin'
  },cookies:[{sensitive:true,secure:true,httpOnly:true,sameSite:'lax'}],
  tls:{protocol:'TLS 1.3',certificateValid:true}},
  risky:{version:1,headers:{
    'content-security-policy':"default-src *; script-src * 'unsafe-inline' 'unsafe-eval'",
    'strict-transport-security':'max-age=0','referrer-policy':'unsafe-url'
  },cookies:[{sensitive:true,secure:false,httpOnly:false,sameSite:'none'}],
  tls:{protocol:'TLS 1.0',certificateValid:false}},
  http:{version:1,headers:{'content-security-policy-report-only':"default-src 'self'"},
    cookies:[{sensitive:true,secure:false,httpOnly:false,sameSite:'unspecified'}]}
});
