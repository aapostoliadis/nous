const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto=require('node:crypto');
const {status,ask,listModels,audioRequest} = require('./providers.cjs');
const agents = require('./agents.cjs');
// Blocks injected script and off-origin requests; keys live in this page's storage. Inline styles are allowed because the UI uses style attributes.
const CSP="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
// The page records sound for dictation and audio tools. It uses no other device feature, so the rest are switched off.
const PERMISSIONS='camera=(), display-capture=(), geolocation=(), microphone=(self), payment=(), usb=()';
const handlers = {'/api/ask':ask,'/api/audio':audioRequest,'/api/agents/design':agents.design,'/api/agents/run':agents.run};
const root = __dirname;
const port = Number(process.env.PORT || 4179);
const hosted=process.env.VERCEL==='1';
const hosts=new Set(hosted
  ? [process.env.VERCEL_URL,process.env.VERCEL_PROJECT_PRODUCTION_URL,process.env.VERCEL_BRANCH_URL,...(process.env.NOUS_ALLOWED_HOSTS||'').split(',')].filter(Boolean).map(host=>host.trim().toLowerCase())
  : [`localhost:${port}`,`127.0.0.1:${port}`]);
const publicFiles=new Set(['index.html','app.js','ask.js','connections.js','map-fullscreen.js','style.css','kit-theme.css','dropdowns.css','map-fullscreen.css','ask.css','connections.css','thinking-orbs.js','audio-tools.js','dictation.js','ux-refinements.css','dark-theme.css','theme.js','agents.js','agents.css','listbox.js','vendor/thinking-orbs/engine.es.js']);
function json(res,code,data){res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}
async function handler(req,res){
  const host=String(req.headers.host||'').toLowerCase();
  if(!hosts.has(host)) return json(res,403,{error:'Host not allowed.'});
  if(req.headers.origin && (hosted ? req.headers.origin!==`https://${host}` : ![`http://localhost:${port}`,`http://127.0.0.1:${port}`].includes(req.headers.origin))) return json(res,403,{error:'Origin not allowed.'});
  let url;try{url=decodeURIComponent(new URL(req.url,'http://localhost').pathname);}catch{return json(res,400,{error:'Invalid path.'});}
  // A link from another site (search, social, the Vercel dashboard) must open the page; other sites still can't call the API or load assets.
  // Not keyed on Sec-Fetch-Mode: Vercel did not pass it through. Framing is refused by the page's own headers instead.
  if(req.headers['sec-fetch-site']==='cross-site'&&!(['GET','HEAD'].includes(req.method)&&['/','/index.html'].includes(url))) return json(res,403,{error:'Origin not allowed.'});
  if(url==='/api/providers'&&req.method==='GET') return json(res,200,{providers:status(),hosted});
  if(url==='/api/models'&&req.method==='GET') {
    const params=new URL(req.url,'http://localhost').searchParams;
    try{return json(res,200,await listModels(params.get('provider'),{force:params.get('refresh')==='1',key:req.headers['x-provider-key']}));}
    catch(e){return json(res,e.status||502,{error:e.status?e.message:'Could not reach the model catalogue. Try refreshing.'});}
  }
  if(handlers[url]&&req.method==='POST') {
    if(url==='/api/audio'&&!req.headers.origin)return json(res,403,{error:'Open Audio tools in Nous.'});
    if(!String(req.headers['content-type']).startsWith('application/json')) return json(res,415,{error:'JSON required.'});
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),90000);
    res.on('close',()=>{if(!res.writableEnded)controller.abort();});
    try {
      const chunks=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>(url==='/api/audio'?18000000:350000)){const e=new Error('Workspace exceeds the supported request size.');e.status=413;throw e;}chunks.push(chunk);}
      const body=Buffer.concat(chunks).toString('utf8'); // Decode once: a character split across chunks must not become U+FFFD.
      let input;try{input=JSON.parse(body);}catch{}
      if(!input||typeof input!=='object'||Array.isArray(input)){const e=new Error('Invalid JSON request.');e.status=400;throw e;}
      input.key=req.headers['x-provider-key']; // The user's own key arrives as a header only, never in the body or URL.
      if(['/api/ask','/api/agents/run'].includes(url)&&input.stream===true){
        res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
        res.flushHeaders();
        const emit=data=>{if(!res.destroyed)res.write(JSON.stringify(data)+'\n');};
        emit({type:'start'});
        const result=await handlers[url](input,fetch,controller.signal,p=>emit(typeof p==='string'?{type:'answer',answer:p}:{type:'step',step:String(p?.step||'').slice(0,160)}));
        emit({type:'complete',result});res.end();
      }else json(res,200,await handlers[url](input,fetch,controller.signal));
    } catch(e) { if(!res.destroyed){const error=e.status?e.message:controller.signal.aborted?'Request timed out or was cancelled. No changes were made.':'Could not reach the provider. No changes were made.';if(res.headersSent)res.end(JSON.stringify({type:'error',error})+'\n');else json(res,e.status||502,{error});} }
    finally{clearTimeout(timeout);}
    return;
  }
  if(!['GET','HEAD'].includes(req.method)) return json(res,405,{error:'Method not allowed.'});
  const relative=url==='/'?'index.html':url.slice(1);
  const asset=/^assets\/[a-z0-9_./-]+\.(?:svg|png|webp|woff2)$/i.test(relative)&&!relative.includes('..');
  if(!publicFiles.has(relative)&&!asset) return json(res,404,{error:'Not found.'});
  const file=path.resolve(root,relative);
  if(!file.startsWith(root+path.sep)) return json(res,403,{error:'Invalid path.'});
  let data;try{data=await fs.promises.readFile(file);}catch{return json(res,404,{error:'Not found.'});}
  if(relative==='index.html')data=Buffer.from(await stampAssets(data.toString('utf8')));
  res.setHeader('Content-Type',({'html':'text/html; charset=utf-8','js':'text/javascript','css':'text/css','svg':'image/svg+xml','png':'image/png','webp':'image/webp','woff2':'font/woff2'})[path.extname(file).slice(1)]);res.setHeader('Cache-Control','no-cache');res.setHeader('X-Content-Type-Options','nosniff');const etag='"'+crypto.createHash('sha1').update(data).digest('base64url')+'"';res.setHeader('ETag',etag);if(relative==='index.html'){res.setHeader('Content-Security-Policy',CSP);res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Permissions-Policy',PERMISSIONS);}
  // no-cache makes the browser revalidate every load; this lets an unchanged file cost a 304 instead of its full body.
  if(String(req.headers['if-none-match']||'').split(',').map(s=>s.trim().replace(/^W\//,'')).includes(etag)){res.statusCode=304;return res.end();}
  res.end(req.method==='HEAD'?undefined:data);
}
// index.html names its scripts and styles without versions; each gets ?v=<content hash> as it is served, so a changed file always has a new URL.
const stamps=new Map(),assetRef=/\b(href|src)="([\w.-]+\.(?:css|js))(?:\?[^"]*)?"/g;
async function stampAssets(html){
  const hashes={};
  await Promise.all([...new Set([...html.matchAll(assetRef)].map(m=>m[2]))].filter(name=>publicFiles.has(name)).map(async name=>{
    try{const file=path.join(root,name),stat=await fs.promises.stat(file),key=stat.mtimeMs+':'+stat.size;let hit=stamps.get(name);if(!hit||hit.key!==key){hit={key,hash:crypto.createHash('sha1').update(await fs.promises.readFile(file)).digest('base64url').slice(0,10)};stamps.set(name,hit);}hashes[name]=hit.hash;}catch{}
  }));
  return html.replace(assetRef,(match,attr,name)=>hashes[name]?`${attr}="${name}?v=${hashes[name]}"`:match);
}
module.exports=handler;
if(require.main===module){
const server=http.createServer(handler);
server.requestTimeout=100000;
server.listen(port,'127.0.0.1',()=>{
  console.log(`Nous is running at http://localhost:${port}`);
  if(process.argv.includes('--open')&&process.platform==='win32') require('node:child_process').execFile('cmd.exe',['/c','start','','http://localhost:'+port]);
});
}
