const { chromium } = require(process.env.RUNNER_TEMP + '/maintenance-tools/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const check = async (label, fn) => { try { await fn(); console.log('PASS ' + label); } catch (e) { console.error('FAIL ' + label + ': ' + e.message); errors.push(label); } };
  const ctx = await browser.newContext({ viewport: {width: 1280,height: 800}, timezoneId: 'Europe/Rome' });
  await ctx.route('**/*', route => route.request().url().startsWith('http://127.0.0.1:8765/') ? route.continue() : route.abort());
  const page = await ctx.newPage();
  const open = async () => { await page.goto('http://127.0.0.1:8765/', {waitUntil:'domcontentloaded'}); await page.waitForFunction(() => !!window.BolognaChristmasBgm); };
  try {
    await open();
    await check('fresh visit silent', async () => { await page.waitForTimeout(1000); assert.equal(await page.evaluate(() => BolognaChristmasBgm.getState().playing),false); });
    await check('expired TPER card hidden', async () => { assert.equal(await page.locator('[data-home-expires^="2026-12-15"]').isVisible(),false); });
    await check('film poster, default subtitles and playback', async () => {
      const video=page.locator('#ce-posto video');
      const poster=await video.getAttribute('poster'); assert.ok(poster);
      assert.equal((await ctx.request.get(new URL(poster,page.url()).href)).ok(),true);
      assert.equal(await video.evaluate(v=>v.textTracks[0].mode),'showing');
      await video.scrollIntoViewIfNeeded();
      await video.evaluate(v=>v.play());
      await page.waitForFunction(()=>document.querySelector('#ce-posto video').currentTime>0.2,{},{timeout:20000});
      assert.ok(Math.abs(await video.evaluate(v=>v.duration)-66)<0.05);
      await video.evaluate(v=>v.pause());
    });
    await check('explicit BGM and film suspension',async()=>{
      assert.equal(await page.locator('#umami-consent-notice').isVisible(),true);
      await page.locator('.christmas-bgm__capsule').click();
      await page.locator('.christmas-bgm [data-play]').click({timeout:10000});
      await page.waitForFunction(()=>BolognaChristmasBgm.getState().playing,{},{timeout:15000});
      await page.locator('#ce-posto video').evaluate(v=>v.play());
      await page.waitForFunction(()=>!BolognaChristmasBgm.getState().playing);
      await page.locator('#ce-posto video').evaluate(v=>v.pause());
      await page.waitForFunction(()=>BolognaChristmasBgm.getState().playing,{},{timeout:15000});
      await page.evaluate(()=>BolognaChristmasBgm.pause());
      await page.reload({waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>!!window.BolognaChristmasBgm);
      assert.equal(await page.evaluate(()=>BolognaChristmasBgm.getState().playing),false);
    });
    await check('reject analytics through real consent UI',async()=>{await page.locator('#umami-consent-notice [data-umami-choice=reject]').click();assert.equal(await page.locator('#umami-consent-notice').isVisible(),false);});
    await page.locator('#public-guide-search summary').click();
    const input=page.locator('#guide-search input').first();
    const query=async(q)=>{await input.fill(q); await page.waitForTimeout(1600); const result=await page.locator('#guide-search .pagefind-ui__result-link').evaluateAll(a=>a.map(x=>x.getAttribute('href'))); console.log('QUERY '+q+': '+JSON.stringify(result));return result;};
    for (const [q,url] of [['AlmaEsami','almaesami-exam-registration-guide.html'],['exam registration','almaesami-exam-registration-guide.html'],['appello','almaesami-exam-registration-guide.html'],['TPER','tper-student-transport-guide.html'],['abbonamento','tper-student-transport-guide.html'],['bus pass','tper-student-transport-guide.html'],['周末自习','student-services.html'],['permesso di soggiorno','student-services.html'],['permesso','student-services.html'],['TPER年票','student-services.html'],['UniBo学生','tper-student-transport-guide.html'],['AlmaEsami考试','almaesami-exam-registration-guide.html']]){
      await check('search '+q,async()=>assert.ok((await query(q)).some(x=>x.includes(url))));
    }
    await check('mixed-query diagnostic',async()=>{
      const results=await page.evaluate(async()=>{const p=await import('/pagefind/pagefind.js');const out={};for(const q of ['TPER年票','"TPER 年票"','TPER 年票','"UniBo 学生"','"AlmaEsami 考试"','zzzz不存在的词123','zzzz 不存在的词 123','"zzzz 不存在的词 123"']){const r=await p.search(q);out[q]=await Promise.all(r.results.map(async x=>(await x.data()).url));}return out;});console.log('MIXED_DIAGNOSTIC '+JSON.stringify(results));
    });
    for (const q of ['qzxvbnm','zzzz不存在的词123']) await check('no false positives '+q,async()=>assert.equal((await query(q)).length,0));
    await check('whitespace reset',async()=>{await input.fill('   ');await page.waitForTimeout(600);assert.equal(await input.inputValue(),'');assert.equal(await page.locator('#guide-search .pagefind-ui__result-link').count(),0);});
    await check('keyboard navigation',async()=>{await query('TPER');await input.focus();await input.press('ArrowDown');assert.equal(await page.evaluate(()=>document.activeElement.matches('.pagefind-ui__result-link')),true);});
    await check('mobile 390px no overlay',async()=>{await page.setViewportSize({width:390,height:844});await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!!window.BolognaChristmasBgm);assert.equal(await page.locator('.christmas-bgm').evaluate(e=>getComputedStyle(e).position==='fixed'),false);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.locator('#ce-posto').screenshot({path:'maintenance-film-mobile.png'});await page.locator('.christmas-bgm__capsule').click();await page.locator('.christmas-bgm [data-play]').click({timeout:10000});await page.waitForFunction(()=>BolognaChristmasBgm.getState().playing,{},{timeout:15000});await page.evaluate(()=>BolognaChristmasBgm.pause());});
  } finally { await browser.close(); }
  if(errors.length){console.error('Failures: '+errors.join('; '));process.exitCode=1;}
})().catch(e=>{console.error(e);process.exitCode=1;});
