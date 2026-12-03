# 029. Clean the stored workspace on load, and put audio clips in backups

| | |
|---|---|
| Priority | P2 |
| Effort | M |
| Risk | MED |
| Category | security, feature, tests |
| Depends on | none (builds on 027 and 028, both merged) |
| Written against | `a093d85` on 2026-12-03 |

## Why

Two gaps are left in how a workspace is kept.

1. **The stored workspace is trusted as it is.** `app/app.js:26` parses what is in `localStorage` and uses it when it has at least one object and one branch. Nothing else is checked. A backup file goes through `readWorkspace`, which drops unsafe ids, unknown types and unknown fields. The stored copy, which is read on every page load, does not. Plan 028 escaped every place an id or type is written, so nothing is known to break today, but one missed place in a later change would bring the problem back. Plan 028 named this as the follow-up.
2. **A backup loses audio.** Audio clips live in IndexedDB (`nous-audio`, store `clips`). `backupWorkspace` writes only the workspace, and the toast says so. After a restore in another browser, an audio object shows "Audio is no longer on this device".

Both are about the same promise: what you saved is what you get back, and nothing else gets in.

## What is there now

| Place | What it does |
|---|---|
| `app/app.js:26` | `let state;try{const stored=JSON.parse(localStorage.getItem(key));state=stored?.objects?.length&&stored?.branches?.length?stored:structuredClone(seed)}catch{state=structuredClone(seed)}` |
| `app/app.js:27` | `if(state.view==='actions')state.view='map';` |
| `app/app.js:136` | `const typeHints={…};` on one line. `readWorkspace` needs it, and it is declared after line 26, so `readWorkspace` cannot be called at line 26 as the file stands. |
| `app/app.js:145` | Comment: a backup holds the workspace only; audio clips stay in this browser. |
| `app/app.js:146` | `backupWorkspace()`: downloads `{nous:'workspace',version:1,exported,workspace}` and toasts "Audio clips are not included." |
| `app/app.js:148` | `readWorkspace(text)`: cleans a backup. Keeps `audioId` when it is any string. Returns `{workspace,skipped}`. |
| `app/app.js:149` | `restoreWorkspace(file)`: reads, confirms, then `state=w;save();`. |
| `app/app.js:157` | The line `render();` that draws the first view. |
| `app/audio-tools.js:7-8` | `clipStore(id,blob)` and `clipRead(id)`, private to the file. |
| `app/index.html:10-11` | `app.js?v=escape-1` and `audio-tools.js?v=nokey-1`. `audio-tools.js` loads after `app.js`. |
| `tests/verify-workspace.cjs` | Last assertion pins the text of line 26. |
| `tests/verify-escaping.cjs:11` | Comment: "A stored workspace is read back without checks". |

Checked while writing this plan: every object, branch and history entry the app creates (`app/app.js`, `ask.js`, `connections.js`, `audio-tools.js`, `agents.js`) passes `readWorkspace` unchanged. The only field it drops from app-made data is `requestId` on objects made in `connections.js`, which is used when the object is made and never read back.

## What changes for the person using it

- A reload keeps the view you were on. It no longer keeps the open object or the last Ask result: both start closed. (Ask results hold model output that is drawn as HTML, so they are not carried through the load.)
- If the stored workspace is damaged, the damaged entries are left out, a toast says how many, and the original text is kept under `folio-prototype-v1-rejected` in `localStorage` so it is not lost when the next save writes over it.
- A backup file now holds the audio clips its objects use. A restore puts them back. Older backup files, with no audio, still restore.

## Steps

### 1. Start clean

```
git status --short
git switch -c advisor/029-clean-stored-workspace
```

**Verify:** `git status --short` prints nothing before the switch. `npm test` ends with `All test files and syntax checks passed.`

### 2. Add the tests first

In `tests/verify-workspace.cjs`, replace this one line:

```js
assert.ok(source.includes("state=stored?.objects?.length&&stored?.branches?.length?stored:structuredClone(seed)"),'Loading must still fall back to the starting workspace');
```

with:

```js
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
assert.deepEqual(l.workspace,{...seed,view:'decisions'},'A clean stored workspace loads whole, on the view it was left on, with nothing selected and no Ask result');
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
assert.ok(fs.readFileSync(path.join(__dirname,'..','app','audio-tools.js'),'utf8').includes('window.audioClips={read:clipRead,store:clipStore};'),'audio-tools.js must share its clip store');
```

Change the last line of the file to:

```js
console.log('PASS workspace: backups and the stored workspace are cleaned, damaged ones are set aside, and clips travel with a backup');
```

