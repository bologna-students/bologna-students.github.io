import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import worker from '../src/index.js';

const migration=await readFile(new URL('../migrations/0001_christmas_forest_schema.sql',import.meta.url),'utf8');
const SITE_ORIGIN='https://bologna-students.github.io';
const HOSTNAME='bologna-students.github.io';
const captchaActions=new Map();

class LocalStatement {
  constructor(db,sql,args=[]){this.db=db;this.sql=sql;this.args=args;}
  bind(...args){return new LocalStatement(this.db,this.sql,args);}
  async first(column){const row=this.db.raw.prepare(this.sql).get(...this.args)||null;return column&&row?row[column]??null:row;}
  async all(){return {results:this.db.raw.prepare(this.sql).all(...this.args)};}
  async run(){const result=this.db.raw.prepare(this.sql).run(...this.args);return {success:true,meta:{changes:Number(result.changes||0)}};}
  executeBatch(){const results=this.db.raw.prepare(this.sql).all(...this.args);const changes=Number(this.db.raw.prepare('SELECT changes() AS n').get().n||0);return {success:true,results,meta:{changes}};}
}

class LocalD1 {
  constructor(){this.raw=new DatabaseSync(':memory:');this.raw.exec('PRAGMA foreign_keys=ON');this.raw.exec(migration);}
  prepare(sql){return new LocalStatement(this,sql);}
  async batch(statements){
    this.raw.exec('BEGIN IMMEDIATE');
    try{const results=statements.map(statement=>statement.executeBatch());this.raw.exec('COMMIT');return results;}
    catch(error){this.raw.exec('ROLLBACK');throw error;}
  }
  async exec(sql){this.raw.exec(sql);return {success:true};}
  close(){this.raw.close();}
}

const envFactory=()=>({
  FOREST_DB:new LocalD1(),
  SESSION_SECRET:'local-test-session-secret-not-production',
  TURNSTILE_SECRET_KEY:'local-test-turnstile-secret-not-production',
  TURNSTILE_SITE_KEY:'local-test-public-site-key',
  ADMIN_API_TOKEN:'local-test-admin-token-not-production',
  PUBLIC_ORIGIN:SITE_ORIGIN,
  PUBLIC_HOSTNAME:HOSTNAME,
  SUBMISSIONS_OPEN:'true',
  STAR_RATE_LIMIT:2
});

const originalFetch=globalThis.fetch;
globalThis.fetch=async (input,init={})=>{
  const url=typeof input==='string'?input:input.url;
  if(url==='https://challenges.cloudflare.com/turnstile/v0/siteverify'){
    const form=new URLSearchParams(init.body);
    const action=captchaActions.get(form.get('response'));
    if(!action)return Response.json({success:false,hostname:HOSTNAME,action:''});
    if(action==='wrong-host')return Response.json({success:true,hostname:'example.invalid',action:'christmas_tree_submit'});
    if(action==='wrong-action')return Response.json({success:true,hostname:HOSTNAME,action:'wrong_action'});
    return Response.json({success:true,hostname:HOSTNAME,action});
  }
  return originalFetch(input,init);
};

function token(action){const value=`test-turnstile-${crypto.randomUUID()}`;captchaActions.set(value,action);return value;}
function jsonBody(body){return JSON.stringify(body);}
function makeRequest(path,{method='GET',body,origin=SITE_ORIGIN,visitor='',csrf='',admin=''}={}){
  const headers=new Headers();if(origin!==null)headers.set('Origin',origin);if(body!==undefined)headers.set('Content-Type','application/json');if(visitor)headers.set('X-Forest-Visitor',visitor);if(csrf)headers.set('X-CSRF-Token',csrf);if(admin)headers.set('X-Forest-Admin-Session',admin);
  return new Request('https://forest-worker.test'+path,{method,headers,body:body===undefined?undefined:jsonBody(body)});
}
async function call(path,options,env){return worker.fetch(makeRequest(path,options),env);}
async function payload(response){return response.json();}

