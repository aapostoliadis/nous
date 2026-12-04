# 031. Let people delete an object and sweep unused clips

| | |
|---|---|
| Priority | P2 |
| Effort | M |
| Risk | MED |
| Category | feature, tests |
| Depends on | none (builds on 030, merged) |
| Written against | `c5d25fd` on 2026-12-04 |

## Why

1. **An object can be added, edited and branched, but never removed.** A mistaken capture, a duplicate or a test entry stays on the map for good. The only way out today is to restore an older backup, which throws away everything done since.
2. **Audio clips are never removed.** A voice capture stores its clip in IndexedDB under the id the object carries. Nothing ever deletes a clip: not restoring a backup that replaces the workspace, and not (once gap 1 is closed) deleting the object. The clips are the largest thing Nous keeps in the browser, and a person cannot see or clear them from inside the app.
3. **The two belong together.** Delete without a sweep makes gap 2 worse on every use. A sweep without delete has almost nothing to do.

## What is there now

| Place | What it does |
|---|---|
| `app/app.js:103` | `renderInspector`. The controls row ends with ⑂ Branch and, for an assumption or a claim, Challenge. No way to remove the object. |
| `app/app.js:109` | `bindSurface`. Wires `[data-edit]`, `[data-branch]` and the other inspector buttons. |
| `app/app.js:157` | `restoreWorkspace(file)`. Replaces the workspace from a backup and calls `restoreClips(read.audio)`. Clips of the workspace it replaced stay in IndexedDB. |
| `app/app.js:169` | `render();if(loadNote)toast(loadNote);` The last thing done on load. |
| `app/audio-tools.js:9` | `window.audioClips={read:clipRead,store:clipStore};` The clip store can read and write. It cannot list or remove. |
| `app/ux-refinements.css:224` | `#set-aside{margin-top:16px}` The new rule goes below it. |
| `app/index.html:3`, `:10`, `:11` | Cache versions `ux-refinements.css?v=aside-1`, `app.js?v=aside-1`, `audio-tools.js?v=clips-1`. |
| `tests/verify-workspace.cjs:99` | The assertion that `audio-tools.js` shares its clip store, by exact text. |
| `tests/verify-workspace.cjs:129` | The last line, the PASS message. |

Checked while writing this plan: an object belongs to one branch (`branch` on the object) and the same `id` can exist in several branches, so "delete" has to say which copy. History entries carry an `id` and sometimes a `branch`; an entry without a branch is shared by every copy. Links are ids in `links` on other objects. The reader that loads a stored workspace or a backup refuses one with no objects, so a workspace that deleted its last object could be saved and then not opened. The app already uses the native `confirm()` for the one other action that cannot be undone (`discardSetAside`). `--danger-text` exists in both themes.

## What changes for the person using it

- The inspector has a Delete object button at the end of its controls row, in the danger colour.
- Choosing it asks first: "Delete “(title)” from this branch? Links to it and its history here go too. This cannot be undone." When the object carries the only use of an audio clip, the question also says "Its audio clip is removed from this browser."
- On OK the object goes from the current branch only. Links to it from other objects in that branch are removed, and so is its history there. A copy in another branch, with its links and history, is untouched. The inspector closes, focus moves to the first object still shown (or to the add button when none is), and a toast says "Deleted “(title)”".
- The last object in the workspace cannot be deleted. A toast says "A workspace needs at least one object, so this one stays. Edit it instead."
- Audio clips nothing uses are removed from the browser: after a delete, after restoring a backup, and each time Nous opens.

## Steps

### 1. Start clean

```
git status --short
git switch -c advisor/031-delete-object-and-sweep-clips
```

**Verify:** `git status --short` prints nothing before the switch. `npm test` ends with `All test files and syntax checks passed.`

### 2. Add the tests first

Two edits in `tests/verify-workspace.cjs`.

First, the existing assertion about the clip store (near line 99). Find this text, which appears once:

```js
.includes('window.audioClips={read:clipRead,store:clipStore};'),'audio-tools.js must share its clip store');
```

and replace it with:

```js
.includes('window.audioClips={read:clipRead,store:clipStore,remove:clipRemove,keys:clipKeys};'),'audio-tools.js must share its clip store, with remove and keys for the sweep');
```

Second, replace this one line (the last line of the file):

