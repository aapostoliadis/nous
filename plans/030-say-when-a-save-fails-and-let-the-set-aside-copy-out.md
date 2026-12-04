# 030. Say when a save fails and let the set-aside copy out

| | |
|---|---|
| Priority | P2 |
| Effort | M |
| Risk | MED |
| Category | bug, feature, tests |
| Depends on | none (builds on 029, merged) |
| Written against | `12cab79` on 2026-12-04 |

## Why

1. **A failed save looks almost like a working one.** `save()` catches every storage error and only swaps the small label in the top bar to "Session only · storage unavailable". There is no toast, a full store and a blocked store get the same words, and nothing says that Back up workspace still works. A person can keep working for an hour and lose it on reload.
2. **The set-aside original has no way out.** Since plan 029, a stored workspace that had to be changed or refused is copied to `folio-prototype-v1-rejected`, and the toast says "The original is kept in this browser." Nothing in the app can show, download or remove that copy. It also takes up storage, which makes gap 1 more likely.
3. **The toast can promise a copy that is not there.** If storing the original fails (storage is full, which is likely when the workspace is large), the error is swallowed and the toast still says the original is kept.
4. **The count reads wrong for one.** "1 damaged entries were left out".

All four are the same story: what the app says about stored data must match what is true, and the person must have a way to act on it.

## What is there now

| Place | What it does |
|---|---|
| `app/app.js:29` | Loads the stored workspace. On a changed or refused workspace it writes the original to `key+'-rejected'` inside `try{...}catch{}` and sets `loadNote` to a sentence ending "The original is kept in this browser." whether or not the write worked. |
| `app/app.js:43` | `save()`. On any error: `$('#save-status').textContent='Session only · storage unavailable'`. Nothing else. |
| `app/app.js:153` | `help()`. Shows the Back up workspace and Restore from backup buttons in `.workspace-backup`. No mention of the set-aside copy. |
| `app/app.js:160` | `render();if(loadNote)toast(loadNote);` Unchanged by this plan. |
| `app/ux-refinements.css:223` | `.workspace-backup{display:flex;flex-wrap:wrap;gap:12px;margin-top:16px}` |
| `app/index.html:3`, `:10` | Cache versions `ux-refinements.css?v=backup-1` and `app.js?v=load-1`. |
| `tests/verify-workspace.cjs:100` | The last line, the PASS message. |

The two lines this plan replaces, as they are now:

```js
let state,loadNote='';try{const text=localStorage.getItem(key),loaded=loadWorkspace(text);state=loaded.workspace;if(loaded.rejected){try{localStorage.setItem(key+'-rejected',loaded.rejected)}catch{}loadNote=loaded.skipped?`${loaded.skipped} damaged entries were left out of the saved workspace. The original is kept in this browser.`:'The saved workspace could not be read, so Nous opened the starting workspace. The original is kept in this browser.'}}catch{state=structuredClone(seed)}
```

```js
function save(){try{localStorage.setItem(key,JSON.stringify(state));$('#save-status').innerHTML='<i class="dot"></i> Saved on this device';}catch{$('#save-status').textContent='Session only · storage unavailable';}}
```

Checked while writing this plan: `download(name,text,type)` and `toast(text)` already exist in `app/app.js` and are used as they are. `backupWorkspace()` builds the file from `state` in memory, so it works when storage is full or blocked. `#set-aside`, `setAsideText`, `saveFailure`, `saveWarned`, `loadMessage` and `unkept` do not appear anywhere in `app/` or `tests/` today. The whole change, the tests and the browser snippets in step 4 were built and run in a scratch copy of the repo first; what that run did not cover is listed under Maintenance notes.

## What changes for the person using it

