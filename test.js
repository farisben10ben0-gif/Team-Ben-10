'use strict';
/* Automated functional + adversarial security tests.
   Spawns the real server on a temp port with a temp database. Run: npm test */
const { spawn } = require('node:child_process');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const PORT = 18765; const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tb10-test-'));
let passed = 0, failed = 0; const results = [];
function check(name, cond, extra = '') { if (cond) { passed++; results.push(`PASS  ${name}`); } else { failed++; results.push(`FAIL  ${name} ${extra}`); } }
class Client {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, p, body, opts = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (this.cookie) headers.Cookie = this.cookie;
    if (this.csrf && !opts.noCsrf) headers['x-csrf'] = this.csrf;
    const r = await fetch(BASE + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = r.headers.get('set-cookie');
    if (setCookie) { this.lastSetCookie=setCookie; const m = setCookie.match(/tb10_session=([^;]*)/); if (m) this.cookie = 'tb10_session=' + m[1]; }
    let j = {}; const text = await r.text(); try { j = JSON.parse(text); } catch { j = { raw: text }; }
    if (j.csrf) this.csrf = j.csrf;
    return { status: r.status, j, headers: r.headers, text };
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function main() {
  const server = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, RANK_ADMIN_USERNAMES: 'l2b.l,alzhrani.702.2' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = ''; let mainError = null; server.stdout.on('data', d => serverLog += d); server.stderr.on('data', d => serverLog += d);
  try {
    for (let i = 0; i < 50; i++) { try { const r = await fetch(BASE + '/api/health'); if (r.ok) break; } catch {} await sleep(200); }
    const anon = new Client();
    let r = await anon.req('GET', '/api/health'); check('health endpoint', r.status === 200 && r.j.ok);
    const home = await fetch(BASE + '/'); const homeText = await home.text();
    check('homepage served with TEAM BEN 10', home.status === 200 && homeText.includes('TEAM BEN'));
    check('security headers CSP/nosniff/frame', (home.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'") && home.headers.get('x-content-type-options') === 'nosniff' && home.headers.get('x-frame-options') === 'DENY');
    check('unauthenticated /api/me rejected', (await anon.req('GET', '/api/me')).status === 401);

    /* owner registration protection + bootstrap */
    const faris = new Client();
    r = await faris.req('POST', '/api/auth/register', { username: 'alzhrani.702.2', displayName: 'فارس', email: 'faris@test.local', password: 'faris-pass-1' });
    check('فارس alzhrani.702.2 registers with NO owner code field (dots in username) as bootstrap developer', r.status === 201 && r.j.bootstrap && r.j.user.role === 'developer' && r.j.user.verified, JSON.stringify(r.j));
    check('homepage has no owner-code field and no password-recovery UI', !homeText.includes('rg-owner') && !homeText.includes('owner-code') && !homeText.includes('forgot-form') && !homeText.includes('reset-form'));
    const authSeg = homeText.slice(homeText.indexOf('function renderAuth'), homeText.indexOf('function navItems'));
    check('v2.1 auth screen has NO feature badges (شات لحظي/توثيق رسمي/منشورات وهاشتاقات/رتب بإشراف المالكين)', !authSeg.includes('feature-chips') && !authSeg.includes('شات لحظي') && !authSeg.includes('توثيق رسمي') && !authSeg.includes('منشورات وهاشتاقات') && !authSeg.includes('رتب بإشراف المالكين'));
    check('v2.1 premium auth: hero logo + sliding tabs + floating labels + pw toggle/meter', homeText.includes('auth-shell') && homeText.includes('auth-indicator') && homeText.includes('authField') && homeText.includes('pw-meter') && homeText.includes('togglePw'));
    check('v2.1 auth keeps honest no-password-recovery note, registration fields only', authSeg.includes('لا توجد استعادة لكلمة المرور') && authSeg.includes('rg-name') && authSeg.includes('rg-user') && authSeg.includes('rg-email') && authSeg.includes('rg-pw'));
    const farisId = r.j.user.id;
    r = await faris.req('GET', '/api/me'); check('فارس canManageRanks=true', r.j.canManageRanks === true);
    check('session cookie httpOnly+SameSite=Lax', /HttpOnly/.test(faris.lastSetCookie) && /SameSite=Lax/.test(faris.lastSetCookie), faris.lastSetCookie);

    const adam = new Client();
    r = await adam.req('POST', '/api/auth/register', { username: 'l2b.l', displayName: 'آدم بن تن', email: 'adam@test.local', password: 'adam-pass-1' });
    check('آدم l2b.l registers with no code as pending', r.status === 201 && r.j.pending === true);
    r = await adam.req('POST', '/api/auth/login', { identifier: 'l2b.l', password: 'adam-pass-1' });
    check('pending user cannot log in (403)', r.status === 403);
    const users1 = (await faris.req('GET', '/api/admin/users')).j.users;
    const adamId = users1.find(u => u.username === 'l2b.l').id;
    r = await faris.req('POST', `/api/admin/users/${adamId}/approve`, {}); check('developer approves آدم', r.status === 200);
    r = await adam.req('POST', '/api/auth/login', { identifier: 'l2b.l', password: 'adam-pass-1' });
    check('آدم logs in after approval', r.status === 200);
    r = await adam.req('GET', '/api/me'); check('آدم canManageRanks=true (owner, even as member)', r.j.canManageRanks === true);

    const plain = new Client();
    r = await plain.req('POST', '/api/auth/register', { username: 'plain_member', displayName: 'عضو عادي', email: 'plain_member@test.local', password: 'member-pass-1' });
    check('normal member registers with no code field (pending approval)', r.status === 201 && r.j.pending === true, JSON.stringify(r.j));

    /* regular members */
    async function makeMember(username, name) {
      const c = new Client();
      let rr = await c.req('POST', '/api/auth/register', { username, displayName: name, email: username + '@test.local', password: 'member-pass-1' });
      if (!(rr.status === 201 && rr.j.pending)) throw new Error('register ' + username + ' ' + JSON.stringify(rr.j));
      const list = (await faris.req('GET', '/api/admin/users')).j.users;
      const id = list.find(u => u.username === username).id;
      await faris.req('POST', `/api/admin/users/${id}/approve`, {});
      rr = await c.req('POST', '/api/auth/login', { identifier: username, password: 'member-pass-1' });
      if (rr.status !== 200) throw new Error('login ' + username);
      c.id = id; return c;
    }
    const m1 = await makeMember('member_one', 'عضو واحد');
    const m2 = await makeMember('member_two', 'عضو اثنان');

    /* privilege escalation attempts */
    check('member blocked from admin overview 403', (await m1.req('GET', '/api/admin/overview')).status === 403);
    check('member cannot set own rank 403', (await m1.req('PATCH', `/api/admin/users/${m1.id}`, { role: 'developer' })).status === 403);
    check('member cannot verify self 403', (await m1.req('PATCH', `/api/admin/users/${m1.id}`, { verified: true })).status === 403);
    r = await faris.req('PATCH', `/api/admin/users/${m1.id}`, { role: 'moderator' });
    check('فارس (owner) sets rank: member_one -> moderator', r.status === 200 && r.j.user.role === 'moderator');
    check('moderator cannot set ranks 403', (await m1.req('PATCH', `/api/admin/users/${m2.id}`, { role: 'moderator' })).status === 403);
    check('moderator cannot mute developer 403', (await m1.req('PATCH', `/api/admin/users/${farisId}`, { mutedMinutes: 60 })).status === 403);
    check('moderator cannot verify 403', (await m1.req('PATCH', `/api/admin/users/${m2.id}`, { verified: true })).status === 403);
    r = await adam.req('PATCH', `/api/admin/users/${m2.id}`, { role: 'developer' });
    check('آدم (owner) sets rank: member_two -> developer', r.status === 200 && r.j.user.role === 'developer');
    check('non-owner developer cannot set ranks 403', (await m2.req('PATCH', `/api/admin/users/${m2.id}`, { role: 'member' })).status === 403);
    check('non-owner developer cannot promote member 403', (await m2.req('PATCH', `/api/admin/users/${m1.id}`, { role: 'developer' })).status === 403);
    /* registration approval: ONLY فارس + آدم (rule from آدم) */
    const plainId = (await faris.req('GET', '/api/admin/users')).j.users.find(u => u.username === 'plain_member').id;
    check('pending member cannot log in or use site (403 login, 401 me/posts)', (await plain.req('POST', '/api/auth/login', { identifier: 'plain_member', password: 'member-pass-1' })).status === 403 && (await plain.req('GET', '/api/me')).status === 401 && (await plain.req('GET', '/api/posts')).status === 401);
    check('moderator cannot approve registration 403', (await m1.req('POST', `/api/admin/users/${plainId}/approve`, {})).status === 403);
    check('moderator cannot reject registration 403', (await m1.req('POST', `/api/admin/users/${plainId}/reject`, {})).status === 403);
    check('non-owner developer cannot approve registration 403', (await m2.req('POST', `/api/admin/users/${plainId}/approve`, {})).status === 403);
    check('non-owner developer cannot reject registration 403', (await m2.req('POST', `/api/admin/users/${plainId}/reject`, {})).status === 403);
    check('non-owner developer cannot bypass via PATCH status=approved 403', (await m2.req('PATCH', `/api/admin/users/${plainId}`, { status: 'approved' })).status === 403);
    check('moderator still sees pending list in admin users', (await m1.req('GET', '/api/admin/users')).j.users.some(u => u.username === 'plain_member' && u.status === 'pending'));
    r = await adam.req('POST', `/api/admin/users/${plainId}/approve`, {});
    check('آدم (owner) approves pending registration', r.status === 200);
    check('approved member can now log in', (await plain.req('POST', '/api/auth/login', { identifier: 'plain_member', password: 'member-pass-1' })).status === 200);
    const rej = new Client();
    r = await rej.req('POST', '/api/auth/register', { username: 'pending_reject', displayName: 'طلب مرفوض', email: 'pending_reject@test.local', password: 'member-pass-1' });
    check('new registration stays pending until فارس/آدم decide', r.status === 201 && r.j.pending === true);
    const rejId = (await faris.req('GET', '/api/admin/users')).j.users.find(u => u.username === 'pending_reject').id;
    r = await faris.req('POST', `/api/admin/users/${rejId}/reject`, {});
    check('فارس (owner) rejects pending registration', r.status === 200);
    check('rejected user cannot log in 403', (await rej.req('POST', '/api/auth/login', { identifier: 'pending_reject', password: 'member-pass-1' })).status === 403);
    r = await adam.req('PATCH', `/api/admin/users/${m2.id}`, { role: 'member' });
    check('آدم demotes non-owner developer back to member', r.status === 200 && r.j.user.role === 'member');
    r = await faris.req('PATCH', `/api/admin/users/${adamId}`, { role: 'developer' });
    check('فارس promotes آدم to developer', r.status === 200);

    /* profile + images */
    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    r = await m1.req('PATCH', '/api/me', { bio: 'محب هيت بلاست <script>alert(1)</script>', avatar: tinyPng, displayName: 'عضو واحد المعدّل' });
    check('profile edit + avatar upload', r.status === 200 && r.j.user.avatar === tinyPng);
    check('invalid image type rejected 400', (await m1.req('PATCH', '/api/me', { avatar: 'data:text/html;base64,PHNjcmlwdD4=' })).status === 400);
    check('oversized image rejected 400', (await m1.req('PATCH', '/api/me', { avatar: 'data:image/png;base64,' + 'A'.repeat(800000) })).status === 400);
    check('username with .. rejected', (await new Client().req('POST', '/api/auth/register', { username: 'a..b', displayName: 'x y', email: 'x1@test.local', password: 'password-1' })).status === 400);
    check('username starting with dot rejected', (await new Client().req('POST', '/api/auth/register', { username: '.abc', displayName: 'x y', email: 'x2@test.local', password: 'password-1' })).status === 400);
    check('username ending with dot rejected', (await new Client().req('POST', '/api/auth/register', { username: 'abc.', displayName: 'x y', email: 'x3@test.local', password: 'password-1' })).status === 400);

    /* posts / comments / likes / follow / notifications */
    r = await m1.req('POST', '/api/posts', { body: 'أول منشور #TEAMBEN10 مرحباً @member_two <script>alert("xss")</script>', images: [tinyPng] });
    check('create post with image+hashtag+mention', r.status === 201 && r.j.post.hashtags.includes('teamben10'));
    const postId = r.j.post.id;
    check('XSS payload stored as inert text in JSON API', r.j.post.body.includes('<script>') && (r.headers.get('content-type') || '').includes('application/json'));
    r = await m2.req('POST', `/api/posts/${postId}/like`, {}); check('like post', r.status === 200 && r.j.likes === 1);
    r = await m2.req('POST', `/api/posts/${postId}/comments`, { body: 'تعليق رائع!' }); check('comment', r.status === 201);
    const commentId = r.j.id;
    r = await m1.req('POST', `/api/posts/${postId}/comments`, { body: 'شكراً!', parentId: commentId }); check('reply to comment', r.status === 201);
    r = await m2.req('POST', `/api/posts/${postId}/save`, {}); check('save post', r.status === 200 && r.j.saved);
    r = await m2.req('POST', '/api/posts', { body: 'مشاركة', sharedPostId: postId }); check('share post internally', r.status === 201 && r.j.post.shared && r.j.post.shared.id === postId);
    r = await m2.req('POST', `/api/members/${m1.id}/follow`, {}); check('follow member', r.status === 200 && r.j.following);
    r = await m1.req('GET', '/api/notifications');
    check('notifications received (like/comment/follow/mention/share)', r.j.notifications.length >= 4, 'count=' + r.j.notifications.length);
    r = await m1.req('GET', '/api/posts?tab=official'); check('official tab responds', r.status === 200);
    r = await faris.req('POST', '/api/posts', { body: 'إعلان رسمي من المقر', official: true }); check('developer official post', r.status === 201 && r.j.post.official);
    r = await m1.req('GET', '/api/posts?hashtag=teamben10'); check('hashtag filter finds post', r.j.posts.some(p => p.id === postId));

    /* IDOR */
    check('IDOR: other member cannot edit post 403', (await m2.req('PATCH', `/api/posts/${postId}`, { body: 'اختراق' })).status === 403);
    check('IDOR: other member cannot delete post 403', (await m2.req('DELETE', `/api/posts/${postId}`)).status === 403);
    check('moderator CAN delete a comment (moderation power)', (await m1.req('DELETE', `/api/comments/${commentId}`)).status === 200);
    const c2 = await m2.req('POST', `/api/posts/${postId}/comments`, { body: 'تعليق ثانٍ للفحص' });
    const anon2 = new Client(); await anon2.req('POST', '/api/auth/register', { username: 'member_three', displayName: 'عضو ثلاثة', email: 'member_three@test.local', password: 'member-pass-1' });
    const list3 = (await faris.req('GET', '/api/admin/users')).j.users; const m3id = list3.find(u => u.username === 'member_three').id;
    await faris.req('POST', `/api/admin/users/${m3id}/approve`, {}); await anon2.req('POST', '/api/auth/login', { identifier: 'member_three', password: 'member-pass-1' }); anon2.id = m3id;
    check('IDOR: plain member cannot delete others comment 403', (await anon2.req('DELETE', `/api/comments/${c2.j.id}`)).status === 403);

    /* chat + DM */
    r = await m1.req('POST', '/api/chat', { body: 'مرحباً بالشات العام @member_two' }); check('public chat message', r.status === 201);
    const chatId = r.j.message.id;
    r = await m2.req('POST', '/api/chat', { body: 'رد عليك', replyTo: chatId }); check('chat reply', r.status === 201 && r.j.message.reply.id === chatId);
    check('IDOR: cannot edit others chat message 403', (await m2.req('PATCH', `/api/chat/${chatId}`, { body: 'تعديل' })).status === 403);
    check('member cannot pin chat message 403', (await anon2.req('POST', `/api/chat/${chatId}/pin`, {})).status === 403);
    r = await m1.req('POST', `/api/chat/${chatId}/pin`, {}); check('moderator pins message', r.status === 200 && r.j.pinned);
    r = await m1.req('GET', '/api/chat?q=' + encodeURIComponent('الشات العام')); check('chat search finds message', r.j.messages.some(m => m.id === chatId));
    r = await m1.req('POST', `/api/dm/${farisId}`, { body: 'رسالة خاصة سرية-فحص' }); check('DM sent', r.status === 201);
    r = await m2.req('GET', `/api/dm/${farisId}`); check('DM privacy: third party sees only own thread (no leak)', r.status === 200 && !JSON.stringify(r.j).includes('سرية-فحص'));

    /* reports / verification / announcements / backup */
    r = await m2.req('POST', '/api/reports', { targetType: 'post', targetId: postId, reason: 'فحص بلاغ' }); check('report post', r.status === 201);
    r = await faris.req('GET', '/api/admin/reports'); check('admin sees report', r.j.reports.length >= 1);
    const reportId = r.j.reports[0].id;
    r = await m1.req('PATCH', `/api/admin/reports/${reportId}`, { status: 'resolved' }); check('moderator resolves report', r.status === 200);
    r = await faris.req('PATCH', `/api/admin/users/${m1.id}`, { verified: true, verifyReason: 'سبب داخلي سري-فحص' }); check('developer verifies member', r.status === 200 && r.j.user.verified);
    r = await m2.req('GET', '/api/members?verified=1');
    check('verified members list includes member_one', r.j.members.some(u => u.username === 'member_one'));
    check('no sensitive leak in members API (email/hash/verifyReason)', !JSON.stringify(r.j).includes('سبب داخلي') && !JSON.stringify(r.j).includes('@test.local') && !JSON.stringify(r.j).includes('password'));
    r = await faris.req('POST', '/api/admin/announcements', { title: 'خبر التيم', body: 'انطلق المقر رسمياً' }); check('announcement published', r.status === 201);
    r = await m1.req('GET', '/api/hq'); check('HQ shows announcement+stats', r.j.announcements.length >= 1 && r.j.stats.members >= 4);
    r = await faris.req('GET', '/api/admin/backup'); check('backup export has no password hashes', r.status === 200 && !r.text.includes('password_hash') && r.text.includes('member_one'));

    /* CSRF / SQLi */
    check('CSRF: mutating request without token rejected 403', (await m1.req('POST', '/api/posts', { body: 'بدون csrf' }, { noCsrf: true })).status === 403);
    check('SQL injection login rejected 401', (await new Client().req('POST', '/api/auth/login', { identifier: "' OR 1=1 --", password: 'x' })).status === 401);
    r = await m1.req('GET', '/api/members?q=' + encodeURIComponent("' OR 1=1 --")); check('SQL injection search safe (200, no dump)', r.status === 200 && r.j.members.length === 0);

    /* privacy + notification preferences actually enforced */
    await m1.req('PATCH', '/api/me', { privacy: { showOnline: false } });
    r = await m2.req('GET', '/api/members');
    check('privacy: showOnline=false hides online status from others', r.j.members.find(u => u.username === 'member_one').online === false);
    await m1.req('PATCH', '/api/me', { privacy: { showOnline: true } });
    const notifBefore = (await m2.req('GET', '/api/notifications')).j.notifications.length;
    await m2.req('PATCH', '/api/me', { notifPrefs: { enabled: false } });
    const m2post = await m2.req('POST', '/api/posts', { body: 'منشور فحص الإشعارات' });
    await m1.req('POST', `/api/posts/${m2post.j.post.id}/like`, {});
    const notifAfter = (await m2.req('GET', '/api/notifications')).j.notifications.length;
    check('notification preference disabled actually stops notifications', notifAfter === notifBefore, notifBefore + '->' + notifAfter);
    await m2.req('PATCH', '/api/me', { notifPrefs: { enabled: true } });

    /* mute */
    r = await faris.req('PATCH', `/api/admin/users/${anon2.id}`, { mutedMinutes: 60 }); check('mute member', r.status === 200);
    check('muted member cannot post 403', (await anon2.req('POST', '/api/posts', { body: 'أنا مكتوم' })).status === 403);
    check('muted member cannot chat 403', (await anon2.req('POST', '/api/chat', { body: 'أنا مكتوم' })).status === 403);
    await faris.req('PATCH', `/api/admin/users/${anon2.id}`, { mutedMinutes: 0 });

    /* AI local honest mode */
    r = await m1.req('POST', '/api/ai/chat', { message: 'ما هو الأومنيتريكس؟' });
    check('AI local mode answers in Arabic, mode=local', r.status === 200 && r.j.mode === 'local' && /الأومنيتريكس/.test(r.j.reply));
    r = await m1.req('GET', '/api/ai/history'); check('AI history saved per member', r.j.messages.length >= 2 && r.j.mode === 'local');
    r = await m1.req('GET', '/api/me'); check('services honestly report AI/image not connected and no password recovery', r.j.services.aiExternal === false && r.j.services.imageGeneration === false && r.j.services.passwordRecovery === false);

    /* password recovery REMOVED by owner decision; logged-in change-password still works */
    check('password recovery endpoint /api/auth/forgot is gone (404)', (await anon.req('POST', '/api/auth/forgot', { email: 'member_two@test.local' })).status === 404);
    check('password reset endpoint /api/auth/reset is gone (404)', (await anon.req('POST', '/api/auth/reset', { token: 'x', password: 'new-member-pass-2' })).status === 404);
    check('admin reset-link endpoint is gone (404)', (await faris.req('POST', `/api/admin/users/${m2.id}/reset-link`, {})).status === 404);
    const m2second = new Client(); await m2second.req('POST', '/api/auth/login', { identifier: 'member_two', password: 'member-pass-1' });
    r = await m2.req('POST', '/api/me/password', { current: 'member-pass-1', newPassword: 'final-member-pass-4' }); check('logged-in change password still works', r.status === 200);
    check('other sessions invalidated after password change', (await m2second.req('GET', '/api/me')).status === 401);
    check('login with changed password works', (await new Client().req('POST', '/api/auth/login', { identifier: 'member_two', password: 'final-member-pass-4' })).status === 200);

    /* logout */
    await anon2.req('POST', '/api/auth/logout', {});
    check('session invalid after logout 401', (await anon2.req('GET', '/api/me')).status === 401);

    /* delete account (reuses plain_member, registered without owner code above) */
    const del = plain;
    const listD = (await faris.req('GET', '/api/admin/users')).j.users; const delId = listD.find(u => u.username === 'plain_member').id;
    await faris.req('POST', `/api/admin/users/${delId}/approve`, {});
    await del.req('POST', '/api/auth/login', { identifier: 'plain_member', password: 'member-pass-1' });
    check('delete account wrong confirm rejected', (await del.req('DELETE', '/api/me', { confirm: 'yes', password: 'member-pass-1' })).status === 400);
    check('delete account with confirm+password', (await del.req('DELETE', '/api/me', { confirm: 'DELETE', password: 'member-pass-1' })).status === 200);
    check('deleted account cannot log in', (await new Client().req('POST', '/api/auth/login', { identifier: 'plain_member', password: 'member-pass-1' })).status === 401);

    /* v2: stats + unified search + caching/compression + member registration without owner code */
    check('unauthenticated /api/stats rejected 401', (await new Client().req('GET', '/api/stats')).status === 401);
    check('unauthenticated /api/search rejected 401', (await new Client().req('GET', '/api/search?q=ben')).status === 401);
    r = await m1.req('GET', '/api/stats');
    check('stats totals are real counts', r.status === 200 && r.j.totals.members >= 5 && r.j.totals.posts >= 3 && r.j.totals.verified >= 1, JSON.stringify(r.j.totals));
    check('stats trending includes #teamben10 with count', r.j.trending.some(x => x.tag === 'teamben10' && x.count >= 1), JSON.stringify(r.j.trending));
    check('stats topPosts + newest/active members present, no email leak', Array.isArray(r.j.topPosts) && r.j.newestMembers.length >= 1 && r.j.activeMembers.length >= 1 && !JSON.stringify(r.j).includes('@test.local'));
    check('stats me block counts own posts/followers', r.j.me.posts >= 1 && r.j.me.followers >= 1 && typeof r.j.me.unread === 'number', JSON.stringify(r.j.me));
    r = await m1.req('GET', '/api/search?q=' + encodeURIComponent('TEAMBEN10'));
    check('search finds hashtag + post by hashtag', r.status === 200 && r.j.hashtags.some(x => x.tag === 'teamben10') && r.j.posts.some(x => x.id === postId), JSON.stringify(r.j.hashtags));
    r = await m1.req('GET', '/api/search?q=member_two');
    check('search finds member by username without email leak', r.j.members.some(u => u.username === 'member_two') && !JSON.stringify(r.j).includes('@test.local'));
    r = await m1.req('GET', '/api/search?q=' + encodeURIComponent("' OR 1=1 --"));
    check('search SQLi string safe (200, no dump)', r.status === 200 && r.j.members.length === 0);
    r = await m1.req('GET', '/api/search?q=a');
    check('search too-short query returns empty groups', r.status === 200 && r.j.posts.length === 0 && r.j.members.length === 0);
    const homeGz = await fetch(BASE + '/', { headers: { 'Accept-Encoding': 'gzip' } });
    check('homepage gzip compression when accepted', homeGz.status === 200 && (homeGz.headers.get('content-encoding') || '').includes('gzip'), homeGz.headers.get('content-encoding'));
    const etag = homeGz.headers.get('etag');
    const home304 = await fetch(BASE + '/', { headers: { 'If-None-Match': etag } });
    check('homepage ETag conditional request returns 304', !!etag && home304.status === 304, 'etag=' + etag + ' status=' + home304.status);
    const logoRes = await fetch(BASE + '/assets/logo.jpg');
    check('logo served jpeg with cache headers', logoRes.status === 200 && (logoRes.headers.get('content-type') || '').includes('image/jpeg') && (logoRes.headers.get('cache-control') || '').includes('max-age=86400'));
    r = await anon.req('GET', '/api/health');
    check('health reports version 2.1.0', r.j.version === '2.1.0');

    /* login rate limit (last: exhausts this IP bucket) */
    let got429 = false;
    for (let i = 0; i < 30; i++) { const rr = await new Client().req('POST', '/api/auth/login', { identifier: 'member_one', password: 'wrong-' + i }); if (rr.status === 429) { got429 = true; break; } }
    check('login rate limiting triggers 429', got429);
  } catch (e) { mainError = e; console.error('TEST ERROR:', e); } finally {
    server.kill('SIGTERM');
    console.log(results.join('\n'));
    console.log(`\n${passed} passed, ${failed} failed`);
    if (failed) console.log('\n--- server log tail ---\n' + serverLog.slice(-2000));
    fs.rmSync(dataDir, { recursive: true, force: true });
    process.exit(failed || mainError ? 1 : 0);
  }
}
main().catch(e => { console.error(e); process.exit(1); });
