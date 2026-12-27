/* myreports server: Cloudflare Worker + D1.
   Users, sessions, reports, photos and shared settings (defect repository, templates).
   Passwords are stored only as PBKDF2-SHA256 hashes with a random salt.
   AI button and email to clients: the manager enters the keys in the app (Settings → Connections); they are kept in the
   table conf and are never sent back to any device. Fallback: the Cloudflare secrets ANTHROPIC_API_KEY, RESEND_API_KEY
   and the variable MAIL_FROM (e.g. "myreports <reports@your-domain>"). */
import Anthropic from '@anthropic-ai/sdk';
const SEED = [
  ['mivnim301','מנהל','mgr','94e30281f7899988696e6dc4e301ef6f','70ad6fea772701b073948b1dac1b3d3eff25f639894001b969bc75bcfc8e007e'],
  ['mivnim302','טכנאי 302','tech','fed2e87c33c6b0a110ba9523469acaee','58806da75b5a2e9c6d2d5cd9213fd942c01cb8cdb6b51c604335ea6bc1db0f46'],
  ['mivnim303','טכנאי 303','tech','91f9fd63b1a27c27e7842de1b4a417b6','5d68e84d14d0047058007706b75688293acc74bc095b49c769f2d4fab6be2ccd'],
  ['mivnim502','טכנאי 502','tech','be5f9bb32ec1b018f15212c4048840c8','c65d998124671c6701e49b6090e7fda8d1bdcc8dc1e3d3fb22454178adeeb7ea'],
  ['mivnim503','טכנאי 503','tech','16bbb28fc43a3828411ddffd3812e5af','360971c3840b4bc350c5184e082090b3c75164c031d173af8983391873910d46']
];
const ITER = 100000, DAY = 864e5, SESSION_DAYS = 30;
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const unhex = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));
async function pbkdf2(p, saltHex) {
  const k = await crypto.subtle.importKey('raw', enc.encode(p), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(saltHex), iterations: ITER }, k, 256));
}
const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const rnd = n => hex(crypto.getRandomValues(new Uint8Array(n)));
function same(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0 }
const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const ERR = (m, s = 400) => J({ error: m }, s);
// base64 check without a backtracking regex (large files)
const b64ok = (d, min, max) => typeof d === 'string' && d.length >= min && d.length <= max && !/[^A-Za-z0-9+/=]/.test(d);
const AI_DAILY = 300, MAIL_DAILY = 200;
const AI_SCHEMA = { type: 'object', properties: { desc: { type: 'string' }, rec: { type: 'string' }, cost: { type: 'integer' } }, required: ['desc', 'rec', 'cost'], additionalProperties: false };
const AI_SYSTEM = `אתה מהנדס בדק בית ישראלי מנוסה שכותב סעיף אחד בדוח בדק בית.
מקבלים משפט עד שלושה שהבודק רשם בשטח, את המיקום ולפעמים תמונות, ומחזירים שלושה שדות בעברית. כל השלושה חובה: אסור להשאיר את desc או את rec ריקים.
desc – תיאור הליקוי: משפט או שניים, קצר, עובדתי ומקצועי, בשפה של מהנדס. מה נמצא ואיפה. בלי פתיח ובלי ניחושים שלא נראים או נכתבו.
rec – התיקון הנדרש: משפט או שניים, פעולה ברורה לביצוע ("יש לפרק… ולהתקין מחדש…").
cost – הערכת עלות התיקון בשקלים, מספר שלם, לפי מחירי שוק סבירים בישראל לעבודה כולל חומרים. הסכום הוא לכל הליקוי, לא ליחידה. 0 רק אם באמת אי אפשר להעריך.
השתמש במיקום ובמה שרואים בתמונות. אם יש סתירה בין הטקסט לתמונה, הטקסט של הבודק קובע.
אם הבודק כתב טקסט – שמור על העובדות שלו ושפר רק את הניסוח. אל תמציא מספרי תקנים.`;
const UOK = /^mivnim[0-9]{3}$/, IDOK = /^[A-Za-z0-9_-]{1,60}$/, SHARED = ['repo', 'repo5', 'tpls', 'fields', 'chips', 'locs'];
const strong = p => typeof p === 'string' && p.length >= 8 && p.length <= 64 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /[0-9]/.test(p);