```js
console.log('PASS workspace: backups and the stored workspace are cleaned, damaged ones are set aside and can be downloaded or discarded, a failed save says so, and clips travel with a backup');
```

with this block, a blank line, and the new last line:

```js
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

console.log('PASS workspace: backups and the stored workspace are cleaned, damaged ones are set aside and can be downloaded or discarded, a failed save says so, an object can be deleted from a branch, unused clips are swept, and clips travel with a backup');
```

**Verify:** `node tests/verify-workspace.cjs` fails with `audio-tools.js must share its clip store, with remove and keys for the sweep`. That is the rewritten assertion, which sits above the new block, so this is the first failure and every assertion above it still passes.

### 3. Make the changes

Every function stays on one line: the tests find them that way.

**3a. The button.** In `app/app.js`, on the `renderInspector` line, find this text (it appears once in the file):

```js
<button data-branch="${esc(o.id)}">⑂ Branch</button>${o.type==='assumption'||o.type==='claim'?`<button data-challenge="${esc(o.id)}">Challenge</button>`:''}</div>
```

and replace it with:

```js
<button data-branch="${esc(o.id)}">⑂ Branch</button>${o.type==='assumption'||o.type==='claim'?`<button data-challenge="${esc(o.id)}">Challenge</button>`:''}<button class="danger" data-delete="${esc(o.id)}">Delete object</button></div>
```

**3b. Wire it up.** In `bindSurface`, directly below this line:

```js
  document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>editObject(b.dataset.edit));
```

add this line:

```js
  document.querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>deleteObject(b.dataset.delete));
```

**3c. Delete and sweep.** On the line that starts `function restoreWorkspace(file){`, find this text (once):

```js
restoreClips(read.audio);$('#dialog').close();
```

and replace it with:

```js
restoreClips(read.audio);sweepClips();$('#dialog').close();
```

Then, directly below that same line, add these six lines:

```js
// Deleting an object removes it from the current branch only, with the links to it and its history there. A copy in another branch stays, and the workspace always keeps one object because an empty one cannot be read back.
function withoutObject(w,id,branch){const objects=w.objects.filter(o=>!(o.id===id&&o.branch===branch)).map(o=>o.branch===branch&&o.links.includes(id)?{...o,links:o.links.filter(l=>l!==id)}:o),elsewhere=objects.some(o=>o.id===id);return{...w,objects,history:w.history.filter(h=>h.id!==id||(h.branch?h.branch!==branch:elsewhere))}}
function deleteObject(id){const o=obj(id);if(!o)return;if(state.objects.length<2){toast('A workspace needs at least one object, so this one stays. Edit it instead.');return}const clip=o.audioId&&!state.objects.some(x=>x!==o&&x.audioId===o.audioId);if(!confirm(`Delete “${o.title}” from this branch? Links to it and its history here go too.${clip?' Its audio clip is removed from this browser.':''} This cannot be undone.`))return;state=withoutObject(state,id,state.branch);state.selected=null;render();([...document.querySelectorAll('#surface [data-object]')].find(b=>b.checkVisibility?.())||$('#add-object')).focus({preventScroll:true});toast(`Deleted “${o.title}”`);sweepClips()}
// Audio clips live in IndexedDB under the id an object carries. A clip is removed only when no object in memory uses it and its id appears in neither the stored workspace nor the set-aside original, so another tab's newer save and a failed save both keep their clips. If storage cannot be read, nothing is removed.
function unusedClips(keys,objects,texts){const used=new Set(objects.map(o=>o.audioId));return keys.filter(k=>typeof k==='string'&&!used.has(k)&&!texts.some(t=>t&&t.includes(k)))}
async function sweepClips(){const clips=window.audioClips;if(!clips?.keys)return;try{const keys=await clips.keys();if(!keys.length)return;const texts=[localStorage.getItem(key),setAsideText()];await Promise.all(unusedClips(keys,state.objects,texts).map(k=>clips.remove(k)))}catch{}}
```

**3d. Sweep on load.** Find this text (once in the file):

```js
render();if(loadNote)toast(loadNote);
```

and replace it with:

```js
render();if(loadNote)toast(loadNote);addEventListener('load',sweepClips);
```

**3e. Let the clip store list and remove.** In `app/audio-tools.js`, replace this one line:

```js
  window.audioClips={read:clipRead,store:clipStore};
```

with these three lines:

