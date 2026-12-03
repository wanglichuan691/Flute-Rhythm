
(function(){
'use strict';
if(!Element.prototype.replaceChildren){Element.prototype.replaceChildren=function(...items){this.textContent='';this.append(...items);};}

const root = document.getElementById('dizi-studio');
const q = selector => root.querySelector(selector);
const all = selector => Array.from(root.querySelectorAll(selector));
const el = name => q('#dz-' + name);
const originalBars = [[['1',2],['2',2],['3',2],['5',2]],[['3',2],['—',2],['0',2],['2',2]],[['1',1],['2',1],['3',2],['2',2],['1',2]],[['1',2],['—',2],['—',2],['0',2]]];
const originalScore = {title:'长音与换气', unit:'小节', bars:originalBars.map(bar=>bar.map(([v,d])=>[v,d*2,0,'']))};
let score=originalScore, bars=score.bars, scoreDay=null, offsets=[];
let page='score',startBar=0, tempo=72, running=false, timer=0, index=0, nextTime=0, session=0, context, targetBar=0, selectedImport='photo', waitTimers=new Set(), activeNodes=new Set();
// Keep these preferences independent of each course's tempo and saved progress.
const prefs = {voice:'bamboo', backing:'off', volume:75, beatVolume:65, fluteVolume:85, register:'standard', vibrate:false, theme:'system', highlight:'note',follow:true,large:false};
const sampleCache = new Map();
const buffers = new Map();
let masterGain, beatGain, fluteGain, fluteVoice, melody, previewing = false;
function applyPalette() {
  root.dataset.theme = prefs.theme;
  root.dataset.highlight = prefs.highlight;
  root.dataset.large = String(prefs.large);
  const paper = getComputedStyle(root).getPropertyValue('--paper').trim();
  PracticeDevice.setChrome(paper, paper === '#202a26');
}
function setGain() {
  el('volume-label').textContent = prefs.volume + '%';
  if (masterGain) masterGain.gain.setTargetAtTime((prefs.volume/100)**1.5, context.currentTime, .012);
  for(const [id,key,bus] of [['beat-volume','beatVolume',beatGain],['flute-volume','fluteVolume',fluteGain]]){el(id+'-label').textContent=prefs[key]+'%';if(bus)bus.gain.setTargetAtTime((prefs[key]/100)**1.5,context.currentTime,.012);}
}
function savePreferences() {
  try { localStorage.setItem('wlc.preferences.v1', JSON.stringify(prefs)); } catch (_) {}
}
function bindPreferences() {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem('wlc.preferences.v1')) || {}; } catch (_) {}
  for (const key of ['voice','backing','theme','highlight']) {
    const field = el(key);
    if (Array.from(field.options).some(opt => opt.value === stored[key])) prefs[key] = stored[key];
    field.value = prefs[key];
    field.onchange = () => {
      if (previewing && (key === 'voice' || key === 'backing')) stop();
      prefs[key] = field.value; savePreferences(); applyPalette();
    };
  }
  if (Number.isFinite(stored.volume)) prefs.volume = Math.max(0, Math.min(100, stored.volume));
  el('volume').value = prefs.volume;
  el('volume').oninput = () => { prefs.volume = Number(el('volume').value); setGain(); savePreferences(); };
  for(const [id,key] of [['beat-volume','beatVolume'],['flute-volume','fluteVolume']]){if(Number.isFinite(stored[key]))prefs[key]=Math.max(0,Math.min(100,stored[key]));el(id).value=prefs[key];el(id).oninput=()=>{prefs[key]=Number(el(id).value);setGain();savePreferences();};}
  prefs.register=stored.register==='lower'?'lower':'standard';el('register').value=prefs.register;el('register').onchange=()=>{stop();prefs.register=el('register').value;savePreferences();melody=FluteAudio.compile(score,prefs.register);melodyDescription();};
  el('listen-flute').onclick=previewFlute;
  const supportsVibration = PracticeDevice.hasMotor();
  el('vibration-note').hidden = supportsVibration;
  el('vibrate').disabled = !supportsVibration;
  prefs.vibrate = supportsVibration && stored.vibrate === true;
  el('vibrate').checked = prefs.vibrate;
  el('vibrate').onchange = () => { prefs.vibrate = el('vibrate').checked; savePreferences(); };
  prefs.follow = stored.follow !== false; prefs.large = stored.large === true;
  for(const id of ['follow','follow-score']){el(id).checked=prefs.follow;el(id).onchange=()=>{prefs.follow=el(id).checked;el('follow').checked=el('follow-score').checked=prefs.follow;savePreferences();};}
  el('large-notes').setAttribute('aria-pressed',String(prefs.large));
  el('large-notes').onclick=()=>{prefs.large=!prefs.large;el('large-notes').setAttribute('aria-pressed',String(prefs.large));savePreferences();applyPalette();};
  el('goal').value=String(LocalPractice.goal());el('goal').onchange=()=>{LocalPractice.saveGoal(Number(el('goal').value));renderDashboard();};
  el('version').textContent = PracticeDevice.version();
  el('settings').onclick = () => openPreferences(el('preferences').hidden);
  el('listen').onclick = preview;
  matchMedia('(prefers-color-scheme:dark)').addListener(applyPalette);
  applyPalette(); setGain(); melodyDescription();
}
function openPreferences(open) {
  stop();
  q('.phone').classList.toggle('settings-open', open);
  el('preferences').hidden = !open;
  el('settings').textContent = open ? '完成' : '设置';
  el('settings').setAttribute('aria-expanded', String(open));
  if (open) { el('preferences').scrollTop = 0; el('pref-title').focus(); } else el('settings').focus();
}
function loadSample(id) {
  if (!sampleCache.has(id)) {
    const loading = fetch('audio/' + id + '.wav').then(reply => {
      if (!reply.ok) throw Error('音色读取失败');
      return reply.arrayBuffer();
    }).then(data => context.decodeAudioData(data)).then(buffer => buffers.set(id, buffer))
      .catch(error => { sampleCache.delete(id); throw error; });
    sampleCache.set(id, loading);
  }
  return sampleCache.get(id);
}
async function prepareSound(withBacking) {
  if (!context) {
    context = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = context.createGain(); masterGain.connect(context.destination);beatGain=context.createGain();beatGain.connect(masterGain);fluteGain=context.createGain();fluteGain.connect(masterGain);setGain();
  }
  const needed = [prefs.voice+'-0', prefs.voice+'-1'];
  if (withBacking && prefs.backing !== 'off') for (let i=0; i<8; ++i) needed.push(prefs.backing+'-'+i);
  await Promise.all([context.resume(), ...needed.map(loadSample)]);
}
function sample(id, at, volume, bus=masterGain) {
  const source = context.createBufferSource();
  source.buffer = buffers.get(id);
  const gain = context.createGain(); gain.gain.value = volume;
  source.connect(gain); gain.connect(bus);
  activeNodes.add(source);
  source.onended = () => { activeNodes.delete(source); source.disconnect(); gain.disconnect(); };
  source.start(at);
}
function backingBeat(time, beat) {
  if (prefs.backing !== 'off') sample(prefs.backing+'-'+(beat % 8), time, .32);
}
async function preview() {
  if (previewing) { stop(); return; }
  if (!PracticeDevice.acquire()) { el('listen-status').textContent='无法取得音频焦点，请稍后再试。'; return; }
  const token = ++session; previewing = true;
  el('listen').textContent='停止试听'; el('listen-status').textContent='';
  try {
    await prepareSound(true);
    if (token !== session) return;
    const start = context.currentTime + .06, interval = 60 / tempo;
    for (let beat=0; beat<8; ++beat) {
      const at = start + beat * interval;
      beatClick(at, beat % 4 === 0); backingBeat(at, beat);
    }
    after(start + 7*interval + .65, stop);
  } catch (_) { if (token === session) { stop(); el('listen-status').textContent='试听失败，请重试。'; } }
}

function melodyDescription(){
  el('melody-note').textContent=score.beatOnly?'这份谱仅有原图，需先校订数字音符才能播放旋律。':score.kind==='xml'?'合成笛音 · 按 MusicXML 的实际音高播放，不随数字谱音区设置移调。':`合成笛音 · 1=${prefs.register==='lower'?'F4（低八度试听）':'F5，低音 5=C5'} · 数字谱统一按 1=F 练习。`;
}
async function previewFlute(){
  if(previewing){stop();return;}
  if(!PracticeDevice.acquire()){el('listen-status').textContent='无法取得音频焦点，请稍后再试。';return;}
  const token=++session;previewing=true;el('listen-flute').textContent='停止音阶试听';el('listen-status').textContent='低音 5、6、7 → 1–7 → 高音 1、2、3';
  try{
    await prepareSound(false);if(token!==session)return;
    fluteVoice=FluteAudio.createVoice(context,fluteGain);
    const notes=[[5,-1],[6,-1],[7,-1],...[1,2,3,4,5,6,7].map(n=>[n,0]),[1,1],[2,1],[3,1]];
    const at=context.currentTime+.06;
    notes.forEach(([n,oct],i)=>fluteVoice.render({midi:FluteAudio.pitch({},[String(n),4,oct],prefs.register),attack:true,release:true},at+i*.38,.38));
    after(at+notes.length*.38,()=>{stop();el('listen-status').textContent='音阶试听完成 · 合成音色';});
  }catch(_){if(token===session){stop();el('listen-status').textContent='笛音加载失败，请重试。';}}
}

function save(){try{localStorage.setItem('practice.settings.v2',JSON.stringify({tempo,meter:el('meter').value,count:el('count').checked,sound:el('sound').value,div:el('div').value,preset:currentPreset}));}catch(e){}}
function restoreSettings(){let o={};try{o=JSON.parse(localStorage.getItem('practice.settings.v2'))||{};}catch(e){}
 setSpeed(o.tempo||PracticeDevice.previousTempo());const meter=o.meter||(PracticeDevice.previousMeter()+'/4');if(['2/4','3/4','4/4'].includes(meter))el('meter').value=meter;
 el('count').checked=o.count!==false;el('sound').value=['notes','melody','beat'].includes(o.sound)?o.sound:'notes';el('div').value=o.div==='2'?'2':'1';currentPreset=Object.hasOwnProperty.call(presets,o.preset)?o.preset:'long';applyPresetCopy();setSpeed(tempo);idle();}
