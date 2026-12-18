// Screens outside screens.mjs: Duo rail (simulated Home Screen app), Moments, plans, deck. node look.mjs <outdir> <what,...>
import { chromium, devices } from 'playwright';
const [out, what='all']=process.argv.slice(2); const B=process.env.BASE_URL||'http://127.0.0.1:8120'; const on=k=>what==='all'||what.split(',').includes(k);
const { mkdirSync } = await import('node:fs'); mkdirSync(out,{recursive:true});
const b=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']}); const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const theme=process.env.THEME||'dark'; const tag=Math.random().toString(36).slice(2,6);
const NAMES=['Aziza','Bekzod','Malika','Sardor'];
const bots=[];
async function bot(space,name,color,says){ const ws=new WebSocket(`ws${B.slice(4)}/ws?space=${space}`); bots.push(ws); await new Promise(r=>{ws.onopen=()=>{ws.send(JSON.stringify({t:'join',space,name,password:'',muted:false,deafened:false,color}));setInterval(()=>ws.readyState===1&&ws.send('{"t":"ping"}'),9000)};ws.onmessage=()=>r();}); if(says) setTimeout(()=>ws.send(JSON.stringify({t:'chat',text:says})),300); }
async function ctx(vw,vh,{touch=true,insets=[0,0,0,0],nick='Jalol',recent=true}={}){
  const c=await b.newContext({viewport:{width:vw,height:vh},hasTouch:touch,isMobile:touch,deviceScaleFactor:2,colorScheme:theme,permissions:['microphone']});
  await c.addInitScript(({theme,nick,recent,insets})=>{ try{ if(!localStorage.getItem('callout.settings.v2')){localStorage.setItem('callout.settings.v2',JSON.stringify({theme,nickname:nick}));
    if(recent)localStorage.setItem('callout.recent.v1',JSON.stringify([['evening-squad-7kx3','violet','moon'],['friday-five','orange','flame'],['lan-night-2abc','teal','bolt']].map(([space,color,glyph],i)=>({space,at:Date.now()-i*36e5,name:nick,color,glyph}))));} }catch{}
    navigator.mediaDevices&&(navigator.mediaDevices.getUserMedia=async()=>{const a=new AudioContext(),o=a.createOscillator(),g=a.createGain(),d=a.createMediaStreamDestination();g.gain.value=.2;o.connect(g).connect(d);o.start();return d.stream});
    const set=()=>{const s=document.documentElement?.style; if(!s)return; ['t','r','b','l'].forEach((k,i)=>insets[i]&&s.setProperty('--safe-'+k,insets[i]+'px'))}; document.addEventListener('DOMContentLoaded',set); set();
  },{theme,nick,recent,insets});
  await c.route('**/api/peek*',r=>{const rooms=(new URL(r.request().url()).searchParams.get('rooms')||'').split(',').filter(Boolean); r.fulfill({json:{rooms:Object.fromEntries(rooms.map((x,i)=>[x,i===0?{n:2,locked:false,people:[{name:'Gayrat',color:3},{name:'Malika',color:5}]}:{n:i===1?0:4,locked:false,people:[]}]))}})});
  return c; }
async function page(c,url){const p=await c.newPage(); p.on('pageerror',e=>console.log('PAGEERROR',url,e.message)); await p.goto(B+url); await sleep(900); return p;}
const shot=async(p,n)=>{await sleep(500);await p.screenshot({path:`${out}/${n}.png`});};
async function room(space,n=4){for(let i=0;i<n;i++)await bot(space,NAMES[i],(i*2+1)%9,['Ready when you are','Who has the smoke on B?','Push mid with me','Nice one'][i]);}
const join=async p=>{await p.getByRole('button',{name:/^join$/i}).first().click();await p.locator('.pg-room').waitFor({timeout:15000});await sleep(900);};
if(on('rail')){ const sp=`rail-${tag}`; await room(sp,4);
  for(const [w,h,ins] of [[466,678,[0,84,34,0]],[669,951,[0,84,20,0]],[951,669,[0,84,20,0]]]){ const c=await ctx(w,h,{insets:ins}); const q='?rail=right&standalone=1'; const k=`rail-${w}x${h}`;
    const p=await page(c,'/'+q); await shot(p,k+'-home'); 
    await p.getByRole('tab',{name:/moments/i}).or(p.getByRole('link',{name:/moments/i})).or(p.getByRole('button',{name:/moments/i})).first().click().catch(e=>console.log('moments',e.message.split('\n')[0])); await sleep(600); await shot(p,k+'-moments');
    const r=await page(c,`/r/${sp}${q}`); await shot(r,k+'-lobby'); await join(r); await shot(r,k+'-room');
    await r.getByRole('button',{name:/^chat/i}).first().click().catch(()=>console.log(k,'no chat btn')); await sleep(600); await shot(r,k+'-chat'); await r.keyboard.press('Escape'); await sleep(400);
    const more=r.getByRole('button',{name:/^more/i}); if(await more.count()){await more.first().click();await sleep(500);await shot(r,k+'-more');await r.keyboard.press('Escape');}
    await c.close(); } }
if(on('moments')) for(const [w,h,t] of [[402,874,true],[874,402,true],[669,867,true],[1280,800,false]]){ const c=await ctx(w,h,{touch:t}); const p=await page(c,'/moments'); const k=`mo-${w}x${h}`; await shot(p,k); const tabs=p.locator('[role=tab]'); const n=await tabs.count(); const names=[]; for(let i=0;i<n;i++)names.push((await tabs.nth(i).textContent())); console.log(k,names.join('|')); for(const x of names.filter(x=>!/comms|moments/i.test(x))){await p.getByRole('tab',{name:x}).first().click();await shot(p,`${k}-${x.toLowerCase().replace(/\W+/g,'')}`);} await c.close(); }
if(on('deck')){ const sp=`deck-${tag}`; await room(sp,3); const c=await ctx(1280,800,{touch:false}); const pc=await page(c,`/r/${sp}`); await join(pc); await shot(pc,'pc-room');
  await pc.evaluate(()=>window.__callout.deck.open?.()); await pc.evaluate(()=>window.__callout.deck.tray?.()); await sleep(2000); await shot(pc,'pc-phone-tray');
  const sizes=[['iphone',402,874,[62,0,34,0],''],['side',874,402,[0,62,21,62],''],['duo',466,678,[0,84,34,0],'?rail=right&standalone=1'],['tablet',820,1180,[0,0,0,0],'']];
  for(const [k,w,h,ins,q] of sizes){ let url=null; for(let i=0;i<30&&!url;i++){ url=await pc.evaluate(()=>window.__callout.deck.state().url); if(!url){ if(i%10===0) await pc.evaluate(()=>window.__callout.deck.open?.()); await sleep(400);} } if(!url){console.log(k,'no url');continue;} const u=new URL(url); const d=await ctx(w,h,{insets:ins,recent:false}); const p=await page(d,u.pathname+q); await sleep(1500); await shot(p,`deck-${k}-0`);
    const tabs=await p.locator('[role=tab]').evaluateAll(e=>e.map(x=>x.getAttribute('aria-label')||x.textContent)); console.log(k,tabs.join('|'));
    for(const t of tabs){ await p.getByRole('tab',{name:t}).first().click({timeout:3000}).catch(e=>console.log(k,t,e.message.split('\n')[0])); await sleep(400); await shot(p,`deck-${k}-${t.toLowerCase().replace(/\W+/g,'')}`);} await d.close(); } }
bots.forEach(w=>w.close()); await b.close(); process.exit(0);