```js
  async function clipRemove(id){const d=await db();return new Promise((resolve,reject)=>{const t=d.transaction('clips','readwrite');t.objectStore('clips').delete(id);t.oncomplete=resolve;t.onerror=reject;});}
  async function clipKeys(){const d=await db();return new Promise((resolve,reject)=>{const r=d.transaction('clips').objectStore('clips').getAllKeys();r.onsuccess=()=>resolve(r.result);r.onerror=reject;});}
  window.audioClips={read:clipRead,store:clipStore,remove:clipRemove,keys:clipKeys};
```

**3f. The danger colour.** In `app/ux-refinements.css`, directly below the line `#set-aside{margin-top:16px}`, add:

```css
#inspector .inspector-controls button.danger,#inspector .inspector-controls button.danger:hover{color:var(--danger-text)}
```

**3g. Cache versions.** In `app/index.html`, change `ux-refinements.css?v=aside-1` to `ux-refinements.css?v=delete-1`, `app.js?v=aside-1` to `app.js?v=delete-1`, and `audio-tools.js?v=clips-1` to `audio-tools.js?v=clips-2`. Each appears once.

**Why each choice**

- **One branch only.** Branches exist so two versions of the thinking can differ. Deleting an object everywhere from inside one branch would change a branch the person is not looking at. The question says "from this branch" so the scope is in the words.
- **Links and history in that branch go with it.** A link to an object that is not there renders as a broken reference. History without a branch is shared, so it stays while any copy is left and goes with the last one.
- **`withoutObject` is pure.** It takes a workspace and returns a new one, so the test can run it without a page and can check that the input is not changed.
- **Keep one object.** The reader refuses a workspace with no objects. Without the guard a person could delete their way into a saved workspace that will not open. A branch may become empty; the workspace may not.
- **Native `confirm()`, no undo.** It matches `discardSetAside`, the one other action here that cannot be undone. An undo would have to hold the object, its links, its history and its clip, and stop the sweep while it is offered. That is a larger change and is listed under Out of scope.
- **Focus after the delete.** The button that had focus is gone with the inspector. Focus goes to the first object that is visible, and to the add button when the branch is empty, so a keyboard user is not dropped at the top of the page.
- **The sweep removes a clip only when nothing names it.** Not an object in memory, not the stored workspace, not the set-aside original. The stored text is searched for the id as plain text, which can only keep a clip too long, never remove one in use. Another tab's newer save and a save that failed both keep their clips this way. If storage cannot be read, the sweep removes nothing.
- **Three times to sweep.** After a delete (the clip was just freed), after a restore (the replaced workspace's clips), and on load (anything left by a closed tab or an earlier version). The load sweep waits for the `load` event so `audio-tools.js` has run.
- **One CSS rule.** The button uses the inspector's existing button style. Only the colour is new, and it holds on hover so the meaning does not disappear under the pointer.

**Verify:** `node tests/verify-workspace.cjs` prints the new PASS line. `npm test` ends with `All test files and syntax checks passed.` `git diff --numstat main` lists exactly:

```
10	3	app/app.js
3	1	app/audio-tools.js
3	3	app/index.html
1	0	app/ux-refinements.css
28	2	tests/verify-workspace.cjs
```

### 4. Check it in a browser

Start the app (`npm start`, http://localhost:4179). Do not connect a model and do not run an agent. On Windows, if the port is taken, stop the node process on 4179 first. Run each snippet in the page console (or with the headless browser's `js` command), in order, in the same tab. With the headless browser, do not change directory between calls: that starts a new browser and loses the page.

What the snippets do to stay safe:

- The stored workspace, the set-aside original and the mode are copied to `sessionStorage` first and put back by the fourth snippet.
- They work on the seed workspace in memory, with two copies added in the `digital` branch, not on the person's own objects.
- Every test clip has an id that starts `plan031-`. Until the reload, `audioClips.remove` is swapped for one that only removes those, and counts any other clip the sweep would have removed in `plan031spared`.
- The native confirm dialog is swapped out.

Each snippet returns JSON. The values to expect are listed below it.

Delete one object, first cancelling:

```js
(()=>{const keep=(k,s)=>{if(sessionStorage.getItem(s)===null)sessionStorage.setItem(s,localStorage.getItem(k)??'')};keep('folio-prototype-v1','plan031');keep('folio-prototype-v1-rejected','plan031r');keep('nous-mode','plan031m');
if(document.body.classList.contains('mode-agents'))document.querySelector('[data-act="workspace"]').click();
const real=audioClips.remove;window.plan031spared=[];audioClips.remove=k=>k.startsWith('plan031-')?real(k):(plan031spared.push(k),Promise.resolve());
state=structuredClone(seed);state.objects.push({...structuredClone(obj('C01')),branch:'digital'},{...structuredClone(obj('E01')),branch:'digital',links:['C01']});render();
const out={agentsMode:document.body.classList.contains('mode-agents')},asked=[];window.confirm=m=>{asked.push(m);return false};
select('C01');const btn=document.querySelector('[data-delete="C01"]');out.button=btn.textContent;out.color=getComputedStyle(btn).color;
btn.click();out.cancelKeeps=state.objects.filter(o=>o.id==='C01'&&o.branch==='main').length;out.question=asked[0];
window.confirm=()=>true;
document.querySelector('[data-delete="C01"]').click();
out.goneFromMain=!state.objects.some(o=>o.id==='C01'&&o.branch==='main');out.copyInOtherBranchKept=state.objects.some(o=>o.id==='C01'&&o.branch==='digital');out.linkInOtherBranchKept=state.objects.find(o=>o.id==='E01'&&o.branch==='digital').links.includes('C01');
out.linksLeft=state.objects.filter(o=>o.branch==='main'&&o.links.includes('C01')).length;
out.selected=state.selected;out.inspectorOpen=!!document.querySelector('[data-delete]');out.focus=document.activeElement.dataset.object||document.activeElement.id||document.activeElement.tagName;out.toast=document.querySelector('#toast').textContent;
out.stored=!JSON.parse(localStorage.getItem('folio-prototype-v1')).objects.some(o=>o.id==='C01'&&o.branch==='main');
return JSON.stringify(out,null,1)})()
```

Expected:

```
agentsMode: false
button: "Delete object"
color: "rgb(173, 35, 27)" in the light theme, "rgb(240, 154, 146)" in the dark theme
cancelKeeps: 1
question: "Delete “Start with a weekly learning circle.” from this branch? Links to it and its history here go too. This cannot be undone."
goneFromMain: true
copyInOtherBranchKept: true
linkInOtherBranchKept: true
linksLeft: 0
selected: null
inspectorOpen: false
focus: "E01"
toast: "Deleted “Start with a weekly learning circle.”"
stored: true
```

The sweep keeps a clip named in memory, in the stored workspace or in the set-aside original, and removes the fourth. Deleting the object then frees its clip:

```js
(async()=>{const out={},K='folio-prototype-v1',blob=()=>new Blob(['x'],{type:'audio/webm'}),wait=ms=>new Promise(r=>setTimeout(r,ms)),mine=async()=>(await audioClips.keys()).filter(k=>String(k).startsWith('plan031-')).join(',')||'(none)';
for(const k of ['plan031-mem','plan031-stored','plan031-aside','plan031-orphan'])await audioClips.store(k,blob());
obj('E01').audioId='plan031-mem';
const w=JSON.parse(localStorage.getItem(K));w.objects[0].audioId='plan031-stored';localStorage.setItem(K,JSON.stringify(w));
localStorage.setItem(K+'-rejected','{"broken":"plan031-aside"');
await sweepClips();out.afterSweep=await mine();
let q;window.confirm=m=>{q=m;return true};select('E01');await wait(150);document.querySelector('[data-delete="E01"]').click();await wait(400);
out.question=q;out.afterDelete=await mine();out.sparedRealClips=plan031spared.length;
return JSON.stringify(out,null,1)})()
```

Expected:

```
afterSweep: "plan031-aside,plan031-mem,plan031-stored"
question: "Delete “People want a reason to gather.” from this branch? Links to it and its history here go too. Its audio clip is removed from this browser. This cannot be undone."
afterDelete: "plan031-aside"
sparedRealClips: 0
```

`plan031-stored` goes in the second step because the delete saves the workspace from memory, and memory never named it. `sparedRealClips` is higher than 0 if this browser holds real clips that nothing uses; that is fine.

Every view still renders after deletes, a branch can be emptied, and the last object stays:

```js
(async()=>{const out={},wait=ms=>new Promise(r=>setTimeout(r,ms)),all=['map','branches','evidence','decisions','document'],errs=[];addEventListener('error',e=>errs.push(e.message));window.confirm=()=>true;
const tryViews=()=>all.map(v=>{try{state.view=v;render();return v+':ok'}catch(e){return v+':'+e.message}}).join(' ');
for(const id of ['D01','O01','A01']){select(id);await wait(100);document.querySelector(`[data-delete="${id}"]`).click();await wait(150)}
out.views=tryViews();state.view='map';render();
for(const o of state.objects.filter(o=>o.branch==='main'))deleteObject(o.id);
out.mainLeft=state.objects.filter(o=>o.branch==='main').length;out.lastToast=document.querySelector('#toast').textContent;out.shownOnMap=[...document.querySelectorAll('#surface [data-object]')].filter(b=>b.checkVisibility?.()).length;out.focusAfter=document.activeElement.dataset.object||document.activeElement.id||document.activeElement.tagName;out.emptyBranchViews=tryViews();out.errors=errs.join('|')||'(none)';
const last=state.objects[0];state={...state,objects:[last],branch:last.branch,view:'map'};render();deleteObject(last.id);out.guard=document.querySelector('#toast').textContent;out.objectsLeft=state.objects.length;
return JSON.stringify(out,null,1)})()
```

Expected:

```
views: "map:ok branches:ok evidence:ok decisions:ok document:ok"
mainLeft: 0
lastToast: "Deleted “Build the online community first.”"
shownOnMap: 0
focusAfter: "add-object"
emptyBranchViews: "map:ok branches:ok evidence:ok decisions:ok document:ok"
errors: "(none)"
guard: "A workspace needs at least one object, so this one stays. Edit it instead."
objectsLeft: 1
```

Put storage and the mode back, leave one unused test clip, and reload:

```js
(async()=>{await audioClips.store('plan031-load',new Blob(['x'],{type:'audio/webm'}));
const back=(k,s)=>{const v=sessionStorage.getItem(s);if(v===null)return;v?localStorage.setItem(k,v):localStorage.removeItem(k);sessionStorage.removeItem(s)};
back('folio-prototype-v1','plan031');back('folio-prototype-v1-rejected','plan031r');back('nous-mode','plan031m');
sessionStorage.setItem('plan031before',(await audioClips.keys()).filter(k=>String(k).startsWith('plan031-')).join(','));location.reload();return 'reloading'})()
```

Expected: `reloading`

After the reload, the sweep on load has removed the test clips:

```js
(async()=>{await new Promise(r=>setTimeout(r,800));const out={beforeReload:sessionStorage.getItem('plan031before'),afterReload:(await audioClips.keys()).filter(k=>String(k).startsWith('plan031-')).join(',')||'(none)',keptCopiesLeft:['plan031','plan031r','plan031m'].filter(k=>sessionStorage.getItem(k)!==null).length};sessionStorage.removeItem('plan031before');return JSON.stringify(out,null,1)})()
```

Expected:

```
beforeReload: "plan031-aside,plan031-load"
afterReload: "(none)"
keptCopiesLeft: 0
```

The reload also removes the swapped `remove`, so this last sweep is the real one: it removes any real clip in this browser that no object, stored workspace or set-aside original names. That is the feature working, not a side effect of the check.

Then, with the mouse, on a workspace you do not mind changing (back it up first from Help): select an object and look at Delete object in both themes. It is in the danger colour, stays that colour on hover, and sits on the controls row without pushing anything off it (the row wraps on a narrow window). Choose it, then Cancel in the real dialog: nothing changes. Choose it again, then OK: the object goes, the inspector closes, the toast names it, and Tab continues from an object on the map. Switch to another branch that had a copy: the copy is still there. Restore the backup to put the object back.

**Verify:** each expected value matches, the console shows no errors, and after the last reload the workspace and the mode are the ones that were there at the start. Stop the server when done.

### 5. Commit

```
git add app/app.js app/audio-tools.js app/index.html app/ux-refinements.css tests/verify-workspace.cjs
git commit -m "Let people delete an object and sweep audio clips nothing uses"
```

**Verify:** `git status --short` prints nothing. `git log --oneline -1` shows the commit on `advisor/031-delete-object-and-sweep-clips`.

## Done criteria

- [ ] `git diff --numstat main` lists exactly the five files in step 3, with those counts.
- [ ] `node tests/verify-workspace.cjs` failed with `audio-tools.js must share its clip store, with remove and keys for the sweep` after step 2 and passes after step 3.
- [ ] `npm test` ends with `All test files and syntax checks passed.`
- [ ] Every browser snippet in step 4 gave its expected values, or the report says which were not run and why.
- [ ] The mouse check in step 4 was done, or the report says it was not.
- [ ] The stored workspace, the `-rejected` key and the mode were put back as they were, and no `plan031-` clip is left.
- [ ] No model was connected and no agent was run.
- [ ] One commit on `advisor/031-delete-object-and-sweep-clips`. Not pushed, not merged.

## Out of scope

- Undo for a delete, here or anywhere else.
- Replacing native `confirm()` with an in-app dialog.
- Deleting an object from every branch at once, deleting several objects at once, and deleting a branch.
- A keyboard shortcut for delete.
- Showing how much space the audio clips take, or a button to clear them by hand.
- Clearing saved Ask results that mention a deleted object.
- Tests for `ask.js`, and a test that runs `audio-tools.js` against a real IndexedDB. Separate proposal.

## If something is off

- **The step 2 test fails with a different message.** Either the first edit in step 2 was not made (the message is then `app.js must define withoutObject on one line` or similar, from the new block), or an assertion above line 99 is failing, which is not from this plan. Stop and report it.
- **A "find" text in step 3 is in the file zero times or more than once.** The line has changed since `c5d25fd`. Stop and report the line as it is now.
- **`node tests/verify-workspace.cjs` says a function must be on one line after step 3.** A pasted line was wrapped by the editor. Each function in this plan is a single line.
- **The first browser snippet throws on `btn.textContent`.** The inspector did not open, so the page is still running the old `app.js`. The cache versions in 3g were not changed, or the browser needs a hard reload.
- **`audioClips.remove` or `audioClips.keys` is not a function.** `audio-tools.js` is the old one: check 3e and the `clips-2` version in 3g.
- **`focus` is not `E01` in the first snippet.** Report what it was. If it is `add-object`, the browser has no `checkVisibility`, which is the written fallback and is not a failure.
- **`afterSweep` in the second snippet lists `plan031-orphan`.** The sweep did not run or could not read storage. Check the console for a blocked IndexedDB or localStorage.
- **`afterReload` in the last snippet still lists clips.** The check ran before the sweep finished. Run the last snippet once more. If the clips are still there, the `load` listener in 3d is missing.
- **The numstat counts differ by one in `tests/verify-workspace.cjs`.** Check for the single blank line between the new block and the PASS line, and the one blank line inside the block.
- If a step's verify does not match and the cause is not on this list, stop and report what was seen. Do not patch around it.

## Maintenance notes

- `withoutObject` and `unusedClips` are pure and are loaded by name in `tests/verify-workspace.cjs`. Keep each on one line. `deleteObject`, `sweepClips`, the button markup, the binding line and the two sweep calls are checked by text, so a reworded question or a reordered statement needs the matching assertion updated.
- Anything new that stores an object id (a new list, a new kind of link) must be cleared in `withoutObject`. Anything new that stores an `audioId` outside `state.objects`, the stored workspace and the set-aside original must be added to what `sweepClips` checks, or its clips will be swept.
- The sweep matches a clip id anywhere in the stored text. That is on purpose: it can keep a clip too long, and cannot remove one that is named.
- Known limits, accepted for now. Two tabs: a clip recorded in one tab and not yet saved can be removed by a sweep in another tab that starts in that short window, and a tab whose saves are failing can lose a clip to another tab's sweep. A clip freed by discarding the set-aside original waits for the next load. The load sweep opens IndexedDB on every page load. A browser without `checkVisibility` puts focus on the add button after a delete. Delete is reachable only in workspace mode, where the inspector is.
- Run in a scratch copy before this plan was written: the tests (failing before, passing after), and every step 4 snippet in the headless browser, with storage and the mode identical before and after, no test clip left, and no console messages. The button's colour was measured against its background at 6.92:1 in the light theme and 7.28:1 and 6.39:1 in the two dark ones, and the button fits at 320px wide without overflow.
- Not covered by that run, and worth one look in a normal browser: the real confirm dialog (it was swapped out); the hover colour by eye; the sweep after restoring a backup (checked by source text only); two real tabs; and saved Ask results that mention an object deleted afterwards.
