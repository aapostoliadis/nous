// Answers "is the deployed site this checkout?": fetches every public file from a URL and compares it with what this checkout serves.
// Run on demand: node tests/check-deploy.cjs https://your-site.example/   (npm test does not run it; it needs the network.)
// It only reads. The served index.html carries content hashes for its scripts and styles, so one stale file shows up twice.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const net=require('node:net');
const {spawn}=require('node:child_process');
const root=path.join(__dirname,'..');

const hash=buf=>crypto.createHash('sha256').update(buf).digest('hex').slice(0,12);
const freePort=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const {port}=s.address();s.close(()=>resolve(port));});});
async function get(url){const res=await fetch(url,{redirect:'follow'});return res.ok?Buffer.from(await res.arrayBuffer()):`HTTP ${res.status}`;}
function walk(dir,out=[]){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())walk(p,out);else out.push(p);}return out;}

(async()=>{
  if(!process.argv[2]){console.error('Give the site to check: node tests/check-deploy.cjs https://your-site.example/');process.exit(2);}
  const remote=new URL(process.argv[2]).origin+'/';
  // The file list comes from the server's own allow-list, so a new public file is checked without editing this script.
  const list=fs.readFileSync(path.join(root,'app','server.cjs'),'utf8').match(/publicFiles=new Set\(\[([^\]]*)\]\)/);
  if(!list)throw new Error('Could not read publicFiles from app/server.cjs');
  const assets=walk(path.join(root,'app','assets')).map(f=>path.relative(path.join(root,'app'),f).split(path.sep).join('/')).filter(f=>/\.(?:svg|png|webp|woff2)$/i.test(f));
  const files=[...list[1].matchAll(/'([^']+)'/g)].map(m=>m[1]).concat(assets);

  const port=await freePort();
  const server=spawn(process.execPath,[path.join(root,'app','server.cjs')],{cwd:root,env:{...process.env,PORT:String(port),VERCEL:''},stdio:'ignore'});
  const local=`http://127.0.0.1:${port}/`;
  try{
    for(let i=0;;i++){try{await fetch(local);break;}catch(e){if(i>50)throw new Error('The local Nous server did not start');await new Promise(r=>setTimeout(r,100));}}
    const rows=await Promise.all(files.map(async name=>{
      const [mine,theirs]=await Promise.all([get(local+name),get(remote+name)]);
      const show=x=>typeof x==='string'?x:`${hash(x)} (${x.length} bytes)`;
      return {name,same:Buffer.isBuffer(mine)&&Buffer.isBuffer(theirs)&&mine.equals(theirs),mine:show(mine),theirs:show(theirs)};
    }));
    const differ=rows.filter(r=>!r.same);
    for(const r of differ)console.log(`DIFFERS ${r.name}: this checkout ${r.mine}, ${remote} ${r.theirs}`);
    let commit='';try{commit=' at '+require('node:child_process').execFileSync('git',['rev-parse','--short','HEAD'],{cwd:root,encoding:'utf8'}).trim();}catch{}
    if(differ.length){console.log(`FAIL deploy: ${differ.length} of ${rows.length} files at ${remote} differ from this checkout${commit}`);process.exitCode=1;}
    else console.log(`PASS deploy: all ${rows.length} public files at ${remote} match this checkout${commit}`);
  }finally{server.kill();}
})().catch(e=>{console.error('FAIL deploy:',e.message);process.exit(1);});
