const ORNAMENT_TYPES = new Set(['bauble','star','bow','bell','candy','snow','ginger','gift','heart','orange','sock','flower']);
const COLORS = new Set(['#d96d60','#edc15d','#e9e0cf','#e8a8a4','#99c8ba','#a7bed5','#bc8458','#f2f8f2']);
const TREE_STYLES = new Set(['forest','mint','blue']);
const SCENES = new Set(['night','dusk','day']);
const REPORT_REASONS = new Set(['personal_information','harmful_content','copyright','spam','other']);
const MODERATION_REASONS = new Set(['approved_reviewed','rejected_policy','hidden_report','restored_reviewed']);
const MAX_BODY_BYTES = 24_000;
const encoder = new TextEncoder();

function json(data, status = 200, origin = null, extraHeaders = {}) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders
  });
  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
  }
  return new Response(JSON.stringify(data), {status, headers});
}

function fail(code, status = 400) {
  return {error: {code}};
}

function isConfigured(env) {
  return Boolean(env.FOREST_DB && env.SESSION_SECRET && env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY && env.PUBLIC_ORIGIN && env.PUBLIC_HOSTNAME);
}

function isOpen(env) {
  return env.SUBMISSIONS_OPEN === 'true' && isConfigured(env) && Boolean(env.ADMIN_API_TOKEN);
}

function base64url(bytes) {
  let raw = '';
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}

function randomToken(size = 32) {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return base64url(bytes);
}

async function hmac(value, secret) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}

async function hash(value) {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

function constantTimeEqual(a, b) {
  const left = encoder.encode(String(a));
  const right = encoder.encode(String(b));
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) diff |= (left[i % (left.length || 1)] || 0) ^ (right[i % (right.length || 1)] || 0);
  return diff === 0;
}

async function signedToken(prefix, secret, ttlMs, payload = randomToken(24)) {
  const expires = Date.now() + ttlMs;
  const message = `${prefix}.${payload}.${expires}`;
  return `${message}.${base64url(await hmac(message, secret))}`;
}

async function verifySignedToken(token, prefix, secret) {
  if (typeof token !== 'string' || token.length > 512) return null;
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== prefix) return null;
  const [kind, payload, expiry, signature] = parts;
  if (!payload || !/^\d{13}$/.test(expiry) || Number(expiry) < Date.now()) return null;
  const message = `${kind}.${payload}.${expiry}`;
  const expected = base64url(await hmac(message, secret));
  return constantTimeEqual(expected, signature) ? {payload, expiresAt: Number(expiry)} : null;
}

async function readJson(request) {
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > MAX_BODY_BYTES) return {error:'body_too_large'};
  if (!request.body) return {error:'invalid_json'};
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) { await reader.cancel(); return {error:'body_too_large'}; }
      chunks.push(value);
    }
  } catch { return {error:'invalid_json'}; }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes)); }
  catch { return {error:'invalid_json'}; }
}

function codePoints(value) { return Array.from(value); }
function cleanLabel(value, min, max) {
  if (typeof value !== 'string') return null;
  const cleaned = value.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f]/g,'').trim();
  const length = codePoints(cleaned).length;
  return length >= min && length <= max ? cleaned : null;
}

function sanitizeTree(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const title = cleanLabel(input.title, 1, 28);
  const wish = cleanLabel(input.wish, 1, 42);
  const treeStyle = TREE_STYLES.has(input.treeStyle) ? input.treeStyle : null;
  const sceneStyle = SCENES.has(input.sceneStyle) ? input.sceneStyle : null;
  if (!title || !wish || !treeStyle || !sceneStyle || typeof input.lights !== 'boolean' || !Array.isArray(input.ornaments) || input.ornaments.length > 60) return null;
  const seen = new Set();
  const ornaments = [];
  for (const item of input.ornaments) {
    if (!item || typeof item !== 'object' || !ORNAMENT_TYPES.has(item.type)) return null;
    const id = typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,44}$/.test(item.id) ? item.id : null;
    const x = Number(item.x), y = Number(item.y), size = Number(item.size);
    const color = COLORS.has(item.color) ? item.color : null;
    if (!id || seen.has(id) || !Number.isFinite(x) || !Number.isFinite(y) || y < 196 || y > 528 || !Number.isFinite(size) || size < .65 || size > 1.5 || !color) return null;
    const half=Math.max(49,Math.min(205,47+(y-182)*.46));
    if(x<300-half||x>300+half)return null;
    seen.add(id);
    ornaments.push({id,type:item.type,x:Number(x.toFixed(1)),y:Number(y.toFixed(1)),size:Number(size.toFixed(2)),color});
  }
  const normalized = {title,wish,treeStyle,sceneStyle,lights:input.lights,ornaments};
  if (encoder.encode(JSON.stringify(normalized)).byteLength > 15_000) return null;
  return normalized;
}