let ready = false;
async function init(db) {
  if (ready) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS ai(u TEXT,day INTEGER,n INTEGER,PRIMARY KEY(u,day))'),
    db.prepare('CREATE TABLE IF NOT EXISTS users(u TEXT PRIMARY KEY,name TEXT,role TEXT,salt TEXT,hash TEXT,hist INTEGER DEFAULT 0,active INTEGER DEFAULT 1,fails INTEGER DEFAULT 0,lock INTEGER DEFAULT 0,created INTEGER)'),
    db.prepare('CREATE TABLE IF NOT EXISTS sessions(tok TEXT PRIMARY KEY,u TEXT,exp INTEGER)'),
    db.prepare('CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY,owner TEXT,data TEXT,upd INTEGER,srv INTEGER,created INTEGER,deleted INTEGER DEFAULT 0)'),
    db.prepare('CREATE INDEX IF NOT EXISTS rep_srv ON reports(srv)'),
    db.prepare('CREATE TABLE IF NOT EXISTS shared(k TEXT PRIMARY KEY,data TEXT,srv INTEGER)'),
    db.prepare('CREATE TABLE IF NOT EXISTS photos(id TEXT PRIMARY KEY,data TEXT)'),
    db.prepare('CREATE TABLE IF NOT EXISTS conf(k TEXT PRIMARY KEY,v TEXT,upd INTEGER)')
  ]);
  // seed users that are missing (new ones are added to an existing database too; existing users are never changed)
  await db.batch(SEED.map(([u, name, role, salt, hash]) => db.prepare('INSERT OR IGNORE INTO users(u,name,role,salt,hash,hist,active,created) VALUES(?,?,?,?,?,0,1,?)').bind(u, name, role, salt, hash, Date.now())));
  // one time (owner's request, Dec 2026): put mivnim301/302/303 back on the agreed passwords and roles, and clear lockouts
  if (!(await db.prepare("SELECT v FROM conf WHERE k='_pwreset1'").first('v'))) {
    const R = SEED.filter(s => /^mivnim30[123]$/.test(s[0]));
    await db.batch([
      ...R.map(([u, , role, salt, hash]) => db.prepare('UPDATE users SET role=?,salt=?,hash=?,active=1,fails=0,lock=0 WHERE u=?').bind(role, salt, hash, u)),
      ...R.map(([u]) => db.prepare('DELETE FROM sessions WHERE u=?').bind(u)),
      db.prepare("INSERT OR REPLACE INTO conf(k,v,upd) VALUES('_pwreset1','1',?)").bind(Date.now())]);
  }
  ready = true;
}
// keys: what the manager saved in the app comes first, then the Cloudflare settings
const CONF = ['ai_key', 'resend_key', 'mail_from', 'mail_reply'];
async function keys(db, env) {
  const c = {}; for (const r of (await db.prepare('SELECT k,v FROM conf').all()).results) if (r.v) c[r.k] = r.v;
  return { ai: c.ai_key || env.ANTHROPIC_API_KEY || '', aiApp: !!c.ai_key,
    rk: c.resend_key || env.RESEND_API_KEY || '', rkApp: !!c.resend_key,
    from: c.mail_from || env.MAIL_FROM || '', reply: c.mail_reply || env.MAIL_REPLY_TO || '' };
}
const feat = k => ({ ai: !!k.ai, mail: !!(k.rk && k.from) });
const EMAIL = '[^\\s@<>,;"]{1,64}@[^\\s@<>,;"]{1,190}\\.[A-Za-z]{2,24}';
const MAILOK = new RegExp('^' + EMAIL + '$'), FROMOK = new RegExp('^(?:[^<>\\r\\n"@]{1,80} ?<' + EMAIL + '>|' + EMAIL + ')$');
const aiClient = (env, key) => new Anthropic({ apiKey: key, ...(env.ANTHROPIC_BASE_URL ? { baseURL: env.ANTHROPIC_BASE_URL } : {}) });
const pub = u => ({ u: u.u, name: u.name, role: u.role, hist: u.hist, active: !!u.active });
async function auth(req, db) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get('authorization') || ''); if (!m) return null;
  const s = await db.prepare('SELECT s.u,s.exp,u.name,u.role,u.hist,u.active FROM sessions s JOIN users u ON u.u=s.u WHERE s.tok=?').bind(await sha(m[1])).first();
  if (!s || s.exp < Date.now() || !s.active) return null;
  return s;
}
async function body(req, max = 4e6) {
  const t = await req.text(); if (t.length > max) throw new Error('too large');
  return t ? JSON.parse(t) : {};
}

