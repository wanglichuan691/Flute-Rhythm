'use strict';
window.LocalPractice = (() => {
  const PROFILE='wlc.local.profile.v1', EVENTS='wlc.local.events.v1', DAYS='wlc.practice.days.v1', SCORES='wlc.score.preferences.v1';
  let active=null;
  function read(key,fallback){try{const value=JSON.parse(localStorage.getItem(key));return value||fallback;}catch(_){return fallback;}}
  function write(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch(_){}}
  function name(){return String(read(PROFILE,{}).name||'笛友');}
  function saveName(value){const clean=String(value||'').trim().slice(0,24)||'笛友';write(PROFILE,{...read(PROFILE,{}),name:clean});return clean;}
  function goal(){const v=read(PROFILE,{}).goal;return [5,10,15,20,30].includes(v)?v:10;}
  function saveGoal(value){if([5,10,15,20,30].includes(value))write(PROFILE,{...read(PROFILE,{}),goal:value});}
  function events(){const value=read(EVENTS,[]);return (Array.isArray(value)?value:[]).filter(row=>row&&Number.isFinite(row.time)).slice(0,200);}
  function record(entry){const rows=events();rows.unshift(Object.assign({time:Date.now()},entry));write(EVENTS,rows.slice(0,200));}
  function dayKey(time){const d=new Date(time);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  // Split at local midnight; measure elapsed time with the monotonic clock.
  function addTime(days,from,to){while(from<to){const d=new Date(from);d.setHours(24,0,0,0);const end=Math.min(to,d.getTime());const key=dayKey(from);days[key]=(Number(days[key])||0)+(end-from)/1000;from=end;}}
  function elapsed(){return active?Math.max(0,(performance.now()-active.clock)/1000):0;}
  function begin(entry){finish();active={entry,start:Date.now(),clock:performance.now(),saved:0};}
  function checkpoint(){if(!active)return;const seconds=elapsed(),days=read(DAYS,{});addTime(days,active.start+active.saved*1000,active.start+seconds*1000);active.saved=seconds;write(DAYS,days);}
  function finish(){if(!active)return;checkpoint();const seconds=elapsed(),entry=active.entry,start=active.start;active=null;if(seconds>=1)record({...entry,time:start,seconds:Math.floor(seconds)});}
  function stats(now=Date.now()){
    const days=read(DAYS,{});if(active)addTime(days,active.start+active.saved*1000,active.start+elapsed()*1000);
    const week=[];for(let i=6;i>=0;i--){const d=new Date(now);d.setHours(12,0,0,0);d.setDate(d.getDate()-i);week.push({key:dayKey(d),label:['日','一','二','三','四','五','六'][d.getDay()],seconds:Number(days[dayKey(d)])||0});}
    let streak=0,d=new Date(now);d.setHours(12,0,0,0);if(!(days[dayKey(d)]>=60))d.setDate(d.getDate()-1);
    while(days[dayKey(d)]>=60){streak++;d.setDate(d.getDate()-1);}
    return {today:Number(days[dayKey(now)])||0,total:Object.values(days).reduce((sum,s)=>sum+(Number(s)||0),0),week,streak};
  }
  function scoreMeta(id){return read(SCORES,{})[id]||{};}
  function setScoreMeta(id,patch){if(!id)return;const all=read(SCORES,{});all[id]={...all[id],...patch};write(SCORES,all);}
  function forgetScore(id){const all=read(SCORES,{});delete all[id];write(SCORES,all);if(lastScore()===id)write('wlc.last.score.v1',null);}
  function lastScore(id){if(id!==undefined)write('wlc.last.score.v1',id);return read('wlc.last.score.v1',null);}
  function clear(){active=null;try{localStorage.removeItem(EVENTS);localStorage.removeItem(DAYS);}catch(_){}}
  return {name,saveName,goal,saveGoal,events,record,begin,checkpoint,finish,elapsed,stats,scoreMeta,setScoreMeta,forgetScore,lastScore,clear};
})();