function safeInteger(value, fallback, min, max) {
  const number = Number(value);
  return Number.isInteger(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

async function visitorFromRequest(request, env) {
  const verified = await verifySignedToken(request.headers.get('X-Forest-Visitor') || '', 'v1', env.SESSION_SECRET || '');
  if (!verified) return null;
  return hash(`voter:${verified.payload}`);
}

async function csrfToken(env) {
  return signedToken('c1', env.SESSION_SECRET, 30 * 60 * 1000);
}

function acceptsOrigin(origin, pathname, env) {
  if (!origin) return false;
  if (origin === env.PUBLIC_ORIGIN) return true;
  return origin === env.MAIN_SITE_ORIGIN &&
    pathname.startsWith('/api/v1/') &&
    pathname !== '/api/v1/admin' &&
    !pathname.startsWith('/api/v1/admin/');
}

async function requireMutation(request, env, allowAdminRead = false) {
  const origin = request.headers.get('Origin');
  const {pathname} = new URL(request.url);
  // Same-origin GET fetches can omit Origin. Only authenticated admin reads may
  // use browser same-origin evidence instead; signed CSRF and admin checks remain.
  let sameOriginRead = false;
  if (allowAdminRead && request.method === 'GET' && origin === null && new URL(request.url).origin === env.PUBLIC_ORIGIN) {
    let referrerOrigin = '';
    try { referrerOrigin = new URL(request.headers.get('Referer')).origin; } catch {}
    sameOriginRead = request.headers.get('Sec-Fetch-Site') === 'same-origin' || referrerOrigin === env.PUBLIC_ORIGIN;
  }
  if (!env.PUBLIC_ORIGIN || (!acceptsOrigin(origin,pathname,env) && !sameOriginRead)) return json(fail('origin_rejected',403),403);
  const verified = await verifySignedToken(request.headers.get('X-CSRF-Token') || '', 'c1', env.SESSION_SECRET || '');
  if (!verified) return json(fail('csrf_rejected',403),403,origin);
  return null;
}

async function verifyTurnstile(token, action, request, env) {
  if (!env.TURNSTILE_SECRET_KEY || !env.PUBLIC_HOSTNAME || typeof token !== 'string' || token.length < 10 || token.length > 4096) return false;
  try {
    const body = new URLSearchParams({secret:env.TURNSTILE_SECRET_KEY,response:token});
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body,signal:AbortSignal.timeout(5000)});
    if (!response.ok) return false;
    const result = await response.json();
    const origin = request.headers.get('Origin');
    const expectedHostname = env.MAIN_SITE_ORIGIN && origin === env.MAIN_SITE_ORIGIN
      ? new URL(env.MAIN_SITE_ORIGIN).hostname
      : env.PUBLIC_HOSTNAME;
    return result.success === true && result.hostname === expectedHostname && result.action === action;
  } catch { return false; }
}

async function rateLimit(db, digest, operation, now, limit, windowMs) {
  const key = await hash(`rate:${operation}:${digest}`);
  const statement = db.prepare(`INSERT INTO christmas_rate_limits(key_digest,operation,count,window_end_ms)
    VALUES(?,?,1,?) ON CONFLICT(key_digest) DO UPDATE SET
    count=CASE WHEN christmas_rate_limits.window_end_ms<=? THEN 1 ELSE christmas_rate_limits.count+1 END,
    window_end_ms=CASE WHEN christmas_rate_limits.window_end_ms<=? THEN excluded.window_end_ms ELSE christmas_rate_limits.window_end_ms END
    RETURNING count`).bind(key,operation,now+windowMs,now,now);
  const result = await statement.first();
  return Number(result?.count || 0) <= limit;
}

async function getAdmin(request, env) {
  const token = request.headers.get('X-Forest-Admin-Session') || '';
  const verified = await verifySignedToken(token, 'a1', env.ADMIN_API_TOKEN || '');
  if(!verified||!env.FOREST_DB)return null;
  const active=await env.FOREST_DB.prepare('SELECT 1 AS active FROM christmas_admin_sessions WHERE token_digest=? AND expires_at_ms>? AND revoked_at_ms IS NULL').bind(await hash(`admin-session:${token}`),Date.now()).first();
  return active ? {sessionId:verified.payload} : null;
}

function treeSelect() {
  return `id,title,wish,tree_style AS treeStyle,scene_style AS sceneStyle,lights_on AS lights,
    ornament_json AS ornaments,star_count AS stars,created_at_ms AS createdAt`;
}

async function listTrees(request, env, origin) {
  if (!env.FOREST_DB) return json(fail('forest_unavailable',503),503,origin);
  const url = new URL(request.url);
  const sort = ['latest','popular','random'].includes(url.searchParams.get('sort')) ? url.searchParams.get('sort') : 'latest';
  const limit = safeInteger(url.searchParams.get('limit'),12,1,24);
  const offset = safeInteger(url.searchParams.get('offset'),0,0,10_000);
  const order = sort==='popular' ? 'star_count DESC,created_at_ms DESC' : sort==='random' ? 'random()' : 'created_at_ms DESC';
  const result = await env.FOREST_DB.prepare(`SELECT ${treeSelect()} FROM christmas_trees WHERE status='approved' ORDER BY ${order} LIMIT ? OFFSET ?`).bind(limit,offset).all();
  const count = await env.FOREST_DB.prepare(`SELECT COUNT(*) AS total FROM christmas_trees WHERE status='approved'`).first();
  const trees = (result.results || []).map(row=>({...row,lights:Boolean(row.lights),ornaments:JSON.parse(row.ornaments)}));
  return json({items:trees,total:Number(count?.total||0),sort,limit,offset},200,origin);
}