// מיזוג ליקוי-ליקוי לבניין, לקומות ולחללים: לכל ליקוי מזהה (id) וזמן עדכון (u). הגרסה החדשה של כל ליקוי נשארת,
// ליקוי שנוסף במכשיר אחר לא נמחק, וליקוי שנמחק נרשם ב-dI כדי שלא יחזור.
// ck: שמות הפרטים (כתובת, מצב, הערות…) ששונו במכשיר השולח. מה שלא שונה בו נשאר כמו בשרת
function mergeRec(o, n, ck) {
  const del = new Set([...(Array.isArray(o.dI) ? o.dI : []), ...(Array.isArray(n.dI) ? n.dI : [])].filter(x => typeof x === 'string'));
  const m = new Map(), ord = [], noid = new Set();
  const add = (x, pri) => {
    if (!x || typeof x !== 'object') return;
    if (!x.id) { const j = JSON.stringify(x); if (!noid.has(j)) { noid.add(j); ord.push(x) } return }
    const p = m.get(x.id);
    if (!p) { m.set(x.id, x); ord.push(x.id) } else if ((+x.u || 0) > (+p.u || 0) || (pri && (+x.u || 0) === (+p.u || 0))) m.set(x.id, x);
  };
  (Array.isArray(n.items) ? n.items : []).forEach(x => add(x, true));
  (Array.isArray(o.items) ? o.items : []).forEach(x => add(x, false));
  const items = ord.map(k => typeof k === 'string' ? m.get(k) : k).filter(x => x && !(x.id && del.has(x.id)));
  let b = n;
  if (Array.isArray(ck)) { b = { ...o }; for (const k of ck) if (typeof k === 'string' && !['items', 'dI', 'id', 'owner', 'upd'].includes(k)) { if (Object.hasOwn(n, k)) b[k] = n[k]; else delete b[k] } }
  return { ...b, items, dI: [...del].slice(-5000) };
}

// דוח ישן שבו לליקויים אין מזהה: אותו מזהה לפי המקום ברשימה, כמו שהמכשיר נותן
function idByPlace(d) {
  const L = Array.isArray(d.items) ? d.items : [], has = new Set(L.map(x => x && x.id));
  return { ...d, items: L.map((x, i) => (!x || x.id || has.has('q' + i) ? x : { ...x, id: 'q' + i })) };
}