In `tests/verify-escaping.cjs`, replace line 11:

```js
// A stored workspace is read back without checks, so an id or a type can hold anything.
```

with:

```js
// A stored workspace is cleaned when it loads. The escaping stays as the second guard, so these checks assume an id or a type can hold anything.
```

**Verify:** `node tests/verify-workspace.cjs` fails with `app.js must define loadWorkspace(text) on one line`. That is the expected failure. Every assertion above that line still passes.

### 3. Make the changes

All in `app/app.js` unless said. Every function stays on one line: the tests find them that way.

**3a. Move `typeHints` up.** Cut the whole line that starts `const typeHints={` (line 136) and paste it, unchanged, as a new line directly after the `};` that closes `const seed` (line 25). Nothing else on the line changes.

**3b. Replace the load.** Replace lines 26 and 27:

```js
let state;try{const stored=JSON.parse(localStorage.getItem(key));state=stored?.objects?.length&&stored?.branches?.length?stored:structuredClone(seed)}catch{state=structuredClone(seed)}
if(state.view==='actions')state.view='map';
```

with these three lines:

```js
// The stored workspace is read the same way as a backup file. Text that was refused or lost entries is kept under its own key, so the next save cannot destroy it.
function loadWorkspace(text){const read=text?readWorkspace(text):null;if(!read)return{workspace:structuredClone(seed),rejected:text||null,skipped:0};let view='map';try{const v=JSON.parse(text).view;if(['map','branches','decisions','document','evidence'].includes(v))view=v}catch{}return{workspace:{...read.workspace,view},rejected:read.skipped?text:null,skipped:read.skipped}}
let state,loadNote='';try{const text=localStorage.getItem(key),loaded=loadWorkspace(text);state=loaded.workspace;if(loaded.rejected){try{localStorage.setItem(key+'-rejected',loaded.rejected)}catch{}loadNote=loaded.skipped?`${loaded.skipped} damaged entries were left out of the saved workspace. The original is kept in this browser.`:'The saved workspace could not be read, so Nous opened the starting workspace. The original is kept in this browser.'}}catch{state=structuredClone(seed)}
```

**3c. Say so once the page is drawn.** Replace the line that is exactly `render();` (line 157 before these edits) with:

```js
render();if(loadNote)toast(loadNote);
```

**3d. Read clips from a backup.** In `readWorkspace` (one line), make three replacements, each found exactly once:

| Find | Replace with |
|---|---|
| `let w;try{w=JSON.parse(text)}catch{return null}` | `let w,file;try{file=w=JSON.parse(text)}catch{return null}` |
| `if(typeof o.audioId==='string')kept.audioId=o.audioId;` | `if(safe(o.audioId))kept.audioId=o.audioId;` |
| `skipped:w.branches.length-branches.length+w.objects.length-objects.length};}` | `skipped:w.branches.length-branches.length+w.objects.length-objects.length,audio};}` |

and insert this directly before `return{workspace:{goal:` in the same function:

```js
const used=new Set(objects.map(o=>o.audioId)),audio={};for(const[id,c]of Object.entries(file.audio&&typeof file.audio==='object'&&!Array.isArray(file.audio)?file.audio:{})){if(used.has(id)&&c&&typeof c.mime==='string'&&/^audio\/[a-z0-9.+-]{1,40}$/.test(c.mime)&&typeof c.data==='string'&&c.data.length<=32000000&&/^[A-Za-z0-9+\/]+={0,2}$/.test(c.data))audio[id]={mime:c.mime,data:c.data};}
```

**3e. Write clips into a backup.** Replace the comment on line 145 and the whole `backupWorkspace` line (146) with:

```js
// A backup holds the workspace (goal, constraints, branches, objects, decision history) and the audio clips its objects use. Agents and model settings stay in this browser.
function clipData(blob){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve({mime:blob.type||'audio/mpeg',data:r.result.split(',')[1]});r.onerror=()=>reject(r.error);r.readAsDataURL(blob)})}
async function backupWorkspace(){const audio={};let missing=0;for(const id of new Set(state.objects.map(o=>o.audioId).filter(Boolean))){try{const blob=await window.audioClips?.read(id);if(blob)audio[id]=await clipData(blob);else missing++}catch{missing++}}download('Nous-workspace.json',JSON.stringify({nous:'workspace',version:1,exported:new Date().toISOString(),workspace:{...state,askResults:undefined,showAskResult:undefined},audio},null,2),'application/json');toast(`Workspace backup downloaded${Object.keys(audio).length?', audio included':''}.${missing?' Some audio is no longer on this device and was left out.':''}`)}
```

