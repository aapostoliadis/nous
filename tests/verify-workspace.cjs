// Checks that a workspace backup file is read safely: a good file comes back whole, a damaged one loses only its damaged entries, and anything else is refused.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','app','app.js'),'utf8');

const found=source.match(/function readWorkspace\(text\)\{[^\n]*\}/);
assert.ok(found,'app.js must define readWorkspace(text) on one line');
const states=new Function('return '+source.match(/const states = (\[[^\n]*\]);/)[1])();
const typeHints=new Function('return '+source.match(/const typeHints=(\{[^\n]*\})/)[1])();
const seed=new Function(source.match(/const seed = \{[\s\S]*?\n\};/)[0]+';return seed;')();
const readWorkspace=new Function('states','typeHints',found[0]+';return readWorkspace;')(states,typeHints);
const read=value=>readWorkspace(JSON.stringify(value));
const copy=()=>structuredClone(seed);

// The starting workspace is the reference: a backup of it must come back unchanged.
const whole=read({nous:'workspace',version:1,exported:'2026-11-26T00:00:00.000Z',workspace:seed});
assert.deepEqual(whole.workspace,seed,'A backup of the starting workspace must restore unchanged');
assert.equal(whole.skipped,0,'Nothing in the starting workspace may be left out');
assert.deepEqual(read(seed).workspace,seed,'A bare workspace, without the backup wrapper, must also load');

// Files that are not a workspace are refused, so the open workspace is never replaced by an empty one.
assert.equal(readWorkspace('not json'),null,'Text that is not JSON must be refused');
assert.equal(read(null),null,'null must be refused');
assert.equal(read([1,2]),null,'A list must be refused');
assert.equal(read({agents:[]}),null,'Another kind of Nous file must be refused');
assert.equal(read({...copy(),objects:[]}),null,'A workspace with no objects must be refused');
assert.equal(read({...copy(),branches:[]}),null,'A workspace with no branches must be refused');
assert.equal(read({...copy(),objects:'x'}),null,'Objects must be a list');

// Ids and types are written into HTML attributes unescaped, so unsafe ones never get in.
const first=seed.objects[0];
let w=copy();w.objects.push({...first,id:'"><img src=x onerror=alert(1)>'},{...first,id:'ok-1',type:'script'},{...first,id:'ok-2',state:'Unknown'},{...first,id:'ok-3',branch:'nowhere'},null,{...first});
let r=read(w);
assert.deepEqual(r.workspace.objects,seed.objects,'Objects with an unsafe id, unknown type, unknown state, unknown branch or a repeated id must be left out');
assert.equal(r.skipped,6,'Every object left out must be counted');
w=copy();w.branches.push({id:'a b',name:'Bad id'},{id:'main',name:'Repeat'},{id:'fresh',state:'Odd',parent:'gone'});
r=read(w);
assert.deepEqual(r.workspace.branches.map(b=>b.id),[...seed.branches.map(b=>b.id),'fresh'],'Branches with an unsafe or repeated id must be left out');
assert.deepEqual(r.workspace.branches.at(-1),{id:'fresh',name:'fresh',note:'',state:'Exploring',parent:null},'A kept branch gets a name, a known state and a parent that exists');
assert.equal(r.skipped,2,'Every branch left out must be counted');

// The same object id may live on two branches. That is how a branch copies its parent.
w=copy();w.objects.push({...first,branch:'digital',links:[first.id,'missing']});
r=read(w);
assert.equal(r.workspace.objects.filter(o=>o.id===first.id).length,seed.objects.filter(o=>o.id===first.id).length+1,'The same id on another branch must be kept');
assert.equal(r.workspace.objects.at(-1).links.includes('missing'),false,'A link to an object that is not on the same branch must be dropped');

