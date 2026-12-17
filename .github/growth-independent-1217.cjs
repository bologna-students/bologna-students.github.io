const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const paths=['/','/student-services.html','/degree-directory.html','/life-map.html','/december-2026.html','/almaesami-exam-registration-guide.html','/tper-student-transport-guide.html'];
const queryList=['TPER年票','TPER 年票','TPER','年票','bus pass','abbonamento','AlmaEsami','AlmaEsami考试','exam registration','UniBo学生','permesso di soggiorno','周末自习','qzxvbnm','zzzz不存在的词123'];
const tgPath=['/','/student-services.html','/almaesami-exam-registration-guide.html','/tper-student-transport-guide.html'];
let failures=0, passes=0;
async function check(name,fn){try{await fn();passes++;console.log('PASS '+name)}catch(e){failures++;console.log('FAIL '+name+' '+e.message)}}
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
const results={};
for(const [kind,port] of [['baseline',8764],['candidate',8765]]){
 const base='http://127.0.0.1:'+port,ctx=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Europe/Rome'});
 await ctx.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
 const page=await ctx.newPage();page.setDefaultTimeout(10000);
 await page.goto(base+'/',{waitUntil:'domcontentloaded'});
 await page.locator('#public-guide-search summary').click();
 const input=page.locator('#guide-search input').first();
 results[kind]={};
 for(const q of queryList){
 await input.fill('');await page.waitForTimeout(100);await input.fill(q);await page.waitForTimeout(1300);
 const links=await page.locator('#guide-search .pagefind-ui__result-link').evaluateAll(a=>a.map(e=>e.getAttribute('href')));
 const distinct=[...new Set(links.map(x=>x.split('#')[0]))];
 results[kind][q]=distinct;console.log('SEARCH '+kind+' '+JSON.stringify({q,links,distinct}));
 }
 await ctx.close();
}
const expected='/tper-student-transport-guide.html', before=results.baseline,after=results.candidate;
for(const q of ['TPER年票','TPER 年票','TPER','年票','bus pass','abbonamento']){
 await check('transport recall '+q,async()=>assert.ok(after[q].includes(expected),JSON.stringify(after[q])));
 if(before[q].includes(expected)) await check('transport ranking no regression '+q,async()=>assert.ok(after[q].indexOf(expected)<=before[q].indexOf(expected),'baseline '+(before[q].indexOf(expected)+1)+' candidate '+(after[q].indexOf(expected)+1)));
}
for(const q of ['qzxvbnm','zzzz不存在的词123'])await check('nonsense '+q,async()=>assert.equal(after[q].length,0));
for(const [q,target] of [['AlmaEsami','/almaesami-exam-registration-guide.html'],['AlmaEsami考试','/almaesami-exam-registration-guide.html'],['exam registration','/almaesami-exam-registration-guide.html'],['UniBo学生','/tper-student-transport-guide.html'],['permesso di soggiorno','/student-services.html'],['周末自习','/student-services.html']])await check('existing search '+q,async()=>assert.ok(after[q].includes(target),JSON.stringify(after[q])));
const base='http://127.0.0.1:8765';
const ctx=await browser.newContext({viewport:{width:390,height:844}});
await ctx.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
const page=await ctx.newPage();
const sitemap=await (await ctx.request.get(base+'/sitemap.xml')).text();const urls=[...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(x=>x[1]);
await check('sitemap 7 distinct canonical URLs',async()=>assert.equal(new Set(urls).size,7));
for(const w of [390,430,1366]){
 await page.setViewportSize({width:w,height:844});
 for(const p of paths){
 await check('HTTP metadata layout '+w+' '+p,async()=>{
 const response=await page.goto(base+p,{waitUntil:'domcontentloaded'});assert.equal(response.status(),200);
 const m=await page.evaluate(()=>({h1:document.querySelectorAll('h1').length,title:document.title,description:document.querySelector('meta[name=description]')?.content,canonical:document.querySelector('link[rel=canonical]')?.href,width:document.documentElement.scrollWidth,noindex:document.querySelector('meta[name=robots]')?.content||''}));
 assert.equal(m.h1,1);assert.ok(m.title&&m.description);assert.equal(m.canonical,'https://bologna-students.github.io'+p);assert.ok(!/noindex/i.test(m.noindex));assert.ok(m.width<=w+1,JSON.stringify(m));
 });
 if(tgPath.includes(p)) await check('community entry '+w+' '+p,async()=>{const link=page.locator('a[href^="https://t.me/+"]').first();assert.equal(await link.count(),1);await link.scrollIntoViewIfNeeded();const box=await link.boundingBox();assert.ok(box.height>=44,JSON.stringify(box));assert.equal(await link.getAttribute('href'),'https://t.me/+CM-vcCcB4l4wODlk');console.log('COMMUNITY '+p+' '+JSON.stringify({height:box.height,tracked:await link.getAttribute('data-bologna-analytics')}));});
 }
}
await page.goto(base+'/',{waitUntil:'domcontentloaded'});await check('homepage guide entry destinations',async()=>{for(const p of paths.slice(-2)){const a=page.locator('nav[aria-label="热门办事指南"] a[href="'+p.slice(1)+'"]');assert.equal(await a.count(),1);assert.equal((await ctx.request.get(base+p)).status(),200)}});
await ctx.close();
// Production-host simulation served from runner, never contacting actual site or analytics.
// Mock tracker records calls only in browser memory and applies the genuine before-send policy.
const mock=await browser.newContext({viewport:{width:390,height:844}});
await mock.route('**/*',async r=>{
 const u=new URL(r.request().url());
 if(u.hostname==='bologna-students.github.io'){
 const res=await r.fetch({url:base+u.pathname+u.search});await r.fulfill({response:res});return;
 }
 if(u.hostname==='cloud.umami.is'&&u.pathname==='/script.js'){await r.fulfill({contentType:'application/javascript',body:"window.__captured=[];window.umami={track:function(x){let p=typeof x==='function'?x({}):{name:x};let s=window.bolognaUmamiBeforeSend('event',p);if(s)window.__captured.push(s)}};"});return;}
 await r.abort();
});
const mp=await mock.newPage();
await mp.addInitScript(()=>{try{localStorage.setItem('bologna-students.umami-consent.v1','accepted')}catch{};document.addEventListener('click',e=>{if(e.target.closest?.('a[href^="https://t.me/"]'))e.preventDefault()},false);});
for(const p of tgPath){
 await mp.goto('https://bologna-students.github.io'+p,{waitUntil:'domcontentloaded'});await mp.waitForFunction(()=>Array.isArray(window.__captured));
 const a=mp.locator('a[href^="https://t.me/+"]').first();
 await a.scrollIntoViewIfNeeded();await a.click();await mp.waitForTimeout(100);
 const events=await mp.evaluate(()=>window.__captured.map(x=>({url:x.url,name:x.name||'(pageview)'})));
 console.log('TRACK '+p+' '+JSON.stringify(events));
 await check('consented local simulated pageview '+p,async()=>assert.ok(events.some(x=>x.name==='(pageview)'&&x.url===p)));
 await check('consented local simulated conversion '+p,async()=>assert.ok(events.some(x=>x.name==='home_telegram_community_click'&&x.url===p)));
}
await mock.close();
console.log('SUMMARY '+JSON.stringify({passes,failures}));if(failures)process.exitCode=1;
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});