function setSpeed(value){tempo=Math.min(300,Math.max(30,Math.round(value)));for(const id of ['val','freeval','source-tempo'])el(id).textContent=tempo;for(const id of ['speed','freespeed','source-speed'])el(id).value=tempo;all('[data-preset]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.preset===currentPreset&&tempo===presets[currentPreset].bpm&&el('div').value===presets[currentPreset].div)));}
function loopBounds(){
  const last=bars.length-1;
  switch(el('loop').value){
    case 'mid':return [1,2];
    case 'end':return [last,last];
    case 'custom':return [Number(el('from').value),Number(el('until').value)];
    default:return [0,last];
  }
}
function describeRow(n){return `第 ${n+1} ${score.unit}`;}
function loadScore(next,day=null){
  if(running)stop();
  localOrigin=null;
  score=next;bars=score.bars;scoreDay=day;offsets=[0];startBar=targetBar=0;
  for(const row of bars)offsets.push(offsets[offsets.length-1]+row.reduce((sum,note)=>sum+note[1],0));
  melody=FluteAudio.compile(score,prefs.register);melodyDescription();
  const options=[new Option('全谱一遍','all'),new Option('全谱循环','repeat')];
  if(next===originalScore) options.push(new Option('第 2～3 小节','mid'),new Option('第 4 小节','end'));
  if(bars.length>1)options.push(new Option('自选范围','custom'));
  el('loop').replaceChildren(...options);el('range').hidden=true;
  for(const name of ['from','until'])el(name).replaceChildren(...bars.map((_,i)=>new Option(describeRow(i),String(i))));
  el('until').value=String(bars.length-1);
  el('backscore').hidden=!day;el('backscore').textContent=day?`‹ 返回抖音第 ${day} 天`:'';
  q('[data-page="score"] h2').textContent=score.title;
  q('[data-page="score"] .sub').textContent=day?`牧野笛 · 第 ${day} 天 · ${score.scope} · ${bars.length} ${score.unit}`:`${score.keyLabel||'1=F'} · ${bars.length} ${score.unit}`;
  el('scorenote').hidden=!day;el('scorenote').textContent=day?`原片约 ${score.time} · ${score.meterLabel||'4/4 拍'}。${score.tip}`:'';
  el('legend').textContent=day?'0 休止　— 延长　下划线 减时　上下点 八度。数字谱按 1=F 练习，音区可在设置中调整。':'0 休止　　— 延长一拍　　下划线 半拍';
  el('bars').classList.toggle('studyscore',!!day);
  el('bars').classList.toggle('dense',bars.some(b=>b.length>5));
  el('bars').classList.toggle('annotated',bars.some(b=>b.some(note=>note[3])));
  renderRelatedScores();el('original-sheet').hidden=!score.image;el('original-sheet').open=!!score.beatOnly;
  el('scoreimage-view').scrollTop=0;el('scoreimage-view').scrollLeft=0;el('image-zoom').value='100';el('scoreimage').style.width='100%';
  if(score.image)el('scoreimage').src=score.image;else el('scoreimage').removeAttribute('src');
  el('scrollhint').hidden=bars.length<=4;
  el('sound').disabled=!!score.beatOnly;el('sheetlabel').textContent=score.beatOnly?'基本拍拍数':'练习简谱';
  if(score.kind){el('bars').classList.add('studyscore');q('[data-page="score"] .sub').textContent=`${score.partName||'我的纸谱'} · ${score.meters[0]}/4 · ${bars.length} 小节`;
    el('legend').textContent=score.beatOnly?'看上方原谱，跟下方拍点进音。':score.kind==='xml'?'1=C 记谱，笛音按导入音高播放。0 休止，— 延长。':'1=F 练习。0 休止，— 延长。';}
  el('bars').scrollTop=0;el('jump').replaceChildren(...bars.map((_,i)=>new Option(describeRow(i),String(i))));el('jump').value='0';el('score-total').textContent=`共 ${bars.length} ${score.unit} · ${(offsets[offsets.length-1]/4)} 拍`;el('copy-score').hidden=!score.builtin;el('score-origin').textContent=score.sourceNote||'';el('score-origin').hidden=!score.sourceNote;renderBars();idle();
}
for(const name of ['from','until'])el(name).onchange=()=>{
  const a=Number(el('from').value),b=Number(el('until').value);
  if(a>b)el(name==='from'?'until':'from').value=el(name).value;
  el('loop').onchange();
};

function dots(beat){const meter=parseInt(el('meter').value);el('dots').replaceChildren(...Array.from({length:meter},(_,i)=>{const s=document.createElement('span');s.textContent=i+1;if(i===beat)s.className='current';return s;}));}
function renderBars(){
  const display=el('bars');display.replaceChildren(...bars.map((bar,b)=>{
    const btn=document.createElement('button');btn.type='button';btn.className='bar';
    btn.setAttribute('aria-label','从'+describeRow(b)+'开始');
    const tag=document.createElement('small');tag.textContent=String(b+1).padStart(2,'0')+(score.unit==='乐句'?' · '+(bar.reduce((s,n)=>s+n[1],0)/4)+'拍':score.pickupTicks&&b===0?' · 弱起':'');
    const fig=document.createElement('span');fig.className='fig';
    bar.forEach(data=>fig.append(FluteNotation.note(data)));
    FluteNotation.arcs(fig,b,bar,score.slurs);
    btn.append(tag,fig);btn.onclick=()=>{stop();el('loop').value='all';el('range').hidden=true;startBar=targetBar=b;idle();save();};
    return btn;
  }));
}
function paintBars(active=-1){
  const grid=el('bars'),previous=grid.querySelector('.current'),row=grid.children[targetBar];
  if(!row)return;
  const old=grid.querySelector('.now');if(old)old.classList.remove('now');if(previous)previous.classList.remove('current');row.classList.add('current');
  if(active>=0)row.querySelectorAll('.note')[active].classList.add('now');
  if(prefs.follow&&active>=0&&previous!==row&&(scoreDay||score.kind||score.builtin)){
    const g=grid.getBoundingClientRect(),r=row.getBoundingClientRect();
    if(r.bottom>g.bottom||r.top<g.top)grid.scrollTop+=r.top-g.top;
  }
}
function idle(){el('jump').value=String(startBar);paintBars();dots(-1);el('pos').textContent='从'+describeRow(startBar)+'开始';el('freepos').textContent='准备就绪';el('source-beat').textContent='准备就绪';el('play').textContent=page==='source'?'▶　看原谱打拍':page==='free'?'▶　开始练拍':'▶　开始跟谱';}

function stop(){if(fluteVoice){fluteVoice.stop();fluteVoice=null;}el('listen-flute').textContent='试听 F 调音阶';finishSession();q('.phone').classList.remove('playing');if(running || previewing)PracticeDevice.release();previewing=false;el('listen').textContent='试听节拍与伴奏';session++;running=false;clearInterval(timer);waitTimers.forEach(clearTimeout);waitTimers.clear();for(const oscillator of activeNodes){try{oscillator.stop();}catch{}}activeNodes.clear();targetBar=startBar;idle();}
let drawerOpen=false;
function closeDrawer(){drawerOpen=false;el('drawer').hidden=true;el('menu').setAttribute('aria-expanded','false');}
function openDrawer(){drawerOpen=true;el('drawer').hidden=false;el('menu').setAttribute('aria-expanded','true');el('drawer-name').textContent=LocalPractice.name();}
function renderProfile(){el('profile-name').value=LocalPractice.name();el('drawer-name').textContent=LocalPractice.name();}
function renderRecords(){
  renderDashboard();
  const rows=LocalPractice.events();
  el('record-list').replaceChildren(...(rows.length?rows.map(row=>{
    const item=document.createElement('div');item.className='record-item';
    const title=document.createElement('b');title.textContent=row.title||row.mode||'练习';
    const detail=document.createElement('small');detail.textContent=(Number.isFinite(row.seconds)?formatDuration(row.seconds)+' · ':'')+(row.detail||'')+' · '+new Date(row.time).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
    item.append(title,detail);return item;
  }):[Object.assign(document.createElement('p'),{className:'hint',textContent:'还没有学习记录，开始一次练拍后这里会自动保存。'})]));
}
function navigate(p){stop();setFocus(false);closeDrawer();if(p==='settings'){openPreferences(true);return;}page=p;
 el('session-mode').textContent=p==='source'?'原谱跟拍':p==='score'?'跟谱练习':'自由练拍';
 if(p==='profile')renderProfile();if(p==='records')renderRecords();if(p==='free')renderDashboard();if(p==='library')refreshLibrary();
 el('backlesson').hidden=true;
 applyPresetCopy();all('[data-page]').forEach(s=>s.hidden=s.dataset.page!==p);all('[data-nav]').forEach(b=>{if(b.dataset.nav===(p==='review'?'library':p))b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});q('.transport').hidden=!['free','score','source'].includes(p);el('notice').textContent='';idle();}
function after(time,callback){const id=setTimeout(()=>{waitTimers.delete(id);callback();},Math.max(0,(time-context.currentTime)*1000));waitTimers.add(id);}
function tone(time,hz,length,level,type='sine'){const osc=context.createOscillator(),gain=context.createGain();osc.frequency.value=hz;osc.type=type;gain.gain.setValueAtTime(.0001,time);gain.gain.exponentialRampToValueAtTime(level,time+.003);gain.gain.exponentialRampToValueAtTime(.0001,time+length);osc.connect(gain).connect(beatGain);osc.onended=()=>{activeNodes.delete(osc);osc.disconnect();gain.disconnect();};activeNodes.add(osc);osc.start(time);osc.stop(time+length+.003);}
function beatClick(time,strong,audible=true){
  if(audible)sample(prefs.voice+'-'+(strong?0:1),time,strong?.85:.62,beatGain);
  after(time,()=>{if(prefs.vibrate && (running || previewing))PracticeDevice.beatPulse(strong);});
}
function scheduleTick(n,time){
  const isScore=page==='score';
  const meter=isScore?(score.meters?score.meters[startBar]:4):parseInt(el('meter').value);
  if(n<0){
    if(n%4===0){const beat=meter+n/4;beatClick(time,beat===0);after(time,()=>{
      const msg=`预备 · ${beat+1} / ${meter}`;el('pos').textContent=msg;el('freepos').textContent=msg;el('source-beat').textContent=msg;dots(beat);
    });}return true;
  }
  if(!sessionStarted&&!sessionBeginQueued){sessionBeginQueued=true;after(time,()=>{if(running)beginSession();});}
  if(!isScore){
    const beat=Math.floor(n/4)%meter;
    if(n%4===0){beatClick(time,beat===0);if(page==='free')backingBeat(time,n/4);after(time,()=>{dots(beat);el('freepos').textContent=`第 ${beat+1} 拍`;el('source-beat').textContent=`第 ${beat+1} / ${meter} 拍`;});}
    else if(page==='free'&&n%4===2&&el('div').value==='2')tone(time,660,.024,.10);
    return true;
  }
  const [a,b]=loopBounds();
  let boundary=n===offsets[startBar];
  if(n>=offsets[b+1]){
    if(el('loop').value==='all'){
      clearInterval(timer);after(time,()=>{stop();el('notice').textContent='本遍练习结束';});return false;
    }
    index=offsets[a];n=index;boundary=true;
  }
  const row=offsets.findIndex((end,i)=>i>0&&n<end)-1,local=n-offsets[row],shifted=local+(score.beatOffsets?score.beatOffsets[row]:0),beat=Math.floor(shifted/4);
  const weakPickup=!!score.pickupTicks&&row===0;
  if(shifted%4===0)beatClick(time,beat===0&&!weakPickup,score.beatOnly||el('sound').value!=='melody');
  let onset=0;const active=bars[row].findIndex(([,d])=>{if(local<onset+d)return true;onset+=d;return false;});
  if(fluteVoice)fluteVoice.render(melody.frames[Math.round(n*2)],time,7.5/tempo,boundary,n+.5>=offsets[b+1]);
  if(shifted%4===0||local===onset)after(time,()=>{targetBar=row;el('jump').value=String(row);paintBars(active);el('pos').textContent=`${describeRow(row)} · 第 ${beat+1} 拍`;});
  return true;
}
async function play(){
  if(running){stop();return;}if(!PracticeDevice.acquire()){el('notice').textContent='无法取得音频焦点，请稍后再试。';return;}running=true;sessionBeginQueued=false;el('session-time').textContent='本次 0:00';const id=++session;el('play').textContent='■　停止';el('notice').textContent='';
  try{
    await prepareSound(page==='free');if(id!==session)return;
    if(page==='score'&&!score.beatOnly&&el('sound').value!=='beat'){melody=FluteAudio.compile(score,prefs.register);fluteVoice=FluteAudio.createVoice(context,fluteGain);}
    q('.phone').classList.add('playing');if(page==='free')q('[data-page="free"]').scrollTop=0;
    if(page==='score'&&!score.beatOnly){
      const pane=q('[data-page="score"]'),sheet=pane.querySelector('.sheet');
      const view=pane.getBoundingClientRect(),box=sheet.getBoundingClientRect();
      if(box.top<view.top||box.bottom>view.bottom)pane.scrollTop+=box.top-view.top-8;
      const grid=el('bars'),row=grid.children[startBar];
      if(row){const g=grid.getBoundingClientRect(),r=row.getBoundingClientRect();if(r.top<g.top||r.bottom>g.bottom)grid.scrollTop+=r.top-g.top;}
    }
    const meter=page!=='score'?parseInt(el('meter').value):(score.meters?score.meters[startBar]:4),first=page==='score'?offsets[startBar]:0;
    index=el('count').checked?-meter*4:first;let counting=index<0;nextTime=context.currentTime+.04;
    const pump=()=>{while(running&&nextTime<context.currentTime+.13){
      if(counting&&index===0){index=first;counting=false;}
      if(!scheduleTick(index,nextTime))return;index+=.5;nextTime+=7.5/tempo;
    }};
    timer=setInterval(pump,22);pump();
  }catch{if(id===session){stop();el('notice').textContent='声音加载失败，请重新开始练习。';}}
}

all('[data-nav]').forEach(b=>b.onclick=()=>navigate(b.dataset.nav));
el('menu').onclick=()=>drawerOpen?closeDrawer():openDrawer();
all('[data-drawer-close]').forEach(b=>b.onclick=closeDrawer);
all('[data-drawer]').forEach(b=>b.onclick=()=>navigate(b.dataset.drawer));
el('profile-save').onclick=()=>{const name=LocalPractice.saveName(el('profile-name').value);renderProfile();el('profile-message').textContent='已保存昵称：'+name;setTimeout(()=>el('profile-message').textContent='',1800);};
el('record-clear').onclick=()=>{if(!LocalPractice.events().length&&!LocalPractice.stats().total)return;if(el('record-clear').textContent==='再次确认清空'){LocalPractice.clear();renderRecords();el('record-clear').textContent='清空学习记录';}else{el('record-clear').textContent='再次确认清空';setTimeout(()=>el('record-clear').textContent='清空学习记录',3000);}};
el('edit-back').onclick=()=>navigate('library');
el('open').onclick=()=>{loadScore(originalScore);navigate('score');};el('back').onclick=()=>{const origin=pendingImport&&pendingImport.origin;pendingImport=null;navigate(origin?'lessons':'library');};el('play').onclick=play;
for(const id of ['speed','freespeed','source-speed']){el(id).oninput=e=>setSpeed(+e.target.value);el(id).onchange=save;}all('[data-step]').forEach(b=>b.onclick=()=>{setSpeed(tempo+Number(b.dataset.step));save();});
el('loop').onchange=()=>{stop();el('range').hidden=el('loop').value!=='custom';startBar=targetBar=loopBounds()[0];idle();save();};el('meter').onchange=()=>{stop();save();};el('div').onchange=save;el('sound').onchange=()=>{stop();save();};el('count').onchange=()=>{el('source-count').checked=el('count').checked;save();};
let pendingImport=null, importOrigin=null, localOrigin=null, lessonSheets=[];
function importMessage(msg){el('import-message').textContent=msg;}
function editorMessage(msg){el('editor-message').textContent=msg;}
function openLocal(item,origin=null){
  loadScore(item,item.courseDay||null);const remembered=LocalPractice.scoreMeta(item.id);setSpeed(remembered.tempo||item.bpm||72);startBar=targetBar=Math.max(0,Math.min(bars.length-1,Number(remembered.bar)||0));navigate('score');
  LocalPractice.setScoreMeta(item.id,{opened:Date.now()});LocalPractice.lastScore(item.id);renderDashboard();

  localOrigin=origin;if(origin){el('backscore').hidden=false;el('backscore').textContent='‹ 返回'+(origin.course==='dy'?'抖音第 '+origin.lesson+' 天':'B站第 '+origin.lesson+' 课');}idle();
}
let editingItem=null;
function beginEdit(item){
  editingItem=item;el('edit-title').value=item.title||'我的乐谱';el('edit-kind').value=item.kind==='xml'?'MusicXML（实际音高）':item.beatOnly?'原图跟拍':'数字简谱';
  el('edit-meter').value=String((item.meters&&item.meters[0])||4);el('edit-meter').replaceChildren(...Array.from({length:12},(_,i)=>new Option((i+1)+'/4',String(i+1))));el('edit-meter').value=String((item.meters&&item.meters[0])||4);el('edit-meter').disabled=item.kind==='xml';
  el('edit-notation').value=EditableScore.format(item);el('edit-message').textContent='';navigate('edit');
}
el('edit-save').onclick=async()=>{
  if(!editingItem)return;
  try{
    el('edit-save').disabled=true;const meter=Number(el('edit-meter').value);const unchanged=el('edit-notation').value===EditableScore.format(editingItem)&&meter===((editingItem.meters&&editingItem.meters[0])||4);const parsed=unchanged?{bars:editingItem.bars,meters:editingItem.meters,beatOffsets:editingItem.beatOffsets,slurs:editingItem.slurs}:EditableScore.parse(el('edit-notation').value,meter,meter===((editingItem.meters&&editingItem.meters[0])||4)?editingItem.bars.map(b=>b.reduce((a,n)=>a+n[1],0)):null);if(meter===((editingItem.meters&&editingItem.meters[0])||4)&&parsed.bars.length===editingItem.bars.length){parsed.meters=editingItem.meters;parsed.beatOffsets=editingItem.beatOffsets;}
    const updated=Object.assign({},editingItem,{title:el('edit-title').value.trim().slice(0,100)||editingItem.title,bars:parsed.bars,meters:parsed.meters,beatOffsets:parsed.beatOffsets,slurs:parsed.slurs||[],updated:Date.now()});
    if(editingItem.kind==='xml'){updated.kind='xml';updated.beatOnly=false;}else{updated.kind='paper';updated.beatOnly=unchanged&&!!editingItem.beatOnly;updated.recognized=!updated.beatOnly;}
    await ScoreLibrary.put(updated);editingItem=updated;await refreshLibrary();el('edit-message').textContent='已保存，原谱记录已更新。';setTimeout(()=>openLocal(updated),500);
  }catch(e){el('edit-message').textContent=e.message||'保存失败，请检查每小节拍数。';}
  finally{el('edit-save').disabled=false;}
};
let libraryItems=[],favoritesOnly=false;
function renderLibrary(){
  const query=el('library-search').value.trim().toLocaleLowerCase();
  const items=libraryItems.filter(item=>(!favoritesOnly||LocalPractice.scoreMeta(item.id).favorite)&&String(item.title).toLocaleLowerCase().includes(query));
  el('library-count').textContent=`${items.length} 份${favoritesOnly?'收藏乐谱':'乐谱'}`;
  el('saved').replaceChildren(...items.map(item=>{
    const line=document.createElement('div');line.className='libraryrow';
    const btn=document.createElement('button'),name=document.createElement('b'),details=document.createElement('small');btn.className='open-score';
    const meta=LocalPractice.scoreMeta(item.id);name.textContent=item.title;details.textContent=`${item.kind==='xml'?'MusicXML':item.beatOnly?'原图跟拍':'数字简谱'} · ${item.bars.length} 小节`+(meta.opened?` · 上次第 ${Math.min(item.bars.length,1+(Number(meta.bar)||0))} 小节`:'');
    const text=document.createElement('span');text.append(name,details);btn.append(text);btn.onclick=()=>openLocal(item);
    const actions=document.createElement('div');actions.className='score-actions';
    const favorite=document.createElement('button');favorite.textContent=meta.favorite?'★ 已收藏':'☆ 收藏';favorite.setAttribute('aria-pressed',String(!!meta.favorite));favorite.setAttribute('aria-label',(meta.favorite?'取消收藏 ':'收藏 ')+item.title);
    favorite.onclick=()=>{LocalPractice.setScoreMeta(item.id,{favorite:!meta.favorite});renderLibrary();};
    const edit=document.createElement('button');edit.textContent='编辑';edit.setAttribute('aria-label','编辑 '+item.title);edit.onclick=()=>beginEdit(item);
    const remove=document.createElement('button');remove.className='remove';remove.textContent='移除';remove.setAttribute('aria-label','移除 '+item.title);
    remove.onclick=()=>{if(remove.textContent==='确认移除')ScoreLibrary.remove(item.id).then(()=>{LocalPractice.forgetScore(item.id);return refreshLibrary();}).catch(()=>importMessage('移除失败，请重试'));else{remove.textContent='确认移除';setTimeout(()=>remove.textContent='移除',3000);}};
    actions.append(favorite,edit,remove);line.append(btn,actions);return line;
  }));
  if(!items.length){const hint=document.createElement('div');hint.className='empty-library';hint.textContent=query?'没有找到这个谱名，试试其他关键词。':favoritesOnly?'还没有收藏的乐谱，点乐谱下方的 ☆ 收藏。':'把想练的谱保存到这里，下次直接接着练。';el('saved').append(hint);}
}
async function refreshLibrary(){
  try{libraryItems=await ScoreLibrary.list();libraryItems.sort((a,b)=>(LocalPractice.scoreMeta(b.id).opened||b.created||0)-(LocalPractice.scoreMeta(a.id).opened||a.created||0));lessonSheets=libraryItems.filter(item=>item.origin);showLessonSheets();renderLibrary();renderBuiltins();renderSourceLibrary();renderDashboard();}
  catch(e){importMessage('读取本机谱库失败。请重开应用。');}
}
el('library-search').oninput=()=>{renderLibrary();renderBuiltins();renderSourceLibrary();};
el('favorites').onclick=()=>{favoritesOnly=!favoritesOnly;el('favorites').setAttribute('aria-pressed',String(favoritesOnly));renderLibrary();renderBuiltins();renderSourceLibrary();};
function xmlPreview(){
  try{const item=ScoreLibrary.parsePart(pendingImport.xml,+el('part').value,pendingImport.name);
    pendingImport.item=item;el('review-summary').textContent=`${item.bars.length} 小节 · ${item.meters[0]}/4 拍 · ${item.bpm} BPM`;editorMessage('');el('accept').disabled=false;
  }catch(e){pendingImport.item=null;el('review-summary').textContent='';editorMessage(e.message);el('accept').disabled=true;}
}
window.receiveScore=function(kind,name,value){
  if(kind==='error'){if(importOrigin)el('lesson-import-error').textContent=value;else importMessage(value);importOrigin=null;return;}
  try{const stem=name.replace(/\.(xml|musicxml|mxl|pdf|jpe?g|png|webp)$/i,'').slice(0,100)||'我的乐谱';
    if(kind==='xml'){
      const bytes=Uint8Array.from(atob(value),c=>c.charCodeAt(0));let enc='utf-8';
      if(bytes[0]===255&&bytes[1]===254)enc='utf-16le';else if(bytes[0]===254&&bytes[1]===255)enc='utf-16be';else{const decl=String.fromCharCode.apply(null,bytes.slice(0,160)).match(/encoding=["']([^"']+)/i);if(decl)enc=decl[1];}
      const xml=ScoreLibrary.readDocument(new TextDecoder(enc).decode(bytes));pendingImport={kind,name:stem,xml};
      el('part').replaceChildren(...xml.names.map((n,i)=>new Option(n,i)));el('part').value='0';
      el('review-name').value=xml.doc.querySelector('work-title,movement-title')?xml.doc.querySelector('work-title,movement-title').textContent:stem;
    }else{pendingImport={kind:'paper',origin:importOrigin,name:stem,image:'data:image/jpeg;base64,'+value};el('preview-sheet').src=pendingImport.image;el('review-name').value=stem;el('edit-paper').open=false;el('read-status').textContent='适合清晰、横平、有小节线的印刷数字谱。';el('read-paper').disabled=false;el('paper-bars').value=4;el('paper-meter').value=4;el('notation').value='';}
    importOrigin=null;el('back').textContent=pendingImport.origin?'‹ 返回本课':'‹ 我的谱库';navigate('review');el('xml-options').hidden=kind!=='xml';el('paper-options').hidden=kind==='xml';el('review-summary').textContent='';editorMessage('');el('accept').disabled=false;if(kind==='xml')xmlPreview();
  }catch(e){navigate('library');importMessage(e.message||'文件读取失败');}
};
el('part').onchange=xmlPreview;
el('read-paper').onclick=async()=>{
  const current=pendingImport;if(!current||current.kind!=='paper')return;
  const input=el('notation');if(input.value.trim()){el('read-status').textContent='如需重新识别，请先清空下方简谱。';el('edit-paper').open=true;return;}
  el('read-paper').disabled=true;el('read-status').textContent='正在读取谱行…';
  try{
    const image=el('preview-sheet');await image.decode();await new Promise(resolve=>setTimeout(resolve,30));if(pendingImport!==current)return;
    const result=NumberedScoreReader.read(image);input.value=result;current.recognized=true;el('edit-paper').open=true;
    el('paper-bars').value=result.split('|').length;
    el('read-status').textContent='已读出 '+el('paper-bars').value+' 小节。保存前对照原图核对漏行、音高和时值，问号需手动补全。';
  }catch(error){if(pendingImport===current)el('read-status').textContent=error.message||'未能读取，请手动录入。';}
  finally{if(pendingImport===current)el('read-paper').disabled=false;}
};
all('[data-import]').forEach(button=>button.onclick=()=>{importOrigin=null;importMessage('');PracticeDevice.pick(button.dataset.import);});
el('accept').onclick=async()=>{
  const pending=pendingImport;if(!pending)return;
  try{el('accept').disabled=true;const name=el('review-name').value.trim().slice(0,100)||pending.name;
    const item=pending.kind==='xml'?pending.item:ScoreLibrary.paperScore(name,+el('paper-meter').value,+el('paper-bars').value,el('notation').value,pending.image);
    if(!item)throw Error('请选择可读取的声部。');item.id='s-'+Date.now()+'-'+Math.random().toString(36).slice(2,8);item.created=Date.now();item.title=name;
    item.origin=pending.origin||null;item.recognized=!!pending.recognized;await ScoreLibrary.put(item);await refreshLibrary();pendingImport=null;openLocal(item,item.origin);
  }catch(e){editorMessage(e.name==='QuotaExceededError'?'本机谱库空间不足，请先移除不用的谱。':e.message||'保存失败');}finally{el('accept').disabled=false;}
};
let taps=[];let tapReset=0;
el('tap').onclick=()=>{const t=performance.now();if(taps.length&&t-taps[taps.length-1]>2200)taps=[];if(taps.length&&t-taps[taps.length-1]<130)return;
  taps.push(t);if(taps.length>6)taps.shift();if(taps.length>1){setSpeed(60000*(taps.length-1)/(t-taps[0]));save();}
  el('tap').textContent=taps.length>1?'继续点按 · '+tempo+' BPM':'再点一下';clearTimeout(tapReset);tapReset=setTimeout(()=>{el('tap').textContent='点按测速';taps=[];},2200);
};
window.stopPractice=stop;
window.practiceBack=()=>{if(PracticeFeedback.close())return true;if(drawerOpen){closeDrawer();return true;}if(!el('preferences').hidden){openPreferences(false);return true;}if(running){stop();return true;}if(q('.phone').classList.contains('score-focus')){setFocus(false);return true;}if(page==='source'){el('source-back').click();return true;}if(page==='review'){el('back').click();return true;}if(page==='edit'){navigate('library');return true;}if(page==='score'&&(scoreDay||localOrigin)){el('backscore').click();return true;}if(page==='score'&&score.kind){navigate('library');return true;}if(page==='free'&&!el('backlesson').hidden){el('backlesson').click();return true;}if(page==='lessons'&&!el('catalog').hidden){toggleCatalog(false);return true;}if(page!=='free'){navigate('free');return true;}return false;};

window.addEventListener('pagehide',stop);document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
const courseURL = "https://www.bilibili.com/video/BV1J4411e7xz/";
const lessons = [
  {
    "id": 1,
    "title": "笛子的历史",
    "duration": "4:40",
    "watch": "听老师讲竹笛的历史，记住一个让你印象深的例子。",
    "drill": "看完合上视频，用一句话把这个例子讲给别人听。",
    "check": "我能说出今天记住的一个例子。",
    "tempo": 0,
    "subdiv": 1
  },
  {
    "id": 2,
    "title": "【笛子的挑选与保养】【笛膜的挑选黏贴】【演奏的坐姿站姿】",
    "duration": "20:16",
    "watch": "先看贴膜与持笛的示范，留意老师在演奏前检查了什么。",
    "drill": "拿起自己的 F 调笛，指认吹孔、膜孔和指孔，分别模仿一次坐姿和站姿。",
    "check": "我能找到三个位置，并自然持笛。",
    "tempo": 0,
    "subdiv": 1
  },
  {
    "id": 3,
    "title": "手型与指法",
    "duration": "16:58",
    "watch": "暂停在手部画面，观察左右手怎样放置，指腹怎样盖住指孔。",
    "drill": "先不吹，照画面摆好手型，再慢慢做一次相邻指法的转换。",
    "check": "我能换指后回到原位，手腕保持放松。",
    "tempo": 0,
    "subdiv": 1
  },
  {
    "id": 4,
    "title": "长音及五声音阶",
    "duration": "13:15",
    "watch": "听一个长音从开始到结束，再听五声音阶相邻两音怎样衔接。",
    "drill": "从 60 BPM 开始。预备四拍，选一个容易吹响的音吹四拍、休四拍。做三轮，再从视频的音阶中选两个音，每音两拍。",
    "check": "三轮里，我能在第一拍起音、第四拍结束，休止时仍数着拍。",
    "tempo": 60,
    "subdiv": 1
  },
  {
    "id": 5,
    "title": "五声音阶快速练习",
    "duration": "9:47",
    "watch": "看清五声音阶中相邻两个音换指的位置。",
    "drill": "取三个相邻音。先一拍一音上行、下行，再在相同速度试一拍两音。",
    "check": "提到一拍两音时，我仍能回到下一小节的第一拍。",
    "tempo": 60,
    "subdiv": 1
  },
  {
    "id": 6,
    "title": "吐音【小星星】",
    "duration": "9:10",
    "watch": "用《小星星》的开头听一听，每个短音是怎样开始的。",
    "drill": "从示范里选两个相邻音。先拍手唱出节奏，再以同一速度吐奏这两个音。",
    "check": "我能听见两个清楚的音头，不会为了换音抢拍。",
    "tempo": 60,
    "subdiv": 1
  },
  {
    "id": 7,
    "title": "单吐练习",
    "duration": "22:08",
    "watch": "先听单吐发出的音头，再听它与后一个音之间的距离。",
    "drill": "用一个音，一拍一吐连做四拍，休四拍后重复。",
    "check": "四次吐音的间隔相等，最后一下也落在拍点上。",
    "tempo": 60,
    "subdiv": 1
  },
  {
    "id": 8,
    "title": "手舌练习",
    "duration": "12:25",
    "watch": "观察换指与吐音在哪个瞬间相遇。",
    "drill": "取示范中的两个音，先只换指，再加入单吐，每拍换一次。",
    "check": "换指与音头听起来是同一个动作。",
    "tempo": 54,
    "subdiv": 1
  },
  {
    "id": 9,
    "title": "单吐练习【2】",
    "duration": "14:09",
    "watch": "从这集选出最容易忽快忽慢的一组单吐。",
    "drill": "先一拍一次，再开半拍细分，用同一个音练一拍两次。",
    "check": "连续两小节都能听清每拍有两次吐音。",
    "tempo": 60,
    "subdiv": 2
  },
  {
    "id": 10,
    "title": "叠音【老六板】",
    "duration": "10:47",
    "watch": "在《老六板》的示范里听一个叠音和它装饰的主音。",
    "drill": "截取包含这个叠音的一拍。先只吹主音，再把叠音加回去。",
    "check": "加上叠音后，下一拍仍在原来的位置。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 11,
    "title": "叠音【凤阳花鼓】",
    "duration": "9:33",
    "watch": "在《凤阳花鼓》中找一个带叠音的短句，听清句尾。",
    "drill": "先吹句尾的两个主音，再把装饰放回去，跟拍重复两遍。",
    "check": "带叠音的一遍与简化的一遍同时收尾。",
    "tempo": 58,
    "subdiv": 1
  },
  {
    "id": 12,
    "title": "叠音【龙虎斗】",
    "duration": "13:53",
    "watch": "听《龙虎斗》片段里的叠音落在哪个主音附近。",
    "drill": "在纸谱上圈出这个主音，慢速练它与前后各一个音。",
    "check": "当节拍器继续响时，我能接上下一个音。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 13,
    "title": "叠音【采茶扑蝶】",
    "duration": "12:21",
    "watch": "在《采茶扑蝶》中挑一个最想学的叠音。",
    "drill": "把这一小句拆成两半，分别吹顺后，再用同一速度把两半接起来。",
    "check": "前半句加装饰时，后半句仍能按时进入。",
    "tempo": 58,
    "subdiv": 1
  },
  {
    "id": 14,
    "title": "双吐",
    "duration": "8:33",
    "watch": "听双吐的两个音头，先辨它们的间距。",
    "drill": "用一个音慢练两下为一组，第一下对准基本拍，第二下对准半拍。",
    "check": "一组里的第二下也清楚，下一组没有提早。",
    "tempo": 52,
    "subdiv": 2
  },
  {
    "id": 15,
    "title": "双吐【2】",
    "duration": "6:04",
    "watch": "留意双吐一组结束后如何接下一组。",
    "drill": "同音吹两组双吐，停一拍，再吹两组。",
    "check": "停顿后的第一下能回到拍点。",
    "tempo": 54,
    "subdiv": 2
  },
  {
    "id": 16,
    "title": "双吐【3】",
    "duration": "7:09",
    "watch": "观察双吐时手指改变的位置。",
    "drill": "从视频选两个熟悉的音，每组两下，第二组再换音。",
    "check": "换音之后的一组与前一组等长。",
    "tempo": 54,
    "subdiv": 2
  },
  {
    "id": 17,
    "title": "双吐【4】",
    "duration": "6:21",
    "watch": "挑出本集一段能连续跟上的双吐。",
    "drill": "以慢速连续吹四组，休一小节，第二遍关掉半拍细分自查。",
    "check": "只听基本拍时，各组仍均匀。",
    "tempo": 56,
    "subdiv": 2
  },
  {
    "id": 18,
    "title": "【塔塔尔族舞曲】片段",
    "duration": "11:14",
    "watch": "听《塔塔尔族舞曲》片段的脉搏，再留意快速音群的位置。",
    "drill": "选一句，先拍基本拍，再慢唱节奏，最后按相同脉搏吹。",
    "check": "快速音群结束时，我仍能指出下一拍。",
    "tempo": 58,
    "subdiv": 1
  },
  {
    "id": 19,
    "title": "三吐",
    "duration": "9:35",
    "watch": "听三吐的三个音头怎样组成一组。",
    "drill": "在两次基本拍之间均匀分出三下，先念节奏，再用同一音吐奏。",
    "check": "三个音头均匀，下一组从下一拍开始。",
    "tempo": 50,
    "subdiv": 1
  },
  {
    "id": 20,
    "title": "【牧民新歌】片段",
    "duration": "5:18",
    "watch": "听《牧民新歌》片段中的换气和重新进入。",
    "drill": "选换气前后的一小句，先标出重进点，留着基本拍做两遍。",
    "check": "换气后的第一个音落在预期位置。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 21,
    "title": "打音",
    "duration": "7:01",
    "watch": "区分打音与它所装饰的主音。",
    "drill": "先吹主音，再用示范中的动作加一次打音，两遍都对同一个拍点。",
    "check": "打音之后主音的时值没有被拖长。",
    "tempo": 54,
    "subdiv": 1
  },
  {
    "id": 22,
    "title": "颤音",
    "duration": "21:11",
    "watch": "观察颤音时交替的是哪两个指法。",
    "drill": "一个拍子里先只做一次往返，手指动作稳定后再增加次数。",
    "check": "一小节结束时我能整齐地回到主音。",
    "tempo": 52,
    "subdiv": 1
  },
  {
    "id": 23,
    "title": "颤音【2】",
    "duration": "12:54",
    "watch": "听上一集的颤音在这一集怎样接长。",
    "drill": "用两个拍子吹颤音，再用两个拍子稳定地收在主音。",
    "check": "两遍都能在第三拍回到主音。",
    "tempo": 54,
    "subdiv": 1
  },
  {
    "id": 24,
    "title": "颤音【3】三度跳进",
    "duration": "11:39",
    "watch": "看颤音怎样接入三度跳进。",
    "drill": "先慢吹跳进的两个主音，再把颤音放回短句。",
    "check": "跳进后的音准时进入。",
    "tempo": 52,
    "subdiv": 1
  },
  {
    "id": 25,
    "title": "颤音【4】六度跳进",
    "duration": "7:38",
    "watch": "在六度跳进前后找出两个落点。",
    "drill": "先单独连好这两个音，再加入示范中的颤音。",
    "check": "加入颤音后，较远的换指仍与节拍对齐。",
    "tempo": 50,
    "subdiv": 1
  },
  {
    "id": 26,
    "title": "气震音",
    "duration": "6:19",
    "watch": "听气震音的起点、起伏和收束。",
    "drill": "选舒适音，先吹两拍平直长音，再按照示范在另两拍中加入起伏。",
    "check": "我能在约定的拍点开始和结束变化。",
    "tempo": 52,
    "subdiv": 1
  },
  {
    "id": 27,
    "title": "赠音",
    "duration": "6:32",
    "watch": "找出赠音出现在哪个音的收尾。",
    "drill": "先吹句尾主音，再仿示范处理尾部，监听后面一拍。",
    "check": "加入赠音后，整句仍在原来的位置结束。",
    "tempo": 54,
    "subdiv": 1
  },
  {
    "id": 28,
    "title": "厉音",
    "duration": "8:43",
    "watch": "对照厉音示范，听起始音到目标音的变化。",
    "drill": "先单独吹响目标音，再慢速模仿进入动作，回听两遍。",
    "check": "两次目标音都落在选定的拍点上。",
    "tempo": 52,
    "subdiv": 1
  },
  {
    "id": 29,
    "title": "倚音【七度跳进】",
    "duration": "7:09",
    "watch": "找出这一课七度跳进前的倚音。",
    "drill": "先连起跳进的两个骨干音，随后加入倚音。",
    "check": "加上倚音后，后面的骨干音仍能准时进入。",
    "tempo": 50,
    "subdiv": 1
  },
  {
    "id": 30,
    "title": "垛音",
    "duration": "9:32",
    "watch": "从垛音示范中选出最短、最容易模仿的一组。",
    "drill": "每小节试一次，吹完留出剩余拍子听自己的收束。",
    "check": "我能听清每一组何时开始、何时结束。",
    "tempo": 52,
    "subdiv": 1
  },
  {
    "id": 31,
    "title": "垛音【2】",
    "duration": "13:24",
    "watch": "听连续两组垛音之间的间隔。",
    "drill": "先拍手模拟两组的起点，再持笛吹，两次起点都跟拍。",
    "check": "第二组没有挤到第一组里。",
    "tempo": 54,
    "subdiv": 1
  },
  {
    "id": 32,
    "title": "垛音【3】",
    "duration": "8:06",
    "watch": "听本集垛音后面接的是哪个音。",
    "drill": "把装饰和随后的一个主音作为一个短句，慢速重复两遍。",
    "check": "垛音后我能继续往下吹。",
    "tempo": 54,
    "subdiv": 1
  },
  {
    "id": 33,
    "title": "滑音",
    "duration": "11:42",
    "watch": "看滑音开始时与结束时各用哪个指法。",
    "drill": "固定起点和终点，先分开吹两音，再依示范把两音滑接。",
    "check": "我能在约好的拍子到达终点。",
    "tempo": 50,
    "subdiv": 1
  },
  {
    "id": 34,
    "title": "滑音【2】各种音程的滑进",
    "duration": "10:02",
    "watch": "对照不同音程的滑进，选出一个自己最不稳定的。",
    "drill": "设两个拍子，第一拍出发、第二拍到达，重复同一个音程。",
    "check": "连续两遍都能在第二拍到达目标音。",
    "tempo": 50,
    "subdiv": 1
  },
  {
    "id": 35,
    "title": "花舌",
    "duration": "10:42",
    "watch": "先听普通长音，再听花舌的声响变化。",
    "drill": "选舒适音，一小节里交替试普通长音和一小段花舌。",
    "check": "变化发生在预定拍点，收音也跟拍。",
    "tempo": 52,
    "subdiv": 1
  },
  {
    "id": 36,
    "title": "康定情歌【考级课】",
    "duration": "9:35",
    "watch": "听《康定情歌》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 37,
    "title": "嘎达梅林【考级课】",
    "duration": "12:23",
    "watch": "听《嘎达梅林》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 38,
    "title": "八段锦【考级课】",
    "duration": "4:20",
    "watch": "听《八段锦》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 39,
    "title": "浏阳河【考级课】",
    "duration": "16:19",
    "watch": "听《浏阳河》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 40,
    "title": "笛子教学-吐音与“降7”“还原7”音练习",
    "duration": "12:01",
    "watch": "对照示范里的降 7 和还原 7，留意换指与吐音咬合的位置。",
    "drill": "先各吹一拍对比两个音，再把两个音放回选定的短句。",
    "check": "我能区分两种指法，并让吐音准时。",
    "tempo": 54,
    "subdiv": 1
  },
  {
    "id": 41,
    "title": "茉莉花【二级考级】",
    "duration": "7:09",
    "watch": "听《茉莉花》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 42,
    "title": "紫竹调【二级考级】",
    "duration": "9:21",
    "watch": "听《紫竹调》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 43,
    "title": "苏武牧羊【二级考级】",
    "duration": "8:19",
    "watch": "听《苏武牧羊》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 44,
    "title": "小开门【二级考级】",
    "duration": "9:06",
    "watch": "听《小开门》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 45,
    "title": "句句双【二级考级】",
    "duration": "8:08",
    "watch": "听《句句双》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 46,
    "title": "筒音",
    "duration": "21:16",
    "watch": "先确认老师这段示范采用的筒音指法。",
    "drill": "对照自己的 F 调笛，辨认全按时的位置，再从一个熟悉的音开始慢吹。",
    "check": "我能说出当前练的是哪套指法。",
    "tempo": 0,
    "subdiv": 1
  },
  {
    "id": 47,
    "title": "筒音【2】五声音阶",
    "duration": "7:24",
    "watch": "找出这套筒音指法下五声音阶的次序。",
    "drill": "先上行再下行，各音两拍，只练最容易混淆的三个音。",
    "check": "下行时仍能记清指法和拍数。",
    "tempo": 54,
    "subdiv": 1
  },
  {
    "id": 48,
    "title": "筒音【3】“fa”“升fa”",
    "duration": "8:48",
    "watch": "观察 fa 与升 fa 在示范中的指法差别。",
    "drill": "先不吹交替摆出两套指法，再各吹两拍。",
    "check": "换指用的时间没有挤占下一拍。",
    "tempo": 52,
    "subdiv": 1
  },
  {
    "id": 49,
    "title": "筒音【4】三吐与双吐",
    "duration": "6:12",
    "watch": "比较同一句中三吐与双吐的分组。",
    "drill": "在基本拍上先念两下，再念三下，再选一个音慢吹两种分组。",
    "check": "两种分组都能接回下一个基本拍。",
    "tempo": 50,
    "subdiv": 1
  },
  {
    "id": 50,
    "title": "筒音【5】吐音与八度",
    "duration": "9:59",
    "watch": "听八度转换前后的吐音是否都清楚。",
    "drill": "先分别吹稳两个音，再慢速练八度连接，最后加吐音。",
    "check": "高低音转换后，第一个音头仍在拍点上。",
    "tempo": 52,
    "subdiv": 1
  },
  {
    "id": 51,
    "title": "金蛇狂舞【三级考级】",
    "duration": "14:36",
    "watch": "听《金蛇狂舞》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 52,
    "title": "花好月圆【三级考级】",
    "duration": "14:17",
    "watch": "听《花好月圆》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 53,
    "title": "高山青【三级考级】",
    "duration": "10:04",
    "watch": "听《高山青》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 54,
    "title": "一枝梅【三级考级】",
    "duration": "9:03",
    "watch": "听《一枝梅》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 55,
    "title": "卖菜【四级考级】",
    "duration": "17:40",
    "watch": "听《卖菜》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 56,
    "title": "卖菜—2【四级考级】",
    "duration": "18:38",
    "watch": "听《卖菜》时，挑出本集示范中最容易犹豫的换指，留意它前后各一个音。",
    "drill": "只练换指前、换指处和换指后的三个音，再接回原句。",
    "check": "换指后我仍能跟上下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 57,
    "title": "卖菜—3【四级考级】",
    "duration": "11:01",
    "watch": "听《卖菜》时，找一处想换气的位置，听前一句的收尾和后一句的开头。",
    "drill": "先用手拍出两句之间的间隔，再持笛练句尾、换气和重进。",
    "check": "换气后的音能够准时接上。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 58,
    "title": "卖菜—4【四级考级】",
    "duration": "12:17",
    "watch": "听《卖菜》时，找出一组较密的音，听它归在哪个基本拍里。",
    "drill": "把较密的一拍单独慢练，然后连上前后各一拍。",
    "check": "音符较多的一拍没有越过下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 59,
    "title": "卖菜—5【四级考级】",
    "duration": "9:41",
    "watch": "听《卖菜》时，听各句怎样连起来，记住最容易加快的地方。",
    "drill": "连吹两个短句，只在每句开头核对基本拍，再把两句完整接起来。",
    "check": "前句收尾和后句开头都能跟上同一个脉搏。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 60,
    "title": "欢乐歌【四级考级】",
    "duration": "27:54",
    "watch": "听《欢乐歌》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 61,
    "title": "欢乐歌—2【四级考级】",
    "duration": "12:06",
    "watch": "听《欢乐歌》时，挑出本集示范中最容易犹豫的换指，留意它前后各一个音。",
    "drill": "只练换指前、换指处和换指后的三个音，再接回原句。",
    "check": "换指后我仍能跟上下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 62,
    "title": "欢乐歌—3【四级考级】",
    "duration": "9:00",
    "watch": "听《欢乐歌》时，找一处想换气的位置，听前一句的收尾和后一句的开头。",
    "drill": "先用手拍出两句之间的间隔，再持笛练句尾、换气和重进。",
    "check": "换气后的音能够准时接上。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 63,
    "title": "欢乐歌—4【四级考级】",
    "duration": "7:51",
    "watch": "听《欢乐歌》时，找出一组较密的音，听它归在哪个基本拍里。",
    "drill": "把较密的一拍单独慢练，然后连上前后各一拍。",
    "check": "音符较多的一拍没有越过下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 64,
    "title": "欢乐歌（曲目演示）",
    "duration": "6:10",
    "watch": "先听一遍《欢乐歌》的完整演示，记下你最想模仿的一句。",
    "drill": "第二遍只在这句打拍，听完用自己的速度吹一次，然后再回视频对照句尾。",
    "check": "我能指出自己的句尾与示范在节奏上的一个相同点或差别。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 65,
    "title": "赶路【四级考级】",
    "duration": "8:54",
    "watch": "听《赶路》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 66,
    "title": "赶路—2【四级考级】",
    "duration": "9:13",
    "watch": "听《赶路》时，挑出本集示范中最容易犹豫的换指，留意它前后各一个音。",
    "drill": "只练换指前、换指处和换指后的三个音，再接回原句。",
    "check": "换指后我仍能跟上下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 67,
    "title": "赶路—3【四级考级】",
    "duration": "11:32",
    "watch": "听《赶路》时，找一处想换气的位置，听前一句的收尾和后一句的开头。",
    "drill": "先用手拍出两句之间的间隔，再持笛练句尾、换气和重进。",
    "check": "换气后的音能够准时接上。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 68,
    "title": "赶路—4【四级考级】",
    "duration": "6:13",
    "watch": "听《赶路》时，找出一组较密的音，听它归在哪个基本拍里。",
    "drill": "把较密的一拍单独慢练，然后连上前后各一拍。",
    "check": "音符较多的一拍没有越过下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 69,
    "title": "赶路（曲目演示）",
    "duration": "4:17",
    "watch": "先听一遍《赶路》的完整演示，记下你最想模仿的一句。",
    "drill": "第二遍只在这句打拍，听完用自己的速度吹一次，然后再回视频对照句尾。",
    "check": "我能指出自己的句尾与示范在节奏上的一个相同点或差别。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 70,
    "title": "姑苏行【五级考级】",
    "duration": "18:04",
    "watch": "听《姑苏行》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 71,
    "title": "姑苏行—2【五级考级】",
    "duration": "11:33",
    "watch": "听《姑苏行》时，挑出本集示范中最容易犹豫的换指，留意它前后各一个音。",
    "drill": "只练换指前、换指处和换指后的三个音，再接回原句。",
    "check": "换指后我仍能跟上下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 72,
    "title": "姑苏行—3【五级考级】",
    "duration": "18:29",
    "watch": "听《姑苏行》时，找一处想换气的位置，听前一句的收尾和后一句的开头。",
    "drill": "先用手拍出两句之间的间隔，再持笛练句尾、换气和重进。",
    "check": "换气后的音能够准时接上。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 73,
    "title": "姑苏行—4【五级考级】",
    "duration": "12:14",
    "watch": "听《姑苏行》时，找出一组较密的音，听它归在哪个基本拍里。",
    "drill": "把较密的一拍单独慢练，然后连上前后各一拍。",
    "check": "音符较多的一拍没有越过下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 74,
    "title": "姑苏行—5【五级考级】",
    "duration": "5:04",
    "watch": "听《姑苏行》时，听各句怎样连起来，记住最容易加快的地方。",
    "drill": "连吹两个短句，只在每句开头核对基本拍，再把两句完整接起来。",
    "check": "前句收尾和后句开头都能跟上同一个脉搏。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 75,
    "title": "姑苏行（曲目演示）",
    "duration": "6:26",
    "watch": "先听一遍《姑苏行》的完整演示，记下你最想模仿的一句。",
    "drill": "第二遍只在这句打拍，听完用自己的速度吹一次，然后再回视频对照句尾。",
    "check": "我能指出自己的句尾与示范在节奏上的一个相同点或差别。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 76,
    "title": "扬鞭催马运粮忙【五级考级】",
    "duration": "14:57",
    "watch": "听《扬鞭催马运粮忙》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 77,
    "title": "扬鞭催马运粮忙—2【五级考级】",
    "duration": "8:55",
    "watch": "听《扬鞭催马运粮忙》时，挑出本集示范中最容易犹豫的换指，留意它前后各一个音。",
    "drill": "只练换指前、换指处和换指后的三个音，再接回原句。",
    "check": "换指后我仍能跟上下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 78,
    "title": "扬鞭催马运粮忙—3【五级考级】",
    "duration": "15:28",
    "watch": "听《扬鞭催马运粮忙》时，找一处想换气的位置，听前一句的收尾和后一句的开头。",
    "drill": "先用手拍出两句之间的间隔，再持笛练句尾、换气和重进。",
    "check": "换气后的音能够准时接上。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 79,
    "title": "扬鞭催马运粮忙—4【五级考级】",
    "duration": "9:44",
    "watch": "听《扬鞭催马运粮忙》时，找出一组较密的音，听它归在哪个基本拍里。",
    "drill": "把较密的一拍单独慢练，然后连上前后各一拍。",
    "check": "音符较多的一拍没有越过下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 80,
    "title": "扬鞭催马运粮忙（曲目演示）",
    "duration": "4:35",
    "watch": "先听一遍《扬鞭催马运粮忙》的完整演示，记下你最想模仿的一句。",
    "drill": "第二遍只在这句打拍，听完用自己的速度吹一次，然后再回视频对照句尾。",
    "check": "我能指出自己的句尾与示范在节奏上的一个相同点或差别。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 81,
    "title": "塔塔尔族舞曲【五级考级】",
    "duration": "9:28",
    "watch": "听《塔塔尔族舞曲》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 82,
    "title": "塔塔尔族舞曲—2【五级考级】",
    "duration": "8:59",
    "watch": "听《塔塔尔族舞曲》时，挑出本集示范中最容易犹豫的换指，留意它前后各一个音。",
    "drill": "只练换指前、换指处和换指后的三个音，再接回原句。",
    "check": "换指后我仍能跟上下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 83,
    "title": "塔塔尔族舞曲——3【五级考级】",
    "duration": "7:58",
    "watch": "听《塔塔尔族舞曲》时，找一处想换气的位置，听前一句的收尾和后一句的开头。",
    "drill": "先用手拍出两句之间的间隔，再持笛练句尾、换气和重进。",
    "check": "换气后的音能够准时接上。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 84,
    "title": "塔塔尔族舞曲（曲目演示）",
    "duration": "4:00",
    "watch": "先听一遍《塔塔尔族舞曲》的完整演示，记下你最想模仿的一句。",
    "drill": "第二遍只在这句打拍，听完用自己的速度吹一次，然后再回视频对照句尾。",
    "check": "我能指出自己的句尾与示范在节奏上的一个相同点或差别。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 85,
    "title": "五梆子【六级考级】",
    "duration": "13:56",
    "watch": "听《五梆子》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 86,
    "title": "五梆子—2【六级考级】",
    "duration": "8:49",
    "watch": "听《五梆子》时，挑出本集示范中最容易犹豫的换指，留意它前后各一个音。",
    "drill": "只练换指前、换指处和换指后的三个音，再接回原句。",
    "check": "换指后我仍能跟上下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 87,
    "title": "五梆子—3【六级考级】",
    "duration": "6:16",
    "watch": "听《五梆子》时，找一处想换气的位置，听前一句的收尾和后一句的开头。",
    "drill": "先用手拍出两句之间的间隔，再持笛练句尾、换气和重进。",
    "check": "换气后的音能够准时接上。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 88,
    "title": "五梆子—4【六级考级】",
    "duration": "7:11",
    "watch": "听《五梆子》时，找出一组较密的音，听它归在哪个基本拍里。",
    "drill": "把较密的一拍单独慢练，然后连上前后各一拍。",
    "check": "音符较多的一拍没有越过下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 89,
    "title": "五梆子（曲目演示）",
    "duration": "3:46",
    "watch": "先听一遍《五梆子》的完整演示，记下你最想模仿的一句。",
    "drill": "第二遍只在这句打拍，听完用自己的速度吹一次，然后再回视频对照句尾。",
    "check": "我能指出自己的句尾与示范在节奏上的一个相同点或差别。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 90,
    "title": "喜相逢【六级考级】",
    "duration": "14:25",
    "watch": "听《喜相逢》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 91,
    "title": "喜相逢—2【六级考级】",
    "duration": "5:14",
    "watch": "听《喜相逢》时，挑出本集示范中最容易犹豫的换指，留意它前后各一个音。",
    "drill": "只练换指前、换指处和换指后的三个音，再接回原句。",
    "check": "换指后我仍能跟上下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 92,
    "title": "喜相逢—3【六级考级】",
    "duration": "6:48",
    "watch": "听《喜相逢》时，找一处想换气的位置，听前一句的收尾和后一句的开头。",
    "drill": "先用手拍出两句之间的间隔，再持笛练句尾、换气和重进。",
    "check": "换气后的音能够准时接上。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 93,
    "title": "喜相逢—4【六级考级】",
    "duration": "8:16",
    "watch": "听《喜相逢》时，找出一组较密的音，听它归在哪个基本拍里。",
    "drill": "把较密的一拍单独慢练，然后连上前后各一拍。",
    "check": "音符较多的一拍没有越过下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 94,
    "title": "喜相逢（曲目演示）",
    "duration": "3:34",
    "watch": "先听一遍《喜相逢》的完整演示，记下你最想模仿的一句。",
    "drill": "第二遍只在这句打拍，听完用自己的速度吹一次，然后再回视频对照句尾。",
    "check": "我能指出自己的句尾与示范在节奏上的一个相同点或差别。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 95,
    "title": "行街【六级考级】",
    "duration": "20:11",
    "watch": "听《行街》时，挑一句最容易跟唱的，听它从第几拍进入。",
    "drill": "把这一句唱两遍，手上同时打基本拍，再只吹第一个乐句。",
    "check": "同一句连做两次，我都能在约定的拍子进入。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 96,
    "title": "行街—2【六级考级】",
    "duration": "11:33",
    "watch": "听《行街》时，挑出本集示范中最容易犹豫的换指，留意它前后各一个音。",
    "drill": "只练换指前、换指处和换指后的三个音，再接回原句。",
    "check": "换指后我仍能跟上下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 97,
    "title": "行街—3【六级考级】",
    "duration": "7:56",
    "watch": "听《行街》时，找一处想换气的位置，听前一句的收尾和后一句的开头。",
    "drill": "先用手拍出两句之间的间隔，再持笛练句尾、换气和重进。",
    "check": "换气后的音能够准时接上。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 98,
    "title": "行街—4【六级考级】",
    "duration": "8:05",
    "watch": "听《行街》时，找出一组较密的音，听它归在哪个基本拍里。",
    "drill": "把较密的一拍单独慢练，然后连上前后各一拍。",
    "check": "音符较多的一拍没有越过下一拍。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 99,
    "title": "行街—5【六级考级】",
    "duration": "5:14",
    "watch": "听《行街》时，听各句怎样连起来，记住最容易加快的地方。",
    "drill": "连吹两个短句，只在每句开头核对基本拍，再把两句完整接起来。",
    "check": "前句收尾和后句开头都能跟上同一个脉搏。",
    "tempo": 56,
    "subdiv": 1
  },
  {
    "id": 100,
    "title": "行街（曲目演示）",
    "duration": "6:44",
    "watch": "先听一遍《行街》的完整演示，记下你最想模仿的一句。",
    "drill": "第二遍只在这句打拍，听完用自己的速度吹一次，然后再回视频对照句尾。",
    "check": "我能指出自己的句尾与示范在节奏上的一个相同点或差别。",
    "tempo": 56,
    "subdiv": 1
  }
];
const chapters = [[1,9,'入门与单吐'],[10,20,'叠音、双吐与三吐'],[21,35,'装饰音与演奏技法'],[36,45,'入门曲目与二级曲目'],[46,54,'筒音与三级曲目'],[55,69,'四级曲目'],[70,84,'五级曲目'],[85,100,'六级曲目']];
const douyinLessons = [
  {
    "id": 1,
    "videoId": "7632291171166898106",
    "title": "笛子怎么吹响",
    "drill": "先找吹孔、膜孔和六个指孔，再对镜试吹，记住第一次稳定吹响时的角度。"
  },
  {
    "id": 2,
    "videoId": "7633033853364640881",
    "title": "持笛姿势",
    "drill": "对镜观察两手位置，放松手腕，把竹笛平稳地拿起、放下三次。"
  },
  {
    "id": 3,
    "videoId": "7633786068693009329",
    "title": "识谱与吹响 1、2、3",
    "drill": "对照视频里的三个指法图，依次试吹中音 1、2、3，注意指腹盖严。片尾显示指法图。"
  },
  {
    "id": 4,
    "videoId": "7634547598074479793",
    "title": "低音怎么吹",
    "drill": "从一个容易吹响的低音开始，用同样的持笛位置重复起音。"
  },
  {
    "id": 5,
    "videoId": "7635256277585460593",
    "title": "贴笛膜",
    "drill": "看清笛膜放置的方向和老师怎样调整松紧，再试吹同一个音作比较。"
  },
  {
    "id": 6,
    "videoId": "7636000261819530826",
    "title": "《龙的传人》",
    "drill": "先唱谱上的长短，再从第一句慢吹。留意低音 6 延长时仍要数拍。"
  },
  {
    "id": 7,
    "videoId": "7636757624570033585",
    "title": "新手常见问题",
    "drill": "选出自己遇到的一个问题，照着这段示范调整一次，再用相同动作复查。"
  },
  {
    "id": 8,
    "videoId": "7637486154976002545",
    "title": "腹式呼吸",
    "drill": "跟随示范体会吸气和呼气的动作，用一个舒适的长音试一次。"
  },
  {
    "id": 9,
    "videoId": "7638613510654622129",
    "title": "四短一长",
    "drill": "同一个音先短吹四次，再吹满四拍。保持基本拍不动，然后换到下一个音。"
  },
  {
    "id": 10,
    "videoId": "7639709787558636657",
    "title": "单吐与跟练",
    "drill": "用同一个音练均匀的吐音，听每一次音头是否都落在拍点上。"
  },
  {
    "id": 11,
    "videoId": "7640454689109494769",
    "title": "中音 4 和中音 5",
    "drill": "先分别吹稳两个音，再对照原片连起来换指。"
  },
  {
    "id": 12,
    "videoId": "7641213170413460581",
    "title": "《画皮》插曲",
    "drill": "在练习句里找出中音 5，先唱到它，再把前后两个音接起来。"
  },
  {
    "id": 13,
    "videoId": "7642306483733418170",
    "title": "《幻化人形》与中音 6",
    "drill": "先找到中音 6 的指法，再听原曲示范里第一次进入这个音的位置。"
  },
  {
    "id": 14,
    "videoId": "7643443321109801457",
    "title": "长音",
    "drill": "用能轻松吹稳的速度开始，记住一个长音从哪拍开始、哪拍结束。"
  },
  {
    "id": 15,
    "videoId": "7644162816311709625",
    "title": "《送别》",
    "drill": "先唱第一句，圈出中音 7 与高音 1，回到笛子上慢慢连接这两个音。"
  },
  {
    "id": 16,
    "videoId": "7645273488295860849",
    "title": "五声音阶与轻吐",
    "drill": "看清连线内的两个音，跟拍换指。在新的音组开始处练轻吐。"
  },
  {
    "id": 17,
    "videoId": "7646389578161813689",
    "title": "打音",
    "drill": "先练主音，再把打音放回示范里的位置，听下一拍是否准时。"
  },
  {
    "id": 18,
    "videoId": "7647504742533319027",
    "title": "《Eutopia》逐句练习",
    "drill": "选一句听两遍，先拍节奏，再跟视频吹一遍。"
  },
  {
    "id": 19,
    "videoId": "7648620958509615049",
    "title": "高音与八度练习",
    "drill": "分别吹响低处和高处的两个音，再慢慢做一次八度连接。"
  },
  {
    "id": 20,
    "videoId": "7649729751099965513",
    "title": "《大鱼》",
    "drill": "在原谱上找到一个适合自己的换气点，从换气前一小节练到下一句开头。"
  },
  {
    "id": 21,
    "videoId": "7650839236010397681",
    "title": "《生生世世爱》",
    "drill": "听清一个乐句的起音，先跟唱，再用慢速吹出同一句。"
  },
  {
    "id": 22,
    "videoId": "7653797562184582769",
    "title": "《你是风儿我是沙》",
    "drill": "跟随作者重发的这一集核对音高，先单练一行，再接下一行。"
  },
  {
    "id": 23,
    "videoId": "7653064995816023473",
    "title": "五大基本功练习曲",
    "drill": "分段练五声音阶、附点和后半拍进入，遇到 0 仍继续数拍。"
  },
  {
    "id": 24,
    "videoId": "7654180729991683722",
    "title": "《黄种人》",
    "drill": "分开练吐音和换气，各自吹顺后再试整句。"
  },
  {
    "id": 25,
    "videoId": "7655295613118318001",
    "title": "倚音",
    "drill": "先听准主音的落点，然后把倚音加入原来的节奏。"
  },
  {
    "id": 26,
    "videoId": "7656352625419785563",
    "title": "《星月神话》",
    "drill": "听一遍句尾的长音，再从前一拍接入，数满拍子后换气。"
  },
  {
    "id": 27,
    "videoId": "7657521893490650790",
    "title": "《若梦》",
    "drill": "先选两小节反复跟唱，确认句子的进拍位置，再回到竹笛上练。"
  },
  {
    "id": 28,
    "videoId": "7658592446825227953",
    "title": "竹笛常用技巧",
    "drill": "先吹出主旋律，然后选视频里的一种技巧加入同一个乐句。"
  },
  {
    "id": 29,
    "videoId": "7659734655054922122",
    "title": "《荒》上集",
    "drill": "从上集挑一个慢速乐句，先定下主音，再练装饰和音头。"
  },
  {
    "id": 30,
    "videoId": "7660846054376241649",
    "title": "《荒》下集",
    "drill": "跟下集示范练第二段，在两句相接处多重复一次。"
  }
];
for(const lesson of douyinLessons){if(CourseScores[lesson.id])lesson.score=CourseScores[lesson.id];}

function renderRelatedScores(){
  const related=el('related-scores'),day=score.courseDay;related.replaceChildren();related.hidden=![29,30].includes(day);
  if(related.hidden)return;
  const note=document.createElement('p');note.className='hint';note.textContent='《荒》分上下两课：上集含弱起与第一段，下集为第二段，末尾衔接第一段。';related.append(note);
  for(const n of [29,30]){const b=document.createElement('button');b.type='button';b.className='tap';b.textContent=(n===29?'上集 · 第一段':'下集 · 第二段')+(day===n?'（当前）':'');b.disabled=day===n;b.onclick=()=>openLocal(CourseScores[n],{course:'dy',lesson:n});related.append(b);}
}
function renderBuiltins(){
 const query=el('library-search').value.trim().toLowerCase();
 const entries=Object.values(CourseScores).filter(s=>(!favoritesOnly||LocalPractice.scoreMeta(s.id).favorite)&&(s.title+' '+s.courseDay).toLowerCase().includes(query));
 el('builtin-count').textContent=`内置课程谱 · ${entries.length} 份 · 离线可用`;
 el('builtin-list').replaceChildren(...entries.map(s=>{
  const row=document.createElement('div');row.className='builtin-row';
  const open=document.createElement('button');open.className='builtin-open';const title=document.createElement('b');title.textContent=s.title;const meta=document.createElement('small');meta.textContent=`抖音第 ${s.courseDay} 天 · ${s.bars.length} ${s.unit} · 本课完整谱`;open.append(title,meta);open.onclick=()=>openLocal(s,{course:'dy',lesson:s.courseDay});
  const star=document.createElement('button'),saved=LocalPractice.scoreMeta(s.id).favorite;star.textContent=saved?'★':'☆';star.setAttribute('aria-label',(saved?'取消收藏 ':'收藏 ')+s.title+'（内置）');star.onclick=()=>{LocalPractice.setScoreMeta(s.id,{favorite:!saved});renderBuiltins();};row.append(open,star);return row;
 }));
}
el('jump').onchange=()=>{el('jump').dataset.target=el('jump').value;stop();el('loop').value='all';el('range').hidden=true;startBar=targetBar=Number(el('jump').dataset.target);idle();el('bars').children[targetBar].scrollIntoView({block:'nearest'});};
el('copy-score').onclick=async()=>{
 try{const copy=JSON.parse(JSON.stringify(score));copy.id='copy-'+Date.now();copy.title+=' · 我的副本';copy.builtin=false;copy.kind='paper';copy.created=Date.now();copy.origin={course:'dy',lesson:score.courseDay};await ScoreLibrary.put(copy);await refreshLibrary();beginEdit(copy);}catch(e){el('notice').textContent='保存副本失败，请重试。';}
};
el('image-zoom').onchange=()=>{el('scoreimage').style.width=el('image-zoom').value+'%';};

let sourceLesson=null,sourcePage=0;
function sourceKey(){return 'source-'+sourceLesson.course+'-'+sourceLesson.lesson;}
function showSourcePage(n){
  if(!sourceLesson)return;sourcePage=Math.max(0,Math.min(sourceLesson.pages.length-1,n));const item=sourceLesson.pages[sourcePage];
  el('source-page').value=String(sourcePage);el('source-prev').disabled=sourcePage===0;el('source-next').disabled=sourcePage===sourceLesson.pages.length-1;
  el('source-error').textContent='';el('source-image').src=item.image;el('source-caption').textContent=`第 ${sourcePage+1} / ${sourceLesson.pages.length} 页 · 原片 ${item.time} · ${item.caption||'本课谱面'}`;
  el('source-viewport').scrollTop=el('source-viewport').scrollLeft=0;const url=item.url||sourceLesson.url;el('source-link').href=url+(url.includes('?')?'&':'?')+'t='+item.seconds;
  LocalPractice.setScoreMeta(sourceKey(),{page:sourcePage,opened:Date.now()});
}
function openSource(item){
  sourceLesson=item;const meta=LocalPractice.scoreMeta(sourceKey());navigate('source');el('source-title').textContent=item.title;el('source-course').textContent=(item.course==='bili'?'B 站第 ':'抖音第 ')+item.lesson+(item.course==='bili'?' 课':' 天');
  el('source-summary').textContent=item.note;el('source-page').replaceChildren(...item.pages.map((p,i)=>new Option('第 '+(i+1)+' 页',String(i))));
  el('source-zoom').value='100';el('source-image').style.width='100%';el('source-meter').value=meta.meter||item.meter||'4/4';el('meter').value=el('source-meter').value;
  setSpeed(meta.tempo||item.bpm||60);el('source-count').checked=el('count').checked;showSourcePage(Number(meta.page)||0);idle();
}
function renderSourceLibrary(){
  const query=el('library-search').value.trim().toLocaleLowerCase();const items=Object.values(CourseSources).filter(s=>s.pages.length&&(!favoritesOnly||LocalPractice.scoreMeta('source-'+s.course+'-'+s.lesson).favorite)&&(s.title+' '+s.lesson).toLocaleLowerCase().includes(query));
  el('source-library-count').textContent=`B 站原谱 · ${items.length} 课 · 离线查看`;
  el('source-library').replaceChildren(...items.map(s=>{const row=document.createElement('div');row.className='builtin-row';const b=document.createElement('button');b.className='source-open';const title=document.createElement('b');title.textContent=s.title;const meta=document.createElement('small');meta.textContent=`B 站第 ${s.lesson} 课 · ${s.pages.length} 页原谱`;b.append(title,meta);b.onclick=()=>openSource(s);const favorite=document.createElement('button'),key='source-'+s.course+'-'+s.lesson,liked=LocalPractice.scoreMeta(key).favorite;favorite.textContent=liked?'★ 已收藏':'☆ 收藏';favorite.setAttribute('aria-label',(liked?'取消收藏 ':'收藏 ')+s.title);favorite.onclick=()=>{LocalPractice.setScoreMeta(key,{favorite:!liked});renderSourceLibrary();};row.append(b,favorite);return row;}));
}
el('source-image').onerror=()=>el('source-error').textContent='此谱页未能读取，请重新打开；可从原视频入口核对。';
el('source-prev').onclick=()=>showSourcePage(sourcePage-1);el('source-next').onclick=()=>showSourcePage(sourcePage+1);el('source-page').onchange=()=>showSourcePage(Number(el('source-page').value));el('source-zoom').onchange=()=>el('source-image').style.width=el('source-zoom').value+'%';
el('source-meter').onchange=()=>{stop();el('meter').value=el('source-meter').value;LocalPractice.setScoreMeta(sourceKey(),{meter:el('meter').value});};
el('source-count').onchange=()=>{el('count').checked=el('source-count').checked;save();};el('source-speed').onchange=()=>{LocalPractice.setScoreMeta(sourceKey(),{tempo});save();};
el('source-back').onclick=()=>{chooseCourse(sourceLesson.course,false);selectLesson(sourceLesson.lesson);navigate('lessons');};
el('to-source').onclick=()=>openSource(CourseSources[courseId+'-'+progress[courseId].current]);
el('source-import').onclick=()=>{stop();const item=sourceLesson.pages[sourcePage];pendingImport={kind:'paper',origin:{course:sourceLesson.course,lesson:sourceLesson.lesson},name:sourceLesson.title+' · 第 '+(sourcePage+1)+' 页',image:item.image};el('preview-sheet').src=item.image;el('review-name').value=pendingImport.name;el('edit-paper').open=false;el('read-status').textContent='对照原课检查全部谱行、音高和时值后保存。';el('read-paper').disabled=false;el('paper-bars').value=4;el('paper-meter').value=parseInt(el('source-meter').value);el('notation').value='';el('back').textContent='‹ 返回本课';navigate('review');el('xml-options').hidden=true;el('paper-options').hidden=false;el('review-summary').textContent='';editorMessage('');el('accept').disabled=false;};
const stores={bili:'zhupai.lesson-progress.v1',dy:'zhupai.douyin30-progress.v1'};
const groups={bili:chapters,dy:[[1,10,'吹响、持笛与单吐'],[11,20,'音阶与曲目'],[21,30,'基本功与技巧']]};
const courses={bili:lessons,dy:douyinLessons};
const progress={bili:{current:1,completed:new Set()},dy:{current:1,completed:new Set()}};
let courseId='bili';
function getProgress(id){const p=progress[id];return {current:p.current,completed:[...p.completed]};}
function readProgress(id,value){
  if(!value||!Number.isInteger(value.current)||!courses[id][value.current-1])return;
  progress[id].current=value.current;
  progress[id].completed=new Set((Array.isArray(value.completed)?value.completed:[]).filter(n=>Number.isInteger(n)&&n>0&&n<=courses[id].length));
}
function saveProgress(){
  try{localStorage.setItem(stores[courseId],JSON.stringify(getProgress(courseId)));localStorage.setItem('zhupai.active-course',courseId);}catch{}
  save();
}
function toggleCatalog(open){
  el('catalog').hidden=!open;el('directory').setAttribute('aria-expanded',String(open));el('directory').textContent=open?'收起目录':'课程目录';
}
function fillChapter(i){
  const [a,b]=groups[courseId][i],p=progress[courseId],isDy=courseId==='dy';
  el('entries').replaceChildren(...courses[courseId].slice(a-1,b).map(lesson=>{
    const item=document.createElement('button');item.type='button';
    item.textContent=`${lesson.id}. ${lesson.title}${isDy&&lesson.score?'　♫':''}${p.completed.has(lesson.id)?'　✓':''}`;
    if(lesson.id===p.current)item.setAttribute('aria-current','step');
    item.onclick=()=>selectLesson(lesson.id);return item;
  }));
}
function showLessonSheets(){
  const items=lessonSheets.filter(item=>item.origin.course===courseId&&item.origin.lesson===progress[courseId].current);
  el('lesson-sheets').replaceChildren(...items.map(item=>{const button=document.createElement('button');button.className='tap';button.textContent='跟练我的谱 · '+item.title;button.onclick=()=>openLocal(item,item.origin);return button;}));
}
el('import-lesson').onclick=()=>{importOrigin={course:courseId,lesson:progress[courseId].current};el('lesson-import-error').textContent='';PracticeDevice.pick('paper');};
function showLesson(id){
  const p=progress[courseId],list=courses[courseId],lesson=list[id-1],isDy=courseId==='dy';
  p.current=id;showLessonSheets();el('lesson-import-error').textContent='';
  const group=groups[courseId].findIndex(([a,b])=>a<=id&&id<=b);
  el('chapter').value=String(group);fillChapter(group);
  el('lesson-num').textContent=isDy?`第 ${id} 天`:`第 ${id} 课 · ${lesson.duration}`;
  el('course-progress').max=list.length;el('course-progress').value=p.completed.size;
  el('done-count').textContent=`已完成 ${p.completed.size} / ${list.length}`;
  el('lesson-title').textContent=lesson.title;el('done').checked=p.completed.has(id);
  el('original').href=isDy?`https://www.douyin.com/video/${lesson.videoId}`:`${courseURL}?p=${id}`;
  el('original').setAttribute('aria-label',`打开${isDy?'抖音':'哔哩哔哩'}第 ${id} 集：${lesson.title}`);
  const hasSheet=isDy&&!!lesson.score;
  el('watch').textContent=isDy?(id===9?'听老师从四个短音转到长音，留意声音有没有在第四拍前变弱。':lesson.drill):lesson.watch;
  el('drillheading').textContent=hasSheet?'本课练习谱':'配套练习';
  const drills={1:'对镜试吹，找到能稳定出声的角度后再重复三次。',2:'放下再拿起笛子，检查拇指支撑与手腕。',3:'对照视频逐个按孔，再从 1 换到 2、3。',4:'对照低音指法，逐个检查指孔是否盖严。',5:'贴好笛膜后试吹同一个音，比较调整前后的声音。',7:'针对一个问题做调整，再试吹同一个音。',8:'跟老师做一次呼吸，用舒适的气量吹一个长音。',11:'先看老师的指法图，交替试吹中音 4、5。',14:'打开节拍器，任选一个舒适音，数拍吹长音。'};
  el('drill').textContent=hasSheet?lesson.score.tip:isDy?drills[id]:lesson.drill;
  el('check').textContent=isDy?(hasSheet?'再切到只听节拍慢吹一遍。进音、换音和句尾能落回相同的拍点吗？':'移开视频，自己再做一遍本课动作，再回看老师的示范。'):lesson.check;
  el('excerpt').hidden=!hasSheet;
  el('excerpt').textContent=hasSheet?`${lesson.score.scope} · 原片约 ${lesson.score.time} · ${lesson.score.bars.length} ${lesson.score.unit}`:'';
  const freeTempo=isDy?([3,4,8,11,14].includes(id)?60:0):lesson.tempo;
  el('to-drill').hidden=!hasSheet&&!freeTempo;
  el('to-drill').textContent=hasSheet?`跟谱练习 · ${lesson.score.scope}`:`节拍辅助 · ${freeTempo} BPM`;
  const original=CourseSources[courseId+'-'+id];el('to-source').hidden=!original||!original.pages.length;el('to-source').textContent=original?`看原谱跟拍 · ${original.pages.length} 页`:'';if(!isDy){el('excerpt').hidden=false;el('excerpt').textContent=original?original.note:'本课谱面尚未完成校订，可导入自己的谱图。';}
  el('previous').disabled=id===1;el('next').disabled=id===list.length;
}
function chooseCourse(id,persist=true){
  courseId=id;const isDy=id==='dy';
  all('[data-course]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.course===id)));
  el('series').textContent=isDy?'30 天从零学笛子':'从零开始学竹笛';
  el('author').textContent=isDy?'牧野笛 · 30天从0-1学笛子':'新爱琴出品 · 杜子华主讲';
  el('chapter').replaceChildren(...groups[id].map(([a,b,name],i)=>new Option(`${a}–${b}　${name}`,String(i))));
  toggleCatalog(false);showLesson(progress[id].current);if(persist)saveProgress();
}
function selectLesson(id){showLesson(id);q('[data-page="lessons"]').scrollTop=0;toggleCatalog(false);saveProgress();}
all('[data-course]').forEach(btn=>btn.onclick=()=>chooseCourse(btn.dataset.course));
el('chapter').onchange=()=>fillChapter(Number(el('chapter').value));el('directory').onclick=()=>toggleCatalog(el('catalog').hidden);
el('previous').onclick=()=>selectLesson(progress[courseId].current-1);el('next').onclick=()=>selectLesson(progress[courseId].current+1);
el('done').onchange=()=>{
  const p=progress[courseId];if(el('done').checked)p.completed.add(p.current);else p.completed.delete(p.current);
  showLesson(p.current);saveProgress();LocalPractice.record({mode:'课程',title:(courseId==='dy'?'抖音第 ':'B站第 ')+p.current+(courseId==='dy'?' 天':' 课'),detail:el('lesson-title').textContent+(el('done').checked?' 已完成':' 已取消完成')});renderRecords();
};
el('to-drill').onclick=()=>{
  const id=progress[courseId].current,lesson=courses[courseId][id-1];
  if(courseId==='dy'&&lesson.score){
    openLocal(lesson.score,{course:'dy',lesson:id});setSpeed(60);el('count').checked=true;navigate('score');
  }else{
    navigate('free');setSpeed(lesson.tempo||60);el('meter').value='4/4';el('div').value=String(lesson.subdiv||1);el('count').checked=true;
    el('backlesson').hidden=false;el('backlesson').textContent=`‹ 返回${courseId==='dy'?`抖音第 ${id} 天`:`第 ${id} 课`}`;
    q('.free-controls h2').textContent='本课跟拍';q('[data-page="free"] .sub').textContent=lesson.drill;idle();
  }
};
el('backlesson').onclick=()=>navigate('lessons');
el('backscore').onclick=()=>{if(localOrigin){chooseCourse(localOrigin.course,false);selectLesson(localOrigin.lesson);}else if(scoreDay){chooseCourse('dy',false);selectLesson(scoreDay);}navigate('lessons');};
try{
  for(const id of ['bili','dy'])readProgress(id,JSON.parse(localStorage.getItem(stores[id])));
  if(localStorage.getItem('zhupai.active-course')==='dy')courseId='dy';
}catch{}
const linkedDay=/^#douyin\/(\d{1,2})$/.exec(location.hash);
if(location.hash==='#douyin'||(linkedDay&&courses.dy[Number(linkedDay[1])-1])){courseId='dy';if(linkedDay)progress.dy.current=Number(linkedDay[1]);}
const presets={long:{title:'长音练拍',tip:'选一个舒适的音，跟随拍点稳定吹奏。',bpm:60,div:'1'},tongue:{title:'吐音练拍',tip:'先慢速练清晰的起音，每拍两下，保持均匀。',bpm:72,div:'2'},scale:{title:'音阶练拍',tip:'先一拍一音慢练，换指时保持拍点稳定。',bpm:80,div:'1'}};
let currentPreset='long',sessionTicker=0,sessionStarted=false,sessionBeginQueued=false,sessionCheckpoint=0;
function formatDuration(seconds){const n=Math.max(0,Math.floor(seconds));return Math.floor(n/60)+':'+String(n%60).padStart(2,'0');}
function applyPresetCopy(){q('.free-controls h2').textContent=presets[currentPreset].title;q('.free-controls .sub').textContent=presets[currentPreset].tip;}
function setFocus(value){q('.phone').classList.toggle('score-focus',value);el('focus').textContent=value?'退出专注':'专注看谱';el('focus').setAttribute('aria-pressed',String(value));el('source-focus').textContent=value?'退出专注':'专注看原谱';el('source-focus').setAttribute('aria-pressed',String(value));}
el('focus').onclick=el('source-focus').onclick=()=>setFocus(!q('.phone').classList.contains('score-focus'));
all('[data-preset]').forEach(btn=>btn.onclick=()=>{stop();currentPreset=btn.dataset.preset;applyPresetCopy();setSpeed(presets[currentPreset].bpm);el('div').value=presets[currentPreset].div;el('meter').value='4/4';el('backlesson').hidden=true;all('[data-preset]').forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));idle();save();});
function beginSession(){
  sessionStarted=true;sessionCheckpoint=0;
  LocalPractice.begin({mode:page==='source'?'原谱跟拍':page==='free'?'自由练拍':'跟谱练习',title:page==='source'?sourceLesson.title:page==='free'?q('.free-controls h2').textContent:score.title,detail:`${tempo} BPM`});
  el('session-mode').textContent=page==='source'?'原谱跟拍':page==='free'?'自由练拍':'跟谱练习';
  sessionTicker=setInterval(()=>{el('session-time').textContent='本次 '+formatDuration(LocalPractice.elapsed());if(++sessionCheckpoint%5===0)LocalPractice.checkpoint();renderDashboard();},1000);
}
function finishSession(){
  if(!sessionStarted)return;sessionStarted=false;clearInterval(sessionTicker);
  el('session-time').textContent='本次 '+formatDuration(LocalPractice.elapsed());
  if(page==='score'&&score.id)LocalPractice.setScoreMeta(score.id,{bar:targetBar,tempo,opened:Date.now()});
  LocalPractice.finish();renderDashboard();
}
function renderDashboard(){
  const stats=LocalPractice.stats(),goal=LocalPractice.goal();
  el('today-time').textContent=formatDuration(stats.today);el('goal-label').textContent='/ '+goal+' 分钟';el('goal-progress').max=goal*60;el('goal-progress').value=Math.min(stats.today,goal*60);el('goal-state').textContent=stats.today>=goal*60?'今日目标已完成 ✓':'慢慢来，稳稳练';
  el('stat-today').textContent=(stats.today/60).toFixed(1);el('stat-total').textContent=(stats.total/60).toFixed(1);el('stat-streak').textContent=stats.streak;
  el('week-total').textContent='共 '+(stats.week.reduce((s,d)=>s+d.seconds,0)/60).toFixed(1)+' 分钟';
  const max=Math.max(goal*60,...stats.week.map(d=>d.seconds));
  el('week').replaceChildren(...stats.week.map(d=>{const col=document.createElement('div');col.className='week-day';const number=document.createElement('small');number.textContent=(d.seconds/60).toFixed(1);const meter=document.createElement('progress');meter.max=max;meter.value=d.seconds;meter.setAttribute('aria-label','周'+d.label+'，'+number.textContent+'分钟');const label=document.createElement('span');label.textContent='周'+d.label;col.append(number,meter,label);return col;}));
  const last=[...libraryItems,...Object.values(CourseScores)].find(i=>i.id===LocalPractice.lastScore());el('resume-score').hidden=!last;if(last){const meta=LocalPractice.scoreMeta(last.id);el('resume-label').textContent=last.title+' · 第 '+Math.min(last.bars.length,1+(Number(meta.bar)||0))+' 小节';}
  el('resume-course').textContent=(courseId==='dy'?'抖音 · 第 ':'B站 · 第 ')+progress[courseId].current+(courseId==='dy'?' 天':' 课');
}
el('view-records').onclick=()=>navigate('records');el('resume-lesson').onclick=()=>navigate('lessons');el('resume-score').onclick=()=>{const item=[...libraryItems,...Object.values(CourseScores)].find(i=>i.id===LocalPractice.lastScore());if(item)openLocal(item);};
chooseCourse(courseId,false);loadScore(originalScore);renderProfile();renderRecords();

bindPreferences();PracticeFeedback.init();navigate('free');restoreSettings();refreshLibrary();
})();
