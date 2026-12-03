const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert'),http=require('http');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../app/src/main/assets');
const c={window:{}};vm.createContext(c);
for(const file of ['flute-audio.js','course-scores.js','score-editor.js'])vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),c);
const audio=c.window.FluteAudio,n=(v,d=4,oct=0)=>[v,d,oct];
assert.equal(audio.pitch({},n('1')),77);assert.equal(audio.pitch({},n('5',4,-1)),72);
assert.equal(audio.pitch({},n('1',4,1)),89);assert.equal(audio.pitch({},n('1'),'lower'),65);
assert.equal(audio.pitch({kind:'xml'},['1',4,0,'',61]),61);
assert.equal(audio.pitch({},['1',4,0,'',66,false,{},'absolute']),66);
assert(Math.abs(audio.frequency(69)-440)<1e-9);
const tied={bars:[[n('1'),n('—')],[n('1'),n('0')]],slurs:[{from:[0,0],to:[1,0],type:'tie'}]};
const compiled=audio.compile(tied);
assert.equal(compiled.frames.length,32);assert.equal(compiled.frames.filter(f=>f.attack&&f.midi!==null).length,1);
assert.equal(compiled.frames[23].release,true);assert(compiled.frames.slice(24).every(f=>f.midi===null));
assert.equal(audio.compile({bars:[[n('1'),n('0'),n('—')]]}).frames[16].midi,null,'hold cannot resurrect a note across a rest');
const slur={bars:[[n('1',2),n('2',2)]],slurs:[{from:[0,0],to:[0,1],type:'slur'}]};
assert.equal(audio.compile(slur).frames[4].legato,true);
slur.bars[0][1][6]={tongue:true};assert.equal(audio.compile(slur).frames[4].attack,true);
const abs=c.window.EditableScore.parse('F#4:4',4);assert.equal(abs.bars[0][0][7],'absolute');assert.equal(c.window.EditableScore.parse(c.window.EditableScore.format(abs),4).bars[0][0][4],66);
assert.throws(()=>c.window.EditableScore.parse('1 R ~ 1',4),/延音没有前一个音/);
for(const score of Object.values(c.window.CourseScores)){
 const plan=audio.compile(score);assert.equal(plan.frames.length,score.bars.flat().reduce((a,n)=>a+n[1],0)*2);
 assert(plan.frames.every(f=>f.midi===null||Number.isFinite(f.midi)),'all course pitches valid');
}
console.log('PASS F flute / octave / MusicXML / explicit pitch, tie chains, slurs, rests and all 21 course timelines');
const server=http.createServer((req,res)=>{const f=path.join(root,req.url==='/'?'index.html':decodeURIComponent(req.url.split('?')[0]));try{res.setHeader('Content-Type',f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':f.endsWith('.wav')?'audio/wav':'text/html');res.end(fs.readFileSync(f));}catch{res.statusCode=404;res.end();}});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),headless:true,args:['--autoplay-policy=no-user-gesture-required']});
 try{
  const page=await browser.newPage({viewport:{width:360,height:780}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>window.PracticeDevice={setChrome(){},hasMotor:()=>true,version:()=>'2.7',previousTempo:()=>72,previousMeter:()=>4,acquire:()=>true,release(){},beatPulse(){},pick(){}});
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  const metrics=await page.evaluate(async()=>{
   const sr=48000,ctx=new OfflineAudioContext(1,5*sr,sr),voice=FluteAudio.createVoice(ctx,ctx.destination);
   const plan=FluteAudio.compile({bars:[[['1',4],['—',4],['1',4],['0',4]],[['2',2],['3',2],['1',4,1]]],slurs:[{from:[0,0],to:[0,2],type:'tie'},{from:[1,0],to:[1,1],type:'slur'}]});
   let at=.05;plan.frames.forEach((f,i)=>{const dt=i<32?.0625:.03125;voice.render(f,at,dt,i===0,i===plan.frames.length-1);at+=dt;});voice.stop(at+.02);
   const out=(await ctx.startRendering()).getChannelData(0);
   const rms=(a,b)=>{const samples=out.slice(Math.round(a*sr),Math.round(b*sr));return Math.sqrt(samples.reduce((s,v)=>s+v*v,0)/samples.length);};
   const hz=(a,b)=>{let crossings=0;for(let i=Math.round(a*sr)+1;i<Math.round(b*sr);i++)if(out[i-1]<0&&out[i]>=0)crossings++;return crossings/(b-a);};
   // A separate stop while a future note is already queued must cancel that future audio too.
   const cx=new OfflineAudioContext(1,sr*2,sr),v=FluteAudio.createVoice(cx,cx.destination);
   v.render({midi:77,attack:true,release:false},.02,.5,true);v.render({midi:79,attack:true,release:true},.7,.5,true);v.stop(.4);
   const stopped=(await cx.startRendering()).getChannelData(0);let peak=0;for(let i=.41*sr;i<stopped.length;i++)peak=Math.max(peak,Math.abs(stopped[i]));
   return {held:rms(1.1,1.4),tie:rms(1.048,1.052),rest:rms(1.56,2.04),pitch:hz(.15,.45),upper:hz(2.35,2.5),after:rms(at+.05,4.9),stopPeak:peak,peak:Math.max(...out.subarray(0,48000).map(Math.abs)),end:at};
  });
  assert(metrics.held>.05,'long notes actually sustain');assert(metrics.tie>.03,'tie has no gap');assert(metrics.rest<.00001,'rests are silent');
  assert(Math.abs(metrics.pitch-698.456)<8,JSON.stringify(metrics));assert(Math.abs(metrics.upper-1396.913)<15,JSON.stringify(metrics));
  assert(metrics.after===0&&metrics.stopPeak===0,'stop and future cancellation are silent');assert(metrics.peak<1,'no clipping');
  console.log('PASS rendered audio:',JSON.stringify(metrics));
  await page.evaluate(()=>{window.sampleProbe=[];const make=AudioContext.prototype.createBufferSource;AudioContext.prototype.createBufferSource=function(){const n=make.call(this),start=n.start.bind(n);n.start=(...a)=>{sampleProbe.push(n.buffer.duration);start(...a);};return n;};window.audioProbe={calls:[],stops:0};const create=FluteAudio.createVoice;FluteAudio.createVoice=(...a)=>{const v=create(...a);return {render(...x){audioProbe.calls.push({frame:x[0],at:x[1],dt:x[2],boundary:x[3],end:x[4]});v.render(...x);},stop(){audioProbe.stops++;v.stop();}};};});
  await page.locator('[data-nav=score]').click();await page.locator('#dz-count').uncheck();await page.locator('#dz-sound').selectOption('melody');await page.locator('#dz-speed').fill('120');await page.locator('#dz-play').click();await page.waitForTimeout(650);
  await page.locator('#dz-speed').fill('240');await page.waitForTimeout(350);await page.locator('#dz-play').click();
  assert((await page.evaluate(()=>sampleProbe)).every(d=>d===1),'melody-only has no click samples');
  const probe=await page.evaluate(()=>audioProbe);assert(probe.calls.some(c=>c.dt===.0625));assert(probe.calls.some(c=>c.dt===.03125));assert(probe.stops>0);
  for(let i=1;i<probe.calls.length;i++)assert(Math.abs(probe.calls[i].at-probe.calls[i-1].at-probe.calls[i-1].dt)<1e-6,'tempo change has no time gap or overlap');
  await page.locator('#dz-loop').selectOption('end');await page.locator('#dz-speed').fill('300');await page.locator('#dz-play').click();await page.waitForTimeout(1800);await page.locator('#dz-play').click();
  const loop=await page.evaluate(()=>audioProbe.calls);assert(loop.filter(c=>c.boundary).length>=3);assert(loop.some(c=>c.end));
  const before=await page.evaluate(()=>audioProbe.calls.length);await page.locator('#dz-sound').selectOption('beat');await page.locator('#dz-play').click();await page.waitForTimeout(400);await page.locator('#dz-play').click();assert.equal(await page.evaluate(()=>audioProbe.calls.length),before,'beat-only schedules no flute');assert((await page.evaluate(()=>sampleProbe)).some(d=>d<.3),'beat samples play');
  await page.locator('#dz-sound').selectOption('notes');await page.locator('#dz-play').click();await page.waitForTimeout(400);await page.locator('#dz-play').click();assert(await page.evaluate(()=>audioProbe.calls.length)>before,'combined mode schedules flute');await page.locator('#dz-sound').selectOption('melody');
  await page.locator('#dz-settings').click();await page.locator('#dz-beat-volume').fill('20');await page.locator('#dz-flute-volume').fill('90');await page.locator('#dz-register').selectOption('lower');await page.locator('#dz-listen-flute').click();await page.waitForTimeout(100);await page.locator('#dz-settings').click();
  await page.reload();await page.locator('#dz-settings').click();assert.equal(await page.locator('#dz-beat-volume').inputValue(),'20');assert.equal(await page.locator('#dz-flute-volume').inputValue(),'90');assert.equal(await page.locator('#dz-register').inputValue(),'lower');await page.locator('#dz-settings').click();
  await page.locator('[data-nav=score]').click();assert.equal(await page.locator('#dz-sound').inputValue(),'melody');assert((await page.locator('#dz-melody-note').innerText()).includes('F4'));
  await page.goto('http://127.0.0.1:'+server.address().port+'/#douyin/20');await page.reload();await page.locator('[data-nav=lessons]').click();await page.locator('#dz-to-drill').click();assert.equal(await page.locator('#dz-sound').inputValue(),'melody','course entry respects chosen sound');
  assert.deepEqual(errors,[]);console.log('PASS live tempo, loop boundary, preview cancellation, separate volumes, register and sound persistence / course entry');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});

