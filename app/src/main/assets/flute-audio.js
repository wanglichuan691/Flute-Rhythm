'use strict';
// Offline, original synthesized flute timbre. This is not a sampled performance.
window.FluteAudio = (() => {
  const scale=[0,2,4,5,7,9,11];
  const frequency=midi=>440*Math.pow(2,(midi-69)/12);
  function pitch(score,note,register='standard') {
    if(note[0]==='0'||note[0]==='—')return null;
    if(Number.isFinite(note[4])&&(score.kind==='xml'||note[7]==='absolute'))return note[4];
    const degree=Number(note[0]);
    if(!Number.isInteger(degree)||degree<1||degree>7)return null;
    // Existing numbered scores store F4-based MIDI. Render one octave up for F bangdi.
    const midi=Number.isFinite(note[4])?note[4]:65+scale[degree-1]+12*(note[2]||0);
    return midi+(register==='lower'?0:12);
  }
  function compile(score,register='standard') {
    const events=[],lookup=new Map(),offsets=[0];let tick=0,previous=null;
    (score.bars||[]).forEach((bar,b)=>{
      bar.forEach((note,n)=>{
        const held=note[0]==='—'||note[5]===true;
        const midi=note[0]==='0'?null:held?previous:pitch(score,note,register);
        const e={note,midi,start:tick,end:tick+note[1],held,index:events.length,joined:false};
        events.push(e);lookup.set(b+':'+n,e);tick=e.end;previous=midi;
      });offsets.push(tick);
    });
    const arcs=(score.slurs||[]).map(a=>({type:a.type,from:lookup.get(a.from.join(':')),to:lookup.get(a.to.join(':'))})).filter(a=>a.from&&a.to);
    events.forEach((e,i)=>{
      const p=events[i-1];if(!p||p.midi===null||e.midi===null)return;
      const orn=e.note[6]||{},prevOrn=p.note[6]||{};
      const tied=arcs.some(a=>a.type==='tie'&&a.from.index<i&&i<=a.to.index&&a.from.midi===e.midi&&p.midi===e.midi&&events.slice(a.from.index,i).every(x=>x.midi===e.midi));
      const slurred=arcs.some(a=>a.type==='slur'&&a.from.index<i&&i<=a.to.index);
      e.joined=e.held||tied||slurred&&!orn.tongue&&!prevOrn.breath;
    });
    const frames=[];
    events.forEach((e,i)=>{
      const next=events[i+1];
      for(let t=e.start;t<e.end;t+=.5){
        const first=t===e.start,last=t+.5>=e.end;
        frames[Math.round(t*2)]={midi:e.midi,attack:first&&!e.joined,legato:first&&e.joined,release:last&&(!next||!next.joined),breath:!!(e.note[6]||{}).breath};
      }
    });
    return {frames,offsets,total:tick};
  }
  function createVoice(context,destination) {
    const osc=context.createOscillator(),env=context.createGain(),air=context.createBufferSource();
    const airFilter=context.createBiquadFilter(),airLevel=context.createGain(),lfo=context.createOscillator(),vibrato=context.createGain();
    // Harmonics provide a bright membrane-like edge; filtered noise adds breath.
    osc.setPeriodicWave(context.createPeriodicWave(new Float32Array(9),new Float32Array([0,1,.32,.16,.085,.045,.02,.012,.006])));
    const noise=context.createBuffer(1,context.sampleRate,context.sampleRate),data=noise.getChannelData(0);let seed=6927;
    for(let i=0;i<data.length;i++){seed=(1664525*seed+1013904223)>>>0;data[i]=(seed/4294967296)*2-1;}
    air.buffer=noise;air.loop=true;airFilter.type='bandpass';airFilter.frequency.value=2400;airFilter.Q.value=.7;airLevel.gain.value=.028;
    env.gain.value=0;osc.connect(env);air.connect(airFilter).connect(airLevel).connect(env);env.connect(destination);
    lfo.frequency.value=4.7;vibrato.gain.value=3.2;lfo.connect(vibrato).connect(osc.detune);
    osc.start();air.start();lfo.start();let ended=false,lastHz=0,tail=0;
    function render(frame,at,seconds,boundary=false,end=false) {
      if(ended)return;
      const g=env.gain;g.cancelScheduledValues(at);
      if(!frame||frame.midi===null){g.setValueAtTime(0,at);lastHz=0;return;}
      const hz=frequency(frame.midi),level=.28,attack=boundary||frame.attack||!lastHz;
      const rise=Math.min(.023,seconds*.26),finish=at+seconds-.0002;
      if(frame.legato&&!attack&&lastHz!==hz){osc.frequency.setValueAtTime(lastHz,at);osc.frequency.linearRampToValueAtTime(hz,at+Math.min(.009,seconds*.2));}
      else osc.frequency.setValueAtTime(hz,at);
      g.setValueAtTime(attack?0:level,at);if(attack)g.linearRampToValueAtTime(level,at+rise);
      if(frame.release||end){g.setValueAtTime(level,Math.max(at+rise,finish-Math.min(.024,seconds*.25)));g.linearRampToValueAtTime(0,finish);}
      else {g.setValueAtTime(level,finish);g.setValueAtTime(level,at+seconds+.03);g.linearRampToValueAtTime(0,at+seconds+.06);}
      // Each following tick replaces the watchdog fade, so a stalled scheduler cannot drone forever.
      tail=at+seconds+.07;lastHz=hz;
    }
    function stop(at=context.currentTime) {
      if(ended)return;ended=true;
      env.gain.cancelScheduledValues(at);env.gain.setValueAtTime(0,at);
      for(const n of [osc,air,lfo]){try{n.stop(at);}catch(_){}n.onended=()=>n.disconnect();}
      // Disconnect immediately for live stops; retain graph until a scheduled offline ending.
      if(at<=context.currentTime+.001)for(const n of [env,airFilter,airLevel,vibrato])n.disconnect();
      else osc.onended=()=>{for(const n of [osc,env,airFilter,airLevel,vibrato])n.disconnect();};
    }
    return {render,stop,get tail(){return tail;}};
  }
  return {pitch,frequency,compile,createVoice};
})();
