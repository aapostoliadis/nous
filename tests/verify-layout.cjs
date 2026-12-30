// Loads both modes in every style in a real browser at phone and desktop widths. Fails when the page scrolls
// sideways or, at phone widths, when a control is smaller than 44px. Uses the Chrome already on the machine over
// its debugging protocol, so the repo stays free of dependencies. Set NOUS_CHROME to choose the browser.
// Set NOUS_URL to check a deployed site instead of this checkout; the check only reads the page.
const {spawn}=require('node:child_process'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const root=path.join(__dirname,'..');
const candidates=[process.env.NOUS_CHROME,'/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ...['PROGRAMFILES','PROGRAMFILES(X86)','LOCALAPPDATA'].flatMap(k=>process.env[k]?[path.join(process.env[k],'Google','Chrome','Application','chrome.exe'),path.join(process.env[k],'Microsoft','Edge','Application','msedge.exe')]:[])];
const chromePath=candidates.find(p=>p&&fs.existsSync(p));
if(!chromePath){
  if(process.env.CI){console.error('FAIL layout: no Chrome found on the CI machine');process.exit(1);}
  console.log('SKIP layout: no Chrome or Edge found. Set NOUS_CHROME to a browser to run this check.');process.exit(0);
}

const widths=[[320,640],[375,812],[1280,800]],modes=['workspace','agents'],themes=['light','warm','tech'],touchBelow=851,minTarget=44;
// Runs in the page. Returns one line per problem.
const probe=(width,small,min)=>{
  const out=[],de=document.documentElement,name=el=>`${el.tagName.toLowerCase()}${el.id?'#'+el.id:''}${typeof el.className==='string'&&el.className?'.'+el.className.trim().split(/\s+/).join('.'):''} "${(el.getAttribute('aria-label')||el.textContent||el.value||'').trim().slice(0,30)}"`;
  if(innerWidth!==width)out.push(`viewport is ${innerWidth}px wide, expected ${width}px`);
  if(de.scrollWidth>innerWidth)out.push(`page scrolls sideways: content is ${de.scrollWidth}px wide`);
  if(small)for(const el of document.querySelectorAll('button,a[href],input,select,textarea,summary,[role=button],[role=tab],[role=combobox],[role=option],[tabindex="0"]')){
    if(!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})||el.disabled)continue;
    // A link inside a sentence is sized by its line of text, which WCAG 2.5.8 exempts.
    if(el.tagName==='A'&&getComputedStyle(el).display==='inline')continue;
    el.scrollIntoView({block:'center',inline:'center'});
    const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hits=(px,py)=>{const hit=document.elementFromPoint(px,py);return !!hit&&(el.contains(hit)||hit.contains(el)&&hit.tagName==='LABEL');};
    // Covered by another layer, so it cannot be tapped at all in this state.
    if(r.width<2||r.height<2||!hits(x,y))continue;
    // The tap area can be larger than the drawn box, so measure it by hit-testing around the centre.
    // Hit-testing works in whole pixels, so sample whole pixels one inside each edge: two areas that meet exactly still pass.
    const reach=min/2-1;
    if(![[Math.ceil(x-reach),y],[Math.floor(x+reach),y],[x,Math.ceil(y-reach)],[x,Math.floor(y+reach)]].every(p=>hits(...p)))out.push(`${name(el)} has a tap area under ${min}px (drawn ${Math.round(r.width*10)/10} by ${Math.round(r.height*10)/10}px)`);
  }
  scrollTo(0,0);
  return out;
};

const freePort=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const {port}=s.address();s.close(()=>resolve(port));});});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const within=(promise,ms,what)=>Promise.race([promise,sleep(ms).then(()=>{throw new Error('Timed out waiting for '+what);})]);