async function api(req, env, path) {
  const db = env.DB; if (!db) return ERR('no database', 503);
  await init(db);
  const M = req.method;
  if (path === 'ping') return J({ ok: 1, t: Date.now() });

  if (path === 'login' && M === 'POST') {
    const { u, p } = await body(req, 2000);
    if (!UOK.test(u || '') || typeof p !== 'string') return ERR('wrong', 401);
    const r = await db.prepare('SELECT * FROM users WHERE u=?').bind(u).first();
    if (!r || !r.active) return ERR('wrong', 401);
    if (r.lock > Date.now()) return ERR('locked', 429);
    if (!same(await pbkdf2(p, r.salt), r.hash)) {
      const f = r.fails + 1;
      await db.prepare('UPDATE users SET fails=?,lock=? WHERE u=?').bind(f >= 8 ? 0 : f, f >= 8 ? Date.now() + 15 * 60e3 : 0, u).run();
      return ERR('wrong', 401);
    }
    const tok = rnd(32);
    await db.batch([db.prepare('UPDATE users SET fails=0,lock=0 WHERE u=?').bind(u),
      db.prepare('DELETE FROM sessions WHERE exp<?').bind(Date.now()),
      db.prepare('INSERT INTO sessions(tok,u,exp) VALUES(?,?,?)').bind(await sha(tok), u, Date.now() + SESSION_DAYS * DAY)]);
    return J({ tok, user: pub(r) });
  }

  const me = await auth(req, db);
  if (!me) return ERR('login', 401);
  const mgr = me.role === 'mgr';

  if (path === 'logout' && M === 'POST') { const m = /^Bearer (.+)$/.exec(req.headers.get('authorization')); await db.prepare('DELETE FROM sessions WHERE tok=?').bind(await sha(m[1])).run(); return J({ ok: 1 }) }
  if (path === 'me') return J({ user: pub(me) });
  // any user changes their own password (the old one is required). Other devices of this user are signed out.
  if (path === 'me/password' && M === 'POST') {
    const b = await body(req, 4000), t = await db.prepare('SELECT * FROM users WHERE u=?').bind(me.u).first();
    if (!t || !same(await pbkdf2(String(b.old || ''), t.salt), t.hash)) return ERR('הסיסמה הקיימת שגויה', 403);
    if (!strong(b.p)) return ERR('weak');
    if (b.p === b.old) return ERR('הסיסמה החדשה זהה לקיימת');
    const salt = rnd(16), cur = await sha(/^Bearer (.+)$/.exec(req.headers.get('authorization'))[1]);
    await db.batch([db.prepare('UPDATE users SET salt=?,hash=?,fails=0,lock=0 WHERE u=?').bind(salt, await pbkdf2(b.p, salt), me.u), db.prepare('DELETE FROM sessions WHERE u=? AND tok<>?').bind(me.u, cur)]);
    return J({ ok: 1 });
  }

  if (path === 'sync' && M === 'POST') {
    const b = await body(req, 8e6), now = Date.now(), since = Number(b.since) || 0, ops = [];
    // reports from the device
    // רכוש משותף: בניין (bld) מחולק לקומות ולחללים (bid), כל אחד רשומה נפרדת. טכנאי 5xx רואה ועורך את מה שהפרק שלו פתוח לו במאגר
    const G5 = !mgr && /^mivnim5\d\d$/.test(me.u);
    let R5 = null;
    const pVis = async d => { if (R5 === null) { const x = await db.prepare("SELECT data FROM shared WHERE k='repo5'").first('data'); R5 = x ? JSON.parse(x) : [] }
      const c = (Array.isArray(R5) ? R5 : []).find(z => z && z.name === d.ch); return !c || !Array.isArray(c.vis) || !c.vis.length || c.vis.includes(me.u) };
    for (const r of Array.isArray(b.reports) ? b.reports : []) {
      if (!r || !IDOK.test(r.id || '')) continue;
      const mr = !!(r.bid || r.bld);
      const ex = await db.prepare(mr ? 'SELECT owner,upd,deleted,data FROM reports WHERE id=?' : 'SELECT owner,upd,deleted FROM reports WHERE id=?').bind(r.id).first();
      if (ex && ex.deleted) continue;
      let exd = mr && ex && ex.data ? JSON.parse(ex.data) : null;
      // דוח רגיל: ממזגים רק אם מישהו אחר שמר אותו מאז שהמכשיר הזה קיבל אותו (bs). bs=-1: שחזור מגיבוי, מחליף הכול
      if (!mr && ex && b.mv && Number(r.bs) !== -1 && Number(r.bs) !== Number(ex.upd)) { const t = await db.prepare('SELECT data FROM reports WHERE id=?').bind(r.id).first('data'); if (t) exd = idByPlace(JSON.parse(t)) }
      if (!mgr) {
        if (r.bld || (exd && exd.bld)) continue;                // only the manager writes the building itself
        if (ex && ex.owner !== me.u && !(G5 && exd && exd.bid && await pVis(exd))) continue; // a technician touches only his own reports, or a floor/space open to him
        if (!ex && r.bid && !(G5 && await pVis(r))) continue;
      }
      let upd = Number(r.upd) || now;
      const owner = ex ? ex.owner : (mgr && UOK.test(r.owner || '') ? r.owner : me.u);
      let d = { ...r, owner }; for (const k of ['dirty', 'bs', 'ck', 'fh', 'frc']) delete d[k];
      if (exd) { d = mergeRec(exd, d, r.ck); d.owner = owner; upd = Math.max(now, (Number(ex.upd) || 0) + 1); d.upd = upd } // merge defect by defect: nothing is lost when two people work at once
      else if (ex && b.mv) { upd = Math.max(upd, (Number(ex.upd) || 0) + 1); d.upd = upd }
      else if (ex && ex.upd > upd) continue;                    // newer version already on the server
      const s = JSON.stringify(d); if (s.length > 1.9e6) continue;
      ops.push(ex ? db.prepare('UPDATE reports SET data=?,upd=?,srv=? WHERE id=?').bind(s, upd, now, r.id)
        : db.prepare('INSERT INTO reports(id,owner,data,upd,srv,created) VALUES(?,?,?,?,?,?)').bind(r.id, owner, s, upd, now, now));
    }
    for (const id of Array.isArray(b.del) ? b.del : []) {
      if (!IDOK.test(id || '')) continue;
      ops.push(mgr ? db.prepare('UPDATE reports SET deleted=1,data=NULL,srv=? WHERE id=?').bind(now, id)
        : db.prepare('UPDATE reports SET deleted=1,data=NULL,srv=? WHERE id=? AND owner=?').bind(now, id, me.u));
    }
    // shared data: a device may only replace the version it last received (sv), so an old device cannot overwrite newer work
    const rej = [], sv = {}, bsv = b.sv && typeof b.sv === 'object' ? b.sv : {};
    if (mgr && b.shared && typeof b.shared === 'object') for (const k of SHARED) if (b.shared[k] !== undefined) {
      const cur = await db.prepare('SELECT srv FROM shared WHERE k=?').bind(k).first('srv');
      if (cur && Number(bsv[k]) !== cur) { rej.push(k); continue }
      const s = JSON.stringify(b.shared[k]); if (s.length < 1.9e6) { ops.push(db.prepare('INSERT INTO shared(k,data,srv) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET data=excluded.data,srv=excluded.srv').bind(k, s, now)); sv[k] = now }
    }
    for (let i = 0; i < ops.length; i += 50) await db.batch(ops.slice(i, i + 50));
    // changes for the device
    const from = mgr || !me.hist ? 0 : now - me.hist * DAY;
    const q = mgr ? db.prepare('SELECT id,data,deleted FROM reports WHERE srv>?').bind(since)
      : G5 ? db.prepare("SELECT id,data,deleted,created,owner FROM reports WHERE srv>? AND (owner=? OR deleted=1 OR json_extract(data,'$.grp')='5')").bind(since, me.u)
      : db.prepare('SELECT id,data,deleted,created FROM reports WHERE srv>? AND owner=?').bind(since, me.u);
    const rows = (await q.all()).results;
    const reports = [], del = [];
    for (const r of rows) {
      if (r.deleted) { del.push(r.id); continue }
      if (r.created && r.created < from) continue;
      const d = JSON.parse(r.data);
      if (G5 && r.owner !== me.u && !(d.bld || (d.bid && await pVis(d)))) continue;
      reports.push(d);
    }
    // a technician with a history limit: reports that are now too old leave the device
    if (!mgr && me.hist) { const old = (await db.prepare('SELECT id FROM reports WHERE owner=? AND created<? AND deleted=0').bind(me.u, from).all()).results; old.forEach(r => del.push(r.id)) }
    const shared = {};
    for (const r of (await db.prepare('SELECT k,data,srv FROM shared WHERE srv>?').bind(since).all()).results) { shared[r.k] = JSON.parse(r.data); sv[r.k] = r.srv }
    for (const k of rej) if (!shared[k]) { const r = await db.prepare('SELECT data,srv FROM shared WHERE k=?').bind(k).first(); if (r) { shared[k] = JSON.parse(r.data); sv[k] = r.srv } }
    // photos the server does not have yet
    const want = (Array.isArray(b.ph) ? b.ph : []).filter(id => IDOK.test(id || '')).slice(0, 2000), need = [];
    for (let i = 0; i < want.length; i += 90) {
      const part = want.slice(i, i + 90);
      const have = new Set((await db.prepare(`SELECT id FROM photos WHERE id IN (${part.map(() => '?').join(',')})`).bind(...part).all()).results.map(r => r.id));
      part.forEach(id => { if (!have.has(id)) need.push(id) });
    }
    return J({ now, reports, del, shared, sv, rej, need, user: pub(me), feat: feat(await keys(db, env)) });
  }

  let m;
  if ((m = /^ph\/([A-Za-z0-9_-]{1,60})$/.exec(path))) {
    if (M === 'PUT') {
      const t = await req.text();
      const pm = /^data:image\/(png|jpe?g|webp|gif);base64,/.exec(t);
      if (t.length > 1.9e6 || !pm || !b64ok(t.slice(pm[0].length), 4, 1.9e6)) return ERR('bad photo');
      await db.prepare('INSERT OR IGNORE INTO photos(id,data) VALUES(?,?)').bind(m[1], t).run(); return J({ ok: 1 });
    }
    const r = await db.prepare('SELECT data FROM photos WHERE id=?').bind(m[1]).first();
    return r ? new Response(r.data, { headers: { 'content-type': 'text/plain', 'cache-control': 'private, max-age=31536000, immutable' } }) : ERR('not found', 404);
  }

  // AI: fills "ליקוי", "תיקונים נדרשים" and a cost estimate for one defect (any signed-in user)
  if (path === 'ai' && M === 'POST') {
    const K = await keys(db, env); if (!K.ai) return ERR('ai_off', 503);
    const day = Math.floor(Date.now() / DAY);
    const used = await db.prepare('SELECT n FROM ai WHERE u=? AND day=?').bind(me.u, day).first('n') || 0;
    if (used >= AI_DAILY) return ERR('הגעתם למכסת ה-AI היומית. נסו שוב מחר.', 429);
    let b; try { b = await body(req, 6e6) } catch (e) { return ERR('too large', 413) }
    const t = v => String(v || '').slice(0, 3000).trim();
    const imgs = (Array.isArray(b.imgs) ? b.imgs : []).slice(0, 4)
      .map(u => { const m = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(String(u)); const d = m && String(u).slice(m[0].length); return m && b64ok(d, 100, 2.8e6) ? { type: 'image', source: { type: 'base64', media_type: m[1], data: d } } : null }).filter(Boolean);
    const info = [['סעיף', b.title], ['פרק', b.cat], ['מיקום', b.loc], ['מה שהבודק כתב בליקוי', b.desc], ['מה שהבודק כתב בתיקון', b.rec], ['הערת הבודק', b.note]]
      .filter(([, v]) => t(v)).map(([k, v]) => `${k}: ${t(v)}`).join('\n');
    if (!info && !imgs.length) return ERR('כתבו כמה מילים על הליקוי או צרפו תמונה, ואז לחצו שוב.');
    await db.prepare('INSERT INTO ai(u,day,n) VALUES(?,?,1) ON CONFLICT(u,day) DO UPDATE SET n=n+1').bind(me.u, day).run();
    const client = aiClient(env, K.ai);
    let r;
    try {
      r = await client.beta.messages.create({
        model: 'claude-opus-5-5',
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low', format: { type: 'json_schema', schema: AI_SCHEMA } },
        system: AI_SYSTEM,
        messages: [{ role: 'user', content: [...imgs, { type: 'text', text: info || 'אין טקסט. תאר את הליקוי לפי התמונות.' }] }],
      });
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) return ERR('ה-AI עמוס כרגע. נסו שוב בעוד דקה.', 429);
      if (e instanceof Anthropic.AuthenticationError) return ERR('מפתח ה-AI לא תקין. המנהל צריך להחליף אותו בהגדרות ← חיבורים.', 502);
      if (e instanceof Anthropic.PermissionDeniedError) return ERR('אין הרשאה בחשבון ה-AI (אולי נגמרה היתרה). המנהל צריך לבדוק את החשבון.', 502);
      if (e instanceof Anthropic.APIError) return ERR('שירות ה-AI החזיר שגיאה. נסו שוב.', 502);
      return ERR('אין חיבור לשירות ה-AI. נסו שוב.', 502);
    }
    if (r.stop_reason === 'refusal') return ERR('ה-AI לא הסכים לענות על הבקשה הזו.', 422);
    const txt = r.content.filter(c => c.type === 'text').map(c => c.text).join('');
    let o; try { o = JSON.parse(txt) } catch (e) { return ERR('תשובת ה-AI לא הובנה. נסו שוב.', 502) }
    return J({ desc: String(o.desc || '').slice(0, 2000), rec: String(o.rec || '').slice(0, 2000), cost: Math.max(0, Math.round(Number(o.cost) || 0)) });
  }

  // photo check for the scan button: which photos are sideways or upside down (clockwise degrees to straighten)
  if (path === 'ai/rot' && M === 'POST') {
    const K = await keys(db, env); if (!K.ai) return ERR('ai_off', 503);
    const day = Math.floor(Date.now() / DAY);
    const used = await db.prepare('SELECT n FROM ai WHERE u=? AND day=?').bind(me.u, day).first('n') || 0;
    if (used >= AI_DAILY) return ERR('הגעתם למכסת ה-AI היומית. נסו שוב מחר.', 429);
    let b; try { b = await body(req, 6e6) } catch (e) { return ERR('too large', 413) }
    const imgs = (Array.isArray(b.imgs) ? b.imgs : []).slice(0, 8)
      .map(u => { const m = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(String(u)); const d = m && String(u).slice(m[0].length); return m && b64ok(d, 100, 1.5e6) ? { type: 'image', source: { type: 'base64', media_type: m[1], data: d } } : null });
    const ok = imgs.filter(Boolean);
    if (!ok.length) return J({ rot: imgs.map(() => 0) });
    await db.prepare('INSERT INTO ai(u,day,n) VALUES(?,?,1) ON CONFLICT(u,day) DO UPDATE SET n=n+1').bind(me.u, day).run();
    const content = [];
    ok.forEach((im, i) => { content.push({ type: 'text', text: 'תמונה ' + (i + 1) + ':' }, im) });
    content.push({ type: 'text', text: 'For each photo, in order, how many degrees clockwise must it be rotated so that it is upright (floor at the bottom, text readable)? Answer 0 if it is already upright or if you cannot tell.' });
    let r;
    try {
      r = await aiClient(env, K.ai).messages.create({ model: 'claude-opus-5-5', max_tokens: 2000,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: { type: 'object', properties: { rot: { type: 'array', items: { type: 'integer', enum: [0, 90, 180, 270] } } }, required: ['rot'], additionalProperties: false } } },
        messages: [{ role: 'user', content }] });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) return ERR('מפתח ה-AI לא תקין. המנהל צריך להחליף אותו בהגדרות ← חיבורים.', 502);
      return ERR('בדיקת התמונות לא הצליחה כרגע.', 502);
    }
    let o; try { o = JSON.parse(r.content.filter(c => c.type === 'text').map(c => c.text).join('')) } catch (e) { o = {} }
    const got = Array.isArray(o.rot) ? o.rot : []; let k = 0;
    return J({ rot: imgs.map(im => im ? ([90, 180, 270].includes(got[k++]) ? got[k - 1] : 0) : 0) });
  }

  // email a report PDF to the client (any signed-in user)
  if (path === 'mail' && M === 'POST') {
    const K = await keys(db, env); if (!K.rk || !K.from) return ERR('mail_off', 503);
    const day = Math.floor(Date.now() / DAY), uk = 'mail:' + me.u;
    const used = await db.prepare('SELECT n FROM ai WHERE u=? AND day=?').bind(uk, day).first('n') || 0;
    if (used >= MAIL_DAILY) return ERR('הגעתם למכסת המיילים היומית.', 429);
    let b; try { b = await body(req, 3.5e7) } catch (e) { return ERR('הקובץ גדול מדי לשליחה במייל', 413) }
    const to = String(b.to || '').trim();
    if (!MAILOK.test(to)) return ERR('כתובת המייל של הלקוח לא תקינה');
    const pdf = String(b.pdf || ''), name = String(b.name || 'report.pdf').replace(/[\\/:*?"<>|\r\n]/g, '').slice(0, 120) || 'report.pdf';
    if (!b64ok(pdf, 100, 3.4e7)) return ERR('קובץ ה-PDF חסר');
    const clean = v => String(v || '').replace(/[\r\n]+/g, ' ').slice(0, 200);
    await db.prepare('INSERT INTO ai(u,day,n) VALUES(?,?,1) ON CONFLICT(u,day) DO UPDATE SET n=n+1').bind(uk, day).run();
    let r;
    try {
      r = await fetch(env.RESEND_URL || 'https://api.resend.com/emails', { method: 'POST', headers: { authorization: 'Bearer ' + K.rk, 'content-type': 'application/json' },
        body: JSON.stringify({ from: K.from, to: [to], ...(K.reply ? { reply_to: K.reply } : {}), subject: clean(b.subject) || 'דוח בדק בית',
          text: String(b.text || '').slice(0, 5000), attachments: [{ filename: name.endsWith('.pdf') ? name : name + '.pdf', content: pdf }] }) });
    } catch (e) { return ERR('אין חיבור לשירות המייל. נסו שוב.', 502) }
    if (r.status === 401 || r.status === 403) return ERR('מפתח המייל לא תקין, או שהדומיין של השולח עוד לא אומת ב-Resend. המנהל צריך לבדוק בהגדרות ← חיבורים.', 502);
    if (!r.ok) return ERR('שירות המייל דחה את השליחה (' + r.status + ').', 502);
    return J({ ok: 1 });
  }

  // keys for AI and email: manager only. The keys themselves are never sent back, only whether they are set.
  if (path === 'conf') {
    if (!mgr) return ERR('forbidden', 403);
    const show = async () => { const K = await keys(db, env);
      return J({ ...feat(K), ai_set: !!K.ai, ai_app: K.aiApp, ai_tail: K.aiApp ? K.ai.slice(-4) : '', rk_set: !!K.rk, rk_app: K.rkApp, rk_tail: K.rkApp ? K.rk.slice(-4) : '', mail_from: K.from, mail_reply: K.reply }) };
    if (M === 'GET') return show();
    if (M === 'PUT') {
      const b = await body(req, 4000), now = Date.now(), ops = [];
      for (const k of CONF) {
        if (b[k] === undefined || b[k] === null) continue;
        const v = String(b[k]).trim();
        if (v) {
          if (k === 'ai_key' && !/^sk-ant-[A-Za-z0-9_-]{20,250}$/.test(v)) return ERR('מפתח ה-AI לא נראה תקין. הוא מתחיל ב-sk-ant-');
          if (k === 'resend_key' && !/^re_[A-Za-z0-9_-]{8,250}$/.test(v)) return ERR('מפתח Resend לא נראה תקין. הוא מתחיל ב-re_');
          if (k === 'mail_from' && !FROMOK.test(v)) return ERR('כתובת השולח לא תקינה. למשל: שם החברה <reports@הדומיין-שלכם>');
          if (k === 'mail_reply' && !MAILOK.test(v)) return ERR('כתובת התשובות לא תקינה');
          if (k === 'ai_key') {
            // check that the key works before saving it (no cost: reads one model's details)
            try { await aiClient(env, v).models.retrieve('claude-opus-5-5') }
            catch (e) {
              if (e instanceof Anthropic.AuthenticationError) return ERR('המפתח לא עובד. בדקו שהעתקתם אותו במלואו, או צרו מפתח חדש.');
              if (e instanceof Anthropic.PermissionDeniedError) return ERR('המפתח תקין אבל אין לו הרשאה. בדקו את החשבון ב-platform.claude.com.');
              if (!(e instanceof Anthropic.APIError)) return ERR('לא הצלחנו לבדוק את המפתח כרגע. נסו שוב בעוד דקה.', 502);
            }
          }
          ops.push(db.prepare('INSERT INTO conf(k,v,upd) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v,upd=excluded.upd').bind(k, v, now));
        } else ops.push(db.prepare('DELETE FROM conf WHERE k=?').bind(k));
      }
      if (ops.length) await db.batch(ops);
      return show();
    }
  }

  // users: manager only
  if (path === 'users') {
    if (!mgr) return ERR('forbidden', 403);
    if (M === 'GET') return J({ users: (await db.prepare('SELECT * FROM users ORDER BY u').all()).results.map(pub) });
    if (M === 'POST') {
      const { u, name, p } = await body(req, 4000);
      if (!UOK.test(u || '')) return ERR('שם המשתמש צריך להיות mivnim ואחריו 3 ספרות');
      if (!strong(p)) return ERR('weak');
      const ex = await db.prepare('SELECT u,active FROM users WHERE u=?').bind(u).first();
      if (ex && ex.active) return ERR('המשתמש כבר קיים');
      const salt = rnd(16), hash = await pbkdf2(p, salt), nm = String(name || u).slice(0, 60);
      if (ex) await db.prepare('UPDATE users SET name=?,role=?,salt=?,hash=?,active=1,fails=0,lock=0 WHERE u=?').bind(nm, 'tech', salt, hash, u).run();
      else await db.prepare('INSERT INTO users(u,name,role,salt,hash,hist,active,created) VALUES(?,?,?,?,?,0,1,?)').bind(u, nm, 'tech', salt, hash, Date.now()).run();
      return J({ ok: 1 });
    }
  }
  if ((m = /^users\/(mivnim[0-9]{3})(\/password)?$/.exec(path))) {
    if (!mgr) return ERR('forbidden', 403);
    const t = await db.prepare('SELECT * FROM users WHERE u=?').bind(m[1]).first();
    if (!t) return ERR('not found', 404);
    if (t.role === 'mgr') return ERR('אי אפשר לשנות את משתמש המנהל מכאן', 403);
    const b = await body(req, 4000);
    if (m[2]) {
      if (!same(await pbkdf2(String(b.old || ''), t.salt), t.hash)) return ERR('הסיסמה הקיימת שגויה', 403);
      if (!strong(b.p)) return ERR('weak');
      const salt = rnd(16);
      await db.batch([db.prepare('UPDATE users SET salt=?,hash=?,fails=0,lock=0 WHERE u=?').bind(salt, await pbkdf2(b.p, salt), t.u), db.prepare('DELETE FROM sessions WHERE u=?').bind(t.u)]);
      return J({ ok: 1 });
    }
    if (M === 'PATCH') {
      const name = b.name !== undefined ? String(b.name).trim().slice(0, 60) || t.name : t.name;
      const hist = b.hist !== undefined ? Math.max(0, Math.min(3650, Math.round(Number(b.hist) || 0))) : t.hist;
      const active = b.active !== undefined ? (b.active ? 1 : 0) : t.active;
      await db.prepare('UPDATE users SET name=?,hist=?,active=? WHERE u=?').bind(name, hist, active, t.u).run();
      if (!active) await db.prepare('DELETE FROM sessions WHERE u=?').bind(t.u).run();
      return J({ ok: 1 });
    }
  }
  return ERR('not found', 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url.pathname.slice(5)) }
      catch (e) { console.error('api', url.pathname, e && e.stack || e); return ERR(e && e.message === 'too large' ? 'too large' : 'server error', e && e.message === 'too large' ? 413 : 500) }
    }
    return env.ASSETS.fetch(req);
  }
};
