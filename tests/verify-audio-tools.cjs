const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),nodeCrypto=require('node:crypto');
const plain=x=>JSON.parse(JSON.stringify(x)),tick=()=>new Promise(r=>setTimeout(r,10));

class E{
  constructor(){this.value='';this.hidden=false;this.disabled=false;this.textContent='';this.dataset={};this.attrs={};this.files=[];this.listeners={};this.isConnected=true;}
  set innerHTML(html){this.html=html;this.value=/value="([^"]*)"/.exec(html)?.[1]??'';}
  get innerHTML(){return this.html;}
  setAttribute(k,v){this.attrs[k]=String(v);}
  removeAttribute(k){delete this.attrs[k];delete this[k];}
  addEventListener(type,fn){(this.listeners[type]||=[]).push(fn);}
  removeEventListener(type,fn){this.listeners[type]=(this.listeners[type]||[]).filter(f=>f!==fn);}
  pause(){}
  play(){return Promise.resolve();}
  click(){this.onclick?.();}
}
class Dialog extends E{
  constructor(){super();this.map={};}
  querySelector(s){return this.map[s]||=new E();}
  querySelectorAll(){return ['#audio-mode','#audio-model','#audio-voice','#audio-file','#audio-text'].map(s=>this.querySelector(s));}
  close(){const fns=this.listeners.close||[];this.listeners.close=[];fns.forEach(fn=>fn());}
}

// In-memory IndexedDB: only what the clip store uses.
const clips=new Map();
const done=(target,key,result)=>queueMicrotask(()=>{target.result=result;target[key]?.();});
const indexedDB={open(){const r={};queueMicrotask(()=>{r.result={createObjectStore(){},transaction(){const t={objectStore:()=>({
  put(blob,id){clips.set(id,blob);done(t,'oncomplete');},
  delete(id){clips.delete(id);done(t,'oncomplete');},
  get(id){const q={};done(q,'onsuccess',clips.get(id));return q;},
  getAllKeys(){const q={};done(q,'onsuccess',[...clips.keys()]);return q;}})};return t;}};r.onupgradeneeded();r.onsuccess();});return r;}};

const dialog=new Dialog(),command=new E(),toolsButton=new E();
let artifactEls=[],renders=0,urlCount=0,micCalls=0,audioHandler=null,modelsHandler=null;
const revoked=[],calls=[];
const state={branch:'main',selected:null,showAskResult:true,objects:[{id:'C01',type:'claim',branch:'main',title:'Claim',body:'Linked claim body.',links:[]}]};
const catalog=[{id:'gpt-4o-transcribe',name:'Transcribe',mode:'transcription'},{id:'gpt-4o-mini-transcribe',name:'Mini transcribe',mode:'transcription'},{id:'gpt-4o-mini-tts',name:'Mini TTS',mode:'speech'},{id:'gpt-audio-mini',name:'Audio mini',mode:'audio-chat'}];
const ok=body=>({ok:true,json:async()=>body});
const ctx={
  console,setTimeout,clearTimeout,AbortController,DOMException,atob,indexedDB,state,
  crypto:{randomUUID:()=>nodeCrypto.randomUUID()},
  obj:id=>state.objects.find(o=>o.id===id),
  esc:s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])),
  render:()=>{renders++;},
  modal:html=>{dialog.map={};dialog.html=html;dialog.querySelector('#audio-mode').value='transcription';dialog.querySelector('#audio-voice').value='alloy';},
  document:{querySelector:s=>({'#dialog':dialog,'#command':command,'#audio-tools':toolsButton}[s]),querySelectorAll:()=>artifactEls},
  URL:{createObjectURL:()=>'blob:'+(++urlCount),revokeObjectURL:u=>{revoked.push(u);}},
  Blob:class{constructor(parts,opts){this.size=parts[0].length;this.type=opts?.type;}},
  FileReader:class{readAsDataURL(file){this.result='data:audio/mpeg;base64,'+file.b64;queueMicrotask(()=>this.onload());}},
  navigator:{mediaDevices:{getUserMedia:async()=>{micCalls++;throw new DOMException('denied','NotAllowedError');}}},
  fetch:(url,opts={})=>{calls.push({url,opts});return url.startsWith('/api/models')?modelsHandler():audioHandler(opts);},
  providerReady:()=>true,providerHeaders:()=>({'X-Test':'1'}),
};
ctx.window=ctx;
const q=s=>dialog.querySelector(s),feedback=()=>q('#audio-feedback'),audioCalls=()=>calls.filter(c=>c.url==='/api/audio');
const submit=()=>{let prevented=false;const p=q('#audio-form').onsubmit({preventDefault(){prevented=true;}});return p.then(()=>assert.equal(prevented,true));};
const setMode=m=>{q('#audio-mode').value=m;q('#audio-mode').onchange();};
const hang=opts=>new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError'))));