// Fields are kept as plain text and nothing unknown comes along.
w=copy();w.branch='gone';w.view='<b>';w.selected='x';w.action='Odd';w.goal=5;w.constraints=['keep',7];w.askResults=[{html:'<script>'}];w.showAskResult=true;w.extra=1;
w.objects[0]={...first,title:'<b>Bold</b>',body:9,pos:{x:'10',y:20},audioId:4,quote:'said',extra:1};w.objects[1]={...w.objects[1],pos:{x:12.5,y:340}};
r=read(w).workspace;
assert.deepEqual(Object.keys(r).sort(),Object.keys(seed).sort(),'Only known workspace fields may be restored');
assert.equal(r.branch,seed.branches[0].id,'An unknown current branch falls back to the first branch');
assert.deepEqual([r.view,r.selected,r.action,r.goal,r.constraints],['map',null,'Proposed','Untitled workspace',['keep']],'View, selection, action, goal and constraints fall back to safe values');
assert.equal(r.objects[0].title,'<b>Bold</b>','Titles are kept as written. The app escapes them when it shows them');
assert.deepEqual([r.objects[0].body,r.objects[0].pos,r.objects[0].audioId,r.objects[0].quote,r.objects[0].extra],['',undefined,undefined,'said',undefined],'Wrong kinds of value are dropped');
assert.deepEqual(r.objects[1].pos,{x:12.5,y:340},'A numeric map position is kept');
w=copy();w.history=[{id:'h9',branch:'digital',text:'Kept',reason:'r',time:'now'},{id:'h8',branch:'gone',text:'Dropped'},'x'];
assert.deepEqual(read(w).workspace.history,[{id:'h9',branch:'digital',text:'Kept',reason:'r',time:'now'}],'History for a branch that does not exist is dropped');