**3f. Put clips back on restore.** Add this line directly above `function restoreWorkspace(file){`:

```js
function restoreClips(audio){const jobs=Object.entries(audio).map(async([id,c])=>window.audioClips.store(id,new Blob([Uint8Array.from(atob(c.data),ch=>ch.charCodeAt(0))],{type:c.mime})));if(jobs.length)Promise.allSettled(jobs).then(done=>{window.bindAudioArtifacts?.();if(done.some(d=>d.status==='rejected'))toast('Some audio could not be saved in this browser. The transcripts are kept.')})}
```

and in `restoreWorkspace`, replace `state=w;save();` (once) with `state=w;save();restoreClips(read.audio);`.

**3g. Share the clip store.** In `app/audio-tools.js`, add a new line directly after the `async function clipRead(id){…}` line (line 8), with the same two-space indent:

```js
  window.audioClips={read:clipRead,store:clipStore};
```

**3h. Bump the cache versions.** In `app/index.html`: `app.js?v=escape-1` becomes `app.js?v=load-1`, and `audio-tools.js?v=nokey-1` becomes `audio-tools.js?v=clips-1`.

**Why each choice**

- *One reader, not two.* `readWorkspace` already decides what a workspace may hold and has tests. A second cleaner for the stored copy would drift from it.
- *`loadWorkspace` is its own one-line function* so a test can run it in Node with no browser.
- *The view is carried over, the selection and Ask results are not.* The view is checked against the five tabs in `app/index.html`. That also covers the old `'actions'` rule on line 27, which is why that line goes. A selection would need the object to exist on the current branch, and an Ask result is free-form model output: neither is worth a second set of checks.
- *Refused text is kept, not thrown away.* Without that, the first `save()` after a failed load would write the starting workspace over the only copy. The inner `try` is there because storage may be full: failing to keep the copy must not stop the page from opening.
- *The format stays `version:1`.* `audio` is an extra top-level key. Older code ignores it, and this code treats a file without it as having no clips.
- *Clips are checked before they are stored:* only ids a kept object uses, only an `audio/…` type, only base64 text, at most about 24 MB each. `audioId` now has to pass the same `safe` pattern as an id. App-made ids are UUIDs and pass.
- *`restoreClips` uses `allSettled`* so one bad clip does not stop the others, and each job is `async` so a bad base64 string or a missing clip store becomes a failed job, not an error thrown in the page.

**Verify:** `npm test` ends with `All test files and syntax checks passed.` and prints the new `PASS workspace:` line. `git diff --numstat` lists exactly `app/app.js`, `app/audio-tools.js`, `app/index.html`, `tests/verify-workspace.cjs`, `tests/verify-escaping.cjs`.

### 4. Check it in a browser

