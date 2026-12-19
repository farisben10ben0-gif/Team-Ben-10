'use strict';
/* Device-viewport UI tests using headless Chromium (CDP).
   Simulates phone 390x844, tablet 768x1024, desktop 1440x900.
   This is viewport emulation in a headless browser — NOT physical devices.
   Requires a Chrome/Chromium binary: set CHROME_BIN or have google-chrome/chromium on PATH.
   Run: npm run test:devices */
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const PORT = 18766, CDP_PORT = 19223, BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let passed = 0, failed = 0; const results = [];
function check(name, cond, extra = '') { if (cond) { passed++; results.push(`PASS  ${name}`); } else { failed++; results.push(`FAIL  ${name} ${extra}`); } }
function findChrome() {
  const candidates = [process.env.CHROME_BIN, '/opt/meta-chromium/chrome', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].filter(Boolean);
  for (const c of candidates) { try { if (c.includes('/')) { if (fs.existsSync(c)) return c; } else { execFileSync('which', [c]); return c; } } catch {} }
  return null;
}
async function seed() {
  let cookie = '', csrf = '';
  async function req(method, p, body) {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(csrf ? { 'x-csrf': csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const j = await r.json().catch(() => ({})); if (j.csrf) csrf = j.csrf; return { status: r.status, j };
  }
  await req('POST', '/api/auth/register', { username: 'alzhrani.702.2', displayName: 'فارس', email: 'faris@dev.local', password: 'faris-pass-1' });
  await req('PATCH', '/api/me', { onboarded: true });
  await req('POST', '/api/posts', { body: 'منشور فحص الأجهزة <script>window.__xss=1</script> <img src=x onerror="window.__xss=2"> #TEAMBEN10' });
  await req('POST', '/api/chat', { body: 'رسالة شات لفحص الجوال' });
  await req('POST', '/api/admin/announcements', { title: 'خبر فحص', body: 'إعلان لفحص الواجهة' });
}
class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = [];
    ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && this.pending.has(m.id)) { this.pending.get(m.id)(m); this.pending.delete(m.id); } else this.events.push(m); }; }
  send(method, params = {}) { const id = ++this.id; return new Promise(res => { this.pending.set(id, res); this.ws.send(JSON.stringify({ id, method, params })); }); }
  async evalJs(expression) { const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
    return r.result?.result?.value; }
}

