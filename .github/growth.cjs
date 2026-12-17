const {chromium}=require('playwright'),fs=require('fs'),assert=require('node:assert')
;(async()=>{
let b=await chromium.launch({channel:'chrome'})
try{
for(let port of [8000,8001]){
const base='http://127.0.0.1:'+port,after=port===8001
let pages=['/','/student-services.html','/degree-directory.html','/life-map.html','/december-2026.html','/almaesami-exam-registration-guide.html','/tper-student-transport-guide.html']
for(let w of [390,430,1366]){
let p=await b.newPage({viewport:{width:w,height:850}}),video=0
await p.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort())
p.on('request',r=>{if(r.url().includes('Ce-posto-web'))video++})
p.setDefaultTimeout(7000)
for(let path of (w===390?pages:[pages[0],pages[1],...pages.slice(-2)])){
assert.equal((await p.goto(base+path,{waitUntil:'domcontentloaded'})).status(),200)
await p.waitForTimeout(300)
let stats=await p.evaluate(()=>{let q=s=>document.querySelector(s),link=q('a[href^="https://t.me/+"]');return {width:document.documentElement.scrollWidth,h1:document.querySelectorAll('h1').length,title:document.title,desc:!!q('meta[name=description]')?.content,url:q('link[rel=canonical]')?.href,noindex:q('meta[name=robots]')?.content,ld:[...document.querySelectorAll('script[type="application/ld+json"]')].map(e=>JSON.parse(e.textContent)['@type']),tg:link?.href,hit:link?.offsetHeight,guide:!!q('a[href*="almaesami-exam"]'),size:performance.getEntriesByType('resource').reduce((n,r)=>n+r.transferSize,0)}})
console.log('AUD',port,w,path,JSON.stringify(stats))
if(after&&[0,1,5,6].includes(pages.indexOf(path))){assert.equal(stats.tg,'https://t.me/+CM-vcCcB4l4wODlk');assert(stats.width<=w)}
if(path!='/')continue
assert(!video)
await p.locator('[data-umami-choice=reject]:visible').first().click()
let v=p.locator('#ce-posto video')
let t=await v.evaluate(async v=>{v.muted=true;let now=performance.now();await v.play();let dt=performance.now()-now;v.currentTime=54;return Math.round(dt)})
await p.waitForFunction(()=>document.querySelector('video').textTracks[0].activeCues?.length)
console.log('FILM',port,w,t,await v.evaluate(v=>{v.pause();return [v.duration,v.textTracks[0].mode]}))
if(w===390){
await p.locator('#public-guide-search summary').click()
for(let word of ['TPER年票','TPER 年票','AlmaEsami','permesso','bus pass','周日哪里可以自习？','zqqnonexistent']){
await p.locator('#guide-search input').first().fill(word);await p.waitForTimeout(950)
let a=await p.locator('#guide-search a').evaluateAll(a=>a.map(e=>e.getAttribute('href')))
console.log('FIND',port,word,a.slice(0,2).join(','))
if(after&&word.startsWith('TPER'))assert(a.some(u=>u.includes('tper-student')))
if(after&&word==='zqqnonexistent')assert(!a.length)
}
}
}
await p.close()
}
}
}finally{await b.close()}
})()