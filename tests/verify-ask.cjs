const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const plain=x=>JSON.parse(JSON.stringify(x));
function setup({restore=false}={}){
 class E{constructor(){this.dataset={};this.value='';this.hidden=false;this.open=false;this.textContent='';this.clientWidth=200;this.placeholder='';this.classList={remove(){},contains:()=>false};}setAttribute(){}addEventListener(){}append(){}querySelectorAll(){return [];}getBoundingClientRect(){return {top:0};}scrollIntoView(){this.scrolled=true;}focus(){this.focused=true;}getContext(){return {measureText:t=>({width:t.length*7})};}}
 const els={},el=s=>els[s]||=new E(),toasts=[],created=[],listeners={};let renders=0;
 el('#command').placeholder='Ask a question or describe a change to this workspace…';
 const seed=(id,type,title,body,extra={})=>({id,type,branch:'main',title,body,links:[],note:'',origin:'',state:'Idea',...extra});
 const state={branch:'main',selected:null,view:'map',goal:'Reduce clinic intake time',subtitle:'Pilot planning',constraints:['Budget under 10k'],history:[],branches:[{id:'main',name:'Main',note:'Baseline',state:'Exploring'}],objects:[
  seed('C01','claim','Clinics want faster intake','Pricing pressure matters to clinic managers.'),
  seed('D01','decision','Pilot in two clinics','Run a pilot.',{state:'Candidate'}),
  seed('Q01','question','Who pays for onboarding?','Unknown payer.'),
  seed('E01','evidence','Interview excerpt','Managers mention onboarding cost.',{links:['S01']})]};
 if(restore){state.showAskResult=true;state.askResults={main:{kind:'unmatched',query:'zebra migration patterns'}};}
 const ctx={state,console:{error(){}},crypto:globalThis.crypto,structuredClone,clearTimeout,innerWidth:1200,toastTimer:0,reviewOpen:false,states:['Idea','Candidate','Decided','Superseded','Rejected'],
  document:{querySelector:el,querySelectorAll:()=>[],createElement:()=>new E(),body:new E(),fonts:undefined},
  window:{addEventListener:(k,fn)=>listeners[k]=fn},getComputedStyle:()=>({font:'',paddingLeft:'0',paddingRight:'0'}),requestAnimationFrame:fn=>fn(),
  obj:id=>state.objects.find(o=>o.id===id&&o.branch===state.branch),current:()=>state.objects.filter(o=>o.branch===state.branch),
  esc:s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';'),plural:(n,w)=>n+' '+w+(n===1?'':'s'),
  render(){renders++;},renderContext:()=>'CONTEXT',toast:t=>toasts.push(t),save(){},select(){},setView(){},briefText:()=>'BRIEF',
  createObject(type,title,body){const id='N'+(created.length+1);created.push({type,title,body});state.objects.push(seed(id,type,title,body));state.selected=id;return id;}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../app/ask.js'),'utf8'),ctx);
 return {ctx,state,el,toasts,created,listeners,get renders(){return renders},result:()=>state.askResults?.[state.branch],ask(text,commandsOnly){el('#command').value=text;return ctx.submitAsk(commandsOnly);}};
}
let t=setup();
// Load: the placeholder is shortened to the longest prompt that fits, and tracks resizes.
assert.equal(t.el('#command').placeholder,'Ask or describe a change…');
t.el('#command').clientWidth=100;t.listeners.resize();assert.equal(t.el('#command').placeholder,'Ask or describe…');
t.el('#command').clientWidth=1000;t.listeners.resize();assert.equal(t.el('#command').placeholder,'Ask a question or describe a change to this workspace…');
assert.equal(t.renders,1);
assert.deepEqual(plain(t.ctx.askTokens('Show me the pricing risks, the RISKS!')),['pric','risk']);

// Goal: updated, input cleared, result labelled; an over-long goal is refused and the text kept.
assert.equal(t.ask('Please set the goal to Ship the pilot'),true);assert.equal(t.state.goal,'Ship the pilot');assert.equal(t.el('#command').value,'');
assert.equal(t.result().kind,'changed');assert.equal(t.result().label,'Workspace updated');assert.equal(t.result().query,'Please set the goal to Ship the pilot');assert.equal(t.el('#ask-announcement').textContent,'Shared goal updated. The goal has changed across every view and branch.');
const long='set goal to '+'x'.repeat(141);t.ask(long);assert.equal(t.state.goal,'Ship the pilot');assert.equal(t.result().kind,'unmatched');assert.equal(t.el('#command').value,long);

// Constraints: added once, duplicates ignored whatever the case.
t.ask('add constraint: No weekend work');assert.deepEqual(plain(t.state.constraints),['Budget under 10k','No weekend work']);
t.ask('add a constraint that no weekend WORK');assert.equal(t.state.constraints.length,2);assert.equal(t.result().kind,'found');assert.equal(t.result().title,'Constraint already included.');