async function context(env,previousVisitor=''){
  const response=await call('/api/v1/config',{visitor:previousVisitor||''},env);assert.equal(response.status,200);
  const config=await payload(response);assert.ok(config.visitorToken);assert.ok(config.csrfToken);
  return {visitor:config.visitorToken,csrf:config.csrfToken};
}

function sampleTree(title='A small Bologna tree'){
  return {title,wish:'Warm wishes from Bologna ♡',treeStyle:'forest',sceneStyle:'night',lights:true,ornaments:[{id:'ornament_1',type:'star',x:300,y:210,size:1,color:'#edc15d'},{id:'ornament_2',type:'bauble',x:260,y:330,size:.85,color:'#d96d60'}]};
}

async function adminLogin(env,ctx){
  const response=await call('/api/v1/admin/session',{method:'POST',visitor:ctx.visitor,csrf:ctx.csrf,body:{adminToken:env.ADMIN_API_TOKEN,turnstileToken:token('christmas_admin_login')}},env);
  assert.equal(response.status,200);return (await payload(response)).session;
}

async function postTree(env,ctx,{title='Test tree',key=crypto.randomUUID(),tree=sampleTree(title)}={}){
  const ownerToken=crypto.randomUUID()+crypto.randomUUID();
  const response=await call('/api/v1/trees',{method:'POST',visitor:ctx.visitor,csrf:ctx.csrf,body:{tree,idempotencyKey:key,ownerToken,turnstileToken:token('christmas_tree_submit')}},env);
  return {response,result:await payload(response),ownerToken,key,tree};
}

test('config issues signed visitor and CSRF tokens; exact Origin and signed CSRF are required',async t=>{
  const env=envFactory();t.after(()=>env.FOREST_DB.close());
  const cfg=await context(env);assert.equal((await payload(await call('/health',{},env))).submissionsOpen,true);
  const wrongOrigin=await call('/api/v1/trees',{method:'POST',origin:'https://evil.example',visitor:cfg.visitor,csrf:cfg.csrf,body:{}},env);assert.equal(wrongOrigin.status,403);
  const nullOrigin=await call('/api/v1/trees',{method:'POST',origin:'null',visitor:cfg.visitor,csrf:cfg.csrf,body:{}},env);assert.equal(nullOrigin.status,403);
  const wrongCsrf=await call('/api/v1/trees',{method:'POST',visitor:cfg.visitor,csrf:'forged',body:{}},env);assert.equal(wrongCsrf.status,403);
  const preflight=await call('/api/v1/trees',{method:'OPTIONS',origin:SITE_ORIGIN},env);assert.equal(preflight.status,204);assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),SITE_ORIGIN);
  const hostilePreflight=await call('/api/v1/trees',{method:'OPTIONS',origin:'https://evil.example'},env);assert.equal(hostilePreflight.status,403);
});

test('same-origin admin GETs without Origin retain CSRF, session and browser-origin checks',async t=>{
  const env=envFactory();t.after(()=>env.FOREST_DB.close());
  const ctx=await context(env),session=await adminLogin(env,ctx);
  const headers={'X-CSRF-Token':ctx.csrf,'X-Forest-Admin-Session':session,'Sec-Fetch-Site':'same-origin'};
  const read=(extra={},method='GET')=>worker.fetch(new Request(SITE_ORIGIN+'/api/v1/admin/queue',{method,headers:{...headers,...extra}}),env);
  assert.equal((await read()).status,200);
  assert.equal((await read({'Sec-Fetch-Site':'','Referer':SITE_ORIGIN+'/christmas-forest-admin.html'})).status,200);
  assert.equal((await read({'Sec-Fetch-Site':''})).status,403);
  assert.equal((await read({'Sec-Fetch-Site':'cross-site',Referer:'https://evil.example/'})).status,403);
  assert.equal((await read({Origin:'null'})).status,403);
  assert.equal((await read({'X-CSRF-Token':''})).status,403);
  assert.equal((await read({'X-Forest-Admin-Session':''})).status,401);
  assert.equal((await read({},'POST')).status,403);
});

