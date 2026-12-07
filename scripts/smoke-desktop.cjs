'use strict';
// Launch the actual unpacked Windows build, exercise its real DOM and capture evidence.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const exe=path.join(root,'dist','win-unpacked','CausewayZero.exe');
const out=path.join(root,'dist','smoke-screenshots');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function freePort(){
  const s=net.createServer();
  return new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
}
(async()=>{
  assert.ok(fs.existsSync(exe),'Build executable missing');
  assert.ok(fs.existsSync(path.join(path.dirname(exe),'steam_api64.dll')),'Steam DLL missing');
  assert.ok(fs.existsSync(path.join(path.dirname(exe),'resources','app.asar.unpacked','node_modules','steamworks.js','dist','win64','steamworksjs.win32-x64-msvc.node')),'Unpacked native Steam module missing');
  fs.mkdirSync(out,{recursive:true});
  const port=await freePort(), profile=fs.mkdtempSync(path.join(os.tmpdir(),'cz-smoke-'));
  const env={...process.env,APPDATA:profile};
  delete env.SteamAppId; delete env.SteamGameId; delete env.CZ_STEAM_APP_ID;
  const child=spawn(exe,['--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1','--user-data-dir='+profile],{env,stdio:'ignore'});
  let ws;
  try {
    let page;
    for(let i=0;i<100&&!page;i++){
      if(child.exitCode!==null)throw Error('Game exited before startup: '+child.exitCode);
      try{const list=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();page=list.find(t=>t.type==='page'&&t.url.includes('index.html'));}catch{}
      if(!page)await delay(300);
    }
    assert.ok(page,'CDP window unavailable');
    ws=new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res,rej)=>{const timer=setTimeout(()=>rej(Error('CDP timeout')),10000);ws.addEventListener('open',()=>{clearTimeout(timer);res();},{once:true});ws.addEventListener('error',()=>{clearTimeout(timer);rej(Error('CDP connection failed'));},{once:true});});
    let seq=0;
    const pending=new Map();
    ws.addEventListener('message',e=>{const m=JSON.parse(e.data);const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}});
    const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},15000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
    const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text+' '+(r.exceptionDetails.exception?.description||''));return r.result.value;};
    const click=async selector=>{assert.equal(await evaluate('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');if(!e)return false;e.click();return true;})()'),true,'Missing '+selector);await delay(450);};
    const view=()=>evaluate("document.getElementById('screen')?.dataset.view");
    const capture=async name=>{await delay(400);const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(shot.data,'base64'));};
    for(let i=0;i<30&&await view()!=='menu';i++)await delay(200);
    assert.equal(await view(),'menu');
    assert.equal(await evaluate("!!window.czDesktop && !window.steamworks.isAvailable()"),true);
    assert.equal(await evaluate("!!document.querySelector('link[href*=release-ui]') && getComputedStyle(document.documentElement).getPropertyValue('--amber').trim()==='#f5ab61'"),true);
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await capture('01-menu');
    await click('#btn-settings');
    await click('#set-export');
    assert.ok(await evaluate("document.getElementById('set-save-code').value.length>100"));
    await capture('02-settings');
    await click('#set-close');
    await click('#btn-new-run');
    assert.equal(await view(),'briefing');
    assert.ok(await evaluate("document.querySelectorAll('.cz-div-card').length===4"));
    await capture('03-briefing');
    await click('#btn-launch');
    assert.equal(await view(),'expedition_map');
    assert.equal(await evaluate("document.querySelectorAll('.cz-route-links path').length"),12);
    await capture('04-route');
    await click('.cz-node-btn.available');
    assert.equal(await view(),'battle');
    assert.equal(await evaluate("document.querySelectorAll('#hud-hand .cz-card').length"),4);
    await capture('05-battle');
    await send('Emulation.setDeviceMetricsOverride',{width:1024,height:620,deviceScaleFactor:1,mobile:false});
    await delay(300);
    assert.equal(await evaluate("(()=>{let d=document.querySelector('.cz-battle-dock').getBoundingClientRect();return [...document.querySelector('.cz-battle-dock').children].every(e=>{let b=e.getBoundingClientRect();return b.left>=d.left-1&&b.right<=d.right+1;});})()"),true,'Battle controls overflow at 1024px');
    await capture('06-battle-1024');
    console.log('Packaged desktop startup, UI navigation, save export, route edges and combat HUD verified.');
  }finally{ws?.close();child.kill();}
})().catch(err=>{console.error(err);process.exitCode=1;});
