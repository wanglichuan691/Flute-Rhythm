'use strict';
window.EditableScore = (() => {
  const names=['C','C#','D','Eb','E','F','F#','G','G#','A','Bb','B'];
  const pc={C:0,'C#':1,Db:1,D:2,'D#':3,Eb:3,E:4,F:5,'F#':6,Gb:6,G:7,'G#':8,Ab:8,A:9,'A#':10,Bb:10,B:11};
  const scale=[0,2,4,5,7,9,11];
  function encodeDecoration(value){return /^[\u4e00-\u9fff0-9A-Za-uw-z#♭♯]+$/.test(String(value))?String(value):encodeURIComponent(value);}
  function format(item){
    return item.bars.map((bar,b)=>bar.map((note,n)=>{
      const symbol=String(note[0]),ticks=note[1],oct=note[2]||0,midi=note[4],held=note[5]===true;
      let token;
      if(symbol==='0')token='R';
      else if(held||symbol==='—')token='~';
      else if(Number.isFinite(midi)&&(item.kind==='xml'||note[7]==='absolute')){
        const number=Math.round(midi),pitch=number%12,octave=Math.floor(number/12)-1;
        token=names[pitch]+octave;
      }else if(/^[1-7]$/.test(symbol))token=(oct>0?'高':oct<0?'低':'')+symbol;
      else token=symbol;
      const beats=ticks/4;
      let out=token+':'+String(beats);const orn=note[6]||{};if(orn.grace)out+='^'+encodeDecoration(orn.grace);if(note[3])out+='@'+encodeDecoration(note[3]);if(orn.tongue)out='!'+out;if(orn.breath)out+='v';for(const a of item.slurs||[]){if(a.from[0]===b&&a.from[1]===n)out=(a.type==='tie'?'[':'(')+out;if(a.to[0]===b&&a.to[1]===n)out+=(a.type==='tie'?']':')');}return out;
    }).join(' ')).join(' | ');
  }
  function parse(text,meter,expectedTicks=null){
    if(!Number.isInteger(meter)||meter<1||meter>12)throw Error('拍号分子需为 1 到 12。');
    const rows=String(text||'').trim().replace(/｜/g,'|').split('|').map(v=>v.trim());
    if(!rows.length||rows.length>200||rows.some(v=>!v))throw Error('请用竖线隔开 1 到 200 个小节。');
    const bars=[],slurs=[],opened=[];let previousMidi=null,previousOct=0,total=0;
    rows.forEach((row,index)=>{
      const bar=[];let ticks=0;
      row.split(/\s+/).forEach(raw=>{
        const ni=bar.length;let valueToken=raw,closing=[];while(/[)\]]$/.test(valueToken)){closing.push(valueToken.slice(-1));valueToken=valueToken.slice(0,-1);}while(/^[([\]]/.test(valueToken)&&valueToken[0]!==']'){opened.push({from:[index,ni],type:valueToken[0]==='['?'tie':'slur'});valueToken=valueToken.slice(1);}const orn={};if(valueToken.endsWith('v')){orn.breath=true;valueToken=valueToken.slice(0,-1);}if(valueToken.startsWith('!')){orn.tongue=true;valueToken=valueToken.slice(1);}let decoration='';if(valueToken.includes('@')){const parts=valueToken.split('@');valueToken=parts[0];decoration=decodeURIComponent(parts[1]);}if(valueToken.includes('^')){const parts=valueToken.split('^');valueToken=parts[0];orn.grace=decodeURIComponent(parts[1]);}const pair=valueToken.split(/[:：]/);if(pair.length>2)throw Error('第 '+(index+1)+' 小节的音符写法有误：'+raw);
        const value=pair[0],beats=pair.length===2?Number(pair[1]):1,duration=beats*4;
        if(!Number.isFinite(beats)||duration<.5||duration>48||!Number.isInteger(duration*2))throw Error('时值以八分之一拍为单位，最短为三十二分音符（0.125 拍）。');
        let symbol,oct=0,midi=null,mark='',held=false,absolute=false;
        if(/^(R|0)$/i.test(value)){symbol='0';previousMidi=null;previousOct=0;}
        else if(/^(~|—|-)$/.test(value)){if(previousMidi===null)throw Error('第 '+(index+1)+' 小节的延音没有前一个音。');symbol='—';midi=previousMidi;oct=previousOct;held=true;}
        else{
          const number=/^(高|低)?([1-7])$/.exec(value);
          const pitch=/^([A-Ga-g])([#b]?)([0-8])$/.exec(value);
          if(number){symbol=number[2];oct=number[1]==='高'?1:number[1]==='低'?-1:0;midi=65+scale[Number(symbol)-1]+oct*12;}
          else if(pitch){absolute=true;const key=pitch[1].toUpperCase()+pitch[2];if(!(key in pc))throw Error('暂不支持音高：'+value);symbol=String('CDEFGAB'.indexOf(pitch[1].toUpperCase())+1);mark=pitch[2];oct=Number(pitch[3])-4;midi=(Number(pitch[3])+1)*12+pc[key];}
          else throw Error('第 '+(index+1)+' 小节无法识别「'+value+'」。可写数字 1–7、低5、高1、F4、Bb3、R 或 ~。');
          previousMidi=midi;previousOct=oct;
        }
        bar.push([symbol,duration,oct,decoration||mark,midi,held,orn,absolute?'absolute':null]);for(const end of closing){const a=opened.pop();if(!a||(end===']')!==(a.type==='tie'))throw Error('连线括号不匹配。');a.to=[index,ni];if(a.type==='tie'){const from=a.from[0]===index?bar[a.from[1]]:bars[a.from[0]][a.from[1]];if(from[0]!==symbol||from[2]!==oct)throw Error('延音线 [ ] 两端必须是相同音高。');}slurs.push(a);}ticks+=duration;total++;if(total>4500)throw Error('谱子太长，请分段编辑。');
      });
      const expected=expectedTicks&&expectedTicks.length===rows.length?expectedTicks[index]:meter*4;if(ticks!==expected)throw Error('第 '+(index+1)+' 小节共 '+(ticks/4)+' 拍，应为 '+expected/4+' 拍。');bars.push(bar);
    });
    if(opened.length)throw Error('连线括号没有结束。');return {bars,meters:bars.map(()=>meter),beatOffsets:bars.map(()=>0),slurs};
  }
  return {format,parse};
})();