async function publicTree(request, env, id, origin) {
  const row = await env.FOREST_DB.prepare(`SELECT ${treeSelect()} FROM christmas_trees WHERE id=? AND status='approved'`).bind(id).first();
  if (!row) return json(fail('not_found',404),404,origin);
  return json({...row,lights:Boolean(row.lights),ornaments:JSON.parse(row.ornaments)},200,origin);
}

async function issueConfig(request, env, origin) {
  if (!env.SESSION_SECRET) return json({forestAvailable:false,submissionsOpen:false,turnstileSiteKey:null,visitorToken:null,csrfToken:null},200,origin);
  const supplied = request.headers.get('X-Forest-Visitor') || '';
  const valid = await verifySignedToken(supplied,'v1',env.SESSION_SECRET);
  const visitorToken = valid ? supplied : await signedToken('v1',env.SESSION_SECRET,90*24*60*60*1000);
  const forestAvailable = Boolean(env.FOREST_DB);
  const staging = env.STAGING_VISITOR_GATE === 'required';
  const submissionsOpen = isOpen(env) && (!staging || await stagingVisitorAllowed(request, env));
  const response = json({forestAvailable,submissionsOpen,stagingVisitorGate:staging,turnstileSiteKey:env.TURNSTILE_SITE_KEY||null,visitorToken,csrfToken:await csrfToken(env)},200,origin);
  return response;
}

const stagingCookieName = '__Host-forest-staging-visitor';

async function stagingVisitorAllowed(request, env) {
  const field = (request.headers.get('Cookie') || '').split(';').map(part => part.trim())
    .find(part => part.startsWith(stagingCookieName + '='));
  const grant = env.SESSION_SECRET && await verifySignedToken(field?.slice(stagingCookieName.length + 1), 'sv1', env.SESSION_SECRET);
  if (!grant || !env.FOREST_DB) return false;
  const session = await env.FOREST_DB.prepare(
    'SELECT 1 AS active FROM christmas_admin_sessions WHERE token_digest=? AND expires_at_ms>? AND revoked_at_ms IS NULL'
  ).bind(grant.payload, Date.now()).first();
  return Boolean(session);
}

async function submitTree(request, env, origin) {
  if (!isOpen(env)) return json(fail('submissions_closed',503),503,origin);
  const denied = await requireMutation(request,env); if (denied) return denied;
  const visitor = await visitorFromRequest(request,env); if (!visitor) return json(fail('visitor_session_required',401),401,origin);
  const body = await readJson(request); if (body.error) return json(fail(body.error,body.error==='body_too_large'?413:400),body.error==='body_too_large'?413:400,origin);
  const idem = typeof body.idempotencyKey==='string' && /^[A-Za-z0-9_-]{12,100}$/.test(body.idempotencyKey) ? body.idempotencyKey : null;
  const ownerToken = typeof body.ownerToken==='string' && /^[A-Za-z0-9_-]{32,128}$/.test(body.ownerToken) ? body.ownerToken : null;
  const tree = sanitizeTree(body.tree);
  if (!idem || !ownerToken || !tree) return json(fail('invalid_submission'),400,origin);
  if (!await verifyTurnstile(body.turnstileToken,'christmas_tree_submit',request,env)) return json(fail('turnstile_rejected',403),403,origin);
  const idemHash = await hash(`tree:${visitor}:${idem}`);
  const existing = await env.FOREST_DB.prepare('SELECT id,status FROM christmas_trees WHERE idempotency_hash=?').bind(idemHash).first();
  if (existing) return json({submissionId:existing.id,status:existing.status,duplicate:true},200,origin);
  if (!await rateLimit(env.FOREST_DB,visitor,'tree_submit',Date.now(),3,60*60*1000)) return json(fail('rate_limited',429),429,origin);
  const id = crypto.randomUUID(); const ownerHash = await hash(`owner:${ownerToken}`); const now = Date.now();
  const inserted=await env.FOREST_DB.prepare(`INSERT INTO christmas_trees(id,title,wish,tree_style,scene_style,lights_on,ornament_json,status,star_count,owner_token_hash,idempotency_hash,created_at_ms)
    VALUES(?,?,?,?,?,?,?,'pending',0,?,?,?) ON CONFLICT(idempotency_hash) DO NOTHING RETURNING id`).bind(id,tree.title,tree.wish,tree.treeStyle,tree.sceneStyle,tree.lights?1:0,JSON.stringify(tree.ornaments),ownerHash,idemHash,now).first();
  if(!inserted){const duplicate=await env.FOREST_DB.prepare('SELECT id,status FROM christmas_trees WHERE idempotency_hash=?').bind(idemHash).first();return duplicate?json({submissionId:duplicate.id,status:duplicate.status,duplicate:true},200,origin):json(fail('submission_conflict',409),409,origin);}
  return json({submissionId:id,status:'pending'},201,origin);
}