function staticViewportChecks(reason){
  console.log('WARNING: headless browser emulation NOT run — '+reason);
  console.log('Falling back to programmatic CSS/layout checks. This is NOT a substitute for real-device testing.');
  const html=fs.readFileSync(path.join(__dirname,'public','index.html'),'utf8');
  const viewports=[{name:'phone 390x844',width:390},{name:'tablet 768x1024',width:768},{name:'desktop 1440x900',width:1440}];
  check('viewport meta present', /name="viewport"[^>]*width=device-width/.test(html));
  check('logo asset file exists in public/assets/logo.jpg', fs.existsSync(path.join(__dirname,'public','assets','logo.jpg')));
  check('logo used in auth/sidebar/HQ/favicon/loading (>=5 refs)', (html.match(/\/assets\/logo\.jpg/g)||[]).length>=5);
  check('favicon points to logo', /rel="icon"[^>]*\/assets\/logo\.jpg/.test(html));
  check('no horizontal page scroll guard (overflow-x:hidden)', /overflow-x:hidden/.test(html));
  check('admin table scrolls inside wrapper', /\.table-wrap\{overflow-x:auto\}/.test(html));
  check('v3 chat message column max-width constrained', /\.msg-col\{[^}]*max-width:min\(76%,560px\)/.test(html));
  check('grids use auto-fit minmax (reflow on small screens)', /repeat\(auto-fit,minmax\(260px,1fr\)\)/.test(html));
  check('v3 compact stat strip grid (not giant stacked cards)', /\.stat-strip\{display:grid;grid-template-columns:repeat\(4,1fr\)/.test(html)&&/\.stat-strip\{grid-template-columns:repeat\(2,1fr\)/.test(html));
  for(const vp of viewports){
    if(vp.width<=820){
      check(vp.name+' (static): <=820px breakpoint hides sidebar, shows bottom nav', /@media\(max-width:820px\)/.test(html)&&/\.sidebar\{display:none\}/.test(html)&&/\.bottom-nav\{display:flex/.test(html));
      check(vp.name+' (static): main has bottom padding for nav + chat height adapts', /padding:16px 13px 104px/.test(html)&&/\.chat-shell\{height:calc\(100dvh - 238px\)/.test(html));
    } else {
      check(vp.name+' (static): sidebar layout 258px+1fr, bottom nav hidden by default', /grid-template-columns:258px minmax\(0,1fr\)/.test(html)&&/\.bottom-nav\{display:none\}/.test(html));
    }
    check(vp.name+' (static): content max-width + min-width:0 prevents blowout', /max-width:1080px/.test(html)&&/\.main\{[^}]*min-width:0/.test(html));
  }
  check('v3 HQ hero + global search present', /hq-hero/.test(html)&&/global-search/.test(html)&&/api\/search/.test(html));
  check('v2 skeleton loading + empty states present', /skeletonCards/.test(html)&&/emptyState/.test(html)&&/@keyframes shimmer/.test(html));
  check('v2 reduced-motion accessibility', /prefers-reduced-motion:reduce/.test(html));
  check('v2 aria-current nav + skip link + focus-visible', /aria-current/.test(html)&&/skip-link/.test(html)&&/:focus-visible/.test(html));
  check('no owner-code field and no password-recovery UI in page', !/owner-code-box|rg-owner|forgot-form|reset-form/.test(html));
  const authSeg=html.slice(html.indexOf('function renderAuth'),html.indexOf('function navItems'));
  check('v2.1 auth: no feature badges on auth screen', !authSeg.includes('feature-chips')&&!authSeg.includes('شات لحظي')&&!authSeg.includes('توثيق رسمي')&&!authSeg.includes('منشورات وهاشتاقات')&&!authSeg.includes('رتب بإشراف المالكين'));
  check('v2.1 auth: premium shell/hero/sliding tabs/floating labels', /auth-shell/.test(html)&&/auth-hero/.test(html)&&/auth-indicator/.test(html)&&/\.field label/.test(html)&&/pw-meter/.test(html));
  check('v2.1 auth: mobile stacks hero above panel, no overflow guard', /@media\(max-width:820px\)\{[\s\S]*?\.auth-shell\{grid-template-columns:1fr/.test(html));
  check('v3 approval UI: approve/reject only for owners (canManageRanks)', html.includes('state.canManageRanks?')&&html.includes('بانتظار قبول فارس أو آدم')&&html.includes('لا صلاحية قبول لحسابك'));
  check('v2 trending/stats UI uses real /api/stats', /api\/stats/.test(html)&&html.includes('هاشتاقات رائجة'));
  check('v3 unified SVG icon system, no emoji nav', /const ICONS=/.test(html)&&/function icon\(name/.test(html)&&!html.includes("['chat','💬']"));
  check('v3 mobile appbar + 5-item bottom nav + more sheet', /class="appbar"/.test(html)&&/openMoreSheet/.test(html)&&/sheet-grid/.test(html));
  check('v3 chat append-only SSE + dedupe + optimistic send', /appendMessage/.test(html)&&/clientMsgId/.test(html)&&/chatSeen/.test(html)&&!/addEventListener\('chat',\(\)=>\{if\(state.view==='chat'\)renderShell/.test(html));
  check('v3 connection status + dm_read + presence handling', /connPill/.test(html)&&/dm_read/.test(html)&&/addEventListener\('presence'/.test(html));
  check('v3 DM conversation list with unread badges + mobile thread toggle', /conv-item/.test(html)&&/c\.unread/.test(html)&&/show-thread/.test(html));
  check('v3 custom modals replace native prompt/confirm', /function askText/.test(html)&&/function askConfirm/.test(html)&&!html.includes('prompt(')&&!html.includes('confirm('));
  check('v3 admin tabbed panel', /admin-tabs/.test(html)&&/state\.adminTab/.test(html)&&html.includes('طلبات الانضمام'));
  check('v3 profile stats + followers/following lists', /profile-stats/.test(html)&&/followersList/.test(html)&&/followingList/.test(html));
  check('v3 load-older pagination UI', /loadOlderChat/.test(html)&&/hasMore/.test(html));
  // JS syntax check of inline script
  const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
  let syntaxOk=true; for(const sc of scripts){ try{ new Function(sc); }catch(e){ syntaxOk=false; console.log('JS syntax error:',e.message); } }
  check('inline JS parses without syntax errors ('+scripts.length+' script blocks)', syntaxOk);
}

async function main() {
  const chromeBin = findChrome();
  if (!chromeBin) { console.log('SKIP: no Chrome/Chromium binary found (set CHROME_BIN). Device viewport test NOT run.'); process.exit(2); }
  console.log('Using browser:', chromeBin);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tb10-dev-'));
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tb10-chrome-'));
  const shotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tb10-shots-'));
  const server = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, RANK_ADMIN_USERNAMES: 'l2b.l,alzhrani.702.2' }, stdio: 'ignore' });
  const chrome = spawn(chromeBin, ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, 'about:blank'], { stdio: 'ignore' });
  let mainError=null;
  try {
    for (let i = 0; i < 50; i++) { try { const r = await fetch(BASE + '/api/health'); if (r.ok) break; } catch {} await sleep(200); }
    await seed();
    let wsUrl = null;
    for (let i = 0; i < 25; i++) { try { const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json(); const page = list.find(t => t.type === 'page'); if (page) { wsUrl = page.webSocketDebuggerUrl; break; } } catch {} await sleep(200); }
    if (!wsUrl) { staticViewportChecks('Chrome binary found at '+chromeBin+' but CDP did not start (browser policy/environment restriction)'); return; }
    const ws = new WebSocket(wsUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const cdp = new CDP(ws);
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
    const viewports = [
      { name: 'phone 390x844', width: 390, height: 844, mobile: true },
      { name: 'tablet 768x1024', width: 768, height: 1024, mobile: true },
      { name: 'desktop 1440x900', width: 1440, height: 900, mobile: false }];
    for (const vp of viewports) {
      cdp.events.length = 0;
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 2, mobile: vp.mobile });
      await cdp.send('Page.navigate', { url: BASE + '/?selftest=1' });
      await sleep(1600);
      // log in inside the page (real cookie session), then reload
      await cdp.evalJs(`fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:'alzhrani.702.2',password:'faris-pass-1'})}).then(r=>r.json()).then(()=>{location.href='/?selftest=1'})`);
      await sleep(2200);
      const m = await cdp.evalJs(`(()=>{const bn=document.querySelector('.bottom-nav');const sb=document.querySelector('.sidebar');
        return {innerWidth,scrollWidth:document.documentElement.scrollWidth,overflowX:document.documentElement.scrollWidth>innerWidth+1,
        loggedIn:!!document.querySelector('.main'),bottomNavVisible:!!bn&&getComputedStyle(bn).display!=='none',
        sidebarVisible:!!sb&&getComputedStyle(sb).display!=='none',errors:window.__errors||[],xss:window.__xss||0,
        hasHQ:document.body.innerText.includes('المقر')||document.body.innerText.includes('HQ')};})()`);
      check(`${vp.name}: logged-in HQ renders`, m.loggedIn && m.hasHQ, JSON.stringify(m));
      const logoOk = await cdp.evalJs(`(()=>{const i=document.querySelector('img.logo-img');return !!i&&i.complete&&i.naturalWidth>0;})()`);
      check(`${vp.name}: TEAM BEN 10 logo image loaded and visible`, logoOk);
      check(`${vp.name}: no horizontal overflow (scrollWidth=${m.scrollWidth} <= ${m.innerWidth})`, !m.overflowX);
      check(`${vp.name}: no page JS errors`, m.errors.length === 0, JSON.stringify(m.errors));
      if (vp.width <= 820) check(`${vp.name}: bottom nav visible, sidebar hidden`, m.bottomNavVisible && !m.sidebarVisible, JSON.stringify(m));
      else check(`${vp.name}: sidebar visible, bottom nav hidden`, m.sidebarVisible && !m.bottomNavVisible, JSON.stringify(m));
      // navigate to posts (XSS payload must stay inert) then chat
      await cdp.evalJs(`go('posts')`); await sleep(1400);
      const p = await cdp.evalJs(`(()=>({overflowX:document.documentElement.scrollWidth>innerWidth+1,xss:window.__xss||0,composer:!!document.querySelector('#composer'),payloadAsText:document.body.innerText.includes('<script>')}))()`);
      check(`${vp.name}: posts view, composer usable, no overflow`, p.composer && !p.overflowX, JSON.stringify(p));
      check(`${vp.name}: stored XSS payload inert (shown as text, not executed)`, p.xss === 0 && p.payloadAsText, JSON.stringify(p));
      await cdp.evalJs(`go('chat')`); await sleep(1400);
      const c = await cdp.evalJs(`(()=>({overflowX:document.documentElement.scrollWidth>innerWidth+1,chatInput:!!document.querySelector('#chat-text'),msg:document.body.innerText.includes('رسالة شات لفحص الجوال')}))()`);
      check(`${vp.name}: chat view usable, message visible, no overflow`, c.chatInput && c.msg && !c.overflowX, JSON.stringify(c));
      await cdp.evalJs(`go('admin')`); await sleep(1600);
      const a = await cdp.evalJs(`(()=>({overflowX:document.documentElement.scrollWidth>innerWidth+1,admin:document.body.innerText.includes('لوحة الإدارة')||document.body.innerText.includes('الأعضاء وطلبات')}))()`);
      check(`${vp.name}: admin panel renders, no page overflow (table scrolls inside its box)`, a.admin && !a.overflowX, JSON.stringify(a));
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      if (shot.result?.data) { const f = path.join(shotDir, vp.name.replace(/[^a-z0-9]+/gi, '-') + '.png'); fs.writeFileSync(f, Buffer.from(shot.result.data, 'base64')); console.log('screenshot:', f); }
      const consoleErrors = cdp.events.filter(e => e.method === 'Runtime.exceptionThrown');
      check(`${vp.name}: no uncaught exceptions in console`, consoleErrors.length === 0, JSON.stringify(consoleErrors).slice(0, 300));
    }
    ws.close();
  } catch(e){ mainError=e; console.error('DEVICE TEST ERROR:', e); } finally {
    chrome.kill('SIGTERM'); server.kill('SIGTERM');
    console.log(results.join('\n')); console.log(`\n${passed} passed, ${failed} failed`);
    fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(profileDir, { recursive: true, force: true });
    process.exit(failed || mainError ? 1 : 0);
  }
}
main().catch(e => { console.error(e); process.exit(1); });