// The parts around the reader: what is written, how it is chosen, and that a restore asks first.
assert.ok(source.includes("download('Nous-workspace.json',JSON.stringify({nous:'workspace',version:1,"),'The backup must be a labelled, versioned file');
assert.ok(source.includes('askResults:undefined,showAskResult:undefined'),'Answers from Ask are not part of a backup');
assert.ok(source.includes('<input type="file" id="workspace-import" accept="application/json,.json" hidden aria-label="Workspace file to restore">'),'The Help dialog must hold the file input');
assert.ok(/function restoreWorkspace\(file\)\{[^\n]*if\(!read\)\{toast\([^\n]*if\(!confirm\([^\n]*state=w;save\(\);/.test(source),'A restore must refuse a bad file, then ask, then replace and save');
// Loading: the stored text goes through the same reader as a backup file.
const loadFound=source.match(/function loadWorkspace\(text\)\{[^\n]*\}/);
assert.ok(loadFound,'app.js must define loadWorkspace(text) on one line');
const loadWorkspace=new Function('readWorkspace','seed',loadFound[0]+';return loadWorkspace;')(readWorkspace,seed);
let l=loadWorkspace(null);
assert.deepEqual([l.workspace,l.rejected,l.skipped],[seed,null,0],'Nothing stored opens the starting workspace');
assert.notEqual(l.workspace,seed,'The starting workspace must be a copy');
l=loadWorkspace('not json');
assert.deepEqual([l.workspace,l.rejected],[seed,'not json'],'Stored text that cannot be read opens the starting workspace and is handed back for safekeeping');
w=copy();w.view='decisions';w.selected=first.id;w.askResults={main:{html:'<script>'}};w.showAskResult=true;
l=loadWorkspace(JSON.stringify(w));
assert.deepEqual(l.workspace,{...seed,view:'decisions',selected:first.id,selections:{}},'A clean stored workspace loads whole, on the view and the selected card it was left on, with no Ask result');
for(const selected of ['missing','<b>',5,null]){w=copy();w.selected=selected;assert.equal(loadWorkspace(JSON.stringify(w)).workspace.selected,null,'A selection that is not a card on the active branch is dropped');}
w=copy();const elsewhere=w.objects.find(o=>o.branch!==w.branch);if(elsewhere){w.selected=elsewhere.id;assert.equal(loadWorkspace(JSON.stringify(w)).workspace.selected,null,'A card on another branch is not selected');}
if(elsewhere){w=copy();w.selections={[elsewhere.branch]:elsewhere.id,[w.branch]:elsewhere.id,gone:first.id,[first.branch]:5};assert.deepEqual(loadWorkspace(JSON.stringify(w)).workspace.selections,{[elsewhere.branch]:elsewhere.id},'Each branch keeps its own selected card; one that is not a card on that branch is dropped');}
for(const selections of ['x',5,null,[first.id]]){w=copy();w.selections=selections;assert.deepEqual(loadWorkspace(JSON.stringify(w)).workspace.selections,{},'Stored selections that are not a branch-to-card map load empty');}
assert.equal(l.rejected,null,'A clean stored workspace is not set aside');
for(const view of ['<b>','actions',5]){w=copy();w.view=view;assert.equal(loadWorkspace(JSON.stringify(w)).workspace.view,'map','An unknown view falls back to the map');}
w=copy();w.objects.push({...first,id:'"><img src=x onerror=alert(1)>'});
let stored=JSON.stringify(w);l=loadWorkspace(stored);
assert.deepEqual([l.workspace.objects,l.skipped,l.rejected],[seed.objects,1,stored],'A damaged stored workspace loses only its damaged entries, and the original text is handed back');
assert.ok(source.includes('loaded=loadWorkspace(text)'),'The page must load through loadWorkspace');
assert.ok(source.includes("localStorage.setItem(key+'-rejected',loaded.rejected)"),'Stored text that was changed or refused must be kept under its own key');

// Audio: a backup carries the clips its objects use, and nothing else.
const clip='c0ffee00-0000-4000-8000-000000000001',sound={mime:'audio/mpeg',data:'AQID'};
w=copy();w.objects[0]={...first,audioId:clip};w.objects[1]={...w.objects[1],audioId:'"><x'};
r=read({nous:'workspace',version:1,workspace:w,audio:{[clip]:sound,other:sound,'"><x':sound}});
assert.equal(r.workspace.objects[0].audioId,clip,'A safe audio id is kept');
assert.equal(r.workspace.objects[1].audioId,undefined,'An unsafe audio id is dropped');
assert.deepEqual(r.audio,{[clip]:sound},'Only clips that a kept object uses come back');
for(const bad of [{mime:'text/html',data:'AQID'},{mime:'audio/mpeg',data:'<b>'},{mime:'audio/mpeg',data:5},{mime:'audio/mpeg'},null,'x'])assert.deepEqual(read({nous:'workspace',version:1,workspace:w,audio:{[clip]:bad}}).audio,{},'A clip that is not audio in base64 is left out');
assert.deepEqual(read({nous:'workspace',version:1,workspace:w}).audio,{},'A backup made before audio was included still loads');
assert.deepEqual(read({nous:'workspace',version:1,workspace:w,audio:[sound]}).audio,{},'Audio in the wrong shape is ignored');
assert.ok(source.includes('state=w;save();restoreClips(read.audio);'),'A restore must put the clips back after it replaces the workspace');
assert.ok(/async function backupWorkspace\(\)\{[^\n]*window\.audioClips\?\.read\(id\)[^\n]*,audio\},null,2\)/.test(source),'A backup must read each clip and write it into the file');
assert.ok(fs.readFileSync(path.join(__dirname,'..','app','audio-tools.js'),'utf8').includes('window.audioClips={read:clipRead,store:clipStore,remove:clipRemove,keys:clipKeys};'),'audio-tools.js must share its clip store, with remove and keys for the sweep');
// A failed save names the cause and points at the backup, which still works because it is built from memory.
const pick=name=>{const f=source.match(new RegExp('function '+name+'\\([^\\n]*\\}'));assert.ok(f,'app.js must define '+name+' on one line');return f[0]};
const saveFailure=new Function(pick('saveFailure')+';return saveFailure;')();
const full=saveFailure({name:'QuotaExceededError'}),blocked=saveFailure(new Error('SecurityError'));
assert.equal(full.label,'Not saved · storage full');
assert.equal(blocked.label,'Session only · storage unavailable');
assert.notEqual(saveFailure(undefined).label,full.label,'A failure with no error object must not be called a full store');
for(const f of [full,blocked])assert.ok(f.note.includes('Back up workspace'),'A failed save must point at the backup');
assert.ok(source.includes("localStorage.setItem(key,JSON.stringify(state));saveWarned=false;"),'A save that works must clear the warning so the next failure is reported');
assert.ok(/catch\(e\)\{const f=saveFailure\(e\);\$\('#save-status'\)\.textContent=f\.label;if\(!saveWarned\)\{saveWarned=true;toast\(f\.note\)\}\}/.test(source),'A failed save must set the top bar label and toast once');

// The opening toast counts correctly and only promises a kept copy when storing it worked.
const loadMessage=new Function(pick('loadMessage')+';return loadMessage;')();
assert.equal(loadMessage(1,true),'1 damaged entry was left out of the saved workspace. The original is kept in this browser. Open Help to download it.');
assert.ok(loadMessage(3,true).startsWith('3 damaged entries were left out'));
assert.ok(loadMessage(0,true).startsWith('The saved workspace could not be read'));
assert.ok(!loadMessage(2,false).includes('is kept in this browser')&&loadMessage(2,false).includes('until this tab closes'),'When the original could not be stored the toast must say so');
assert.ok(source.includes("catch{kept=false;unkept=loaded.rejected}loadNote=loadMessage(loaded.skipped,kept)"),'An original that storage refused must be held in memory and reported as not kept');

// The set-aside original can leave: Help offers it as a file and can discard it after asking.
const setAsideFile=new Function(pick('setAsideFile')+';return setAsideFile;')();
assert.deepEqual(setAsideFile('{"a":1}'),{name:'Nous-set-aside-workspace.json',type:'application/json',size:'7 characters'});
assert.deepEqual(setAsideFile('not json'),{name:'Nous-set-aside-workspace.txt',type:'text/plain',size:'8 characters'});
assert.equal(setAsideFile('x'.repeat(4096)).size,'about 4 KB');
assert.ok(source.includes("function setAsideText(){try{return localStorage.getItem(key+'-rejected')??unkept}catch{return unkept}}"),'The set-aside original must be read from storage, then from memory');
assert.ok(source.includes('id="set-aside-download">Download the original</button>')&&source.includes('id="set-aside-discard">Discard the original</button>'),'Help must offer to download and to discard the set-aside original');
assert.ok(source.includes("$('#set-aside-download').onclick=()=>download(f.name,aside,f.type)"),'The download must hand over the original text unchanged');
assert.ok(/function discardSetAside\(\)\{if\(!confirm\([^\n]*return;try\{localStorage\.removeItem\(key\+'-rejected'\)\}catch\{\}unkept=null;/.test(source),'Discarding must ask first, then clear storage and memory');

// Deleting an object takes it out of one branch only, with the links to it and its history there.
const withoutObject=new Function(pick('withoutObject')+';return withoutObject;')();
const delWs={goal:'g',branch:'main',branches:[{id:'main'},{id:'alt'}],objects:[{id:'A',branch:'main',links:['B']},{id:'B',branch:'main',links:['A']},{id:'A',branch:'alt',links:[]},{id:'B',branch:'alt',links:['A']}],history:[{id:'A',text:'seed'},{id:'A',branch:'main',text:'m'},{id:'A',branch:'alt',text:'a'},{id:'B',branch:'main',text:'b'}]};
const delBefore=JSON.stringify(delWs),delMain=withoutObject(delWs,'A','main');
assert.equal(JSON.stringify(delWs),delBefore,'withoutObject must not change the workspace it is given');
assert.deepEqual(delMain.objects.map(o=>o.branch+' '+o.id),['main B','alt A','alt B'],'Only the copy in the named branch is deleted');
assert.deepEqual(delMain.objects[0].links,[],'Links to the deleted object are removed in that branch');
assert.deepEqual(delMain.objects[2].links,['A'],'Links in another branch are left alone');
assert.deepEqual(delMain.history.map(h=>h.text),['seed','a','b'],'History of the deleted copy goes, shared history stays while another branch has the object');
assert.deepEqual(withoutObject(delMain,'A','alt').history.map(h=>h.text),['b'],'When the last copy goes, all of its history goes');
assert.equal(delMain.goal,'g');assert.equal(delMain.branches,delWs.branches);
assert.ok(/function deleteObject\(id\)\{const o=obj\(id\);if\(!o\)return;if\(state\.objects\.length<2\)\{toast\([^\n]*return\}[^\n]*if\(!confirm\([^\n]*\)\)return;state=withoutObject\(state,id,state\.branch\);state\.selected=null;render\(\);/.test(source),'Deleting must keep the last object, ask first, then remove, close the inspector and render');
assert.ok(source.includes('<button class="danger" data-delete="${esc(o.id)}">Delete object</button>'),'The inspector must offer Delete object');
assert.ok(source.includes("document.querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>deleteObject(b.dataset.delete));"),'The Delete object button must be wired up');

// A clip is swept only when nothing in memory or in storage still names it.
const unusedClips=new Function(pick('unusedClips')+';return unusedClips;')();
assert.deepEqual(unusedClips(['c1','c2','c3','c4',5],[{id:'A',audioId:'c1'},{id:'B'}],['{"audioId":"c2"}',null,'x c3 y']),['c4']);
assert.deepEqual(unusedClips([],[],[null]),[]);
assert.ok(source.includes("const texts=[localStorage.getItem(key),setAsideText()];await Promise.all(unusedClips(keys,state.objects,texts).map(k=>clips.remove(k)))}catch{}}"),'The sweep must check the stored workspace and the set-aside original, and remove nothing when storage cannot be read');
assert.ok(source.includes('restoreClips(read.audio);sweepClips();'),'Restoring a backup must sweep the clips it replaced');
assert.ok(source.includes("addEventListener('load',sweepClips)"),'Opening Nous must sweep clips nothing uses');
assert.ok(source.includes("render();([...document.querySelectorAll('#surface [data-object]')].find(b=>b.checkVisibility?.())||$('#add-object')).focus({preventScroll:true});toast(`Deleted “${o.title}”`);sweepClips()}"),'After deleting, focus must land on something visible and the freed clip must be swept');
const audioSource=fs.readFileSync(path.join(__dirname,'..','app','audio-tools.js'),'utf8');
assert.ok(audioSource.includes("t.objectStore('clips').delete(id);t.oncomplete=resolve")&&audioSource.includes("objectStore('clips').getAllKeys()"),'remove and keys must use the clips store');

// Round trip: what Back up workspace writes, Restore reads back whole.
const written=source.match(/download\('Nous-workspace\.json',(JSON\.stringify\(\{nous:'workspace'[^\n]*?\},null,2\)),'application\/json'\)/);
assert.ok(written,'app.js must build the backup text in one expression');
const backupText=new Function('state','audio','return '+written[1]);
const live=copy();
Object.assign(live,{view:'decisions',selected:first.id,selections:{[first.branch]:first.id},askResults:{main:{html:'<b>'}},showAskResult:true});
live.objects[0]={...live.objects[0],audioId:clip,pos:{x:10,y:20},quote:'q'};
const fileText=backupText(live,{[clip]:sound}),file=JSON.parse(fileText),back=readWorkspace(fileText);
assert.equal(file.nous,'workspace');
assert.ok(!('askResults' in file.workspace)&&!('showAskResult' in file.workspace),'A backup must not carry Ask results');
assert.deepEqual(file.workspace.selections,live.selections,'A backup carries the per-branch selections');
assert.equal(back.skipped,0,'Nothing a backup writes may be skipped on restore');
assert.deepEqual(back.audio,{[clip]:sound},'A clip in use must come back');
for(const k of ['goal','subtitle','constraints','branch','action','branches','objects','history'])assert.deepEqual(back.workspace[k],live[k],`Restore must return ${k} unchanged`);
assert.equal(back.workspace.view,'map','Restore opens on the map');
assert.equal(back.workspace.selected,null,'Restore selects nothing');
assert.ok(!('selections' in back.workspace)&&!('askResults' in back.workspace),'Restore must not bring back selections or Ask results');
const again=readWorkspace(backupText(back.workspace,back.audio));
assert.deepEqual(again,back,'A second backup and restore must change nothing');

console.log('PASS workspace: backups and the stored workspace are cleaned, damaged ones are set aside and can be downloaded or discarded, a failed save says so, an object can be deleted from a branch, unused clips are swept, clips travel with a backup, and a backup restores whole');
