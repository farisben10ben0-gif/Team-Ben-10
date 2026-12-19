'use strict';
/* TEAM BEN 10 — ULTIMATE HQ PLATFORM
   Zero-dependency Node.js server: node:http + node:sqlite + node:crypto + SSE.
   Run: node server.js   (see README.md / .env.example) */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'team-ben-10.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, display_name TEXT NOT NULL,
 email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
 status TEXT NOT NULL DEFAULT 'pending', verified INTEGER NOT NULL DEFAULT 0, verify_reason TEXT DEFAULT '',
 bio TEXT DEFAULT '', avatar TEXT DEFAULT '', cover TEXT DEFAULT '', lang TEXT DEFAULT 'ar',
 privacy TEXT DEFAULT '{}', notif_prefs TEXT DEFAULT '{}', muted_until INTEGER DEFAULT 0,
 warnings INTEGER DEFAULT 0, onboarded INTEGER DEFAULT 0, last_seen INTEGER DEFAULT 0,
 created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, csrf TEXT NOT NULL, expires INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY AUTOINCREMENT, author_id INTEGER NOT NULL, body TEXT DEFAULT '', images TEXT DEFAULT '[]', hashtags TEXT DEFAULT '', official INTEGER DEFAULT 0, shared_post_id INTEGER, created_at INTEGER NOT NULL, edited_at INTEGER);
CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER NOT NULL, author_id INTEGER NOT NULL, parent_id INTEGER, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS likes(post_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY(post_id,user_id));
CREATE TABLE IF NOT EXISTS saves(post_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY(post_id,user_id));
CREATE TABLE IF NOT EXISTS follows(follower_id INTEGER NOT NULL, followee_id INTEGER NOT NULL, PRIMARY KEY(follower_id,followee_id));
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL, sender_id INTEGER NOT NULL, recipient_id INTEGER, body TEXT DEFAULT '', image TEXT DEFAULT '', reply_to INTEGER, pinned INTEGER DEFAULT 0, deleted INTEGER DEFAULT 0, created_at INTEGER NOT NULL, edited_at INTEGER);
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, body TEXT DEFAULT '', is_read INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY AUTOINCREMENT, reporter_id INTEGER NOT NULL, target_type TEXT NOT NULL, target_id INTEGER NOT NULL, reason TEXT NOT NULL, status TEXT DEFAULT 'open', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS announcements(id INTEGER PRIMARY KEY AUTOINCREMENT, author_id INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER, action TEXT NOT NULL, detail TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_messages(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at INTEGER NOT NULL);
`);
/* additive migrations only (v3): never drop/wipe — safe on the production DB */
function ensureColumn(table,column,ddl){ const cols=db.prepare(`PRAGMA table_info(${table})`).all().map(r=>r.name); if(!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`); }
ensureColumn('messages','client_msg_id','client_msg_id TEXT'); // client-generated idempotency key for chat/DM sends
ensureColumn('messages','read_at','read_at INTEGER');           // DM read receipts (null = unread)
/* performance indexes (safe, idempotent — added in v2 upgrade) */
db.exec(`
CREATE INDEX IF NOT EXISTS idx_posts_author ON posts(author_id,id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_official ON posts(official,id DESC);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id,id);
CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel,id DESC);
CREATE INDEX IF NOT EXISTS idx_messages_dm ON messages(channel,sender_id,recipient_id,id);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id,is_read,id DESC);
CREATE INDEX IF NOT EXISTS idx_follows_followee ON follows(followee_id);
CREATE INDEX IF NOT EXISTS idx_likes_post ON likes(post_id);
CREATE INDEX IF NOT EXISTS idx_users_status_seen ON users(status,last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status,id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_user ON ai_messages(user_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client_msg ON messages(sender_id,client_msg_id) WHERE client_msg_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_messages_dm_unread ON messages(channel,recipient_id,read_at,id);
CREATE INDEX IF NOT EXISTS idx_messages_dm_pair ON messages(channel,sender_id,recipient_id,id DESC);
`);
const now = () => Date.now();
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
function hashPassword(pw){ const salt=crypto.randomBytes(16).toString('hex'); const h=crypto.scryptSync(pw,salt,64).toString('hex'); return salt+':'+h; }
function verifyPassword(pw,stored){ try{ const [salt,h]=stored.split(':'); const calc=crypto.scryptSync(pw,salt,64); return crypto.timingSafeEqual(calc,Buffer.from(h,'hex')); }catch{ return false; } }
function getSetting(k,d){ const r=db.prepare('SELECT value FROM settings WHERE key=?').get(k); return r?r.value:d; }
function setSetting(k,v){ db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k,String(v)); }
if(!db.prepare("SELECT value FROM settings WHERE key='site_name'").get()){ setSetting('site_name','TEAM BEN 10'); setSetting('registration_open','1'); setSetting('welcome','مرحباً بك في المقر الرسمي لفريق TEAM BEN 10'); }
function audit(actor,action,detail=''){ db.prepare('INSERT INTO audit(actor_id,action,detail,created_at) VALUES(?,?,?,?)').run(actor||null,action,String(detail).slice(0,500),now()); }
function notify(userId,type,title,body=''){ if(!userId) return; const u=db.prepare('SELECT notif_prefs FROM users WHERE id=?').get(userId); try{ if(u&&JSON.parse(u.notif_prefs||'{}').enabled===false) return; }catch{} db.prepare('INSERT INTO notifications(user_id,type,title,body,created_at) VALUES(?,?,?,?,?)').run(userId,type,title,body,now()); broadcast(userId,'notification',{type,title}); }