Start the app (`npm start`, http://localhost:4179). Do not connect a model and do not run an agent. On Windows, if the port is taken, stop the node process on 4179 first. Run each snippet in the page console (or with the headless browser's `js` command), in order.

Keep what is stored now:

```js
sessionStorage.setItem('plan029',localStorage.getItem('folio-prototype-v1')??'');
```

A damaged stored workspace loads cleaned, on the same view, with the original kept:

```js
(()=>{const w=JSON.parse(JSON.stringify(state));w.view='decisions';w.selected=w.objects[0].id;w.objects.push({...w.objects[0],id:'"><img id=plan029 src=x>'});localStorage.setItem('folio-prototype-v1',JSON.stringify(w));location.reload()})()
```

After the reload:

```js
[state.view,state.selected,state.objects.some(o=>o.id.includes('<')),!!document.querySelector('#plan029'),localStorage.getItem('folio-prototype-v1-rejected')?.includes('plan029'),document.querySelector('#toast').textContent]
```

Expected: `['decisions', null, false, false, true, '1 damaged entries were left out of the saved workspace. The original is kept in this browser.']`

Text that is not a workspace opens the starting workspace:

```js
localStorage.setItem('folio-prototype-v1','{"objects":"x"}');location.reload()
```

After the reload, `[state.objects.length>0,localStorage.getItem('folio-prototype-v1-rejected')]` gives `[true, '{"objects":"x"}']`, and the toast says the saved workspace could not be read.

A clip goes into a backup and comes back from it (no download dialog: `download` is swapped out for the test):

```js
await (async()=>{const id=crypto.randomUUID();await window.audioClips.store(id,new Blob([new Uint8Array([1,2,3])],{type:'audio/mpeg'}));state.objects[0].audioId=id;const real=download;let text;download=(n,t)=>{text=t};await backupWorkspace();download=real;const inFile=JSON.parse(text).audio[id];const d=await new Promise(r=>{const o=indexedDB.open('nous-audio',1);o.onsuccess=()=>r(o.result)});await new Promise(r=>{const t=d.transaction('clips','readwrite');t.objectStore('clips').delete(id);t.oncomplete=r});const gone=await window.audioClips.read(id);restoreClips(readWorkspace(text).audio);await new Promise(r=>setTimeout(r,300));const back=await window.audioClips.read(id);await new Promise(r=>{const t=d.transaction('clips','readwrite');t.objectStore('clips').delete(id);t.oncomplete=r});delete state.objects[0].audioId;return[inFile,gone,back?.size,back?.type,document.querySelector('#toast').textContent]})()
```

Expected: `[{mime:'audio/mpeg',data:'AQID'}, undefined, 3, 'audio/mpeg', 'Workspace backup downloaded, audio included.']`

Put everything back:

```js
(()=>{const old=sessionStorage.getItem('plan029');old?localStorage.setItem('folio-prototype-v1',old):localStorage.removeItem('folio-prototype-v1');localStorage.removeItem('folio-prototype-v1-rejected');sessionStorage.removeItem('plan029');location.reload()})()
```

Then, with the mouse: open Help, choose **Back up workspace**, and confirm a file downloads and the toast reads "Workspace backup downloaded." Choose **Restore from file**, pick that file, accept, and confirm the workspace is unchanged.

**Verify:** each expected value matches, the console shows no errors, and the workspace after the last reload is the one that was there at the start. Stop the server when done.

### 5. Commit

```
git add app/app.js app/audio-tools.js app/index.html tests/verify-workspace.cjs tests/verify-escaping.cjs
git commit -m "Clean the stored workspace on load and put audio clips in backups"
```

**Verify:** `git status --short` prints nothing. `git log --oneline -1` shows the commit on `advisor/029-clean-stored-workspace`.

## Done criteria

- [ ] `git diff --numstat main` lists exactly the five files in step 3's verify.
- [ ] `node tests/verify-workspace.cjs` failed with the expected message after step 2 and passes after step 3.
- [ ] `npm test` ends with `All test files and syntax checks passed.`
- [ ] Every browser snippet in step 4 gave its expected value, or the report says which were not run and why.
- [ ] The stored workspace and the `-rejected` key were put back as they were before step 4.
- [ ] No model was connected and no agent was run.
- [ ] One commit on `advisor/029-clean-stored-workspace`. Not pushed, not merged.

## Out of scope

- A screen for getting the kept original back. It sits under `folio-prototype-v1-rejected` and can be copied out from the browser's storage panel. Only the latest one is kept.
- Clips in IndexedDB that no object uses any more. Nothing deletes clips today, and this plan does not start.
- Agents, model settings and Ask results in a backup.
- Cleaning what the Agents view stores (`app/agents.js` keeps its own data).
- The two open interface findings: `.dialog-actions` not wrapping at narrow widths, and the Help button staying reachable by assistive tech while the Agents view covers it.

## If something is off

- **`Cannot access 'typeHints' before initialization` in the console:** step 3a was skipped or the line was pasted below the `let state` line. It must sit above it.
- **`verify-workspace.cjs` cannot find `typeHints`, `seed` or `loadWorkspace`:** a moved or new line was wrapped. Each must be on one line, and `const typeHints={` and `const seed = {` must keep their exact spacing.
- **Everyone's workspace opens with a "damaged entries" toast:** something the app itself writes is being refused by `readWorkspace`. Stop. Do not loosen the reader to make the toast go away. Find which field is refused (compare `folio-prototype-v1-rejected` with `folio-prototype-v1`) and report it.
- **The backup does not download in some browser:** the download now starts after the clips are read, and a browser may block a download that starts too long after the click. If that shows up with real clips, report it. Do not go back to a backup without audio.
- **The backup file is very large:** base64 adds about a third to each clip. That is expected.
- If a step's verify does not match and the cause is not on this list, stop and report what was seen. Do not patch around it.

## Maintenance notes

- A new field on objects, branches or history must be added to `readWorkspace`, or it will vanish on the next reload, not only on restore. The first assertion in `tests/verify-workspace.cjs` (the starting workspace comes back unchanged) catches this only if the seed uses the field.
- A new view tab in `app/index.html` must be added to the list in `loadWorkspace`, or a reload will go back to the map.
- Keep the escaping from plan 028. Cleaning on load is the first guard and escaping is the second.
- `window.audioClips` is the only way other files reach the clip store. If clips ever get deleted, a backup made earlier still holds them.