test('main site can submit with its own Turnstile hostname but cannot use admin routes',async t=>{
  const env=envFactory();
  t.after(()=>env.FOREST_DB.close());
  env.MAIN_SITE_ORIGIN=SITE_ORIGIN;
  env.PUBLIC_ORIGIN='https://forest-worker.test';
  env.PUBLIC_HOSTNAME='forest-worker.test';
  const config=await call('/api/v1/config',{},env);
  assert.equal(config.headers.get('Access-Control-Allow-Origin'),SITE_ORIGIN);
  const ctx=await context(env);
  const payloadForOrigin={method:'POST',visitor:ctx.visitor,csrf:ctx.csrf,body:{
    tree:sampleTree(),idempotencyKey:'cross_origin_submit_123',ownerToken:crypto.randomUUID()+crypto.randomUUID()
  }};
  const wrongHost=await call('/api/v1/trees',{...payloadForOrigin,origin:env.PUBLIC_ORIGIN,body:{...payloadForOrigin.body,turnstileToken:token('christmas_tree_submit')}},env);
  assert.equal(wrongHost.status,403);
  const accepted=await postTree(env,ctx);
  assert.equal(accepted.response.status,201);
  assert.equal(accepted.response.headers.get('Access-Control-Allow-Origin'),SITE_ORIGIN);
  const preflight=await call('/api/v1/trees',{method:'OPTIONS'},env);
  assert.equal(preflight.status,204);
  assert.doesNotMatch(preflight.headers.get('Access-Control-Allow-Headers'),/Admin/i);
  for(const method of ['OPTIONS','POST']) {
    assert.equal((await call('/api/v1/admin/session',{method,visitor:ctx.visitor,csrf:ctx.csrf},env)).status,403);
  }
});

test('submission is validated, Turnstile action and hostname are checked, and idempotency avoids duplicates',async t=>{
  const env=envFactory();t.after(()=>env.FOREST_DB.close());const ctx=await context(env);
  const base={tree:sampleTree('Original'),idempotencyKey:'submit_key_123456789',ownerToken:crypto.randomUUID()+crypto.randomUUID()};
  const invalid=await call('/api/v1/trees',{method:'POST',visitor:ctx.visitor,csrf:ctx.csrf,body:{...base,tree:{...base.tree,ornaments:[{...base.tree.ornaments[0],x:9999}],},turnstileToken:token('christmas_tree_submit')}},env);assert.equal(invalid.status,400);
  const wrongAction=await call('/api/v1/trees',{method:'POST',visitor:ctx.visitor,csrf:ctx.csrf,body:{...base,turnstileToken:token('wrong-action')}},env);assert.equal(wrongAction.status,403);
  const wrongHost=await call('/api/v1/trees',{method:'POST',visitor:ctx.visitor,csrf:ctx.csrf,body:{...base,turnstileToken:token('wrong-host')}},env);assert.equal(wrongHost.status,403);
  const accepted=await call('/api/v1/trees',{method:'POST',visitor:ctx.visitor,csrf:ctx.csrf,body:{...base,turnstileToken:token('christmas_tree_submit')}},env);assert.equal(accepted.status,201);const first=await payload(accepted);assert.equal(first.status,'pending');
  const duplicate=await call('/api/v1/trees',{method:'POST',visitor:ctx.visitor,csrf:ctx.csrf,body:{...base,turnstileToken:token('christmas_tree_submit')}},env);assert.equal(duplicate.status,200);assert.equal((await payload(duplicate)).submissionId,first.submissionId);
  const raceBody={...base,idempotencyKey:'race_submit_key_1234567',tree:sampleTree('Concurrent original'),ownerToken:crypto.randomUUID()+crypto.randomUUID()};
  const raced=await Promise.all([1,2].map(()=>call('/api/v1/trees',{method:'POST',visitor:ctx.visitor,csrf:ctx.csrf,body:{...raceBody,turnstileToken:token('christmas_tree_submit')}},env)));
  assert.deepEqual(raced.map(r=>r.status).sort(),[200,201]);
  const count=await env.FOREST_DB.prepare('SELECT COUNT(*) AS n FROM christmas_trees').first();assert.equal(count.n,2);
  const pendingResponse=await call('/api/v1/trees?sort=latest',{},env);assert.equal((await payload(pendingResponse)).total,0);
  const detail=await call('/api/v1/trees/'+first.submissionId,{},env);assert.equal(detail.status,404);
});