// Objects: created with type, title and body; the new object is referenced in the result.
t.ask('add claim: Nurses prefer tablets');assert.deepEqual(t.created,[{type:'claim',title:'Nurses prefer tablets',body:'Nurses prefer tablets'}]);assert.deepEqual(plain(t.result().ids),['N1']);assert.equal(t.result().title,'Claim created.');

// References: an unknown @ID is reported instead of acting on the selection.
t.ask('explain @ZZ9');assert.equal(t.result().title,'Object not found.');assert.equal(t.el('#command').value,'explain @ZZ9');

// Decisions: state and reasoned history recorded; non-decisions are refused untouched.
t.ask('mark @d01 as decided because two clinics agreed.');let d=t.ctx.obj('D01');assert.equal(d.state,'Decided');assert.equal(t.state.view,'decisions');
assert.equal(t.state.history.length,1);assert.equal(t.state.history[0].text,'Candidate → Decided');assert.equal(t.state.history[0].branch,'main');assert.match(t.state.history[0].reason,/^two clinics agreed/);
t.ask('mark @C01 as rejected because wrong');assert.equal(t.ctx.obj('C01').state,'Idea');assert.equal(t.result().title,'Choose a decision object.');assert.equal(t.state.history.length,1);

// Action review opens the review panel without changing the view.
t.ask('show actions');assert.equal(t.ctx.reviewOpen,true);assert.equal(t.state.view,'decisions');

// Questions: answered from existing objects, title matches ranked above body matches.
t=setup();assert.equal(t.ask('onboarding payer'),true);assert.deepEqual(plain(t.result().ids),['Q01','E01']);assert.equal(t.result().answer,'Unknown payer.');assert.equal(t.result().label,'From your workspace');
t.ask('what evidence do we have');assert.deepEqual(plain(t.result().ids),['E01','S01']);assert.equal(t.state.view,'evidence');
t.ask('what is our goal');assert.match(t.result().answer,/Reduce clinic intake time[\s\S]*• Budget under 10k/);

// Unmatched: nothing changes, the text stays, and the rendered result is escaped and offers to keep the question.
const before=plain(t.state.objects);t.ask('<b>zebra</b> migration patterns');assert.equal(t.result().kind,'unmatched');assert.equal(t.el('#command').value,'<b>zebra</b> migration patterns');assert.deepEqual(plain(t.state.objects),before);
let html=t.ctx.renderAskResult();assert.ok(!html.includes('<b>zebra'));assert.ok(html.includes('&#60;b&#62;zebra'));assert.ok(html.includes('data-save-ask'));assert.ok(html.includes('Local workspace result.'));
t.state.askResults={};assert.equal(t.ctx.renderAskResult(),'CONTEXT');

// With a model selected, commands still run here but questions are handed back untouched.
assert.equal(t.ask('onboarding payer',true),false);assert.equal(t.result(),undefined);assert.equal(t.el('#command').value,'onboarding payer');
assert.equal(t.ask('set goal to Faster intake',true),true);assert.equal(t.state.goal,'Faster intake');

// Empty input focuses the field; a failure keeps the text and tells the user.
assert.equal(t.ask('   '),undefined);assert.equal(t.el('#command').focused,true);
t.ctx.createObject=()=>{throw Error('storage failed');};assert.equal(t.ask('add claim: Will fail'),true);assert.equal(t.el('#command').value,'add claim: Will fail');assert.match(t.el('#ask-announcement').textContent,/could not be completed/);assert.equal(t.toasts.length,1);

// Branches: objects and history are copied into an independent branch, which becomes active.
t=setup();t.ask('mark @D01 as decided because agreed');t.ask('create branch called Cheaper pilot');
assert.equal(t.state.branches.length,2);const nb=t.state.branches[1];assert.equal(nb.name,'Cheaper pilot');assert.equal(nb.parent,'main');assert.equal(t.state.branch,nb.id);assert.equal(t.state.view,'branches');
assert.equal(t.state.objects.length,8);assert.equal(t.ctx.current().length,4);assert.equal(t.state.history.filter(h=>h.branch===nb.id).length,1);
t.ctx.obj('D01').state='Rejected';t.state.branch='main';assert.equal(t.ctx.obj('D01').state,'Decided');

// Reload: an unanswered question is put back in the Ask field.
t=setup({restore:true});assert.equal(t.el('#command').value,'zebra migration patterns');
console.log('PASS ask: placeholder fitting, goal, constraints, object creation, references, decisions, action review, local answers and ranking, unmatched text kept and escaped, commands-only hand-off, failure recovery, independent branches and reload restore. No network or model calls.');