(async()=>{
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../app/audio-tools.js'),'utf8'),ctx);
  assert.deepEqual(Object.keys(ctx.audioClips),['read','store','remove','keys']);
  assert.equal(typeof toolsButton.onclick,'function');

  // Provider not connected: nothing is fetched and the run button stays off.
  ctx.providerReady=()=>false;
  await ctx.openAudioTools();
  assert.equal(q('#audio-run').disabled,true);
  assert.equal(q('#audio-model').value,'');
  assert.match(q('#audio-model').innerHTML,/Connect provider first/);
  assert.equal(feedback().textContent,'Add your OpenAI API key in Connections.');
  assert.equal(feedback().dataset.error,'true');
  assert.equal(calls.length,0);
  dialog.close();
  ctx.providerReady=()=>true;

  // Model catalog failures are reported, not thrown.
  modelsHandler=async()=>({ok:false,json:async()=>({error:'Key rejected'})});
  await ctx.openAudioTools();
  assert.equal(feedback().textContent,'Key rejected');
  assert.equal(feedback().dataset.error,'true');
  dialog.close();
  modelsHandler=async()=>({ok:true,json:async()=>{throw Error('bad json');}});
  await ctx.openAudioTools();
  assert.equal(feedback().textContent,'Models unavailable');
  dialog.close();

  // Catalog load and mode switching.
  modelsHandler=async()=>ok({models:catalog});
  calls.length=0;
  await ctx.openAudioTools();
  assert.equal(calls[0].url,'/api/models?provider=openai');
  assert.equal(calls[0].opts.headers['X-Test'],'1');
  assert.equal(q('#audio-model').value,'gpt-4o-mini-transcribe');
  assert.equal(q('#audio-run').textContent,'Transcribe');
  assert.equal(q('#audio-run').disabled,false);
  assert.equal(feedback().textContent,'Ready · 2 models available');
  assert.equal(q('#audio-file').required,true);
  assert.equal(q('[data-audio-field=text]').hidden,true);
  assert.equal(q('[data-audio-field=voice]').hidden,true);
  setMode('speech');
  assert.equal(q('#audio-model').value,'gpt-4o-mini-tts');
  assert.equal(q('#audio-run').textContent,'Generate speech');
  assert.equal(feedback().textContent,'Ready · 1 model available');
  assert.equal(q('[data-audio-field=file]').hidden,true);
  assert.equal(q('#audio-text').required,true);
  assert.equal(q('#audio-text-label').textContent,'Text to read aloud');
  setMode('audio-chat');
  assert.equal(q('#audio-run').textContent,'Ask with audio');
  assert.equal(q('#audio-file').accept,'.mp3,.wav');
  assert.equal(q('#audio-file').required,false);
  assert.equal(q('#audio-file-hint').textContent,'Optional WAV or MP3, up to 12 MB.');
  setMode('realtime');
  assert.equal(q('#audio-run').textContent,'Start voice');
  assert.equal(q('#audio-run').disabled,true);
  assert.equal(q('#audio-text-label').textContent,'Session topic (optional)');
  assert.equal(feedback().textContent,'No compatible models are available to your API account.');
  dialog.close();

  // A model chosen elsewhere is preselected; an unknown one falls back to the recommendation.
  await ctx.openAudioTools({mode:'transcription',id:'gpt-4o-transcribe'});
  assert.equal(q('#audio-model').value,'gpt-4o-transcribe');
  dialog.close();
  await ctx.openAudioTools({mode:'speech',id:'missing-model'});
  assert.equal(q('#audio-mode').value,'speech');
  assert.equal(q('#audio-model').value,'gpt-4o-mini-tts');
  dialog.close();

  // Text prefill: the Ask field first, then the linked object, else empty.
  command.value='x'.repeat(5000);
  await ctx.openAudioTools();
  assert.equal(q('#audio-text').value.length,4000);
  dialog.close();
  command.value='';state.selected='C01';
  await ctx.openAudioTools();
  assert.equal(q('#audio-text').value,'Linked claim body.');
  dialog.close();
  state.selected=null;
  await ctx.openAudioTools();
  assert.equal(q('#audio-text').value,'');
  dialog.close();

  // Speech: payload, preview, save, no duplicate on a second click.
  state.selected='C01';
  await ctx.openAudioTools();
  setMode('speech');q('#audio-text').value='Hello world';calls.length=0;
  audioHandler=async()=>ok({mode:'speech',model:'gpt-4o-mini-tts',text:'Hello world',audio:btoa('abc'),mime:'audio/mpeg'});
  await submit();
  assert.equal(audioCalls().length,1);
  const sent=audioCalls()[0].opts;
  assert.equal(sent.method,'POST');
  assert.equal(sent.headers['Content-Type'],'application/json');
  assert.equal(sent.headers['X-Test'],'1');
  assert.deepEqual(JSON.parse(sent.body),{model:'gpt-4o-mini-tts',voice:'alloy',text:'Hello world'});
  assert.equal(q('#audio-result').hidden,false);
  assert.equal(q('#audio-transcript').textContent,'Hello world');
  assert.match(q('#audio-player').src,/^blob:/);
  assert.equal(q('#audio-download').href,q('#audio-player').src);
  assert.equal(q('#audio-download').hidden,false);
  assert.equal(feedback().textContent,'Ready to review. Save the result to keep it in your workspace.');
  assert.equal(q('#audio-form').attrs['aria-busy'],'false');
  assert.equal(q('#audio-run').disabled,false);
  assert.equal(q('#audio-stop').hidden,true);
  let count=state.objects.length;
  await q('#audio-save').onclick();
  assert.equal(state.objects.length,count+1);
  const spoken=plain(state.objects.at(-1));
  assert.match(spoken.id,/^A[0-9A-F]{10}$/);
  assert.match(spoken.origin,/^OpenAI · gpt-4o-mini-tts · /);
  const {id,origin,audioId,...rest}=spoken;
  assert.deepEqual(rest,{type:'artifact',branch:'main',title:'Spoken draft',body:'Hello world',links:['C01'],state:'Idea',note:'AI draft · review before relying on it'});
  assert.equal(state.selected,id);
  assert.equal(state.showAskResult,false);
  assert.equal(renders,1);
  assert.equal(q('#audio-save').textContent,'Saved to workspace');
  assert.equal(feedback().textContent,'Saved as an artifact in this branch.');
  const clip=await ctx.audioClips.read(audioId);
  assert.equal(clip.type,'audio/mpeg');
  assert.equal(clip.size,3);
  assert.deepEqual(plain(await ctx.audioClips.keys()),[audioId]);
  await q('#audio-save').onclick();
  assert.equal(state.objects.length,count+1);
  assert.equal(clips.size,1);
  dialog.close();

  // Saving is refused while another branch is active, and works again on return.
  state.selected=null;
  await ctx.openAudioTools();
  setMode('speech');q('#audio-text').value='Branch check';
  audioHandler=async()=>ok({mode:'speech',model:'gpt-4o-mini-tts',text:'Branch check'});
  await submit();
  assert.equal(q('#audio-player').hidden,true);
  count=state.objects.length;state.branch='other';
  await q('#audio-save').onclick();
  assert.equal(state.objects.length,count);
  assert.equal(feedback().textContent,'The active branch changed. Return to the original branch before saving.');
  assert.equal(feedback().dataset.error,'true');
  state.branch='main';
  await q('#audio-save').onclick();
  assert.equal(state.objects.length,count+1);
  assert.deepEqual(plain(state.objects.at(-1).links),[]);
  assert.equal('audioId' in state.objects.at(-1),false);
  dialog.close();

  // Transcription: the file is sent, and the 12 MB limit stops the request.
  await ctx.openAudioTools();
  q('#audio-file').files=[{name:'talk.mp3',size:100,b64:'QUJD'}];calls.length=0;
  audioHandler=async()=>ok({mode:'transcription',model:'gpt-4o-mini-transcribe',text:'Transcript text'});
  await submit();
  assert.deepEqual(JSON.parse(audioCalls()[0].opts.body).file,{name:'talk.mp3',data:'QUJD'});
  await q('#audio-save').onclick();
  assert.equal(state.objects.at(-1).title,'Audio transcript');
  assert.equal(state.objects.at(-1).note,'AI transcript · verify against the recording');
  q('#audio-file').files=[{name:'big.wav',size:12*1024*1024+1,b64:''}];calls.length=0;
  await submit();
  assert.equal(audioCalls().length,0);
  assert.equal(feedback().textContent,'Choose a file smaller than 12 MB.');
  assert.equal(feedback().dataset.error,'true');
  assert.equal(q('#audio-result').hidden,true);
  dialog.close();

  // Server errors and unreadable responses keep the text and show a message.
  await ctx.openAudioTools();
  setMode('speech');q('#audio-text').value='Keep me';
  audioHandler=async()=>({ok:false,json:async()=>({error:'Quota exceeded'})});
  await submit();
  assert.equal(feedback().textContent,'Quota exceeded');
  audioHandler=async()=>({ok:true,json:async()=>{throw Error('bad json');}});
  await submit();
  assert.equal(feedback().textContent,'Audio request failed.');
  assert.equal(feedback().dataset.error,'true');
  assert.equal(q('#audio-text').value,'Keep me');
  assert.equal(q('#audio-run').disabled,false);

  // Cancel: busy state, no double submit, inputs kept.
  audioHandler=hang;calls.length=0;count=state.objects.length;
  const pending=submit();
  assert.equal(q('#audio-form').attrs['aria-busy'],'true');
  assert.equal(q('#audio-run').disabled,true);
  assert.equal(q('#audio-stop').hidden,false);
  assert.equal(feedback().textContent,'Processing with gpt-4o-mini-tts…');
  await submit();
  await tick();
  assert.equal(audioCalls().length,1);
  q('#audio-stop').onclick();
  assert.equal(feedback().textContent,'Stopped. Your microphone is off.');
  await pending;
  assert.equal(audioCalls()[0].opts.signal.aborted,true);
  assert.equal(feedback().textContent,'Cancelled. Your inputs have been kept.');
  assert.equal(q('#audio-text').value,'Keep me');
  assert.equal(q('#audio-form').attrs['aria-busy'],'false');
  assert.equal(state.objects.length,count);

  // Closing the dialog aborts a running request without touching the message.
  calls.length=0;
  const closing=submit();
  await tick();
  dialog.close();
  await closing;
  assert.equal(audioCalls()[0].opts.signal.aborted,true);
  assert.equal(feedback().textContent,'Processing with gpt-4o-mini-tts…');

  // Live voice: unavailable without WebRTC (microphone never requested); denied permission is explained.
  await ctx.openAudioTools();
  setMode('realtime');calls.length=0;
  await submit();
  assert.equal(micCalls,0);
  assert.equal(audioCalls().length,0);
  assert.equal(feedback().textContent,'Live voice is unavailable in this browser. Use an audio file instead.');
  ctx.RTCPeerConnection=class{};
  await submit();
  assert.equal(micCalls,1);
  assert.equal(audioCalls().length,0);
  assert.equal(feedback().textContent,'Microphone permission was not granted. You can use a recording instead.');
  assert.equal(q('#audio-form').attrs['aria-busy'],'false');
  dialog.close();

  // Saved artifacts: a stored clip gets a player and link, a missing one keeps the transcript note.
  const card=audioId=>{const parts={audio:new E(),a:new E(),'p[role=status]':new E()};parts.a.hidden=true;return {dataset:{audioId},isConnected:true,parts,querySelector:s=>parts[s]};};
  const present=card([...clips.keys()][0]),missing=card('gone');
  artifactEls=[present,missing];
  ctx.bindAudioArtifacts();
  await tick();
  assert.match(present.parts.audio.src,/^blob:/);
  assert.equal(present.parts.a.href,present.parts.audio.src);
  assert.equal(present.parts.a.hidden,false);
  assert.equal(missing.parts['p[role=status]'].textContent,'Audio is no longer on this device. The transcript is preserved.');
  assert.equal(missing.parts.audio.hidden,true);
  assert.equal(missing.parts.a.hidden,true);
  const first=present.parts.audio.src;
  ctx.bindAudioArtifacts();
  await tick();
  assert.ok(revoked.includes(first));
  await ctx.audioClips.remove([...clips.keys()][0]);
  assert.equal(clips.size,0);

  console.log('PASS audio tools: provider gate, model catalog and failures, mode switching, preselected model, text prefill, speech and transcription payloads, preview, save with stored clip, no duplicate save, branch guard, 12 MB limit, server errors, cancel and close, live voice fallbacks, saved clip binding. No network, microphone or provider calls.');
})().catch(e=>{console.error(e);process.exitCode=1;});