test('public visibility follows only audited admin state transitions; admin sessions revoke and pending stays private',async t=>{
  const env=envFactory();t.after(()=>env.FOREST_DB.close());const author=await context(env),submitted=await postTree(env,author);const id=submitted.result.submissionId;
  const noAdmin=await call('/api/v1/admin/queue',{visitor:author.visitor,csrf:author.csrf},env);assert.equal(noAdmin.status,401);
  const session=await adminLogin(env,author);
  const queue=await call('/api/v1/admin/queue?status=pending',{visitor:author.visitor,csrf:author.csrf,admin:session},env);assert.equal(queue.status,200);const queueData=await payload(queue);assert.equal(queueData.pendingCount,1);assert.equal(queueData.items[0].status,'pending');
  const moderation=()=>call(`/api/v1/admin/trees/${id}/moderate`,{method:'POST',visitor:author.visitor,csrf:author.csrf,admin:session,body:{status:'approved',reasonCode:'approved_reviewed'}},env);
  const concurrent=await Promise.all([moderation(),moderation()]);assert.ok(concurrent.every(r=>[200,409].includes(r.status)));
  const concurrentBodies=await Promise.all(concurrent.map(payload));
  assert.equal(concurrent.filter(r=>r.status===200).length,concurrentBodies.some(body=>body.unchanged)?2:1);
  assert.equal(concurrent.filter(r=>r.status===409).length,concurrentBodies.some(body=>body.unchanged)?0:1);
  const duplicateApprove=await call(`/api/v1/admin/trees/${id}/moderate`,{method:'POST',visitor:author.visitor,csrf:author.csrf,admin:session,body:{status:'approved',reasonCode:'approved_reviewed'}},env);assert.equal((await payload(duplicateApprove)).unchanged,true);
  const list=await payload(await call('/api/v1/trees?sort=latest',{},env));assert.equal(list.total,1);assert.equal(list.items[0].id,id);
  const lamps=await payload(await call('/api/v1/community-tree',{},env));assert.deepEqual(lamps,{approvedTrees:1,lamps:1});
  const audits=await env.FOREST_DB.prepare('SELECT COUNT(*) AS n FROM christmas_moderation_actions').first();assert.equal(audits.n,1);
  const logout=await call('/api/v1/admin/logout',{method:'POST',visitor:author.visitor,csrf:author.csrf,admin:session,body:{}},env);assert.equal(logout.status,200);
  const revoked=await call('/api/v1/admin/queue',{visitor:author.visitor,csrf:author.csrf,admin:session},env);assert.equal(revoked.status,401);
});