async function submitStar(request, env, id, origin) {
  if (!isOpen(env)) return json(fail('submissions_closed',503),503,origin);
  const denied=await requireMutation(request,env);if(denied)return denied;
  const visitor=await visitorFromRequest(request,env);if(!visitor)return json(fail('visitor_session_required',401),401,origin);
  const body=await readJson(request);if(body.error)return json(fail(body.error),400,origin);
  if(!await verifyTurnstile(body.turnstileToken,'christmas_tree_star',request,env))return json(fail('turnstile_rejected',403),403,origin);
  const tree=await env.FOREST_DB.prepare("SELECT id FROM christmas_trees WHERE id=? AND status='approved'").bind(id).first();if(!tree)return json(fail('not_found',404),404,origin);
  const prior=await env.FOREST_DB.prepare('SELECT 1 AS found FROM christmas_stars WHERE tree_id=? AND voter_digest=?').bind(id,visitor).first();
  if(prior){const row=await env.FOREST_DB.prepare('SELECT star_count AS stars FROM christmas_trees WHERE id=?').bind(id).first();return json({starred:true,duplicate:true,stars:Number(row?.stars||0)},200,origin);}
  const now=Date.now(),limit=safeInteger(env.STAR_RATE_LIMIT,30,1,100),windowMs=24*60*60*1000,rateKey=await hash(`rate:tree_star:${visitor}`);
  const out=await env.FOREST_DB.batch([
    env.FOREST_DB.prepare(`INSERT INTO christmas_rate_limits(key_digest,operation,count,window_end_ms)
      SELECT ?,?,1,? WHERE NOT EXISTS(SELECT 1 FROM christmas_stars WHERE tree_id=? AND voter_digest=?)
      ON CONFLICT(key_digest) DO UPDATE SET count=CASE WHEN christmas_rate_limits.window_end_ms<=? THEN 1 ELSE christmas_rate_limits.count+1 END,
      window_end_ms=CASE WHEN christmas_rate_limits.window_end_ms<=? THEN excluded.window_end_ms ELSE christmas_rate_limits.window_end_ms END RETURNING count`).bind(rateKey,'tree_star',now+windowMs,id,visitor,now,now),
    env.FOREST_DB.prepare(`INSERT INTO christmas_stars(tree_id,voter_digest,created_at_ms)
      SELECT ?,?,? WHERE 1 AND EXISTS(SELECT 1 FROM christmas_trees WHERE id=? AND status='approved')
      AND NOT EXISTS(SELECT 1 FROM christmas_stars WHERE tree_id=? AND voter_digest=?)
      AND COALESCE((SELECT count FROM christmas_rate_limits WHERE key_digest=?),0)<=? ON CONFLICT(tree_id,voter_digest) DO NOTHING`).bind(id,visitor,now,id,id,visitor,rateKey,limit),
    env.FOREST_DB.prepare('UPDATE christmas_trees SET star_count=(SELECT COUNT(*) FROM christmas_stars WHERE tree_id=?) WHERE id=?').bind(id,id)
  ]);
  const used=Number(out[0]?.results?.[0]?.count||0);if(used>limit)return json(fail('rate_limited',429),429,origin);
  const row=await env.FOREST_DB.prepare('SELECT star_count AS stars FROM christmas_trees WHERE id=?').bind(id).first();
  const inserted=Number(out[0]?.meta?.changes||0)>0;
  return json({starred:true,duplicate:!inserted,stars:Number(row?.stars||0)},inserted?201:200,origin);
}

async function submitReport(request, env, id, origin) {
  if(!isOpen(env))return json(fail('submissions_closed',503),503,origin);
  const denied=await requireMutation(request,env);if(denied)return denied;
  const visitor=await visitorFromRequest(request,env);if(!visitor)return json(fail('visitor_session_required',401),401,origin);
  const body=await readJson(request);if(body.error)return json(fail(body.error),400,origin);
  const reason=REPORT_REASONS.has(body.reason)?body.reason:null;
  const idem=typeof body.idempotencyKey==='string'&&/^[A-Za-z0-9_-]{12,100}$/.test(body.idempotencyKey)?body.idempotencyKey:null;
  if(!reason||!idem)return json(fail('invalid_report'),400,origin);
  if(!await verifyTurnstile(body.turnstileToken,'christmas_tree_report',request,env))return json(fail('turnstile_rejected',403),403,origin);
  const exists=await env.FOREST_DB.prepare("SELECT id FROM christmas_trees WHERE id=? AND status='approved'").bind(id).first();if(!exists)return json(fail('not_found',404),404,origin);
  const idempotencyHash=await hash(`report:${visitor}:${id}:${idem}`);
  const prior=await env.FOREST_DB.prepare('SELECT id,status FROM christmas_tree_reports WHERE idempotency_hash=?').bind(idempotencyHash).first();if(prior)return json({reportId:prior.id,status:prior.status,duplicate:true},200,origin);
  if(!await rateLimit(env.FOREST_DB,visitor,'tree_report',Date.now(),5,24*60*60*1000))return json(fail('rate_limited',429),429,origin);
  const reportId=crypto.randomUUID();
  const inserted=await env.FOREST_DB.prepare("INSERT INTO christmas_tree_reports(id,tree_id,reason_code,status,idempotency_hash,created_at_ms) VALUES(?,?,?,'open',?,?) ON CONFLICT(idempotency_hash) DO NOTHING RETURNING id").bind(reportId,id,reason,idempotencyHash,Date.now()).first();
  if(!inserted){const duplicate=await env.FOREST_DB.prepare('SELECT id,status FROM christmas_tree_reports WHERE idempotency_hash=?').bind(idempotencyHash).first();return duplicate?json({reportId:duplicate.id,status:duplicate.status,duplicate:true},200,origin):json(fail('report_conflict',409),409,origin);}
  return json({reportId,status:'open'},201,origin);
}