/* ---------- SSE realtime ---------- */
const sseClients=new Set();
function broadcast(userId,event,data){ const payload=`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for(const c of sseClients){ if(userId===null||c.userId===userId){ try{c.res.write(payload);}catch{} } } }
function onlineIds(){ return new Set([...sseClients].map(c=>c.userId)); }

/* ---------- helpers ---------- */
class ApiError extends Error{ constructor(status,msg){ super(msg); this.status=status; } }
const err=(s,m)=>{ throw new ApiError(s,m); };
function cleanStr(v,max){ return String(v??'').trim().slice(0,max); }
function validImage(v,maxChars=700000){ if(!v) return ''; v=String(v); if(v.length>maxChars) err(400,'الصورة كبيرة جداً'); if(!/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v)) err(400,'صيغة صورة غير مدعومة'); return v; }
function publicUser(u,viewerId){ if(!u) return null; const on=onlineIds();
 const followers=db.prepare('SELECT COUNT(*) c FROM follows WHERE followee_id=?').get(u.id).c;
 const following=db.prepare('SELECT COUNT(*) c FROM follows WHERE follower_id=?').get(u.id).c;
 const isFollowing=viewerId?!!db.prepare('SELECT 1 FROM follows WHERE follower_id=? AND followee_id=?').get(viewerId,u.id):false;
 return {id:u.id,username:u.username,displayName:u.display_name,role:u.role,status:u.status,verified:!!u.verified,bio:u.bio,avatar:u.avatar,cover:u.cover,lang:u.lang,warnings:u.warnings,mutedUntil:u.muted_until,createdAt:u.created_at,lastSeen:u.last_seen,online:(()=>{ try{ if(JSON.parse(u.privacy||'{}').showOnline===false&&viewerId!==u.id) return false; }catch{} return on.has(u.id)||(now()-u.last_seen<120000); })(),followers,following,isFollowing}; }
function meUser(u){ const p=publicUser(u,u.id); return {...p,email:u.email,privacy:JSON.parse(u.privacy||'{}'),notifPrefs:JSON.parse(u.notif_prefs||'{}'),onboarded:!!u.onboarded,verifyReason:u.verify_reason}; }
function postView(p,viewerId){ const author=db.prepare('SELECT * FROM users WHERE id=?').get(p.author_id);
 const likes=db.prepare('SELECT COUNT(*) c FROM likes WHERE post_id=?').get(p.id).c;
 const comments=db.prepare('SELECT COUNT(*) c FROM comments WHERE post_id=?').get(p.id).c;
 let shared=null; if(p.shared_post_id){ const sp=db.prepare('SELECT * FROM posts WHERE id=?').get(p.shared_post_id); if(sp) shared=postView(sp,viewerId); }
 return {id:p.id,body:p.body,images:JSON.parse(p.images||'[]'),hashtags:p.hashtags,official:!!p.official,createdAt:p.created_at,editedAt:p.edited_at,author:publicUser(author,viewerId),likes,comments,liked:!!db.prepare('SELECT 1 FROM likes WHERE post_id=? AND user_id=?').get(p.id,viewerId),saved:!!db.prepare('SELECT 1 FROM saves WHERE post_id=? AND user_id=?').get(p.id,viewerId),shared}; }
function msgView(m,viewerId){ const sender=db.prepare('SELECT * FROM users WHERE id=?').get(m.sender_id);
 let reply=null; if(m.reply_to){ const r=db.prepare('SELECT * FROM messages WHERE id=?').get(m.reply_to); if(r) reply={id:r.id,body:r.deleted?'':r.body,sender:publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(r.sender_id),viewerId)}; }
 return {id:m.id,channel:m.channel,body:m.deleted?'':m.body,image:m.deleted?'':m.image,deleted:!!m.deleted,pinned:!!m.pinned,createdAt:m.created_at,editedAt:m.edited_at,sender:publicUser(sender,viewerId),recipientId:m.recipient_id,reply,clientMsgId:m.client_msg_id||null,readAt:m.read_at||null}; }
function validClientMsgId(body){ const v=body?body.clientMsgId:undefined; if(v===undefined||v===null||v==='') return null;
 if(typeof v!=='string'||v.length>64||/[\u0000-\u001f\u007f]/.test(v)) err(400,'clientMsgId غير صالح (نص حتى 64 حرفاً)');
 return v; }
function findClientMsg(senderId,clientMsgId){ return clientMsgId?db.prepare('SELECT * FROM messages WHERE sender_id=? AND client_msg_id=?').get(senderId,clientMsgId):null; }
function dmUnreadCount(userId){ return db.prepare("SELECT COUNT(*) c FROM messages WHERE channel='dm' AND recipient_id=? AND read_at IS NULL AND deleted=0").get(userId).c; }
function showOnlineUser(u){ try{ return JSON.parse(u.privacy||'{}').showOnline!==false; }catch{ return true; } }
function pageParams(url,defaultLimit){ const rawBefore=url.searchParams.get('before'); const rawLimit=url.searchParams.get('limit');
 let before=null; if(rawBefore!==null&&rawBefore!==''){ if(!/^\d+$/.test(rawBefore)||Number(rawBefore)<1) err(400,'before غير صالح'); before=Number(rawBefore); }
 let limit=defaultLimit; if(rawLimit!==null&&rawLimit!==''){ if(!/^\d+$/.test(rawLimit)) err(400,'limit غير صالح'); limit=Math.max(1,Math.min(Number(rawLimit),200)); }
 return {before,limit}; }
function mentions(text,fromUser,type,title){ const names=[...String(text).matchAll(/@([a-zA-Z0-9_.]{3,30})/g)].map(m=>m[1].toLowerCase().replace(/\.+$/,'')); for(const n of new Set(names)){ const u=db.prepare('SELECT * FROM users WHERE lower(username)=?').get(n); if(u&&u.id!==fromUser.id) notify(u.id,type,title,'@'+fromUser.username); } }
function checkMuted(u){ if(u.muted_until>now()) err(403,'أنت مكتوم مؤقتاً حتى '+new Date(u.muted_until).toISOString()); }
const isMod=u=>u.role==='moderator'||u.role==='developer';
const DEFAULT_RANK_ADMINS=['l2b.l','alzhrani.702.2']; // آدم بن تن وفارس — قابل للتغيير بـ RANK_ADMIN_USERNAMES
function rankAdminList(){ const env=String(process.env.RANK_ADMIN_USERNAMES||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean); return env.length?env:DEFAULT_RANK_ADMINS; }
function canManageRanksUser(u){ return !!u&&u.status==='approved'&&rankAdminList().includes(u.username); }
function validUsername(v){ return /^[a-z0-9][a-z0-9._]{1,28}[a-z0-9]$/.test(v)&&!v.includes('..'); }
const isDev=u=>u.role==='developer';

/* rate limiting (in-memory, per IP+bucket) */
const buckets=new Map();
function rateLimit(ip,bucket,limit,windowMs){ const k=ip+':'+bucket; const t=now(); let b=buckets.get(k); if(!b||t-b.start>windowMs){ b={start:t,count:0}; buckets.set(k,b);} b.count++; if(b.count>limit) err(429,'طلبات كثيرة، حاول بعد قليل'); }

function parseCookies(req){ const o={}; for(const part of String(req.headers.cookie||'').split(';')){ const i=part.indexOf('='); if(i>0) o[part.slice(0,i).trim()]=decodeURIComponent(part.slice(i+1).trim()); } return o; }
function sessionUser(req){ const tok=parseCookies(req).tb10_session; if(!tok) return null; const s=db.prepare('SELECT * FROM sessions WHERE token_hash=?').get(sha(tok)); if(!s||s.expires<now()) return null; const u=db.prepare('SELECT * FROM users WHERE id=?').get(s.user_id); if(!u||u.status!=='approved') return null; return {user:u,session:s}; }
function requireAuth(req){ const a=sessionUser(req); if(!a) err(401,'يجب تسجيل الدخول'); db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(now(),a.user.id); return a; }
function checkCsrf(req,auth){ if(req.headers['x-csrf']!==auth.session.csrf) err(403,'رمز CSRF غير صالح، حدّث الصفحة'); }
function setSessionCookie(res,token){ const secure=process.env.COOKIE_SECURE==='1'||process.env.NODE_ENV==='production'; res.setHeader('Set-Cookie',`tb10_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30*86400}${secure?'; Secure':''}`); }
function createSession(res,userId){ const token=crypto.randomBytes(32).toString('hex'); const csrf=crypto.randomBytes(24).toString('hex'); db.prepare('INSERT INTO sessions(token_hash,user_id,csrf,expires,created_at) VALUES(?,?,?,?,?)').run(sha(token),userId,csrf,now()+30*864e5,now()); setSessionCookie(res,token); return csrf; }

async function readBody(req){ const chunks=[]; let size=0; for await(const c of req){ size+=c.length; if(size>4*1024*1024) err(413,'الطلب كبير جداً'); chunks.push(c);} if(!chunks.length) return {}; try{ return JSON.parse(Buffer.concat(chunks).toString('utf8')); }catch{ err(400,'JSON غير صالح'); } }
function sendJson(res,status,obj){ const body=JSON.stringify(obj); res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}); res.end(body); }

/* ---------- AI ---------- */
function localAI(message,lang){
 const m=message.toLowerCase();
 const ar=/[\u0600-\u06FF]/.test(message);
 const pick=(a,e)=>ar?a:e;
 if(/لخص|summar/i.test(m)){ const text=message.replace(/.*?(لخص|summarize)[:：]?\s*/i,''); const s=text.split(/(?<=[.!؟?])\s+/).filter(Boolean); return pick('ملخص (وضع محلي): ','Summary (local mode): ')+(s.slice(0,3).join(' ')||pick('أرسل النص بعد كلمة «لخص:» وسأختصره.','Send text after "summarize:" and I will condense it.')); }
 if(/omnitrix|أومنيتريكس|اومنيتريكس/.test(m)) return pick('الأومنيتريكس جهاز يتيح لحامله التحول إلى كائنات فضائية مختلفة، وكل تحول يمنح قدرات خاصة. في TEAM BEN 10 نستخدمه كرمز للهوية والانضباط: اختر تحولك، واعرف حدوده، واعمل مع الفريق.','The Omnitrix lets its wielder transform into different alien forms, each with distinct abilities. In TEAM BEN 10 it symbolizes identity and discipline: know your form, know its limits, work as a team.');
 if(/heatblast|هيت بلاست|نار/.test(m)) return pick('هيت بلاست كائن ناري من عالم Ben 10، قدرته الأساسية التحكم بالنار والحرارة. قوته كبيرة لكن يحتاج حذراً قرب المواد القابلة للاشتعال.','Heatblast is a fire-based alien from Ben 10 who controls flames and heat — powerful, but must be careful around flammables.');
 if(/four arms|فور آرمز|أربعة أذرع/.test(m)) return pick('فور آرمز كائن ضخم بأربعة أذرع وقوة جسدية هائلة، مناسب للمواجهات المباشرة ورفع الأثقال.','Four Arms is a huge four-armed alien with immense physical strength, ideal for direct combat and heavy lifting.');
 if(/xlr8|سرعة|speed/.test(m)) return pick('XLR8 كائن فائق السرعة، يتحرك بسرعات خارقة ويصلح للاستطلاع والإنقاذ السريع.','XLR8 is a super-speed alien, great for scouting and rapid rescue.');
 if(/diamondhead|دايموند/.test(m)) return pick('دايموندهيد جسمه بلوري صلب، يستطيع تشكيل شفرات ودروع من البلور.','Diamondhead has a crystalline body and can form crystal blades and shields.');
 if(/ben|بن 10|بن تن/.test(m)) return pick('Ben 10 بطل يحمل الأومنيتريكس ويتحول لكائنات فضائية لحماية الأرض. في مقرنا، روح الفريق والتعاون هي الأساس. اسألني عن شخصية أو تحول محدد.','Ben 10 wields the Omnitrix and transforms into aliens to protect Earth. In our HQ, teamwork comes first. Ask me about a specific alien.');
 if(/منشور|post|نشر/.test(m)) return pick('لنشر منشور: افتح قسم «المنشورات»، اكتب النص، أضف صوراً أو هاشتاقات مثل #TEAMBEN10 أو منشن @username، ثم اضغط نشر.','To post: open Posts, write your text, add images, hashtags like #TEAMBEN10 or mentions @username, then publish.');
 if(/شات|chat|رسالة|message/.test(m)) return pick('الشات العام في قسم «الشات» ويصل لحظياً. للرسائل الخاصة افتح «الرسائل» واختر عضواً. يمكنك الرد على رسالة وإرسال صور وإيموجي.','Public chat is in the Chat section and is realtime. For private messages open Messages and pick a member. You can reply, send images and emoji.');
 if(/توثيق|verified|verification/.test(m)) return pick('التوثيق يمنحه المطور أو الإدارة المخولة فقط، وتظهر الشارة بجانب اسمك في المنشورات والشات. تواصل مع الإدارة لطلب التوثيق.','Verification is granted only by the developer/authorized admins; the badge appears beside your name in posts and chat.');
 if(/صورة|avatar|ملف|profile/.test(m)) return pick('لتغيير صورتك أو غلافك أو نبذتك: الإعدادات ← الحساب، اختر الصورة ثم احفظ.','To change your avatar, cover or bio: Settings → Account, choose the image and save.');
 if(/اكتب|write|صياغة/.test(m)) return pick('مسودة مقترحة لمنشورك:\n«أعضاء TEAM BEN 10، اليوم نبدأ تحدياً جديداً في المقر. شاركونا أفضل تحول لديكم ولماذا! #TEAMBEN10»\nعدّلها بما يناسب موضوعك.','Suggested post draft:\n"TEAM BEN 10 members, a new challenge starts at HQ today. Share your favorite transformation and why! #TEAMBEN10"');
 if(/سلام|مرحبا|hello|hi\b/.test(m)) return pick('أهلاً بك في مقر TEAM BEN 10. أنا مساعد المقر (وضع محلي). اسألني عن Ben 10، الأومنيتريكس، أو طريقة استخدام الموقع.','Welcome to TEAM BEN 10 HQ. I am the HQ assistant (local mode). Ask me about Ben 10, the Omnitrix, or how to use the site.');
 return pick('أنا مساعد TEAM BEN 10 في الوضع المحلي (بدون اتصال خارجي). أستطيع المساعدة في: شرح Ben 10 والتحولات، استخدام الموقع، تلخيص نص ترسله بعد «لخص:»، وصياغة منشورات. جرّب سؤالاً محدداً.','I am the TEAM BEN 10 assistant in local mode (no external connection). I can help with Ben 10 lore, site usage, summarizing text after "summarize:", and drafting posts. Try a specific question.');
}
async function aiReply(user,message){
 const key=process.env.AI_API_KEY;
 if(key){
   const base=(process.env.AI_BASE_URL||'https://api.openai.com/v1').replace(/\/$/,'');
   const model=process.env.AI_MODEL||'gpt-4o-mini';
   const history=db.prepare('SELECT role,content FROM ai_messages WHERE user_id=? ORDER BY id DESC LIMIT 10').all(user.id).reverse();
   const r=await fetch(base+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({model,messages:[{role:'system',content:'You are the TEAM BEN 10 HQ assistant. Answer in the user language (Arabic/English/Chinese). Be helpful about the community site and Ben 10. Do not claim image generation.'},...history,{role:'user',content:message}]})});
   if(!r.ok) err(502,'خدمة الذكاء الاصطناعي الخارجية ردت بخطأ ('+r.status+')');
   const j=await r.json(); const text=j.choices?.[0]?.message?.content; if(!text) err(502,'رد فارغ من خدمة AI');
   return {text,mode:'external'};
 }
 return {text:localAI(message,user.lang),mode:'local'};
}

/* ---------- routes ---------- */
async function handleApi(req,res,url){
 const p=url.pathname; const method=req.method; const ip=req.socket.remoteAddress||'ip';
 const body=(method==='GET'||method==='HEAD')?{}:await readBody(req);
 const seg=p.split('/').filter(Boolean); // ['api',...]
 const mutating=method!=='GET';
 const needAuth=()=>{ const a=requireAuth(req); if(mutating) checkCsrf(req,a); return a; };

 // password recovery was removed by owner decision — these routes intentionally do not exist
 if(p==='/api/auth/forgot'||p==='/api/auth/reset') err(404,'المسار غير موجود');
 if(p==='/api/health'&&method==='GET') return sendJson(res,200,{ok:true,service:'TEAM BEN 10 HQ',version:'3.0.0',time:now()});

 /* ---- auth ---- */
 if(p==='/api/auth/register'&&method==='POST'){
   rateLimit(ip,'register',10,3600e3);
   if(getSetting('registration_open','1')!=='1') err(403,'التسجيل مغلق حالياً من الإدارة');
   const username=cleanStr(body.username,30).toLowerCase(), displayName=cleanStr(body.displayName,60), email=cleanStr(body.email,120).toLowerCase(), password=String(body.password||'');
   if(!validUsername(username)) err(400,'اسم المستخدم: 3-30 حرفاً إنجليزياً/رقماً ونقاطاً داخلية، لا يبدأ أو ينتهي بنقطة ولا نقطتين متتاليتين');
   if(displayName.length<2) err(400,'الاسم الظاهر قصير');
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) err(400,'بريد إلكتروني غير صالح');
   if(password.length<8) err(400,'كلمة المرور 8 أحرف على الأقل');
   if(db.prepare('SELECT 1 FROM users WHERE username=? OR email=?').get(username,email)) err(409,'اسم المستخدم أو البريد مستخدم مسبقاً');
   const count=db.prepare('SELECT COUNT(*) c FROM users').get().c;
   const first=count===0; // bootstrap: first account = approved Developer + verified
   const info=db.prepare(`INSERT INTO users(username,display_name,email,password_hash,role,status,verified,verify_reason,created_at,last_seen) VALUES(?,?,?,?,?,?,?,?,?,?)`)
     .run(username,displayName,email,hashPassword(password),first?'developer':'member',first?'approved':'pending',first?1:0,first?'مؤسس المقر (أول حساب)':'',now(),now());
   const user=db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
   if(first) setSetting('bootstrap_user_id',String(user.id));
   audit(user.id,first?'bootstrap_developer':'register_pending',username);
   if(!first){ const owners=rankAdminList(); for(const a of db.prepare("SELECT id,username FROM users WHERE status='approved'").all()) if(owners.includes(a.username)) notify(a.id,'registration','طلب انضمام جديد بانتظار قبولك','@'+username); }
   if(first){ const csrf=createSession(res,user.id); return sendJson(res,201,{ok:true,bootstrap:true,csrf,user:meUser(user)}); }
   return sendJson(res,201,{ok:true,pending:true,message:'تم إنشاء الحساب. طلبك بانتظار قبول فارس أو آدم، وستتمكن من الدخول بعد القبول.'});
 }
 if(p==='/api/auth/login'&&method==='POST'){
   rateLimit(ip,'login',20,10*60e3);
   const idf=cleanStr(body.identifier,120).toLowerCase(), password=String(body.password||'');
   const user=db.prepare('SELECT * FROM users WHERE username=? OR email=?').get(idf,idf);
   if(!user||!verifyPassword(password,user.password_hash)) err(401,'بيانات الدخول غير صحيحة');
   if(user.status==='pending') err(403,'حسابك بانتظار قبول فارس أو آدم — لا دخول قبل القبول');
   if(user.status==='rejected') err(403,'تم رفض طلب انضمامك من مالكي المقر');
   if(user.status==='banned') err(403,'هذا الحساب محظور');
   db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(now(),user.id);
   const csrf=createSession(res,user.id); audit(user.id,'login',user.username);
   return sendJson(res,200,{ok:true,csrf,user:meUser(user)});
 }
 if(p==='/api/auth/logout'&&method==='POST'){ const a=needAuth(); db.prepare('DELETE FROM sessions WHERE token_hash=?').run(a.session.token_hash); res.setHeader('Set-Cookie','tb10_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'); return sendJson(res,200,{ok:true}); }
 if(p==='/api/auth/logout-all'&&method==='POST'){ const a=needAuth(); db.prepare('DELETE FROM sessions WHERE user_id=?').run(a.user.id); res.setHeader('Set-Cookie','tb10_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'); return sendJson(res,200,{ok:true}); }
 /* ---- realtime SSE ---- */
 if(p==='/api/events'&&method==='GET'){ const a=requireAuth(req);
   res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache',Connection:'keep-alive','X-Content-Type-Options':'nosniff'});
   res.write('event: hello\ndata: {}\n\n'); const client={res,userId:a.user.id}; const firstClient=!onlineIds().has(a.user.id); sseClients.add(client);
   db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(now(),a.user.id);
   if(firstClient&&showOnlineUser(a.user)) broadcast(null,'presence',{userId:a.user.id,username:a.user.username,online:true});
   const ping=setInterval(()=>{ try{res.write(': ping\n\n');}catch{} },25000);
   req.on('close',()=>{ clearInterval(ping); sseClients.delete(client);
     if(!onlineIds().has(a.user.id)){ const fresh=db.prepare('SELECT * FROM users WHERE id=?').get(a.user.id);
       if(fresh&&showOnlineUser(fresh)) broadcast(null,'presence',{userId:a.user.id,username:fresh.username,online:false}); } });
   return;
 }

 /* everything below requires auth */
 const {user}=needAuth();
 const uid=user.id;

 if(p==='/api/me'&&method==='GET'){ const unread=db.prepare('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0').get(uid).c;
   const dmUnread=dmUnreadCount(uid);
   return sendJson(res,200,{user:meUser(db.prepare('SELECT * FROM users WHERE id=?').get(uid)),csrf:sessionUser(req).session.csrf,unread,dmUnread,unreadTotal:unread+dmUnread,
     site:{name:getSetting('site_name','TEAM BEN 10'),welcome:getSetting('welcome',''),registrationOpen:getSetting('registration_open','1')==='1'},
     services:{aiExternal:!!process.env.AI_API_KEY,imageGeneration:false,passwordRecovery:false},
     canManageRanks:canManageRanksUser(user),
     rankAdminConfigured:!!String(process.env.RANK_ADMIN_USERNAMES||'').trim()}); }
 if(p==='/api/me'&&method==='PATCH'){
   const fields=[]; const vals=[];
   if(body.displayName!==undefined){ const v=cleanStr(body.displayName,60); if(v.length<2)err(400,'الاسم الظاهر قصير'); fields.push('display_name=?'); vals.push(v); }
   if(body.username!==undefined){ const v=cleanStr(body.username,30).toLowerCase(); if(!validUsername(v))err(400,'اسم مستخدم غير صالح'); if(rankAdminList().includes(v)&&!canManageRanksUser(user))err(403,'هذا اسم مستخدم محجوز لمالك المقر'); const clash=db.prepare('SELECT 1 FROM users WHERE username=? AND id<>?').get(v,uid); if(clash)err(409,'اسم المستخدم مستخدم'); fields.push('username=?'); vals.push(v); }
   if(body.bio!==undefined){ fields.push('bio=?'); vals.push(cleanStr(body.bio,500)); }
   if(body.avatar!==undefined){ fields.push('avatar=?'); vals.push(validImage(body.avatar,450000)); }
   if(body.cover!==undefined){ fields.push('cover=?'); vals.push(validImage(body.cover,700000)); }
   if(body.lang!==undefined){ if(!['ar','en','zh'].includes(body.lang))err(400,'لغة غير مدعومة'); fields.push('lang=?'); vals.push(body.lang); }
   if(body.privacy!==undefined){ fields.push('privacy=?'); vals.push(JSON.stringify(body.privacy).slice(0,2000)); }
   if(body.notifPrefs!==undefined){ fields.push('notif_prefs=?'); vals.push(JSON.stringify(body.notifPrefs).slice(0,2000)); }
   if(body.onboarded!==undefined){ fields.push('onboarded=?'); vals.push(body.onboarded?1:0); }
   if(fields.length){ db.prepare(`UPDATE users SET ${fields.join(',')} WHERE id=?`).run(...vals,uid); }
   const freshMe=db.prepare('SELECT * FROM users WHERE id=?').get(uid);
   if(body.privacy!==undefined) broadcast(null,'presence',{userId:uid,username:freshMe.username,online:showOnlineUser(freshMe)&&onlineIds().has(uid)});
   return sendJson(res,200,{ok:true,user:meUser(freshMe)});
 }
 if(p==='/api/me/password'&&method==='POST'){
   if(!verifyPassword(String(body.current||''),user.password_hash)) err(401,'كلمة المرور الحالية غير صحيحة');
   if(String(body.newPassword||'').length<8) err(400,'كلمة المرور الجديدة 8 أحرف على الأقل');
   db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(String(body.newPassword)),uid);
   db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(uid,sessionUser(req).session.token_hash);
   audit(uid,'password_changed',''); return sendJson(res,200,{ok:true,message:'تم تغيير كلمة المرور وتسجيل خروج الأجهزة الأخرى'});
 }
 if(p==='/api/me'&&method==='DELETE'){
   if(body.confirm!=='DELETE'||!verifyPassword(String(body.password||''),user.password_hash)) err(400,'تأكيد الحذف أو كلمة المرور غير صحيح');
   if(isDev(user)&&db.prepare("SELECT COUNT(*) c FROM users WHERE role='developer' AND status='approved'").get().c<=1) err(400,'لا يمكن حذف حساب المطور الوحيد. عيّن مطوراً آخر أولاً');
   db.exec('BEGIN'); try{
     for(const q of ['DELETE FROM likes WHERE user_id=?','DELETE FROM saves WHERE user_id=?','DELETE FROM follows WHERE follower_id=? OR followee_id=?','DELETE FROM notifications WHERE user_id=?','DELETE FROM ai_messages WHERE user_id=?','DELETE FROM sessions WHERE user_id=?']) db.prepare(q).run(...(q.includes('OR')?[uid,uid]:[uid]));
     db.prepare('UPDATE messages SET deleted=1,body=\'\',image=\'\' WHERE sender_id=?').run(uid);
     db.prepare('DELETE FROM comments WHERE author_id=?').run(uid);
     db.prepare('DELETE FROM posts WHERE author_id=?').run(uid);
     db.prepare('DELETE FROM users WHERE id=?').run(uid); db.exec('COMMIT');
   }catch(e){ db.exec('ROLLBACK'); throw e; }
   audit(null,'account_deleted',user.username);
   res.setHeader('Set-Cookie','tb10_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
   return sendJson(res,200,{ok:true});
 }

 /* ---- HQ ---- */
 if(p==='/api/hq'&&method==='GET'){
   const stats={members:db.prepare("SELECT COUNT(*) c FROM users WHERE status='approved'").get().c,
     posts:db.prepare('SELECT COUNT(*) c FROM posts').get().c,
     messages:db.prepare("SELECT COUNT(*) c FROM messages WHERE channel='public' AND deleted=0").get().c,
     verified:db.prepare("SELECT COUNT(*) c FROM users WHERE verified=1 AND status='approved'").get().c,
     online:onlineIds().size};
   const announcements=db.prepare('SELECT * FROM announcements ORDER BY id DESC LIMIT 5').all().map(a=>({id:a.id,title:a.title,body:a.body,createdAt:a.created_at,author:publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(a.author_id),uid)}));
   const latest=db.prepare('SELECT * FROM posts ORDER BY id DESC LIMIT 10').all().map(x=>postView(x,uid));
   const active=db.prepare("SELECT * FROM users WHERE status='approved' ORDER BY last_seen DESC LIMIT 12").all().map(u=>publicUser(u,uid));
   const recent=db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 5').all(uid);
   return sendJson(res,200,{stats,announcements,latest,active,notifications:recent});
 }


 /* ---- HQ stats + unified search (real data only, v2) ---- */
 if(p==='/api/stats'&&method==='GET'){
   const one=q=>db.prepare(q).get().c;
   const tagCounts=new Map();
   for(const r of db.prepare("SELECT hashtags FROM posts WHERE hashtags<>''").all())
     for(const tg of r.hashtags.split(',').filter(Boolean)) tagCounts.set(tg,(tagCounts.get(tg)||0)+1);
   const trending=[...tagCounts.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,10).map(([tag,count])=>({tag,count}));
   const topPosts=db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM likes WHERE post_id=p.id) lc,
     (SELECT COUNT(*) FROM comments WHERE post_id=p.id) cc FROM posts p
     ORDER BY (lc*2+cc) DESC, p.id DESC LIMIT 5`).all().map(x=>postView(x,uid));
   return sendJson(res,200,{
     totals:{members:one("SELECT COUNT(*) c FROM users WHERE status='approved'"),
       posts:one('SELECT COUNT(*) c FROM posts'),
       comments:one('SELECT COUNT(*) c FROM comments'),
       messages:one("SELECT COUNT(*) c FROM messages WHERE channel='public' AND deleted=0"),
       verified:one("SELECT COUNT(*) c FROM users WHERE verified=1 AND status='approved'"),
       announcements:one('SELECT COUNT(*) c FROM announcements'),
       online:onlineIds().size},
     trending,topPosts,
     newestMembers:db.prepare("SELECT * FROM users WHERE status='approved' ORDER BY id DESC LIMIT 6").all().map(u=>publicUser(u,uid)),
     activeMembers:db.prepare("SELECT * FROM users WHERE status='approved' ORDER BY last_seen DESC LIMIT 8").all().map(u=>publicUser(u,uid)),
     me:{posts:db.prepare('SELECT COUNT(*) c FROM posts WHERE author_id=?').get(uid).c,
       comments:db.prepare('SELECT COUNT(*) c FROM comments WHERE author_id=?').get(uid).c,
       likesReceived:db.prepare('SELECT COUNT(*) c FROM likes l JOIN posts p ON p.id=l.post_id WHERE p.author_id=?').get(uid).c,
       followers:db.prepare('SELECT COUNT(*) c FROM follows WHERE followee_id=?').get(uid).c,
       following:db.prepare('SELECT COUNT(*) c FROM follows WHERE follower_id=?').get(uid).c,
       unread:db.prepare('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0').get(uid).c,dmUnread:dmUnreadCount(uid)}});
 }
 if(p==='/api/search'&&method==='GET'){
   rateLimit(ip,'search'+uid,120,60e3);
   const q=cleanStr(url.searchParams.get('q'),80);
   if(q.length<2) return sendJson(res,200,{q,posts:[],members:[],hashtags:[]});
   const ql=q.toLowerCase().replace(/^#/,'');
   const posts=db.prepare('SELECT * FROM posts ORDER BY id DESC LIMIT 300').all()
     .filter(r=>r.body.toLowerCase().includes(ql)||(r.hashtags||'').split(',').includes(ql))
     .slice(0,20).map(r=>postView(r,uid));
   const members=db.prepare("SELECT * FROM users WHERE status='approved' ORDER BY verified DESC,last_seen DESC LIMIT 300").all()
     .filter(u=>u.username.includes(ql)||u.display_name.toLowerCase().includes(ql))
     .slice(0,20).map(u=>publicUser(u,uid));
   const tagCounts=new Map();
   for(const r of db.prepare("SELECT hashtags FROM posts WHERE hashtags<>''").all())
     for(const tg of r.hashtags.split(',').filter(Boolean)) if(tg.includes(ql)) tagCounts.set(tg,(tagCounts.get(tg)||0)+1);
   const hashtags=[...tagCounts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10).map(([tag,count])=>({tag,count}));
   return sendJson(res,200,{q,posts,members,hashtags});
 }

 /* ---- posts ---- */
 if(p==='/api/posts'&&method==='GET'){
   const tab=url.searchParams.get('tab')||'latest'; const q=cleanStr(url.searchParams.get('q'),80); const tag=cleanStr(url.searchParams.get('hashtag'),40).replace(/^#/,'');
   let rows;
   if(tab==='popular') rows=db.prepare('SELECT p.*, (SELECT COUNT(*) FROM likes WHERE post_id=p.id) lc FROM posts p ORDER BY lc DESC, p.id DESC LIMIT 50').all();
   else if(tab==='following') rows=db.prepare('SELECT p.* FROM posts p WHERE p.author_id IN (SELECT followee_id FROM follows WHERE follower_id=?) OR p.author_id=? ORDER BY p.id DESC LIMIT 50').all(uid,uid);
   else if(tab==='official') rows=db.prepare('SELECT * FROM posts WHERE official=1 ORDER BY id DESC LIMIT 50').all();
   else if(tab==='saved') rows=db.prepare('SELECT p.* FROM posts p JOIN saves s ON s.post_id=p.id WHERE s.user_id=? ORDER BY p.id DESC LIMIT 50').all(uid);
   else rows=db.prepare('SELECT * FROM posts ORDER BY id DESC LIMIT 50').all();
   if(q) rows=rows.filter(r=>r.body.toLowerCase().includes(q.toLowerCase()));
   if(tag) rows=rows.filter(r=>(r.hashtags||'').split(',').includes(tag.toLowerCase()));
   return sendJson(res,200,{posts:rows.map(r=>postView(r,uid))});
 }
 if(p==='/api/posts'&&method==='POST'){
   rateLimit(ip,'post'+uid,30,3600e3); checkMuted(user);
   const text=cleanStr(body.body,4000); const images=Array.isArray(body.images)?body.images.slice(0,4).map(i=>validImage(i)):[];
   if(!text&&!images.length&&!body.sharedPostId) err(400,'المنشور فارغ');
   let sharedId=null; if(body.sharedPostId){ const sp=db.prepare('SELECT id,author_id FROM posts WHERE id=?').get(Number(body.sharedPostId)); if(!sp)err(404,'المنشور المشارك غير موجود'); sharedId=sp.id; if(sp.author_id!==uid) notify(sp.author_id,'share','تمت مشاركة منشورك','@'+user.username); }
   const hashtags=[...text.matchAll(/#([\p{L}\p{N}_]{1,40})/gu)].map(m=>m[1].toLowerCase()).join(',');
   const official=(body.official&&isDev(user))?1:0;
   const info=db.prepare('INSERT INTO posts(author_id,body,images,hashtags,official,shared_post_id,created_at) VALUES(?,?,?,?,?,?,?)').run(uid,text,JSON.stringify(images),hashtags,official,sharedId,now());
   mentions(text,user,'mention','ذُكرت في منشور','');
   broadcast(null,'post',{id:Number(info.lastInsertRowid)});
   return sendJson(res,201,{ok:true,post:postView(db.prepare('SELECT * FROM posts WHERE id=?').get(info.lastInsertRowid),uid)});
 }
 const postMatch=p.match(/^\/api\/posts\/(\d+)(\/(like|save|comments))?$/);
 if(postMatch){
   const pid=Number(postMatch[1]); const post=db.prepare('SELECT * FROM posts WHERE id=?').get(pid); if(!post) err(404,'المنشور غير موجود');
   const sub=postMatch[3];
   if(!sub&&method==='PATCH'){ if(post.author_id!==uid&&!isMod(user)) err(403,'لا صلاحية'); if(post.author_id!==uid&&isDev(db.prepare('SELECT * FROM users WHERE id=?').get(post.author_id))&&!isDev(user)) err(403,'لا يمكن تعديل منشور مطور');
     const text=cleanStr(body.body,4000); const hashtags=[...text.matchAll(/#([\p{L}\p{N}_]{1,40})/gu)].map(m=>m[1].toLowerCase()).join(',');
     db.prepare('UPDATE posts SET body=?,hashtags=?,edited_at=? WHERE id=?').run(text,hashtags,now(),pid);
     return sendJson(res,200,{ok:true,post:postView(db.prepare('SELECT * FROM posts WHERE id=?').get(pid),uid)}); }
   if(!sub&&method==='DELETE'){ if(post.author_id!==uid&&!isMod(user)) err(403,'لا صلاحية'); const author=db.prepare('SELECT * FROM users WHERE id=?').get(post.author_id); if(post.author_id!==uid&&isDev(author)&&!isDev(user)) err(403,'لا يمكن حذف منشور مطور');
     db.prepare('DELETE FROM comments WHERE post_id=?').run(pid); db.prepare('DELETE FROM likes WHERE post_id=?').run(pid); db.prepare('DELETE FROM saves WHERE post_id=?').run(pid); db.prepare('DELETE FROM posts WHERE id=?').run(pid);
     if(post.author_id!==uid) audit(uid,'post_deleted_by_mod',String(pid));
     return sendJson(res,200,{ok:true}); }
   if(sub==='like'&&method==='POST'){ const ex=db.prepare('SELECT 1 FROM likes WHERE post_id=? AND user_id=?').get(pid,uid);
     if(ex) db.prepare('DELETE FROM likes WHERE post_id=? AND user_id=?').run(pid,uid);
     else { db.prepare('INSERT INTO likes(post_id,user_id) VALUES(?,?)').run(pid,uid); if(post.author_id!==uid) notify(post.author_id,'like','أعجب بمنشورك','@'+user.username); }
     return sendJson(res,200,{ok:true,liked:!ex,likes:db.prepare('SELECT COUNT(*) c FROM likes WHERE post_id=?').get(pid).c}); }
   if(sub==='save'&&method==='POST'){ const ex=db.prepare('SELECT 1 FROM saves WHERE post_id=? AND user_id=?').get(pid,uid);
     if(ex) db.prepare('DELETE FROM saves WHERE post_id=? AND user_id=?').run(pid,uid); else db.prepare('INSERT INTO saves(post_id,user_id) VALUES(?,?)').run(pid,uid);
     return sendJson(res,200,{ok:true,saved:!ex}); }
   if(sub==='comments'&&method==='GET'){ const rows=db.prepare('SELECT * FROM comments WHERE post_id=? ORDER BY id ASC').all(pid);
     return sendJson(res,200,{comments:rows.map(c=>({id:c.id,body:c.body,parentId:c.parent_id,createdAt:c.created_at,author:publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(c.author_id),uid)}))}); }
   if(sub==='comments'&&method==='POST'){ checkMuted(user); rateLimit(ip,'comment'+uid,60,3600e3);
     const text=cleanStr(body.body,2000); if(!text)err(400,'التعليق فارغ');
     let parentId=null; if(body.parentId){ const pc=db.prepare('SELECT * FROM comments WHERE id=? AND post_id=?').get(Number(body.parentId),pid); if(!pc)err(404,'التعليق الأصلي غير موجود'); parentId=pc.id; if(pc.author_id!==uid) notify(pc.author_id,'reply','رد على تعليقك','@'+user.username); }
     const info=db.prepare('INSERT INTO comments(post_id,author_id,parent_id,body,created_at) VALUES(?,?,?,?,?)').run(pid,uid,parentId,text,now());
     if(post.author_id!==uid) notify(post.author_id,'comment','تعليق جديد على منشورك','@'+user.username);
     mentions(text,user,'mention','ذُكرت في تعليق','');
     return sendJson(res,201,{ok:true,id:Number(info.lastInsertRowid)}); }
 }
 const commentMatch=p.match(/^\/api\/comments\/(\d+)$/);
 if(commentMatch&&method==='DELETE'){ const c=db.prepare('SELECT * FROM comments WHERE id=?').get(Number(commentMatch[1])); if(!c)err(404,'غير موجود');
   if(c.author_id!==uid&&!isMod(user)) err(403,'لا صلاحية');
   db.prepare('DELETE FROM comments WHERE id=? OR parent_id=?').run(c.id,c.id); return sendJson(res,200,{ok:true}); }

 /* ---- members / profiles / follow ---- */
 if(p==='/api/members'&&method==='GET'){ const q=cleanStr(url.searchParams.get('q'),60).toLowerCase(); const verified=url.searchParams.get('verified')==='1';
   let rows=db.prepare("SELECT * FROM users WHERE status='approved' ORDER BY verified DESC, last_seen DESC LIMIT 200").all();
   if(verified) rows=rows.filter(u=>u.verified);
   if(q) rows=rows.filter(u=>u.username.includes(q)||u.display_name.toLowerCase().includes(q));
   return sendJson(res,200,{members:rows.map(u=>publicUser(u,uid))}); }
 const memberMatch=p.match(/^\/api\/members\/([a-z0-9_.]+)$/);
 if(memberMatch&&method==='GET'){ const u=db.prepare("SELECT * FROM users WHERE username=? AND status='approved'").get(memberMatch[1]); if(!u)err(404,'العضو غير موجود');
   const posts=db.prepare('SELECT * FROM posts WHERE author_id=? ORDER BY id DESC LIMIT 30').all(u.id).map(x=>postView(x,uid));
   const postsCount=db.prepare('SELECT COUNT(*) c FROM posts WHERE author_id=?').get(u.id).c;
   const commentsCount=db.prepare('SELECT COUNT(*) c FROM comments WHERE author_id=?').get(u.id).c;
   const likesReceived=db.prepare('SELECT COUNT(*) c FROM likes l JOIN posts p ON p.id=l.post_id WHERE p.author_id=?').get(u.id).c;
   const member={...publicUser(u,uid),postsCount,commentsCount,joinedAt:u.created_at};
   const followersList=db.prepare("SELECT u.* FROM follows f JOIN users u ON u.id=f.follower_id WHERE f.followee_id=? AND u.status='approved' ORDER BY u.username LIMIT 50").all(u.id).map(x=>publicUser(x,uid));
   const followingList=db.prepare("SELECT u.* FROM follows f JOIN users u ON u.id=f.followee_id WHERE f.follower_id=? AND u.status='approved' ORDER BY u.username LIMIT 50").all(u.id).map(x=>publicUser(x,uid));
   return sendJson(res,200,{member,posts,stats:{posts:postsCount,comments:commentsCount,followers:member.followers,following:member.following,likesReceived},followersList,followingList}); }
 const followMatch=p.match(/^\/api\/members\/(\d+)\/follow$/);
 if(followMatch&&method==='POST'){ const target=Number(followMatch[1]); if(target===uid)err(400,'لا يمكنك متابعة نفسك');
   const t=db.prepare("SELECT * FROM users WHERE id=? AND status='approved'").get(target); if(!t)err(404,'العضو غير موجود');
   const ex=db.prepare('SELECT 1 FROM follows WHERE follower_id=? AND followee_id=?').get(uid,target);
   if(ex) db.prepare('DELETE FROM follows WHERE follower_id=? AND followee_id=?').run(uid,target);
   else { db.prepare('INSERT INTO follows(follower_id,followee_id) VALUES(?,?)').run(uid,target); notify(target,'follow','متابع جديد','@'+user.username); }
   return sendJson(res,200,{ok:true,following:!ex}); }

 /* ---- chat + DM ---- */
 if(p==='/api/chat'&&method==='GET'){ const q=cleanStr(url.searchParams.get('q'),80).toLowerCase();
   const {before,limit}=pageParams(url,150);
   const cond=["channel='public'"]; const args=[];
   if(before){ cond.push('id<?'); args.push(before); }
   if(q){ cond.push('deleted=0 AND instr(lower(body),?)>0'); args.push(q); }
   const rowsDesc=db.prepare(`SELECT * FROM messages WHERE ${cond.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...args,limit+1);
   const hasMore=rowsDesc.length>limit; const rows=rowsDesc.slice(0,limit).reverse();
   const pinned=db.prepare("SELECT * FROM messages WHERE channel='public' AND pinned=1 AND deleted=0 ORDER BY id DESC LIMIT 5").all();
   return sendJson(res,200,{messages:rows.map(m=>msgView(m,uid)),pinned:pinned.map(m=>msgView(m,uid)),hasMore,nextBefore:hasMore&&rows.length?rows[0].id:null}); }
 if(p==='/api/chat'&&method==='POST'){ checkMuted(user);
   const clientMsgId=validClientMsgId(body);
   if(clientMsgId){ const ex=findClientMsg(uid,clientMsgId); if(ex) return sendJson(res,200,{ok:true,deduped:true,message:msgView(ex,uid)}); }
   rateLimit(ip,'chat'+uid,120,60e3);
   const text=cleanStr(body.body,2000); const image=body.image?validImage(body.image):'';
   if(!text&&!image)err(400,'الرسالة فارغة');
   let replyTo=null; if(body.replyTo){ const r=db.prepare("SELECT * FROM messages WHERE id=? AND channel='public'").get(Number(body.replyTo)); if(!r)err(404,'الرسالة الأصلية غير موجودة'); replyTo=r.id; if(r.sender_id!==uid) notify(r.sender_id,'chat_reply','رد على رسالتك في الشات','@'+user.username); }
   const info=db.prepare("INSERT INTO messages(channel,sender_id,body,image,reply_to,created_at,client_msg_id) VALUES('public',?,?,?,?,?,?)").run(uid,text,image,replyTo,now(),clientMsgId);
   mentions(text,user,'mention','ذُكرت في الشات','');
   const view=msgView(db.prepare('SELECT * FROM messages WHERE id=?').get(info.lastInsertRowid),uid);
   broadcast(null,'chat',view); return sendJson(res,201,{ok:true,deduped:false,message:view}); }
 if((p==='/api/dm'||p==='/api/dm/conversations')&&method==='GET'){ const rows=db.prepare(`SELECT * FROM messages WHERE channel='dm' AND (sender_id=? OR recipient_id=?) ORDER BY id DESC LIMIT 1000`).all(uid,uid);
   const seen=new Map(); for(const m of rows){ const other=m.sender_id===uid?m.recipient_id:m.sender_id; if(!seen.has(other)) seen.set(other,m); }
   const unreadBy=new Map(db.prepare("SELECT sender_id,COUNT(*) c FROM messages WHERE channel='dm' AND recipient_id=? AND read_at IS NULL AND deleted=0 GROUP BY sender_id").all(uid).map(r=>[r.sender_id,r.c]));
   const convs=[...seen.entries()].map(([otherId,m])=>{ const other=db.prepare('SELECT * FROM users WHERE id=?').get(otherId); if(!other) return null;
     const last=msgView(m,uid); const unread=unreadBy.get(otherId)||0;
     return {member:publicUser(other,uid),last,lastMessage:last,unread,unreadCount:unread}; }).filter(Boolean);
   return sendJson(res,200,{conversations:convs,totalUnread:dmUnreadCount(uid)}); }
 const dmMatch=p.match(/^\/api\/dm\/(\d+)$/);
 if(dmMatch){ const otherId=Number(dmMatch[1]); const other=db.prepare("SELECT * FROM users WHERE id=? AND status='approved'").get(otherId); if(!other)err(404,'العضو غير موجود');
   if(method==='GET'){ const q=cleanStr(url.searchParams.get('q'),80).toLowerCase(); const {before,limit}=pageParams(url,200);
     const cond=["channel='dm'","((sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?))"]; const args=[uid,otherId,otherId,uid];
     if(before){ cond.push('id<?'); args.push(before); }
     if(q){ cond.push('deleted=0 AND instr(lower(body),?)>0'); args.push(q); }
     const rowsDesc=db.prepare(`SELECT * FROM messages WHERE ${cond.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...args,limit+1);
     const hasMore=rowsDesc.length>limit; const rows=rowsDesc.slice(0,limit).reverse();
     /* mark incoming as read: opening the thread (no before/q) reads all; paged/search views read only what was returned */
     const ts=now(); let readIds=[];
     if(!before&&!q){ readIds=db.prepare("SELECT id FROM messages WHERE channel='dm' AND sender_id=? AND recipient_id=? AND read_at IS NULL AND deleted=0").all(otherId,uid).map(r=>r.id); }
     else readIds=rows.filter(m=>m.sender_id===otherId&&m.recipient_id===uid&&!m.read_at&&!m.deleted).map(m=>m.id);
     if(readIds.length){ db.prepare(`UPDATE messages SET read_at=? WHERE id IN (${readIds.map(()=>'?').join(',')})`).run(ts,...readIds);
       for(const m of rows) if(m.sender_id===otherId&&m.recipient_id===uid&&!m.read_at&&!m.deleted) m.read_at=ts;
       const payload={readerId:uid,conversationWith:otherId,readAt:ts,count:readIds.length,messageIds:readIds.slice(-500)};
       broadcast(otherId,'dm_read',payload); broadcast(uid,'dm_read',payload); }
     const unreadFromOther=db.prepare("SELECT COUNT(*) c FROM messages WHERE channel='dm' AND sender_id=? AND recipient_id=? AND read_at IS NULL AND deleted=0").get(otherId,uid).c;
     return sendJson(res,200,{member:publicUser(other,uid),messages:rows.map(m=>msgView(m,uid)),hasMore,nextBefore:hasMore&&rows.length?rows[0].id:null,unread:unreadFromOther,dmUnread:dmUnreadCount(uid)}); }
   if(method==='POST'){ checkMuted(user); if(otherId===uid)err(400,'لا ترسل لنفسك');
     const clientMsgId=validClientMsgId(body);
     if(clientMsgId){ const ex=findClientMsg(uid,clientMsgId); if(ex) return sendJson(res,200,{ok:true,deduped:true,message:msgView(ex,uid)}); }
     rateLimit(ip,'dm'+uid,120,60e3);
     const text=cleanStr(body.body,2000); const image=body.image?validImage(body.image):''; if(!text&&!image)err(400,'الرسالة فارغة');
     let replyTo=null; if(body.replyTo){ const r=db.prepare("SELECT * FROM messages WHERE id=? AND channel='dm' AND ((sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?))").get(Number(body.replyTo),uid,otherId,otherId,uid); if(!r)err(404,'الرسالة الأصلية غير موجودة'); replyTo=r.id; }
     const info=db.prepare("INSERT INTO messages(channel,sender_id,recipient_id,body,image,reply_to,created_at,client_msg_id) VALUES('dm',?,?,?,?,?,?,?)").run(uid,otherId,text,image,replyTo,now(),clientMsgId);
     notify(otherId,'dm','رسالة خاصة جديدة','@'+user.username);
     const view=msgView(db.prepare('SELECT * FROM messages WHERE id=?').get(info.lastInsertRowid),uid);
     broadcast(otherId,'dm',view); broadcast(uid,'dm',view);
     return sendJson(res,201,{ok:true,deduped:false,message:view}); }
 }
 const msgMatch=p.match(/^\/api\/chat\/(\d+)(\/pin)?$/);
 if(msgMatch){ const mid=Number(msgMatch[1]); const m=db.prepare('SELECT * FROM messages WHERE id=?').get(mid); if(!m)err(404,'الرسالة غير موجودة');
   const involved=m.channel==='public'||m.sender_id===uid||m.recipient_id===uid;
   if(msgMatch[2]==='/pin'&&method==='POST'){ if(!isMod(user))err(403,'التثبيت للمشرفين والمطورين'); if(m.channel!=='public')err(400,'التثبيت للشات العام فقط');
     db.prepare('UPDATE messages SET pinned=? WHERE id=?').run(m.pinned?0:1,mid);
     const view=msgView(db.prepare('SELECT * FROM messages WHERE id=?').get(mid),uid);
     broadcast(null,'chat_update',{id:mid,pinned:!m.pinned,message:view}); return sendJson(res,200,{ok:true,pinned:!m.pinned,message:view}); }
   if(method==='PATCH'){ if(m.sender_id!==uid)err(403,'تعدّل رسائلك فقط'); if(!involved)err(403,'لا صلاحية');
     const text=cleanStr(body.body,2000); if(!text&&!m.image)err(400,'الرسالة فارغة');
     db.prepare('UPDATE messages SET body=?,edited_at=? WHERE id=?').run(text,now(),mid);
     const view=msgView(db.prepare('SELECT * FROM messages WHERE id=?').get(mid),uid);
     if(m.channel==='public') broadcast(null,'chat_update',{id:mid,message:view});
     else { broadcast(m.recipient_id,'chat_update',{id:mid,message:view}); broadcast(m.sender_id,'chat_update',{id:mid,message:view}); }
     return sendJson(res,200,{ok:true,message:view}); }
   if(method==='DELETE'){ if(m.sender_id!==uid&&!(isMod(user)&&m.channel==='public'))err(403,'لا صلاحية');
     const sender=db.prepare('SELECT * FROM users WHERE id=?').get(m.sender_id);
     if(m.sender_id!==uid&&isDev(sender)&&!isDev(user))err(403,'لا يمكن حذف رسالة مطور');
     db.prepare("UPDATE messages SET deleted=1,body='',image='',pinned=0 WHERE id=?").run(mid);
     if(m.sender_id!==uid)audit(uid,'message_deleted_by_mod',String(mid));
     const view=msgView(db.prepare('SELECT * FROM messages WHERE id=?').get(mid),uid);
     if(m.channel==='public') broadcast(null,'chat_update',{id:mid,deleted:true,message:view});
     else { broadcast(m.recipient_id,'chat_update',{id:mid,deleted:true,message:view}); broadcast(m.sender_id,'chat_update',{id:mid,deleted:true,message:view}); }
     return sendJson(res,200,{ok:true,message:view}); }
 }

 /* ---- notifications / reports ---- */
 if(p==='/api/notifications'&&method==='GET'){ const rows=db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 100').all(uid);
   return sendJson(res,200,{notifications:rows.map(n=>({id:n.id,type:n.type,title:n.title,body:n.body,read:!!n.is_read,createdAt:n.created_at}))}); }
 if(p==='/api/notifications/read-all'&&method==='POST'){ db.prepare('UPDATE notifications SET is_read=1 WHERE user_id=?').run(uid); return sendJson(res,200,{ok:true}); }
 const notifMatch=p.match(/^\/api\/notifications\/(\d+)(\/read)?$/);
 if(notifMatch){ const nid=Number(notifMatch[1]); const n=db.prepare('SELECT * FROM notifications WHERE id=? AND user_id=?').get(nid,uid); if(!n)err(404,'غير موجود');
   if(notifMatch[2]&&method==='POST'){ db.prepare('UPDATE notifications SET is_read=1 WHERE id=?').run(nid); return sendJson(res,200,{ok:true}); }
   if(method==='DELETE'){ db.prepare('DELETE FROM notifications WHERE id=?').run(nid); return sendJson(res,200,{ok:true}); } }
 if(p==='/api/reports'&&method==='POST'){ rateLimit(ip,'report'+uid,20,3600e3);
   const type=cleanStr(body.targetType,20); if(!['post','comment','message','user'].includes(type))err(400,'نوع بلاغ غير صالح');
   const reason=cleanStr(body.reason,500); if(reason.length<3)err(400,'اكتب سبب البلاغ');
   const table={post:'posts',comment:'comments',message:'messages',user:'users'}[type];
   if(!db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(Number(body.targetId)))err(404,'المحتوى المبلّغ عنه غير موجود');
   const info=db.prepare('INSERT INTO reports(reporter_id,target_type,target_id,reason,created_at) VALUES(?,?,?,?,?)').run(uid,type,Number(body.targetId),reason,now());
   for(const a of db.prepare("SELECT id FROM users WHERE role IN ('developer','moderator') AND status='approved'").all()) if(a.id!==uid) notify(a.id,'report','بلاغ جديد',type+' #'+body.targetId);
   return sendJson(res,201,{ok:true,id:Number(info.lastInsertRowid)}); }

 /* ---- AI ---- */
 if(p==='/api/ai/history'&&method==='GET'){ const rows=db.prepare('SELECT * FROM ai_messages WHERE user_id=? ORDER BY id ASC LIMIT 100').all(uid);
   return sendJson(res,200,{messages:rows.map(m=>({id:m.id,role:m.role,content:m.content,createdAt:m.created_at})),mode:process.env.AI_API_KEY?'external':'local'}); }
 if(p==='/api/ai/history'&&method==='DELETE'){ db.prepare('DELETE FROM ai_messages WHERE user_id=?').run(uid); return sendJson(res,200,{ok:true}); }
 if(p==='/api/ai/chat'&&method==='POST'){ rateLimit(ip,'ai'+uid,30,3600e3);
   const message=cleanStr(body.message,4000); if(!message)err(400,'اكتب سؤالاً');
   const reply=await aiReply(user,message);
   db.prepare('INSERT INTO ai_messages(user_id,role,content,created_at) VALUES(?,?,?,?)').run(uid,'user',message,now());
   db.prepare('INSERT INTO ai_messages(user_id,role,content,created_at) VALUES(?,?,?,?)').run(uid,'assistant',reply.text,now());
   return sendJson(res,200,{ok:true,reply:reply.text,mode:reply.mode}); }

 /* ---- admin / developer panel ---- */
 if(p.startsWith('/api/admin/')){
   if(!isMod(user)&&!canManageRanksUser(user)) err(403,'لوحة الإدارة للمشرفين والمطورين ومالكي المقر فقط');
   const rankAdmins=rankAdminList();
   const canManageRanks=canManageRanksUser(user);
   if(p==='/api/admin/overview'&&method==='GET'){
     const stats={members:db.prepare("SELECT COUNT(*) c FROM users WHERE status='approved'").get().c,pending:db.prepare("SELECT COUNT(*) c FROM users WHERE status='pending'").get().c,posts:db.prepare('SELECT COUNT(*) c FROM posts').get().c,comments:db.prepare('SELECT COUNT(*) c FROM comments').get().c,messages:db.prepare("SELECT COUNT(*) c FROM messages WHERE deleted=0").get().c,openReports:db.prepare("SELECT COUNT(*) c FROM reports WHERE status='open'").get().c,verified:db.prepare("SELECT COUNT(*) c FROM users WHERE verified=1").get().c,online:onlineIds().size,
       totalUsers:db.prepare('SELECT COUNT(*) c FROM users').get().c,banned:db.prepare("SELECT COUNT(*) c FROM users WHERE status='banned'").get().c,
       publicMessages:db.prepare("SELECT COUNT(*) c FROM messages WHERE channel='public' AND deleted=0").get().c,dms:db.prepare("SELECT COUNT(*) c FROM messages WHERE channel='dm' AND deleted=0").get().c,
       announcements:db.prepare('SELECT COUNT(*) c FROM announcements').get().c,reports:db.prepare('SELECT COUNT(*) c FROM reports').get().c};
     const recentAudit=(isDev(user)||canManageRanks)?db.prepare('SELECT a.*,u.username AS actorUsername FROM audit a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 50').all():undefined;
     return sendJson(res,200,{
       stats,totals:stats,pendingCount:stats.pending,openReports:stats.openReports,recentAudit,
       canManageRanks,rankAdminConfigured:!!String(process.env.RANK_ADMIN_USERNAMES||'').trim(),rankAdmins:isDev(user)?rankAdmins:undefined,
       services:{aiExternal:!!process.env.AI_API_KEY,aiModel:process.env.AI_API_KEY?(process.env.AI_MODEL||'gpt-4o-mini'):null,imageGeneration:false,passwordRecovery:false},
       settings:isDev(user)?{siteName:getSetting('site_name','TEAM BEN 10'),welcome:getSetting('welcome',''),registrationOpen:getSetting('registration_open','1')==='1'}:undefined,
       audit:recentAudit,
       system:{node:process.version,uptimeSec:Math.round(process.uptime()),dbFile:'team-ben-10.db (SQLite, DATA_DIR)'}});
   }
   if(p==='/api/admin/users'&&method==='GET'){
     const rows=db.prepare('SELECT * FROM users ORDER BY CASE status WHEN \'pending\' THEN 0 ELSE 1 END, id ASC LIMIT 500').all();
     return sendJson(res,200,{users:rows.map(u=>({...publicUser(u,uid),email:isDev(user)?u.email:undefined,verifyReason:isDev(user)?u.verify_reason:undefined})),canManageRanks,rankAdminConfigured:!!String(process.env.RANK_ADMIN_USERNAMES||'').trim()});
   }
   const adminUser=p.match(/^\/api\/admin\/users\/(\d+)(\/(approve|reject))?$/);
   if(adminUser){
     const target=db.prepare('SELECT * FROM users WHERE id=?').get(Number(adminUser[1])); if(!target)err(404,'العضو غير موجود');
     const action=adminUser[3];
     if(action==='approve'&&method==='POST'){ if(!canManageRanks)err(403,'قبول طلبات الانضمام مقصور على فارس وآدم فقط'); if(target.status!=='pending')err(400,'الحساب ليس بانتظار الموافقة');
       db.prepare("UPDATE users SET status='approved' WHERE id=?").run(target.id); audit(uid,'approve_user',target.username); notify(target.id,'approved','تم قبول طلب انضمامك إلى TEAM BEN 10','');
       return sendJson(res,200,{ok:true}); }
     if(action==='reject'&&method==='POST'){ if(!canManageRanks)err(403,'رفض طلبات الانضمام مقصور على فارس وآدم فقط'); if(isDev(target)&&target.status==='approved')err(403,'لا يمكن رفض مطور معتمد');
       db.prepare("UPDATE users SET status='rejected' WHERE id=?").run(target.id); db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id); audit(uid,'reject_user',target.username);
       return sendJson(res,200,{ok:true}); }
     if(!action&&method==='PATCH'){
       // Rank changes: ONLY owner accounts (RANK_ADMIN_USERNAMES) — enforced server-side.
       if(body.role!==undefined){
         if(!canManageRanks) err(403,'تغيير الرتب مقصور على حسابي المالكين (فارس وآدم بن تن) عبر RANK_ADMIN_USERNAMES');
         if(!['member','moderator','developer'].includes(body.role))err(400,'رتبة غير صالحة');
         if(target.id===uid&&body.role!=='developer')err(400,'لا تخفض رتبة نفسك حتى لا تُقفل الإدارة');
         db.prepare('UPDATE users SET role=? WHERE id=?').run(body.role,target.id);
         audit(uid,'role_changed',target.username+' -> '+body.role); notify(target.id,'role','تغيّرت رتبتك','رتبتك الآن: '+body.role);
       }
       if(body.verified!==undefined){
         if(!isDev(user)&&!canManageRanks)err(403,'التوثيق للمطور أو مالك المقر فقط');
         db.prepare('UPDATE users SET verified=?,verify_reason=? WHERE id=?').run(body.verified?1:0,cleanStr(body.verifyReason,300),target.id);
         audit(uid,body.verified?'verified':'unverified',target.username);
         if(body.verified)notify(target.id,'verified','حصلت على شارة التوثيق','');
       }
       if(body.mutedMinutes!==undefined||body.warn||body.status!==undefined){
         if(isDev(target)&&!isDev(user))err(403,'المشرف لا يدير مطوراً');
         if(!isDev(user)&&target.role==='moderator'&&target.id!==uid)err(403,'المشرف لا يدير مشرفاً آخر');
         if(body.mutedMinutes!==undefined){ const mins=Math.max(0,Math.min(Number(body.mutedMinutes)||0,60*24*30));
           db.prepare('UPDATE users SET muted_until=? WHERE id=?').run(mins?now()+mins*60e3:0,target.id); audit(uid,'mute',target.username+' '+mins+'m');
           notify(target.id,'mute',mins?'تم كتمك مؤقتاً':'تم رفع الكتم عنك',mins?mins+' دقيقة':''); }
         if(body.warn){ db.prepare('UPDATE users SET warnings=warnings+1 WHERE id=?').run(target.id); audit(uid,'warn',target.username); notify(target.id,'warning','تحذير من الإدارة',cleanStr(body.warnReason,300)); }
         if(body.status!==undefined){ if(body.status==='approved'&&target.status!=='banned'&&!canManageRanks)err(403,'قبول طلبات الانضمام مقصور على فارس وآدم فقط'); if(!isDev(user)&&!canManageRanks&&body.status==='banned')err(403,'الحظر النهائي للمطور فقط');
           if(!['approved','banned'].includes(body.status))err(400,'حالة غير صالحة');
           if(target.id===uid)err(400,'لا تحظر نفسك');
           db.prepare('UPDATE users SET status=? WHERE id=?').run(body.status,target.id);
           if(body.status==='banned')db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
           audit(uid,'status_changed',target.username+' -> '+body.status); }
       }
       const fresh=db.prepare('SELECT * FROM users WHERE id=?').get(target.id);
       return sendJson(res,200,{ok:true,user:{...publicUser(fresh,uid),email:isDev(user)?fresh.email:undefined,verifyReason:isDev(user)?fresh.verify_reason:undefined}});
     }
   }
   if(p==='/api/admin/reports'&&method==='GET'){ const rows=db.prepare('SELECT * FROM reports ORDER BY CASE status WHEN \'open\' THEN 0 ELSE 1 END, id DESC LIMIT 200').all();
     return sendJson(res,200,{reports:rows.map(r=>({id:r.id,targetType:r.target_type,targetId:r.target_id,reason:r.reason,status:r.status,createdAt:r.created_at,reporter:publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(r.reporter_id),uid)}))}); }
   const reportMatch=p.match(/^\/api\/admin\/reports\/(\d+)$/);
   if(reportMatch&&method==='PATCH'){ if(!['open','resolved','dismissed'].includes(body.status))err(400,'حالة غير صالحة');
     db.prepare('UPDATE reports SET status=? WHERE id=?').run(body.status,Number(reportMatch[1])); audit(uid,'report_'+body.status,reportMatch[1]);
     return sendJson(res,200,{ok:true}); }
   if(p==='/api/admin/announcements'&&method==='POST'){ if(!isDev(user)&&!canManageRanks)err(403,'الإعلانات الرسمية للمطور فقط');
     const title=cleanStr(body.title,160), text=cleanStr(body.body,3000); if(!title||!text)err(400,'العنوان والنص مطلوبان');
     const info=db.prepare('INSERT INTO announcements(author_id,title,body,created_at) VALUES(?,?,?,?)').run(uid,title,text,now());
     for(const m of db.prepare("SELECT id FROM users WHERE status='approved'").all()) if(m.id!==uid) notify(m.id,'announcement',title,'');
     audit(uid,'announcement',title); return sendJson(res,201,{ok:true,id:Number(info.lastInsertRowid)}); }
   const annMatch=p.match(/^\/api\/admin\/announcements\/(\d+)$/);
   if(annMatch&&method==='DELETE'){ if(!isDev(user)&&!canManageRanks)err(403,'للمطور فقط'); db.prepare('DELETE FROM announcements WHERE id=?').run(Number(annMatch[1])); return sendJson(res,200,{ok:true}); }
   if(p==='/api/admin/content'&&method==='GET'){
     const {limit}=pageParams(url,50);
     const posts=db.prepare('SELECT * FROM posts ORDER BY id DESC LIMIT ?').all(limit).map(x=>postView(x,uid));
     const comments=db.prepare('SELECT * FROM comments ORDER BY id DESC LIMIT ?').all(limit).map(c=>({id:c.id,postId:c.post_id,parentId:c.parent_id,body:c.body,createdAt:c.created_at,author:publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(c.author_id),uid)}));
     /* public chat only — private DMs are never exposed to moderation listing */
     const messages=db.prepare("SELECT * FROM messages WHERE channel='public' ORDER BY id DESC LIMIT ?").all(limit).map(m=>msgView(m,uid));
     const counts={posts:db.prepare('SELECT COUNT(*) c FROM posts').get().c,comments:db.prepare('SELECT COUNT(*) c FROM comments').get().c,messages:db.prepare("SELECT COUNT(*) c FROM messages WHERE channel='public'").get().c};
     return sendJson(res,200,{posts,comments,messages,chatMessages:messages,counts}); }
   if(p==='/api/admin/settings'&&method==='PATCH'){ if(!isDev(user)&&!canManageRanks)err(403,'إعدادات الموقع للمطور فقط');
     if(body.siteName!==undefined)setSetting('site_name',cleanStr(body.siteName,80)||'TEAM BEN 10');
     if(body.welcome!==undefined)setSetting('welcome',cleanStr(body.welcome,300));
     if(body.registrationOpen!==undefined)setSetting('registration_open',body.registrationOpen?'1':'0');
     audit(uid,'settings_changed',''); return sendJson(res,200,{ok:true}); }
   if(p==='/api/admin/backup'&&method==='GET'){ if(!isDev(user)&&!canManageRanks)err(403,'النسخة الاحتياطية للمطور فقط');
     const dump={exportedAt:new Date().toISOString(),note:'نسخة بيانات JSON بدون كلمات مرور أو tokens. لاستعادة كاملة انسخ ملف SQLite من DATA_DIR والخادم متوقف.',
       users:db.prepare('SELECT id,username,display_name,email,role,status,verified,bio,created_at FROM users').all(),
       posts:db.prepare('SELECT * FROM posts').all(),comments:db.prepare('SELECT * FROM comments').all(),
       messages:db.prepare("SELECT id,channel,sender_id,recipient_id,body,created_at FROM messages WHERE channel='public'").all(),
       announcements:db.prepare('SELECT * FROM announcements').all(),reports:db.prepare('SELECT * FROM reports').all(),
       audit:db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 500').all()};
     audit(uid,'backup_exported','');
     res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="team-ben-10-backup.json"','X-Content-Type-Options':'nosniff'});
     return res.end(JSON.stringify(dump,null,2)); }
   err(404,'مسار إدارة غير موجود');
 }
 err(404,'المسار غير موجود');
}

/* ---------- static + server ---------- */
const PUBLIC=path.join(__dirname,'public');
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.svg':'image/svg+xml','.ico':'image/x-icon'};
function securityHeaders(res){
 res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Referrer-Policy','same-origin');
 res.setHeader('X-Frame-Options','DENY');
 res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
}
const server=http.createServer(async(req,res)=>{
 securityHeaders(res);
 try{
   const url=new URL(req.url,'http://localhost');
   if(url.pathname.startsWith('/api/')) return await handleApi(req,res,url);
   let file=url.pathname==='/'?'index.html':url.pathname.slice(1);
   if(file.includes('..')||file.includes('\\')){ res.writeHead(400); return res.end('Bad request'); }
   // الشعار: يُخدم من logo.jpg إن وجد، وإلا يُفك من نسخته النصية logo.b64.txt (لأن رفع GitHub النصي لا يحمل ملفات ثنائية)
   if(file==='assets/logo.jpg'&&!fs.existsSync(path.join(PUBLIC,file))){
     const b64=path.join(PUBLIC,'assets','logo.b64.txt');
     if(fs.existsSync(b64)){ res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'public, max-age=86400'}); return res.end(Buffer.from(fs.readFileSync(b64,'utf8').trim(),'base64')); }
   }
   const full=path.join(PUBLIC,file);
   const serveFile=(fp)=>{
     const data=fs.readFileSync(fp);
     const type=MIME[path.extname(fp)]||'application/octet-stream';
     const etag='"'+crypto.createHash('sha256').update(data).digest('hex').slice(0,32)+'"';
     const isLogo=fp.endsWith(path.join('assets','logo.jpg'));
     const cache=isLogo?'public, max-age=86400':'no-cache';
     if(req.headers['if-none-match']===etag){ res.writeHead(304,{'ETag':etag,'Cache-Control':cache}); return res.end(); }
     const headers={'Content-Type':type,'Cache-Control':cache,'ETag':etag,'Vary':'Accept-Encoding'};
     const compressible=/text|javascript|json|svg/.test(type);
     if(compressible&&data.length>1024&&/\bgzip\b/.test(String(req.headers['accept-encoding']||''))){
       const gz=zlib.gzipSync(data,{level:6});
       headers['Content-Encoding']='gzip'; headers['Content-Length']=gz.length;
       res.writeHead(200,headers); return res.end(gz);
     }
     headers['Content-Length']=data.length;
     res.writeHead(200,headers); return res.end(data);
   };
   if(!full.startsWith(PUBLIC)||!fs.existsSync(full)||fs.statSync(full).isDirectory()){
     // SPA fallback
     return serveFile(path.join(PUBLIC,'index.html'));
   }
   return serveFile(full);
 }catch(e){
   if(e instanceof ApiError) return sendJson(res,e.status,{error:e.message});
   console.error(e); return sendJson(res,500,{error:'خطأ داخلي في الخادم'});
 }
});
server.listen(PORT,()=>{ console.log(`TEAM BEN 10 HQ running on http://localhost:${PORT} (DATA_DIR=${DATA_DIR})`);
 console.log('AI external:',process.env.AI_API_KEY?'configured (not verified until first successful call)':'NOT connected — local mode');
 console.log('Rank admins (only these can set ranks):',rankAdminList().join(','),process.env.RANK_ADMIN_USERNAMES?'(from env)':'(built-in defaults: l2b.l, alzhrani.702.2)');
 console.log('Note: no owner setup code and no password recovery (removed by owner decision) — فارس/آدم must register their usernames promptly before sharing the link');
});