test('stars are unique under concurrent retries and rate limits are server-side',async t=>{
  const env=envFactory();t.after(()=>env.FOREST_DB.close());const adminCtx=await context(env),session=await adminLogin(env,adminCtx);const trees=[];
  for(let i=0;i<3;i++){const ctx=await context(env);const item=await postTree(env,ctx,{title:`Star tree ${i}`});trees.push({ctx,id:item.result.submissionId});const res=await call(`/api/v1/admin/trees/${item.result.submissionId}/moderate`,{method:'POST',visitor:adminCtx.visitor,csrf:adminCtx.csrf,admin:session,body:{status:'approved',reasonCode:'approved_reviewed'}},env);assert.equal(res.status,200);}
  const voter=await context(env),vote=()=>call(`/api/v1/trees/${trees[0].id}/stars`,{method:'POST',visitor:voter.visitor,csrf:voter.csrf,body:{turnstileToken:token('christmas_tree_star')}},env);
  const raced=await Promise.all([vote(),vote()]);assert.ok(raced.every(r=>[200,201].includes(r.status)));
  const stars=await env.FOREST_DB.prepare('SELECT COUNT(*) AS n FROM christmas_stars WHERE tree_id=?').bind(trees[0].id).first();assert.equal(stars.n,1);
  const second=await call(`/api/v1/trees/${trees[1].id}/stars`,{method:'POST',visitor:voter.visitor,csrf:voter.csrf,body:{turnstileToken:token('christmas_tree_star')}},env);assert.equal(second.status,201);
  const limited=await call(`/api/v1/trees/${trees[2].id}/stars`,{method:'POST',visitor:voter.visitor,csrf:voter.csrf,body:{turnstileToken:token('christmas_tree_star')}},env);assert.equal(limited.status,429);
  const popular=await payload(await call('/api/v1/trees?sort=popular',{},env));assert.equal(popular.items[0].stars,1);
});

test('reports are idempotent and a policy decision atomically hides the work with audit records',async t=>{
  const env=envFactory();t.after(()=>env.FOREST_DB.close());const adminCtx=await context(env),session=await adminLogin(env,adminCtx),author=await context(env);const item=await postTree(env,author);const id=item.result.submissionId;
  await call(`/api/v1/admin/trees/${id}/moderate`,{method:'POST',visitor:adminCtx.visitor,csrf:adminCtx.csrf,admin:session,body:{status:'approved',reasonCode:'approved_reviewed'}},env);
  const reporter=await context(env),key='report-idem-123456789';const reportBody={reason:'personal_information',idempotencyKey:key,turnstileToken:token('christmas_tree_report')};
  const reportResponse=await call(`/api/v1/trees/${id}/reports`,{method:'POST',visitor:reporter.visitor,csrf:reporter.csrf,body:reportBody},env);assert.equal(reportResponse.status,201);const report=await payload(reportResponse);
  const duplicate=await call(`/api/v1/trees/${id}/reports`,{method:'POST',visitor:reporter.visitor,csrf:reporter.csrf,body:{...reportBody,turnstileToken:token('christmas_tree_report')}},env);assert.equal((await payload(duplicate)).duplicate,true);
  const decision={status:'resolved',reasonCode:'policy_violation'};const resolved=await call(`/api/v1/admin/reports/${report.reportId}/resolve`,{method:'POST',visitor:adminCtx.visitor,csrf:adminCtx.csrf,admin:session,body:decision},env);assert.equal(resolved.status,200);
  const repeated=await call(`/api/v1/admin/reports/${report.reportId}/resolve`,{method:'POST',visitor:adminCtx.visitor,csrf:adminCtx.csrf,admin:session,body:decision},env);assert.equal((await payload(repeated)).unchanged,true);
  assert.equal((await call(`/api/v1/trees/${id}`,{},env)).status,404);
  assert.equal((await env.FOREST_DB.prepare('SELECT COUNT(*) AS n FROM christmas_report_actions').first()).n,1);
  assert.equal((await env.FOREST_DB.prepare("SELECT COUNT(*) AS n FROM christmas_moderation_actions WHERE to_status='hidden'").first()).n,1);
});