async function createAdminSession(request,env,origin){
  if(!env.ADMIN_API_TOKEN)return json(fail('admin_unavailable',503),503,origin);
  const denied=await requireMutation(request,env);if(denied)return denied;
  const body=await readJson(request);if(body.error)return json(fail(body.error),400,origin);
  const visitor=await visitorFromRequest(request,env);if(!visitor)return json(fail('visitor_session_required',401),401,origin);
  if(!await verifyTurnstile(body.turnstileToken,'christmas_admin_login',request,env))return json(fail('turnstile_rejected',403),403,origin);
  if(!await rateLimit(env.FOREST_DB,visitor,'admin_login',Date.now(),5,15*60*1000))return json(fail('rate_limited',429),429,origin);
  if(typeof body.adminToken!=='string'||body.adminToken.length>512||!constantTimeEqual(body.adminToken,env.ADMIN_API_TOKEN))return json(fail('admin_auth_failed',401),401,origin);
  const session=await signedToken('a1',env.ADMIN_API_TOKEN,4*60*60*1000);
  const parts=session.split('.');
  await env.FOREST_DB.prepare('INSERT INTO christmas_admin_sessions(token_digest,expires_at_ms,created_at_ms) VALUES(?,?,?)').bind(await hash(`admin-session:${session}`),Number(parts[2]),Date.now()).run();
  return json({ok:true,session,expiresInSeconds:14400},200,origin);
}

async function requireAdmin(request,env,origin){const admin=await getAdmin(request,env);return admin?null:json(fail('admin_auth_required',401),401,origin);}

async function adminQueue(request,env,origin){
  const status=new URL(request.url).searchParams.get('status')||'pending';
  if(!['pending','approved','rejected','hidden'].includes(status))return json(fail('invalid_status'),400,origin);
  const result=await env.FOREST_DB.prepare(`SELECT ${treeSelect()},status FROM christmas_trees WHERE status=? ORDER BY created_at_ms ASC LIMIT 100`).bind(status).all();
  const oldest=await env.FOREST_DB.prepare("SELECT created_at_ms AS createdAt FROM christmas_trees WHERE status='pending' ORDER BY created_at_ms ASC LIMIT 1").first();
  return json({items:(result.results||[]).map(row=>({...row,lights:Boolean(row.lights),ornaments:JSON.parse(row.ornaments)})),pendingCount:Number((await env.FOREST_DB.prepare("SELECT COUNT(*) AS total FROM christmas_trees WHERE status='pending'").first())?.total||0),oldestPendingAt:oldest?.createdAt||null},200,origin);
}

async function moderateTree(request,env,id,origin){
  const body=await readJson(request);if(body.error)return json(fail(body.error),400,origin);
  const target=body.status,reason=body.reasonCode;
  if(!['approved','rejected','hidden'].includes(target)||!MODERATION_REASONS.has(reason))return json(fail('invalid_moderation'),400,origin);
  const current=await env.FOREST_DB.prepare('SELECT status FROM christmas_trees WHERE id=?').bind(id).first();if(!current)return json(fail('not_found',404),404,origin);
  if(current.status===target)return json({id,status:target,unchanged:true},200,origin);
  const allowed=(current.status==='pending'&&(target==='approved'||target==='rejected'))||(current.status==='approved'&&target==='hidden')||(current.status==='hidden'&&target==='approved');
  if(!allowed)return json(fail('invalid_transition',409),409,origin);
  const expectedReason=target==='approved'?(current.status==='hidden'?'restored_reviewed':'approved_reviewed'):target==='rejected'?'rejected_policy':'hidden_report';
  if(reason!==expectedReason)return json(fail('reason_mismatch',400),400,origin);
  const auditId=crypto.randomUUID(),now=Date.now();
  const result=await env.FOREST_DB.batch([
    env.FOREST_DB.prepare('UPDATE christmas_trees SET status=?,reviewed_at_ms=?,reason_code=? WHERE id=? AND status=? RETURNING id').bind(target,now,reason,id,current.status),
    env.FOREST_DB.prepare('INSERT INTO christmas_moderation_actions(id,tree_id,from_status,to_status,reason_code,created_at_ms) SELECT ?,?,?,?,?,? WHERE changes()=1').bind(auditId,id,current.status,target,reason,now)
  ]);
  if(!result[0]?.results?.length)return json(fail('state_conflict',409),409,origin);
  return json({id,status:target},200,origin);
}

async function adminReports(env,origin){const result=await env.FOREST_DB.prepare("SELECT id,tree_id AS treeId,reason_code AS reason,status,created_at_ms AS createdAt FROM christmas_tree_reports WHERE status='open' ORDER BY created_at_ms ASC LIMIT 100").all();return json({items:result.results||[]},200,origin);}