(async()=>{
  const remote=process.env.NOUS_URL&&new URL(process.env.NOUS_URL).href;
  const port=remote?0:await freePort(),profile=fs.mkdtempSync(path.join(os.tmpdir(),'nous-layout-'));
  const server=remote?null:spawn(process.execPath,[path.join(root,'app','server.cjs')],{cwd:root,env:{...process.env,PORT:String(port)},stdio:'ignore'});
  const chrome=spawn(chromePath,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--disable-gpu','--hide-scrollbars',...(process.env.CI?['--no-sandbox']:[]),'about:blank'],{stdio:['ignore','ignore','pipe']});
  const problems=[];
  try{
    const origin=remote||`http://127.0.0.1:${port}/`;
    await within((async()=>{for(;;){try{if((await fetch(origin)).ok)return;}catch{}await sleep(100);}})(),15000,remote?origin:'the Nous server');
    const endpoint=await within(new Promise((resolve,reject)=>{let text='';chrome.stderr.on('data',d=>{text+=d;const m=text.match(/DevTools listening on (ws:\/\/\S+)/);if(m)resolve(m[1]);});chrome.once('exit',code=>reject(new Error('Chrome exited early with code '+code)));}),30000,'Chrome to start');
    const ws=new WebSocket(endpoint);
    await within(new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=()=>reject(new Error('Could not connect to Chrome'));}),10000,'the Chrome connection');
    let next=0;const pending=new Map(),waiters=[];
    ws.onmessage=e=>{const m=JSON.parse(e.data);
      if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(p)m.error?p.reject(new Error(m.error.message)):p.resolve(m.result);return;}
      for(let i=waiters.length;i--;)if(waiters[i].method===m.method&&waiters[i].sessionId===m.sessionId)waiters.splice(i,1)[0].resolve();};
    const send=(method,params={},sessionId)=>within(new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params,sessionId}));}),20000,method);
    const event=(method,sessionId)=>within(new Promise(resolve=>waiters.push({method,sessionId,resolve})),20000,method);
    const evaluate=async(expression,sessionId)=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};

    for(const theme of themes)for(const mode of modes)for(const [width,height] of widths){
      const where=`${theme} ${mode} at ${width}px`,small=width<touchBelow,{targetId}=await send('Target.createTarget',{url:'about:blank'}),{sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
      await send('Page.enable',{},sessionId);
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:small},sessionId);
      if(small)await send('Emulation.setTouchEmulationEnabled',{enabled:true},sessionId);
      await send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('nous-mode',${JSON.stringify(mode)});localStorage.setItem('nous-theme',${JSON.stringify(theme)})}catch{}`},sessionId);
      const loaded=event('Page.loadEventFired',sessionId);
      await send('Page.navigate',{url:origin},sessionId);await loaded;
      await evaluate('document.fonts.ready.then(()=>new Promise(r=>setTimeout(r,400)))',sessionId);
      const shown=await evaluate("localStorage.getItem('nous-mode')",sessionId);
      if(shown!==mode)problems.push(`${where}: the page switched to ${shown} mode`);
      const style=await evaluate('document.documentElement.dataset.theme',sessionId);
      if(style!==theme)problems.push(`${where}: the page is in the ${style} style`);
      for(const line of await evaluate(`(${probe})(${width},${small},${minTarget})`,sessionId))problems.push(`${where}: ${line}`);
      await send('Target.closeTarget',{targetId});
    }
    ws.close();
  }finally{
    chrome.kill();server?.kill();
    for(let i=0;i<10;i++){try{fs.rmSync(profile,{recursive:true,force:true});break;}catch{await sleep(200);}}
  }
  if(problems.length){console.error('FAIL layout:\n  '+problems.join('\n  '));process.exit(1);}
  console.log(`PASS layout${remote?' ('+remote+')':''}: ${modes.join(' and ')} in ${themes.join(', ')} fit at ${widths.map(w=>w[0]).join(', ')}px with no sideways scroll, and every control is at least ${minTarget}px at phone widths`);
})().catch(error=>{console.error('FAIL layout: '+error.message);process.exit(1);});