- When a save fails, a toast says why (storage full, or storage blocked) and points at Help, Back up workspace. The top bar says "Not saved · storage full" or "Session only · storage unavailable".
- The toast appears once. It appears again only if a save works and then a later one fails. The top bar label stays for as long as saves fail.
- When Nous had to set the stored workspace aside, Help shows a "Set aside" row with its size and two buttons: Download the original, Discard the original. Discard asks first.
- The opening toast ends "Open Help to download it." If the original could not be stored, the toast says so and says it is held only until the tab closes. Help still offers it for download from memory.
- "1 damaged entry was left out", "3 damaged entries were left out".

## Steps

### 1. Start clean

```
git status --short
git switch -c advisor/030-save-failure-and-set-aside
```

**Verify:** `git status --short` prints nothing before the switch. `npm test` ends with `All test files and syntax checks passed.`

### 2. Add the tests first

In `tests/verify-workspace.cjs`, replace this one line (the last line of the file):

```js
console.log('PASS workspace: backups and the stored workspace are cleaned, damaged ones are set aside, and clips travel with a backup');
```

with:

```js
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

console.log('PASS workspace: backups and the stored workspace are cleaned, damaged ones are set aside and can be downloaded or discarded, a failed save says so, and clips travel with a backup');
```

**Verify:** `node tests/verify-workspace.cjs` fails with `app.js must define saveFailure on one line`. Every assertion above the new block still passes (the failure is the first new assertion).

### 3. Make the changes

Every function stays on one line: the tests find them that way.

**3a. The load line.** In `app/app.js`, replace the one line that starts `let state,loadNote='';try{` with these three lines:

```js
// What the opening toast says when stored text was changed or refused. "kept" is false when the original could not be written to storage, so the toast never promises a copy that is not there.
function loadMessage(skipped,kept){return(skipped?`${skipped} damaged ${skipped===1?'entry was':'entries were'} left out of the saved workspace.`:'The saved workspace could not be read, so Nous opened the starting workspace.')+(kept?' The original is kept in this browser. Open Help to download it.':' The original could not be stored. It is held only until this tab closes. Open Help to download it now.')}
let state,loadNote='',unkept=null;try{const text=localStorage.getItem(key),loaded=loadWorkspace(text);state=loaded.workspace;if(loaded.rejected){let kept=true;try{localStorage.setItem(key+'-rejected',loaded.rejected)}catch{kept=false;unkept=loaded.rejected}loadNote=loadMessage(loaded.skipped,kept)}}catch{state=structuredClone(seed)}
```

**3b. Saving.** Replace the one line that starts `function save(){` with these four lines:

```js
// A save that fails says so once, in the top bar and in a toast, and says it again only after a save has worked in between. A backup is built from memory, so it still works when storage is full or blocked.
function saveFailure(e){return e?.name==='QuotaExceededError'?{label:'Not saved · storage full',note:'Browser storage is full, so recent changes are not saved. Open Help and choose Back up workspace to keep them in a file.'}:{label:'Session only · storage unavailable',note:'This browser is blocking storage, so changes last for this session only. Open Help and choose Back up workspace to keep them in a file.'}}
let saveWarned=false;
function save(){try{localStorage.setItem(key,JSON.stringify(state));saveWarned=false;$('#save-status').innerHTML='<i class="dot"></i> Saved on this device';}catch(e){const f=saveFailure(e);$('#save-status').textContent=f.label;if(!saveWarned){saveWarned=true;toast(f.note)}}}
```

**3c. The set-aside functions.** Directly above the line that starts `function help(){`, add these four lines:

```js
// The set-aside original: the stored text that loadWorkspace changed or refused. It is read from storage, or from memory when storage refused it. Help offers it as a file and can discard it.
function setAsideText(){try{return localStorage.getItem(key+'-rejected')??unkept}catch{return unkept}}
function setAsideFile(text){let json=true;try{JSON.parse(text)}catch{json=false}const n=text.length;return{name:'Nous-set-aside-workspace.'+(json?'json':'txt'),type:json?'application/json':'text/plain',size:n<1024?`${n} characters`:`about ${Math.round(n/1024)} KB`}}
function discardSetAside(){if(!confirm('Discard the original saved workspace? This cannot be undone.'))return;try{localStorage.removeItem(key+'-rejected')}catch{}unkept=null;$('#set-aside').remove();$('#set-aside-actions').remove();$('#workspace-backup').focus();toast('The original was discarded.')}
```