async function resolveReport(request,env,id,origin){
  const body=await readJson(request);if(body.error)return json(fail(body.error),400,origin);
  if(!['resolved','dismissed'].includes(body.status)||!['policy_violation','no_violation','duplicate_report'].includes(body.reasonCode))return json(fail('invalid_report_action'),400,origin);
  const row=await env.FOREST_DB.prepare('SELECT status FROM christmas_tree_reports WHERE id=?').bind(id).first();if(!row)return json(fail('not_found',404),404,origin);
  if(row.status===body.status)return json({id,status:row.status,unchanged:true},200,origin);
  if(row.status!=='open')return json(fail('invalid_transition',409),409,origin);
  const now=Date.now();const statements=[
    env.FOREST_DB.prepare("UPDATE christmas_tree_reports SET status=?,resolved_at_ms=? WHERE id=? AND status='open' RETURNING id").bind(body.status,now,id),
    env.FOREST_DB.prepare('INSERT INTO christmas_report_actions(id,report_id,from_status,to_status,reason_code,created_at_ms) SELECT ?,?,?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(),id,'open',body.status,body.reasonCode,now)
  ];
  if(body.status==='resolved'&&body.reasonCode==='policy_violation'){
    const tree=await env.FOREST_DB.prepare('SELECT tree_id AS treeId FROM christmas_tree_reports WHERE id=?').bind(id).first();
    if(tree)statements.push(env.FOREST_DB.prepare("UPDATE christmas_trees SET status='hidden',reviewed_at_ms=?,reason_code='hidden_report' WHERE id=? AND status='approved' RETURNING id").bind(now,tree.treeId));
    if(tree)statements.push(env.FOREST_DB.prepare("INSERT INTO christmas_moderation_actions(id,tree_id,from_status,to_status,reason_code,created_at_ms) SELECT ?,?,'approved','hidden','hidden_report',? WHERE changes()=1").bind(crypto.randomUUID(),tree.treeId,now));
  }
  const out=await env.FOREST_DB.batch(statements);
  if(!out[0]?.results?.length)return json(fail('state_conflict',409),409,origin);
  return json({id,status:body.status},200,origin);
}

async function createPrivacyRequest(request,env,origin){
  if(!env.FOREST_DB||!isConfigured(env))return json(fail('forest_unavailable',503),503,origin);
  const denied=await requireMutation(request,env);if(denied)return denied;
  const visitor=await visitorFromRequest(request,env);if(!visitor)return json(fail('visitor_session_required',401),401,origin);
  const body=await readJson(request);if(body.error)return json(fail(body.error),400,origin);
  if(!['access','delete'].includes(body.type)||typeof body.treeId!=='string'||typeof body.ownerToken!=='string'||body.ownerToken.length<32||typeof body.reference!=='string'||!/^[-A-Za-z0-9_]{32,128}$/.test(body.reference))return json(fail('invalid_privacy_request'),400,origin);
  if(!await verifyTurnstile(body.turnstileToken,'christmas_privacy_request',request,env))return json(fail('turnstile_rejected',403),403,origin);
  const tree=await env.FOREST_DB.prepare('SELECT owner_token_hash FROM christmas_trees WHERE id=?').bind(body.treeId).first();if(!tree)return json(fail('not_found',404),404,origin);
  if(!constantTimeEqual(tree.owner_token_hash,await hash(`owner:${body.ownerToken}`)))return json(fail('owner_verification_failed',403),403,origin);
  const idem=typeof body.idempotencyKey==='string'&&/^[A-Za-z0-9_-]{12,100}$/.test(body.idempotencyKey)?body.idempotencyKey:null;if(!idem)return json(fail('invalid_idempotency_key'),400,origin);
  const idemHash=await hash(`privacy:${visitor}:${body.treeId}:${body.type}:${idem}`);const prior=await env.FOREST_DB.prepare('SELECT id,status FROM christmas_privacy_requests WHERE idempotency_hash=?').bind(idemHash).first();if(prior)return json({requestId:prior.id,status:prior.status,duplicate:true},200,origin);
  if(!await rateLimit(env.FOREST_DB,visitor,'privacy_request',Date.now(),3,24*60*60*1000))return json(fail('rate_limited',429),429,origin);
  const id=crypto.randomUUID(),reference=body.reference,referenceHash=await hash(`privacy-reference:${reference}`);
  const inserted=await env.FOREST_DB.prepare("INSERT INTO christmas_privacy_requests(id,tree_id,request_type,status,reference_hash,idempotency_hash,created_at_ms) VALUES(?,?,?,'pending',?,?,?) ON CONFLICT(idempotency_hash) DO NOTHING RETURNING id").bind(id,body.treeId,body.type,referenceHash,idemHash,Date.now()).first();
  if(!inserted){const duplicate=await env.FOREST_DB.prepare('SELECT id,status FROM christmas_privacy_requests WHERE idempotency_hash=?').bind(idemHash).first();return duplicate?json({requestId:duplicate.id,status:duplicate.status,duplicate:true},200,origin):json(fail('privacy_conflict',409),409,origin);}
  return json({requestId:id,status:'pending',reference},201,origin);
}

async function privacyStatus(request,env,origin){
  const denied=await requireMutation(request,env);if(denied)return denied;
  const body=await readJson(request);if(body.error)return json(fail(body.error),400,origin);
  if(typeof body.reference!=='string'||body.reference.length>128)return json(fail('invalid_reference'),400,origin);
  const refHash=await hash(`privacy-reference:${body.reference}`);
  const row=await env.FOREST_DB.prepare('SELECT id,tree_id AS treeId,request_type AS type,status,created_at_ms AS createdAt FROM christmas_privacy_requests WHERE reference_hash=?').bind(refHash).first();
  if(!row)return json(fail('not_found',404),404,origin);
  if(row.type==='access'&&row.status==='completed'){
    const tree=await env.FOREST_DB.prepare(`SELECT ${treeSelect()} FROM christmas_trees WHERE id=?`).bind(row.treeId).first();
    if(tree)return json({...row,result:{...tree,lights:Boolean(tree.lights),ornaments:JSON.parse(tree.ornaments)}},200,origin);
  }
  return json(row,200,origin);
}

async function adminPrivacyQueue(env,origin){const result=await env.FOREST_DB.prepare("SELECT id,tree_id AS treeId,request_type AS type,status,created_at_ms AS createdAt FROM christmas_privacy_requests WHERE status='pending' ORDER BY created_at_ms ASC LIMIT 100").all();return json({items:result.results||[]},200,origin);}

async function adminAudit(request,env,origin){const limit=safeInteger(new URL(request.url).searchParams.get('limit'),50,1,100);const result=await env.FOREST_DB.prepare(`SELECT kind,id,subject_id AS subjectId,from_status AS fromStatus,to_status AS toStatus,reason_code AS reason,created_at_ms AS createdAt FROM (
  SELECT 'tree' AS kind,id,tree_id AS subject_id,from_status,to_status,reason_code,created_at_ms FROM christmas_moderation_actions
  UNION ALL SELECT 'report',id,report_id,from_status,to_status,reason_code,created_at_ms FROM christmas_report_actions
  UNION ALL SELECT 'privacy',id,request_id,NULL,action,reason_code,created_at_ms FROM christmas_privacy_request_actions
) ORDER BY created_at_ms DESC LIMIT ?`).bind(limit).all();return json({items:result.results||[]},200,origin);}

async function resolvePrivacy(request,env,id,origin){
  const body=await readJson(request);if(body.error)return json(fail(body.error),400,origin);
  if(!['completed','declined'].includes(body.status)||!['request_fulfilled','data_removed','unable_to_verify','no_action_required'].includes(body.reasonCode))return json(fail('invalid_privacy_action'),400,origin);
  const current=await env.FOREST_DB.prepare('SELECT tree_id AS treeId,request_type AS type,status FROM christmas_privacy_requests WHERE id=?').bind(id).first();if(!current)return json(fail('not_found',404),404,origin);
  if(current.status===body.status)return json({id,status:current.status,unchanged:true},200,origin);
  if(current.status!=='pending')return json(fail('invalid_transition',409),409,origin);
  if(current.type==='delete'&&body.status==='completed'&&body.reasonCode!=='data_removed')return json(fail('reason_mismatch',400),400,origin);
  if(current.type==='access'&&body.status==='completed'&&body.reasonCode!=='request_fulfilled')return json(fail('reason_mismatch',400),400,origin);
  const now=Date.now();const actions=[
    env.FOREST_DB.prepare("UPDATE christmas_privacy_requests SET status=?,resolved_at_ms=? WHERE id=? AND status='pending' RETURNING id").bind(body.status,now,id),
    env.FOREST_DB.prepare('INSERT INTO christmas_privacy_request_actions(id,request_id,tree_id,action,reason_code,created_at_ms) SELECT ?,?,?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(),id,current.treeId,body.status,body.reasonCode,now)
  ];
  if(current.type==='delete'&&body.status==='completed')actions.push(env.FOREST_DB.prepare('DELETE FROM christmas_trees WHERE id=?').bind(current.treeId));
  const out=await env.FOREST_DB.batch(actions);if(!out[0]?.results?.length)return json(fail('state_conflict',409),409,origin);
  return json({id,status:body.status},200,origin);
}

async function communityTree(env,origin){if(!env.FOREST_DB)return json(fail('forest_unavailable',503),503,origin);const row=await env.FOREST_DB.prepare("SELECT COUNT(*) AS approved FROM christmas_trees WHERE status='approved'").first();const lamps=Number(row?.approved||0);return json({approvedTrees:lamps,lamps},200,origin);}

export async function cleanup(env){
  if(!env.FOREST_DB)return;
  const now=Date.now(),days=safeInteger(env.UNPUBLISHED_RETENTION_DAYS,120,30,365),cutoff=now-days*24*60*60*1000;
  await env.FOREST_DB.batch([
    env.FOREST_DB.prepare('DELETE FROM christmas_rate_limits WHERE window_end_ms<?').bind(now),
    env.FOREST_DB.prepare('DELETE FROM christmas_admin_sessions WHERE expires_at_ms<? OR revoked_at_ms IS NOT NULL').bind(now),
    env.FOREST_DB.prepare("DELETE FROM christmas_trees WHERE status IN ('rejected','hidden') AND created_at_ms<?").bind(cutoff),
    env.FOREST_DB.prepare("DELETE FROM christmas_tree_reports WHERE status IN ('resolved','dismissed') AND created_at_ms<?").bind(cutoff),
    env.FOREST_DB.prepare('DELETE FROM christmas_report_actions WHERE created_at_ms<?').bind(cutoff),
    env.FOREST_DB.prepare("DELETE FROM christmas_privacy_requests WHERE status IN ('completed','declined') AND created_at_ms<?").bind(cutoff)
  ]);
}

async function handleRequest(request,env){
    const url=new URL(request.url),origin=request.headers.get('Origin'),allowed=acceptsOrigin(origin,url.pathname,env);
    if(origin!==null&&!allowed)return json(fail('origin_rejected',403),403);
    if(request.method==='OPTIONS'){
      if(!allowed)return json(fail('origin_rejected',403),403);
      const headers = 'Content-Type, X-CSRF-Token, X-Forest-Visitor';
      return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':origin===env.PUBLIC_ORIGIN ? headers+', X-Forest-Admin-Session' : headers,'Access-Control-Max-Age':'600','Vary':'Origin'}});
    }
    if(url.pathname==='/health'&&request.method==='GET')return json({ok:true,mode:isConfigured(env)?'configured':'unconfigured',submissionsOpen:isOpen(env)});
    if(url.pathname==='/api/v1/config'&&request.method==='GET')return issueConfig(request,env,origin);
    if(env.STAGING_VISITOR_GATE==='required' && url.pathname.startsWith('/api/v1/') &&
      !url.pathname.startsWith('/api/v1/admin/') && !await stagingVisitorAllowed(request,env)){
      return json(fail('staging_visitor_access_required',401),401,origin);
    }
    if(url.pathname==='/api/v1/trees'&&request.method==='GET')return listTrees(request,env,origin);
    if(url.pathname==='/api/v1/community-tree'&&request.method==='GET')return communityTree(env,origin);
    if(url.pathname==='/api/v1/trees'&&request.method==='POST')return submitTree(request,env,origin);
    if(url.pathname==='/api/v1/privacy-requests'&&request.method==='POST')return createPrivacyRequest(request,env,origin);
    if(url.pathname==='/api/v1/privacy-requests/status'&&request.method==='POST')return privacyStatus(request,env,origin);
    const treeMatch=url.pathname.match(/^\/api\/v1\/trees\/([a-f0-9-]{36})$/);
    if(treeMatch&&request.method==='GET')return publicTree(request,env,treeMatch[1],origin);
    const starMatch=url.pathname.match(/^\/api\/v1\/trees\/([a-f0-9-]{36})\/stars$/);
    if(starMatch&&request.method==='POST')return submitStar(request,env,starMatch[1],origin);
    const reportMatch=url.pathname.match(/^\/api\/v1\/trees\/([a-f0-9-]{36})\/reports$/);
    if(reportMatch&&request.method==='POST')return submitReport(request,env,reportMatch[1],origin);
    if(url.pathname==='/api/v1/admin/session'&&request.method==='POST')return createAdminSession(request,env,origin);
    if(url.pathname.startsWith('/api/v1/admin/')){
      const denied=await requireMutation(request,env,true);if(denied)return denied;
      const authorized=await requireAdmin(request,env,origin);if(authorized)return authorized;
      if(url.pathname==='/api/v1/admin/staging-visitor'&&request.method==='POST'&&env.STAGING_VISITOR_GATE==='required'){
        if(origin!==env.PUBLIC_ORIGIN)return json(fail('origin_rejected',403),403);
        const token=request.headers.get('X-Forest-Admin-Session');
        const grant=await signedToken('sv1',env.SESSION_SECRET,30*60*1000,await hash(`admin-session:${token}`));
        const response=json({ok:true},200,origin);
        response.headers.append('Set-Cookie',`${stagingCookieName}=${grant}; Path=/; Max-Age=1800; Secure; HttpOnly; SameSite=Strict`);
        return response;
      }
      if(url.pathname==='/api/v1/admin/logout'&&request.method==='POST'){
        const token=request.headers.get('X-Forest-Admin-Session')||'';
        await env.FOREST_DB.prepare('UPDATE christmas_admin_sessions SET revoked_at_ms=? WHERE token_digest=? AND revoked_at_ms IS NULL').bind(Date.now(),await hash(`admin-session:${token}`)).run();
        return json({ok:true},200,origin);
      }
      if(url.pathname==='/api/v1/admin/queue'&&request.method==='GET')return adminQueue(request,env,origin);
      if(url.pathname==='/api/v1/admin/reports'&&request.method==='GET')return adminReports(env,origin);
      if(url.pathname==='/api/v1/admin/privacy-requests'&&request.method==='GET')return adminPrivacyQueue(env,origin);
      if(url.pathname==='/api/v1/admin/audit'&&request.method==='GET')return adminAudit(request,env,origin);
      const moderate=url.pathname.match(/^\/api\/v1\/admin\/trees\/([a-f0-9-]{36})\/moderate$/);
      if(moderate&&request.method==='POST')return moderateTree(request,env,moderate[1],origin);
      const report=url.pathname.match(/^\/api\/v1\/admin\/reports\/([a-f0-9-]{36})\/resolve$/);
      if(report&&request.method==='POST')return resolveReport(request,env,report[1],origin);
      const privacy=url.pathname.match(/^\/api\/v1\/admin\/privacy-requests\/([a-f0-9-]{36})\/resolve$/);
      if(privacy&&request.method==='POST')return resolvePrivacy(request,env,privacy[1],origin);
      if(url.pathname==='/api/v1/admin/session'&&request.method==='GET')return json({ok:true},200,origin);
      return json(fail('not_found',404),404,origin);
    }
    if(url.pathname.startsWith('/api/v1/'))return json(fail('not_found',404),404,origin);
    return json(fail('not_found',404),404,origin);
}

export default {
  async fetch(request,env){
    try{return await handleRequest(request,env);}
    catch{
      const origin=request.headers.get('Origin');
      return json(fail('service_unavailable',503),503,acceptsOrigin(origin,new URL(request.url).pathname,env)?origin:null);
    }
  },
  async scheduled(_controller,env){try{await cleanup(env);}catch{/* next scheduled run retries; no request secrets or user content are logged */}}
};
