const fs=require('fs'),http=require('http'),path=require('path'),assert=require('assert');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../app/src/main/assets');
const server=http.createServer((req,res)=>{const f=path.join(root,req.url==='/'?'index.html':decodeURIComponent(req.url.split('?')[0]));try{res.setHeader('Content-Type',f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':f.endsWith('.wav')?'audio/wav':'text/html');res.end(fs.readFileSync(f));}catch{res.statusCode=404;res.end();}});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),headless:true});
 try{
  const page=await browser.newPage({viewport:{width:360,height:780}}),errors=[],outbound=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith(origin))outbound.push(r.url());});
  await page.addInitScript(()=>{
   window.feedbackCalls=[];window.reply='sent';window.replyDelay=80;
   window.PracticeDevice={setChrome(){},hasMotor:()=>false,version:()=>'2.8',previousTempo:()=>72,previousMeter:()=>4,acquire:()=>true,release(){},beatPulse(){},pick(){},networkEnabled:()=>localStorage.getItem('mock.network')!=='false',setNetworkEnabled(v){localStorage.setItem('mock.network',String(v));},sendFeedback(id,text){feedbackCalls.push({id,text});if(reply)setTimeout(()=>receiveFeedback(id,reply),replyDelay);}};
  });
  await page.goto(origin);assert.deepEqual(outbound,[],'startup has no external requests');
  await page.locator('#dz-settings').click();await page.locator('#dz-feedback-open').click();assert(await page.locator('#dz-feedback-modal').isVisible());assert(!(await page.locator('body').innerText()).includes('2904910858'),'developer email is hidden in UI');
  await page.locator('#dz-feedback-send').click();assert((await page.locator('#dz-feedback-status').innerText()).includes('请输入'));assert.equal(await page.evaluate(()=>feedbackCalls.length),0);
  const text='大鱼第 3 小节，希望可以放慢并循环。';await page.locator('#dz-feedback-text').fill(text);await page.locator('#dz-feedback-cancel').click();
  await page.reload();await page.locator('#dz-settings').click();await page.locator('#dz-network').uncheck();await page.locator('#dz-feedback-open').click();assert.equal(await page.locator('#dz-feedback-text').inputValue(),text);
  await page.locator('#dz-feedback-send').click();assert((await page.locator('#dz-feedback-status').innerText()).includes('联网功能已关闭'));assert.equal(await page.evaluate(()=>feedbackCalls.length),0);
  await page.evaluate(()=>window.practiceBack());assert(await page.locator('#dz-feedback-modal').isHidden());assert(await page.locator('#dz-preferences').isVisible(),'Back closes dialog before settings');
  await page.reload();await page.locator('#dz-settings').click();assert.equal(await page.locator('#dz-network').isChecked(),false);await page.locator('#dz-settings').click();await page.locator('[data-nav=lessons]').click();
  await page.locator('[data-page=lessons] a[href^="https"]').first().click();assert(await page.locator('#dz-network-link-note').isVisible());assert.equal(page.url(),origin+'/');assert.deepEqual(outbound,[]);
  await page.locator('#dz-settings').click();await page.locator('#dz-network').check();await page.locator('#dz-feedback-open').click();
  for(const status of ['offline','activation','failed','uncertain','rate_limited']){
   await page.evaluate(s=>window.reply=s,status);await page.locator('#dz-feedback-send').click();await page.waitForTimeout(120);assert.equal(await page.locator('#dz-feedback-text').inputValue(),text,status+' preserves draft');assert(await page.locator('#dz-feedback-send').isEnabled());
  }
  await page.evaluate(()=>{window.reply='sent';window.replyDelay=500;});await page.locator('#dz-feedback-send').click();assert(await page.locator('#dz-feedback-send').isDisabled());assert(await page.locator('#dz-feedback-text').getAttribute('readonly')!==null);await page.locator('#dz-feedback-cancel').click();await page.waitForTimeout(600);
  await page.locator('#dz-feedback-open').click();assert.equal(await page.locator('#dz-feedback-text').inputValue(),'');assert((await page.locator('#dz-feedback-status').innerText()).includes('已提交'));assert.equal(await page.evaluate(()=>localStorage.getItem('wlc.feedback.draft.v1')),'');
  await page.locator('#dz-feedback-text').fill('新的反馈草稿');await page.evaluate(()=>receiveFeedback('old-request','sent'));assert.equal(await page.locator('#dz-feedback-text').inputValue(),'新的反馈草稿','stale callback cannot clear another draft');
  for(const viewport of [{width:320,height:640},{width:360,height:390},{width:900,height:400}]){
   await page.setViewportSize(viewport);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal overflow');
   await page.locator('#dz-feedback-send').scrollIntoViewIfNeeded();const box=await page.locator('#dz-feedback-send').boundingBox();assert(box.y>=0&&box.y+box.height<=viewport.height,'send accessible with keyboard-height viewport');
   await page.screenshot({path:path.resolve(__dirname,'../设计/笛韵节拍-v28-反馈-'+viewport.width+'x'+viewport.height+'.png')});
  }
  await page.keyboard.press('Escape');assert(await page.locator('#dz-feedback-modal').isHidden());assert.deepEqual(errors,[]);assert.deepEqual(outbound,[],'mock tests send no external messages');
  console.log('PASS network persistence / external-link blocking, draft retention, validation, error states, one in-flight submission, success clearing, stale callback, Back/Escape and keyboard-sized layouts');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