test('privacy requests require work ownership, give a private reference, support status and deletion, and preserve audit',async t=>{
  const env=envFactory();t.after(()=>env.FOREST_DB.close());const owner=await context(env),adminCtx=await context(env),session=await adminLogin(env,adminCtx),item=await postTree(env,owner,{title:'Private request tree'});const id=item.result.submissionId;
  const bad=await call('/api/v1/privacy-requests',{method:'POST',visitor:owner.visitor,csrf:owner.csrf,body:{type:'delete',treeId:id,ownerToken:'x'.repeat(40),reference:'r'.repeat(40),idempotencyKey:'privacy-idem-12345',turnstileToken:token('christmas_privacy_request')}},env);assert.equal(bad.status,403);
  const body={type:'access',treeId:id,ownerToken:item.ownerToken,reference:'r'.repeat(40),idempotencyKey:'privacy-idem-access-12345',turnstileToken:token('christmas_privacy_request')};const created=await call('/api/v1/privacy-requests',{method:'POST',visitor:owner.visitor,csrf:owner.csrf,body},env);assert.equal(created.status,201);const request=await payload(created);
  const queue=await payload(await call('/api/v1/admin/privacy-requests',{visitor:adminCtx.visitor,csrf:adminCtx.csrf,admin:session},env));assert.equal(queue.items.length,1);
  const completed=await call(`/api/v1/admin/privacy-requests/${request.requestId}/resolve`,{method:'POST',visitor:adminCtx.visitor,csrf:adminCtx.csrf,admin:session,body:{status:'completed',reasonCode:'request_fulfilled'}},env);assert.equal(completed.status,200);
  const status=await payload(await call('/api/v1/privacy-requests/status',{method:'POST',visitor:owner.visitor,csrf:owner.csrf,body:{reference:body.reference}},env));assert.equal(status.status,'completed');assert.equal(status.result.id,id);
  const deletion={type:'delete',treeId:id,ownerToken:item.ownerToken,reference:'d'.repeat(40),idempotencyKey:'privacy-idem-delete-12345',turnstileToken:token('christmas_privacy_request')};const deletionResponse=await call('/api/v1/privacy-requests',{method:'POST',visitor:owner.visitor,csrf:owner.csrf,body:deletion},env);assert.equal(deletionResponse.status,201);const deletionRequest=await payload(deletionResponse);
  const removed=await call(`/api/v1/admin/privacy-requests/${deletionRequest.requestId}/resolve`,{method:'POST',visitor:adminCtx.visitor,csrf:adminCtx.csrf,admin:session,body:{status:'completed',reasonCode:'data_removed'}},env);assert.equal(removed.status,200);assert.equal((await call(`/api/v1/trees/${id}`,{},env)).status,404);
  assert.equal((await env.FOREST_DB.prepare('SELECT COUNT(*) AS n FROM christmas_privacy_request_actions').first()).n,2);
  assert.equal((await env.FOREST_DB.prepare('SELECT COUNT(*) AS n FROM christmas_trees').first()).n,0);
});

test('public reads never expose private columns; HTML stays text; D1 constraints and relationships hold',async t=>{
  const env=envFactory();t.after(()=>env.FOREST_DB.close());const author=await context(env),adminCtx=await context(env),session=await adminLogin(env,adminCtx);const item=await postTree(env,author,{title:'<img src=x onerror=alert(1)>'});const id=item.result.submissionId;
  const hidden=await call('/api/v1/trees/'+id,{},env);assert.equal(hidden.status,404);
  await call(`/api/v1/admin/trees/${id}/moderate`,{method:'POST',visitor:adminCtx.visitor,csrf:adminCtx.csrf,admin:session,body:{status:'approved',reasonCode:'approved_reviewed'}},env);
  const response=await call('/api/v1/trees/'+id,{},env),publicData=await payload(response);assert.equal(publicData.title,'<img src=x onerror=alert(1)>');assert.equal('owner_token_hash' in publicData,false);assert.equal('idempotency_hash' in publicData,false);assert.equal('ownerToken' in publicData,false);
  assert.equal(response.headers.get('X-Content-Type-Options'),'nosniff');assert.deepEqual(env.FOREST_DB.raw.prepare('PRAGMA foreign_key_check').all(),[]);
  const orphanStars=env.FOREST_DB.raw.prepare('SELECT COUNT(*) AS n FROM christmas_stars s LEFT JOIN christmas_trees t ON t.id=s.tree_id WHERE t.id IS NULL').get();assert.equal(orphanStars.n,0);
});

