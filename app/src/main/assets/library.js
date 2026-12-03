'use strict';
// Score durations are in sixteenth notes. MIDI pitch preserves the file's accidentals.
window.ScoreLibrary = (() => {
  const notes = ['C','D','E','F','G','A','B'];
  const semitones = [0,2,4,5,7,9,11];
  const children = (node, name) => Array.from(node.children).filter(e => e.localName === name);
  const text = (node, name) => { const el=node.querySelector(name); return el ? el.textContent.trim() : ''; };
  function fail(message) { throw new Error(message); }
  function appendSpan(bar, symbol, duration, octave, mark, midi, continuation) {
    while(duration>0) {
      const length=duration===6||duration===3?duration:Math.min(duration,4);
      const isHold=continuation&&symbol!=='0';
      bar.push([isHold?'—':symbol,length,octave,isHold?'':mark,midi,isHold]);
      duration-=length; continuation=true;
    }
  }
  function readDocument(xml) {
    if(/<!ENTITY\s/i.test(xml))fail('文件含有不支持的 XML 实体。');
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    if(doc.querySelector('parsererror')||doc.documentElement.localName!=='score-partwise')fail('请选择分部式 MusicXML 文件（.musicxml、.xml 或 .mxl）。');
    const parts=children(doc.documentElement,'part');
    if(!parts.length)fail('没有找到可练习的声部。');
    const names=Array.from(doc.querySelectorAll('part-list > score-part'));
    return {doc,parts,names:parts.map((p,i)=>{const name=names.find(x=>x.id===p.id);return name&&text(name,'part-name')||'声部 '+(i+1);})};
  }
  function parsePart(input, index, fallback) {
    const part=input.parts[index],measures=children(part,'measure'),bars=[], meters=[], beatOffsets=[];
    if(measures.length>400)fail('请将乐谱拆为每段不超过 400 小节。');
    let divisions=1,meter=4,bpm=72,voice=null,transpose=0,totalNotes=0,initialTempo=null,hasTime=false,tiePitch=null;
    for(let i=0;i<measures.length;i++) {
      const m=measures[i],msg=(why)=>fail('第 '+(i+1)+' 小节'+why);
      const attr=m.querySelector('attributes');
      if(attr) {
        if(text(attr,'divisions'))divisions=Number(text(attr,'divisions'));
        const time=attr.querySelector('time');
        if(time){meter=Number(text(time,'beats'));if(text(time,'beat-type')!=='4'||!Number.isInteger(meter)||meter<1||meter>12)msg('的拍号暂不支持，请导出以四分音符为一拍的谱。');hasTime=true;}
        const trans=attr.querySelector('transpose');if(trans)transpose=Number(text(trans,'chromatic')||0)+12*Number(text(trans,'octave-change')||0);
      }
      if(!hasTime)msg('缺少拍号，请先在制谱软件中设置。');
      if(!(divisions>0))msg('缺少有效时值单位。');
      if(m.querySelector('backup,forward,chord,repeat,ending,sound[dacapo],sound[dalsegno],sound[tocoda]'))msg('含多声部、和弦或反复跳转，请先展开为单旋律再导入。');
      const speeds=Array.from(m.querySelectorAll('sound[tempo]')).map(s=>Number(s.getAttribute('tempo')));
      for(const n of speeds){if(!Number.isFinite(n)||n<=0)msg('的速度无效。');if(initialTempo!==null&&Math.abs(n-initialTempo)>.01)msg('含速度变化，请分段导出。');initialTempo=n;bpm=Math.min(300,Math.max(30,Math.round(n)));}
      const bar=[];let ticks=0;
      for(const note of children(m,'note')) {
        if(note.querySelector('grace'))continue;
        const v=text(note,'voice');if(v&&voice!==null&&voice!==v)msg('含多条旋律，请先选出单声部。');if(v)voice=v;
        const rest=note.querySelector('rest'),raw=text(note,'duration');
        const length=(!raw&&rest&&rest.getAttribute('measure')==='yes')?meter*4:Number(raw)*4/divisions;
        if(!Number.isInteger(length)||length<1||length>48)msg('的时值暂不支持。可导入十六分音符及其整数倍。');
        const key=notes.indexOf(text(note,'pitch > step')),oct=Number(text(note,'pitch > octave')),alt=Number(text(note,'pitch > alter')||0);
        if(!rest&&(key<0||!text(note,'pitch > octave')||!Number.isInteger(oct)||!Number.isInteger(alt)||Math.abs(alt)>2))msg('的音高暂不支持。');
        const midi=rest?0:(oct+1)*12+semitones[key]+alt+transpose;
        const types=Array.from(note.querySelectorAll('tie,tied')).map(t=>t.getAttribute('type'));const held=types.includes('stop');
        if(held&&tiePitch!==midi)msg('的延音线没有对应的起音。');
        const label=rest?'':(alt>0?'♯'.repeat(alt):'♭'.repeat(-alt));
        appendSpan(bar,rest?'0':String(key+1),length,rest?0:oct-4,label,midi,held);tiePitch=types.includes('start')?midi:null;
        ticks+=length;if(++totalNotes>4500)fail('音符较多，请分段导入。');
      }
      if(!bar.length||ticks>meter*4)msg('的拍数不正确。');
      if(ticks<meter*4&&i!==0&&i!==measures.length-1&&m.getAttribute('implicit')!=='yes')msg('的拍数不足，请检查休止符。');
      bars.push(bar);meters.push(meter);beatOffsets.push(i===0&&ticks<meter*4?meter*4-ticks:0);
    }
    if(!bars.length)fail('这个声部没有音符。');
    return {title:text(input.doc,'work-title')||text(input.doc,'movement-title')||fallback,unit:'小节',bars,meters,beatOffsets,bpm,kind:'xml',partName:input.names[index],transposed:!!transpose};
  }
  function paperScore(title,meter,count,notation,image){
    if(!Number.isInteger(count)||count<1||count>200)fail('小节数请填 1 到 200。');
    if(![2,3,4].includes(meter))fail('请选择拍号。');
    const bars=[];
    if(notation.trim()){
      const lines=notation.trim().replace(/｜/g,'|').replace(/^\||\|$/g,'').split('|');
      lines.forEach((line,i)=>{
        const bar=[];let ticks=0;
        line.trim().split(/\s+/).forEach(token=>{
          const match=/^([低高]?)([0-7—-])(?:[:：](0?\.25|0?\.5|0?\.75|1|1\.5|2|3|4))?$/.exec(token);
          if(!match)fail('第 '+(i+1)+' 小节无法读懂「'+token+'」。请用空格分开音符。');
          const duration=Number(match[3]||1)*4;const digit=match[2],oct=match[1]==='高'?1:match[1]==='低'?-1:0;
          appendSpan(bar,digit==='-'?'—':digit,duration,oct,'',null,false);ticks+=duration;
        });if(ticks!==meter*4)fail('第 '+(i+1)+' 小节有 '+(ticks/4)+' 拍，需要 '+meter+' 拍。');bars.push(bar);
      });if(bars.length>200)fail('请分成不超过 200 小节的片段。');
    }else{for(let i=0;i<count;i++)bars.push(Array.from({length:meter},(_,j)=>[String(j+1),4,0,'',null,false]));}
    return {title,unit:'小节',bars,bpm:72,meters:bars.map(()=>meter),kind:'paper',beatOnly:!notation.trim(),image};
  }
  let connection;
  function db(){if(!connection)connection=new Promise((resolve,reject)=>{
    const req=indexedDB.open('wlc-scores',1);req.onupgradeneeded=()=>req.result.createObjectStore('scores',{keyPath:'id'});req.onsuccess=()=>resolve(req.result);req.onerror=()=>{connection=null;reject(req.error);};
  });return connection;}
  async function store(action,value){const conn=await db();return new Promise((resolve,reject)=>{
    const tx=conn.transaction('scores',action==='getAll'?'readonly':'readwrite'),object=tx.objectStore('scores');const req=action==='getAll'?object.getAll():object[action](value);
    tx.oncomplete=()=>resolve(req.result);tx.onabort=()=>reject(tx.error||new Error('无法保存'));tx.onerror=()=>reject(tx.error);
  });}
  return {readDocument,parsePart,paperScore,list:()=>store('getAll'),put:item=>store('put',item),remove:id=>store('delete',id)};
})();
