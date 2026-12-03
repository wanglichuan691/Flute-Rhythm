/* Local, editable first pass for printed numbered notation. A bar check is
   performed separately from glyph recognition, before a score can play. */
window.NumberedScoreReader = (() => {
  'use strict';
  const gw=12, gh=18;
  let templates;
  const median = values => values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];
  function raster(context,width,height) {
    const rgba=context.getImageData(0,0,width,height).data;
    const grey=new Uint8Array(width*height), histogram=new Uint32Array(256);
    let sum=0;
    for(let i=0;i<grey.length;i++) {
      const g=(rgba[4*i]*3+rgba[4*i+1]*6+rgba[4*i+2])/10|0;
      grey[i]=g;histogram[g]++;sum+=g;
    }
    let score=-1,threshold=128,weight=0,level=0;
    for(let t=0;t<255;t++) {
      weight+=histogram[t];level+=t*histogram[t];const other=grey.length-weight;
      if(!weight||!other)continue;
      const delta=level/weight-(sum-level)/other,between=weight*other*delta*delta;
      if(between>score){score=between;threshold=t;}
    }
    return grey.map(g=>g<=Math.min(210,threshold)?1:0);
  }
  function components(mask,w,h) {
    const seen=mask.slice(),stack=new Int32Array(mask.length),result=[];
    for(let p=0;p<seen.length;p++) {
      if(!seen[p])continue;
      let left=w,right=0,top=h,bottom=0,n=1,count=0;stack[0]=p;seen[p]=0;
      while(n) {
        const i=stack[--n], x=i%w,y=(i-x)/w;count++;
        left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
        for(let yy=Math.max(0,y-1);yy<=Math.min(h-1,y+1);yy++)for(let xx=Math.max(0,x-1);xx<=Math.min(w-1,x+1);xx++) {
          const j=yy*w+xx;if(seen[j]){seen[j]=0;stack[n++]=j;}
        }
      }
      if(count>=2)result.push({left,right,top,bottom,w:right-left+1,h:bottom-top+1,x:(right+left)/2,y:(top+bottom)/2});
      if(result.length>10000)throw Error('页面内容较多，请裁成一行或几小节再识别。');
    }
    return result;
  }
  function shape(mask,width,b) {
    const shape=new Float32Array(gw*gh);
    for(let y=0;y<gh;y++)for(let x=0;x<gw;x++) {
      let ink=0;
      for(let dy=0;dy<3;dy++)for(let dx=0;dx<3;dx++) {
        const px=b.left+Math.floor((x+(dx+.5)/3)*b.w/gw),py=b.top+Math.floor((y+(dy+.5)/3)*b.h/gh);
        ink+=mask[py*width+px];
      }
      shape[y*gw+x]=ink/9;
    }
    return shape;
  }
  function alphabet() {
    if(templates)return templates;
    templates=[];const canvas=document.createElement('canvas');canvas.width=80;canvas.height=80;const ctx=canvas.getContext('2d');
    for(const family of ['sans-serif','serif','monospace'])for(const weight of ['normal','bold'])for(const digit of '01234567') {
      ctx.fillStyle='white';ctx.fillRect(0,0,80,80);ctx.fillStyle='black';ctx.font=weight+' 52px '+family;ctx.fillText(digit,10,60);
      const mask=raster(ctx,80,80),b=components(mask,80,80).sort((a,b)=>b.h-a.h)[0];
      templates.push({digit,aspect:b.w/b.h,shape:shape(mask,80,b)});
    }
    return templates;
  }
  function identify(mask,width,b) {
    const sample=shape(mask,width,b);let best=1,digit='?';
    for(const t of alphabet()) {
      let distance=0;for(let i=0;i<sample.length;i++)distance+=Math.abs(sample[i]-t.shape[i]);
      distance=distance/sample.length+.12*Math.abs(Math.log(b.w/b.h/t.aspect));
      if(distance<best){best=distance;digit=t.digit;}
    }
    return best<=.26?digit:'?';
  }
  function read(image) {
    const scale=Math.min(1,1500/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const w=canvas.width,h=canvas.height,ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,w,h);ctx.drawImage(image,0,0,w,h);
    const mask=raster(ctx,w,h),boxes=components(mask,w,h);
    const groups=[];
    for(const b of boxes.filter(b=>b.h>=8&&b.h<Math.min(140,h*.7)&&b.w/b.h>=.16&&b.w/b.h<=1.05).sort((a,b)=>a.y-b.y)) {
      const symbol=identify(mask,w,b);if(symbol==='?')continue;
      const group=groups.find(g=>Math.abs(g.y-b.y)<Math.min(g.h,b.h)*.38&&Math.max(g.h,b.h)/Math.min(g.h,b.h)<1.55);
      b.digit=symbol;if(group)group.notes.push(b);else groups.push({notes:[b],h:b.h,y:b.y});
    }
    const bars=[];let rows=0;
    for(const group of groups.sort((a,b)=>a.y-b.y)) {
      if(group.notes.length<2)continue;
      const H=median(group.notes.map(b=>b.h)),Y=median(group.notes.map(b=>b.y));
      const core=boxes.filter(b=>Math.abs(b.y-Y)<H*.46 && (b.h>=.48*H||b.w>=.38*H));
      const isBar=b=>b.h>H*.88&&b.h<3.1*H&&b.w/b.h<.16;
      if(!core.some(isBar))continue;
      let current=[]; rows++;
      for(const b of core.sort((a,b)=>a.x-b.x)) {
        if(isBar(b)){if(current.length)bars.push(current);current=[];continue;}
        if(!group.notes.includes(b)){current.push(b.w>.38*H&&b.h<.25*H?'—':'?');continue;}
        const marks=boxes.filter(a=>a!==b&&a.w<.45*H&&a.h<.4*H&&Math.abs(a.x-b.x)<.32*H);
        const beams=boxes.filter(a=>a.h<=.18*H&&a.w>=.40*H&&a.left<=b.x&&a.right>=b.x&&a.top>b.bottom&&a.top-b.bottom<=.48*H);
        const dot=a=>Math.min(a.w,a.h)/Math.max(a.w,a.h)>.45&&a.h>=.06*H;
        const above=marks.filter(a=>dot(a)&&a.bottom<b.top&&b.top-a.bottom<=.46*H);
        const below=marks.filter(a=>dot(a)&&a.top>b.bottom&&a.top-b.bottom<=.80*H);
        const dotted=boxes.some(a=>dot(a)&&a.h<.32*H&&a.left>b.right&&a.left-b.right<.45*H&&Math.abs(a.y-b.y)<.28*H);
        if(above.length+below.length>1||beams.length>2||(beams.length===2&&dotted)){current.push('?');continue;}
        const duration=(dotted?1.5:1)/(2**beams.length);
        current.push((above.length?'高':below.length?'低':'')+b.digit+(duration===1?'':':'+duration));
      }
      if(current.length)bars.push(current);
    }
    if(!rows||!bars.length)throw Error('没有读到带小节线的数字谱行。可裁剪出横平、清晰的谱行重试，或手动录入。');
    return bars.map(bar=>bar.join(' ')).join(' | ');
  }
  return {read};
})();