test('fresh schema avoids PRAGMAs that D1 does not allow to change inside migrations',()=>{
  assert.doesNotMatch(migration,/PRAGMA\s+foreign_keys\s*=/i);
  assert.match(migration,/REFERENCES christmas_trees\(id\) ON DELETE CASCADE/);
});

test('closed mode keeps public reads but refuses new submissions and votes',async t=>{
  const env=envFactory();t.after(()=>env.FOREST_DB.close());env.SUBMISSIONS_OPEN='false';const ctx=await context(env);assert.equal((await payload(await call('/api/v1/config',{visitor:ctx.visitor},env))).submissionsOpen,false);
  const result=await call('/api/v1/trees',{method:'POST',visitor:ctx.visitor,csrf:ctx.csrf,body:{tree:sampleTree(),idempotencyKey:'closed-mode-1234567',ownerToken:crypto.randomUUID()+crypto.randomUUID(),turnstileToken:token('christmas_tree_submit')}},env);assert.equal(result.status,503);
  assert.equal((await call('/api/v1/trees',{},env)).status,200);
});

test('scheduled cleanup is scoped to expired rate/session data and old unpublished content',async t=>{
  const env=envFactory();t.after(()=>env.FOREST_DB.close());const now=Date.now(),old=now-180*24*60*60*1000;
  await env.FOREST_DB.prepare("INSERT INTO christmas_trees(id,title,wish,tree_style,scene_style,lights_on,ornament_json,status,owner_token_hash,idempotency_hash,created_at_ms) VALUES('old-rejected','Old','Wish','forest','night',1,'[]','rejected','hash','idem-old',?)").bind(old).run();
  await env.FOREST_DB.prepare("INSERT INTO christmas_trees(id,title,wish,tree_style,scene_style,lights_on,ornament_json,status,owner_token_hash,idempotency_hash,created_at_ms) VALUES('old-approved','Keep','Wish','forest','night',1,'[]','approved','hash2','idem-keep',?)").bind(old).run();
  await env.FOREST_DB.prepare('INSERT INTO christmas_rate_limits(key_digest,operation,count,window_end_ms) VALUES(?,?,1,?)').bind('expired','test',old).run();
  await worker.scheduled({},env);
  assert.equal(await env.FOREST_DB.prepare('SELECT id FROM christmas_trees WHERE id=?').bind('old-rejected').first(),null);
  assert.ok(await env.FOREST_DB.prepare('SELECT id FROM christmas_trees WHERE id=?').bind('old-approved').first());
  assert.equal(await env.FOREST_DB.prepare('SELECT key_digest FROM christmas_rate_limits WHERE key_digest=?').bind('expired').first(),null);
});

test.after(()=>{globalThis.fetch=originalFetch;});

test('staging visitor gate requires a current admin-issued browser grant',async t=>{
  const env=envFactory();t.after(()=>env.FOREST_DB.close());
  env.STAGING_VISITOR_GATE='required';
  const ctx=await context(env);
  const gallery='/api/v1/trees';
  const grantPath='/api/v1/admin/staging-visitor';
  assert.equal((await call(gallery,{},env)).status,401);
  assert.equal((await call(grantPath,{...ctx,method:'POST',body:{}},env)).status,401);
  const admin=await adminLogin(env,ctx);
  const options={...ctx,admin,method:'POST',body:{}};
  const grant=await call(grantPath,options,env);
  assert.equal(grant.status,200);
  const cookie=grant.headers.get('Set-Cookie');
  assert.match(cookie,/; Secure; HttpOnly; SameSite=Strict/);
  const visit=path=>worker.fetch(new Request('https://forest-worker.test'+path,{headers:{Cookie:cookie.split(';')[0]}}),env);
  assert.equal((await visit(gallery)).status,200);
  await call('/api/v1/admin/logout',options,env);
  assert.equal((await visit(gallery)).status,401);
});
