'use strict';
// Each note is [degree, sixteenthTicks, octave, label, midi?, continuation?, ornaments?].
// Slurs connect different pitches; ties connect the same pitch without a new attack.
window.FluteNotation = (() => {
  const ns='http://www.w3.org/2000/svg';
  function span(cls,text){const s=document.createElement('span');s.className=cls;if(text)s.textContent=text;return s;}
  function note(data){
    const [v,ticks,oct=0,label='',,held=false,orn={}]=data;
    const n=span('note');
    const dots=ticks===1.5||ticks===3||ticks===6?1:ticks===7?2:0;
    const beams=ticks<1?3:ticks<2?2:ticks<4?1:0;
    const pitch=span('pitch',v==='—'?'—':v);n.append(pitch);
    if(dots)n.append(span('augmentation','·'.repeat(dots)));
    if(v!=='—'&&ticks>=8)n.append(span('duration-dashes',' —'.repeat(Math.floor(ticks/4)-1)));
    if(oct&&v!=='0'&&v!=='—'){const d=span(oct>0?'octave-above':'octave-below','•'.repeat(Math.min(3,Math.abs(oct))));n.append(d);}
    if(beams){const beam=span('beams');beam.dataset.count=String(beams);n.append(beam);}
    if(orn.breath)n.append(span('breath','∨'));
    if(orn.grace)n.append(span('grace',orn.grace));
    if(orn.tongue)n.classList.add('tongued');
    if(label)n.append(span('technique',label));
    n.setAttribute('aria-label',(oct>0?'高音':oct<0?'低音':'')+(v==='0'?'休止':v==='—'||held?'延长':v)+'，'+ticks/4+'拍'+(label?'，'+label:'')+(orn.breath?'，换气':'')+(orn.grace?'，倚音'+orn.grace:''));
    return n;
  }
  function arcs(fig,barIndex,bar,slurs){
    const relevant=(slurs||[]).filter(a=>a.from[0]<=barIndex&&a.to[0]>=barIndex);
    if(!relevant.length)return;
    const svg=document.createElementNS(ns,'svg');svg.setAttribute('class','slur-layer');svg.setAttribute('viewBox','0 0 100 18');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');
    relevant.forEach(a=>{
      const x1=a.from[0]===barIndex?(a.from[1]+.5)*100/bar.length:0;
      const x2=a.to[0]===barIndex?(a.to[1]+.5)*100/bar.length:100;
      const path=document.createElementNS(ns,'path');path.setAttribute('d',`M ${x1} 15 Q ${(x1+x2)/2} -2 ${x2} 15`);path.setAttribute('class',a.type==='tie'?'tie-arc':'slur-arc');svg.append(path);
    });fig.append(svg);
  }
  function tiedFromPrevious(score,b,n){return(score.slurs||[]).some(a=>a.type==='tie'&&a.to[0]===b&&a.to[1]===n);}
  return{note,arcs,tiedFromPrevious};
})();
