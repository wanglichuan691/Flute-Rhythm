'use strict';
// Feedback is sent only on an explicit Send. Drafts never leave the device otherwise.
window.PracticeFeedback = (() => {
  const el=id=>document.getElementById('dz-'+id),draftKey='wlc.feedback.draft.v1';
  let busy=false,requestId='',lastStatus='',watchdog=0,allowed=true,returnFocus;
  const messages={sent:'反馈已提交，感谢你的建议！',activation:'反馈邮箱尚未激活，请稍后再试。草稿已保留。',disabled:'联网功能已关闭，草稿已保留。请先在设置中开启联网。',offline:'当前没有可用网络，草稿已保留。',invalid:'请输入 1～2000 字的反馈内容。',rate_limited:'发送较频繁，请一分钟后再试。草稿已保留。',busy:'上一条反馈正在发送，请稍候。',failed:'反馈服务暂时不可用，草稿已保留，请稍后再试。',uncertain:'暂未确认发送结果，草稿已保留。请稍后再试，重试可能重复发送。',cancelled:'已停止等待发送结果，草稿已保留；已提交的内容可能仍会送达。'};
  function stored(){try{return localStorage.getItem(draftKey)||'';}catch(_){return '';}}
  function saveDraft(){try{localStorage.setItem(draftKey,el('feedback-text').value);}catch(_){}el('feedback-count').textContent=el('feedback-text').value.length+' / 2000';}
  function paint(){
    el('network').checked=allowed;
    el('network-status').textContent=allowed?'联网已开启 · 仅在你发送反馈或打开在线课程时使用':'联网已关闭 · 本地练习仍可正常使用';
    el('feedback-text').readOnly=busy;el('feedback-send').disabled=busy;
    el('feedback-send').textContent=busy?'发送中…':'发送';el('feedback-cancel').textContent=busy?'关闭':'取消';
    el('feedback-busy').hidden=!busy;
  }
  function open(){
    if(window.stopPractice)window.stopPractice();returnFocus=document.activeElement;
    el('network-link-note').hidden=true;el('feedback-modal').hidden=false;el('feedback-status').textContent=lastStatus;
    paint();el('feedback-text').focus();document.querySelector('#dizi-studio .phone').setAttribute('aria-hidden','true');
  }
  function close(){
    if(el('feedback-modal').hidden)return false;
    saveDraft();el('feedback-modal').hidden=true;document.querySelector('#dizi-studio .phone').removeAttribute('aria-hidden');
    if(returnFocus&&returnFocus.isConnected)returnFocus.focus();return true;
  }
  function result(id,status){
    if(id!==requestId||!busy)return;
    clearTimeout(watchdog);busy=false;lastStatus=messages[status]||messages.failed;
    if(status==='sent'){el('feedback-text').value='';saveDraft();}
    el('feedback-status').textContent=lastStatus;el('feedback-summary').textContent=lastStatus;paint();
  }
  function send(){
    if(busy)return;const text=el('feedback-text').value.trim();
    if(!text||text.length>2000){el('feedback-status').textContent=messages.invalid;el('feedback-text').focus();return;}
    if(!allowed){el('feedback-status').textContent=messages.disabled;return;}
    if(typeof PracticeDevice.sendFeedback!=='function'){el('feedback-status').textContent='请在安卓版应用中发送反馈。草稿已保留。';return;}
    saveDraft();busy=true;requestId='feedback-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);lastStatus='';
    el('feedback-status').textContent='正在发送…';paint();
    watchdog=setTimeout(()=>result(requestId,'uncertain'),25000);
    try{PracticeDevice.sendFeedback(requestId,text);}catch(_){result(requestId,'failed');}
  }
  function init(){
    try{allowed=typeof PracticeDevice.networkEnabled==='function'?PracticeDevice.networkEnabled():localStorage.getItem('wlc.network.enabled')!=='false';}catch(_){allowed=true;}
    el('network').onchange=()=>{
      allowed=el('network').checked;el('network-link-note').hidden=true;
      try{if(typeof PracticeDevice.setNetworkEnabled==='function')PracticeDevice.setNetworkEnabled(allowed);localStorage.setItem('wlc.network.enabled',String(allowed));}catch(_){allowed=typeof PracticeDevice.networkEnabled==='function'?PracticeDevice.networkEnabled():true;}
      paint();
    };
    el('feedback-text').value=stored().slice(0,2000);saveDraft();paint();
    el('feedback-open').onclick=open;el('feedback-cancel').onclick=close;el('feedback-send').onclick=send;
    el('feedback-text').oninput=()=>{saveDraft();lastStatus='';el('feedback-status').textContent='';};
    el('feedback-modal').addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();close();}
      if(event.key==='Tab'){
        const nodes=Array.from(el('feedback-modal').querySelectorAll('textarea,button:not(:disabled)'));
        const first=nodes[0],last=nodes[nodes.length-1];
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
      }
    });
    document.addEventListener('click',event=>{
      const link=event.target.closest&&event.target.closest('a[href]');
      if(!allowed&&link&&/^https?:/i.test(link.href)){
        event.preventDefault();event.stopImmediatePropagation();
        el('network-link-note').textContent='联网功能已关闭，请在设置中开启后查看在线课程。';el('network-link-note').hidden=false;
        setTimeout(()=>el('network-link-note').hidden=true,3500);
      }
    },true);
    window.receiveFeedback=result;
  }
  return {init,close};
})();