**3d. Help.** On the line that starts `function help(){`, make three replacements. Each "find" text is on that line exactly once.

Find, at the start of the line:

```js
function help(){modal(`<h2>Work has a shape.</h2>
```

Replace with:

```js
function help(){const aside=setAsideText(),f=aside?setAsideFile(aside):null;modal(`<h2>Work has a shape.</h2>
```

Find:

```js
hidden aria-label="Workspace file to restore"></div><div class="dialog-actions">
```

Replace with:

```js
hidden aria-label="Workspace file to restore"></div>${f?`<div class="help-row" id="set-aside"><strong>Set aside</strong><span>Nous could not read all of the saved workspace, so it kept the original (${f.size}). Download it to keep it, or discard it to free space in this browser.</span></div><div class="workspace-backup" id="set-aside-actions"><button type="button" class="subtle-button" id="set-aside-download">Download the original</button><button type="button" class="subtle-button" id="set-aside-discard">Discard the original</button></div>`:''}<div class="dialog-actions">
```

Find, at the very end of the line:

```js
if(file)restoreWorkspace(file)}}
```

Replace with:

```js
if(file)restoreWorkspace(file)};if(f){$('#set-aside-download').onclick=()=>download(f.name,aside,f.type);$('#set-aside-discard').onclick=discardSetAside}}
```

**3e. Spacing.** In `app/ux-refinements.css`, directly below the line that starts `.workspace-backup{`, add:

```css
#set-aside{margin-top:16px}
```

**3f. Cache versions.** In `app/index.html`, change `ux-refinements.css?v=backup-1` to `ux-refinements.css?v=aside-1` and `app.js?v=load-1` to `app.js?v=aside-1`. Each appears once.

**Why each choice**

- **Toast once, label always.** `save()` runs on nearly every edit. A toast per failed save would bury the app. `saveWarned` is cleared by a save that works, so a new failure after a recovery is reported.
- **Two messages, split on `QuotaExceededError`.** A full store has a fix (free space, discard the set-aside copy). A blocked store does not. Anything that is not a quota error gets the "blocked" wording, including a missing error object, so the app never claims storage is full without evidence.
- **Point at the backup.** It is the one thing that still works in both cases, because it is built from memory.
- **`unkept` in memory.** When the original cannot be stored it would otherwise be gone the moment the load line finishes. Holding the text lets Help offer it once, and lets the toast be honest about it.
- **Download the exact text.** The file is the stored string unchanged, named `.json` if it parses and `.txt` if it does not, so nothing is lost by a second round of cleaning.
- **Native `confirm()` for discard.** The app already uses it for other destructive actions. Replacing it app-wide is a separate change.
- **Discard edits the open dialog** (removes the row and the buttons, moves focus to Back up workspace) instead of reopening Help, so focus does not jump and nothing is announced twice.
- **`.subtle-button` and `.workspace-backup`.** The existing classes for the backup buttons. Only one new rule is needed, for the space above the row.

**Verify:** `node tests/verify-workspace.cjs` prints the new PASS line. `npm test` ends with `All test files and syntax checks passed.` `git diff --numstat main` lists exactly:

```
12	3	app/app.js
2	2	app/index.html
1	0	app/ux-refinements.css
30	1	tests/verify-workspace.cjs
```

### 4. Check it in a browser

Start the app (`npm start`, http://localhost:4179). Do not connect a model and do not run an agent. On Windows, if the port is taken, stop the node process on 4179 first. Run each snippet in the page console (or with the headless browser's `js` command), in order.

Keep what is stored now:

```js
sessionStorage.setItem('plan030',localStorage.getItem('folio-prototype-v1')??'');sessionStorage.setItem('plan030r',localStorage.getItem('folio-prototype-v1-rejected')??'');
```

Store a workspace with one damaged entry and reload:

```js
(()=>{const w=JSON.parse(JSON.stringify(state));w.objects.push({id:'bad'});localStorage.setItem('folio-prototype-v1',JSON.stringify(w));location.reload()})()
```

After the reload, the toast and the Help row:

```js
(()=>{help();const d=document;return[loadNote,d.querySelector('#set-aside strong').textContent,/kept the original \((about \d+ KB|\d+ characters)\)/.test(d.querySelector('#set-aside').textContent),[...d.querySelectorAll('#set-aside-actions button')].map(b=>b.textContent)]})()
```

Expected: `['1 damaged entry was left out of the saved workspace. The original is kept in this browser. Open Help to download it.', 'Set aside', true, ['Download the original', 'Discard the original']]`

Download hands over the stored text unchanged (the file download is swapped out so nothing is written):

```js
(()=>{const real=download;let got;download=(...a)=>{got=a};document.querySelector('#set-aside-download').click();download=real;return[got[0],got[2],got[1]===localStorage.getItem('folio-prototype-v1-rejected')]})()
```

Expected: `['Nous-set-aside-workspace.json', 'application/json', true]`

Discard asks, keeps everything on Cancel, and clears on OK (the confirm dialog is swapped out):

```js
(()=>{const real=confirm;let asked;confirm=m=>{asked=m;return false};document.querySelector('#set-aside-discard').click();const stillThere=!!document.querySelector('#set-aside')&&localStorage.getItem('folio-prototype-v1-rejected')!==null;confirm=()=>true;document.querySelector('#set-aside-discard').click();confirm=real;return[asked,stillThere,!!document.querySelector('#set-aside'),!!document.querySelector('#set-aside-actions'),localStorage.getItem('folio-prototype-v1-rejected'),document.activeElement.id,document.querySelector('#toast').textContent]})()
```

Expected: `['Discard the original saved workspace? This cannot be undone.', true, false, false, null, 'workspace-backup', 'The original was discarded.']`

A failed save: full, then full again (no second toast), then working, then blocked:

```js
(()=>{const real=Storage.prototype.setItem,t=document.querySelector('#toast'),label=()=>document.querySelector('#save-status').textContent.trim(),out=[];Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError')};save();out.push(label(),t.textContent);t.textContent='';save();out.push(t.textContent);Storage.prototype.setItem=real;save();out.push(label());Storage.prototype.setItem=()=>{throw new DOMException('blocked','SecurityError')};save();out.push(label(),t.textContent);Storage.prototype.setItem=real;save();return out})()
```

Expected: `['Not saved · storage full', 'Browser storage is full, so recent changes are not saved. Open Help and choose Back up workspace to keep them in a file.', '', 'Saved on this device', 'Session only · storage unavailable', 'This browser is blocking storage, so changes last for this session only. Open Help and choose Back up workspace to keep them in a file.']`

An original held only in memory is offered and can be discarded:

```js
(()=>{unkept='{"a":1}';help();const row=document.querySelector('#set-aside').textContent.includes('(7 characters)');const real=confirm;confirm=()=>true;document.querySelector('#set-aside-discard').click();confirm=real;return[row,unkept,!!document.querySelector('#set-aside')]})()
```

Expected: `[true, null, false]`

Put everything back:

```js
(()=>{const back=(k,s)=>{const v=sessionStorage.getItem(s);v?localStorage.setItem(k,v):localStorage.removeItem(k);sessionStorage.removeItem(s)};back('folio-prototype-v1','plan030');back('folio-prototype-v1-rejected','plan030r');location.reload()})()
```

Then, with the mouse: run the first two snippets again, open Help, and look at the Set aside row in both themes. It has clear space above it and the two buttons sit on one row (they wrap on a narrow window). Choose Download the original: a file named `Nous-set-aside-workspace.json` is saved. Choose Discard the original, then Cancel: nothing changes. Choose it again, then OK: the row and buttons go, focus is on Back up workspace. Run the "Put everything back" snippet again.

**Verify:** each expected value matches, the console shows no errors, and the workspace after the last reload is the one that was there at the start. Stop the server when done.

### 5. Commit

```
git add app/app.js app/index.html app/ux-refinements.css tests/verify-workspace.cjs
git commit -m "Say when a save fails and let the set-aside workspace be downloaded or discarded"
```

**Verify:** `git status --short` prints nothing. `git log --oneline -1` shows the commit on `advisor/030-save-failure-and-set-aside`.

## Done criteria

- [ ] `git diff --numstat main` lists exactly the four files in step 3, with those counts.
- [ ] `node tests/verify-workspace.cjs` failed with `app.js must define saveFailure on one line` after step 2 and passes after step 3.
- [ ] `npm test` ends with `All test files and syntax checks passed.`
- [ ] Every browser snippet in step 4 gave its expected value, or the report says which were not run and why.
- [ ] The mouse check in step 4 was done, or the report says it was not.
- [ ] The stored workspace and the `-rejected` key were put back as they were.
- [ ] No model was connected and no agent was run.
- [ ] One commit on `advisor/030-save-failure-and-set-aside`. Not pushed, not merged.

## Out of scope

- Deleting an object, cleaning up orphaned audio clips, and tests for `ask.js` and `audio-tools.js`. Separate proposals.
- Replacing native `confirm()` with an in-app dialog, here or anywhere else.
- Keeping more than the latest set-aside copy. A new one still overwrites the old one.
- Restoring straight from the set-aside copy. The person can download it and use Restore from backup, which cleans it the same way.
- Showing how much storage is used, or warning before it fills.
- Retrying a failed save on a timer.
- Audio clip storage (IndexedDB) failures.

## If something is off

- **The step 2 test fails with a different message.** An assertion above the new block is failing. That is not from this plan. Stop and report it.
- **A "find" text in 3d is on the help line zero times or more than once.** The help line has changed since `12cab79`. Stop and report the line as it is now.
- **`node tests/verify-workspace.cjs` says a function must be on one line after step 3.** A pasted line was wrapped by the editor. Each function in this plan is a single line.
- **The first browser snippet after reload throws on `#set-aside`.** Check that `localStorage.getItem('folio-prototype-v1-rejected')` is not null. If it is null, the damaged workspace was not loaded: set storage and reload in the same snippet, as written, not in two separate commands.
- **The page still runs the old code.** The cache versions in 3f were not changed, or the browser needs a hard reload.
- **The failed-save snippet returns `''` for the first toast.** `saveWarned` was already true from an earlier failed save in this page. Reload and run it again.
- **The numstat counts differ by one in `tests/verify-workspace.cjs`.** Check for the single blank line between the new block and the PASS line, and that the file still ends the way it did.
- If a step's verify does not match and the cause is not on this list, stop and report what was seen. Do not patch around it.

## Maintenance notes

- `saveFailure`, `loadMessage` and `setAsideFile` are pure and are loaded by name in `tests/verify-workspace.cjs`. Keep each on one line. `save`, `setAsideText`, `discardSetAside` and the help markup are checked by text, so a reworded button or a reordered statement needs the matching assertion updated.
- The wording of both failure notes names "Back up workspace". If that button is renamed, change the notes and the test together.
- `unkept` only lives until the tab closes. That is on purpose and the toast says so.
- Run in a scratch copy before this plan was written: the tests (failing before, passing after), and every step 4 snippet in the headless browser, with storage identical before and after and no console errors.
- Not covered by that run, and worth one look in a normal browser: whether the toast is visible while the Help dialog is open; the Set aside row in both themes; a real file download and the real confirm dialog (both were swapped out); storage that is really full or really blocked (the errors were thrown by hand); and the load path where storing the original fails on its own (only `unkept` was set by hand).
