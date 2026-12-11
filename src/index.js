import { Hono } from 'hono';

const app = new Hono();
const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ub64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0));
const hkey = (s) => crypto.subtle.importKey('raw', enc.encode(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
async function signJwt(p, secret) {
  const h = b64(enc.encode('{"alg":"HS256","typ":"JWT"}')), b = b64(enc.encode(JSON.stringify({ ...p, exp: Math.floor(Date.now() / 1000) + 43200 })));
  return `${h}.${b}.${b64(await crypto.subtle.sign('HMAC', await hkey(secret), enc.encode(h + '.' + b)))}`;
}
async function verifyJwt(t, secret) {
  const [h, b, s] = t.split('.');
  if (!s || !(await crypto.subtle.verify('HMAC', await hkey(secret), ub64(s), enc.encode(h + '.' + b)))) throw 0;
  const p = JSON.parse(new TextDecoder().decode(ub64(b)));
  if (p.exp < Date.now() / 1000) throw 0;
  return p;
}
async function hash(pw, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(salt) + '.' + b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, k, 256));
}
const check = async (pw, st) => (await hash(pw, ub64(st.split('.')[0]))) === st;

const all = (c, s, ...p) => c.env.DB.prepare(s).bind(...p).all().then((r) => r.results);
const one = (c, s, ...p) => c.env.DB.prepare(s).bind(...p).first();
const run = (c, s, ...p) => c.env.DB.prepare(s).bind(...p).run();
const audit = (c, action, detail) => run(c, 'INSERT INTO audit_logs(user_id,action,detail,ip) VALUES (?,?,?,?)', c.get('u')?.id ?? null, action, JSON.stringify(detail), c.req.header('cf-connecting-ip') || '');
async function notify(c, type, msg, emp, dedupe) {
  const r = await c.env.DB.prepare('INSERT OR IGNORE INTO notifications(type,message,employee_id,dedupe) VALUES (?,?,?,?)').bind(type, msg, emp ?? null, dedupe ?? null).run();
  if (r.meta.changes) c.executionCtx.waitUntil(push(c.env, `[Assiduidade] ${msg}`)); // e-mail (Resend) e Telegram, se configurados
}
async function push(env, msg) {
  const st = Object.fromEntries((await env.DB.prepare('SELECT * FROM company_settings').all()).results.map((r) => [r.key, r.value])), jobs = [];
  if (env.TELEGRAM_BOT_TOKEN && st.telegram_chat_id) jobs.push(fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: st.telegram_chat_id, text: msg }) }));
  if (env.RESEND_API_KEY && st.notify_emails) jobs.push(fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to: st.notify_emails.split(',').map((x) => x.trim()).filter(Boolean), subject: 'Alerta de assiduidade', text: msg }) }));
  await Promise.allSettled(jobs);
}
const tzOf = async (c) => (await one(c, "SELECT value FROM company_settings WHERE key='timezone'"))?.value || 'Africa/Maputo';

function localParts(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(date).map((x) => [x.type, x.value]));
  const h = p.hour === '24' ? 0 : +p.hour, day = `${p.year}-${p.month}-${p.day}`;
  return { date: day, minutes: h * 60 + +p.minute, dow: new Date(`${day}T12:00:00Z`).getUTCDay(), utcLike: Date.UTC(+p.year, +p.month - 1, +p.day, h, +p.minute) };
}
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
function fromLocal(date, hhmm, tz) { // hora local do fuso configurado -> ISO UTC
  const g = Date.parse(`${date}T${hhmm}:00Z`);
  return new Date(g - (localParts(new Date(g), tz).utcLike - g)).toISOString();
}
const lateOf = (s, min) => { let d = min - toMin(s.start_time); if (d < -720) d += 1440; return d > s.tolerance_minutes ? d : 0; };
const outOf = (s, i, o) => {
  const el = Math.round((new Date(o) - new Date(i)) / 60000), ex = (toMin(s.end_time) - toMin(s.start_time) + 1440) % 1440; // turnos noturnos
  return { worked: Math.max(0, el - s.lunch_minutes), early: Math.max(0, ex - el), over: Math.max(0, el - ex) };
};
const dayList = (a, b) => { const r = []; for (let d = new Date(a + 'T12:00:00Z'); d.toISOString().slice(0, 10) <= b; d.setUTCDate(d.getUTCDate() + 1)) r.push([d.toISOString().slice(0, 10), d.getUTCDay()]); return r; };
const ROLES = ['admin', 'operator', 'supervisor'];
const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
async function loadSched(db) {
  const S = Object.fromEntries((await db.prepare('SELECT * FROM work_schedules').all()).results.map((x) => [x.id, x]));
  const R = Object.fromEntries((await db.prepare('SELECT * FROM rotations').all()).results.map((x) => [x.id, x]));
  return { S, R };
}
// Horário aplicável a um funcionário numa data (escala rotativa ou horário fixo); null = folga/dia de descanso
function scheduleOn(e, date, { S, R }) {
  const r = e.rotation_id && R[e.rotation_id];
  if (r) { const p = r.pattern.split(','), i = (((daysBetween(r.cycle_start, date) + (e.rotation_offset || 0)) % p.length) + p.length) % p.length, x = p[i].trim(); return x === 'F' ? null : S[+x] || null; }
  const s = S[e.schedule_id]; return s && s.work_days.split(',').map(Number).includes(new Date(date + 'T12:00:00Z').getUTCDay()) ? s : null;
}

const auth = (...roles) => async (c, next) => {
  try { c.set('u', await verifyJwt((c.req.header('authorization') || '').slice(7), c.env.JWT_SECRET)); } catch { return c.json({ error: 'Sessão inválida' }, 401); }
  if (roles.length && !roles.includes(c.get('u').role)) return c.json({ error: 'Sem permissão' }, 403);
  await next();
};

let seeded = false;
app.use('/api/*', async (c, next) => {
  if (!seeded) {
    if (!(await one(c, 'SELECT COUNT(*) n FROM users')).n)
      await run(c, 'INSERT INTO users(name,email,password_hash,role) VALUES (?,?,?,?)', 'Administrador', c.env.ADMIN_EMAIL || 'admin@empresa.com', await hash(c.env.ADMIN_PASSWORD || 'admin123'), 'admin');
    seeded = true;
  }
  await next();
});

// ---------- Autenticação e recuperação ----------
app.post('/api/auth/login', async (c) => {
  const b = await c.req.json(), u = await one(c, 'SELECT * FROM users WHERE email=? AND active=1', b.email || '');
  if (!u || !(await check(b.password || '', u.password_hash))) { await audit(c, 'login_falhou', { email: b.email }); return c.json({ error: 'Credenciais inválidas' }, 401); }
  c.set('u', u); await audit(c, 'login', {});
  return c.json({ token: await signJwt({ id: u.id, role: u.role, name: u.name }, c.env.JWT_SECRET), user: { name: u.name, role: u.role } });
});
app.post('/api/auth/forgot', async (c) => {
  const { email } = await c.req.json(), u = await one(c, 'SELECT id FROM users WHERE email=? AND active=1', email || '');
  if (u) {
    const t = [...crypto.getRandomValues(new Uint8Array(24))].map((x) => x.toString(16).padStart(2, '0')).join('');
    await run(c, 'INSERT INTO password_resets VALUES (?,?,?)', t, u.id, new Date(Date.now() + 3600e3).toISOString());
    if (c.env.RESEND_API_KEY) await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + c.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: c.env.MAIL_FROM, to: email, subject: 'Recuperação de palavra-passe', html: `<a href="${new URL(c.req.url).origin}/?reset=${t}">Definir nova palavra-passe</a> (válido 1 hora)` }) });
  }
  return c.json({ ok: true });
});
app.post('/api/auth/reset', async (c) => {
  const { token, password } = await c.req.json(), r = await one(c, 'SELECT * FROM password_resets WHERE token=?', token || '');
  if (!r || r.expires_at < new Date().toISOString() || (password || '').length < 8) return c.json({ error: 'Link inválido/expirado ou palavra-passe curta (mín. 8)' }, 400);
  await run(c, 'UPDATE users SET password_hash=? WHERE id=?', await hash(password), r.user_id);
  await run(c, 'DELETE FROM password_resets WHERE user_id=?', r.user_id);
  return c.json({ ok: true });
});

// ---------- Utilizadores (admin) ----------
app.get('/api/users', auth('admin'), async (c) => c.json(await all(c, 'SELECT id,name,email,role,active FROM users ORDER BY name')));
app.post('/api/users', auth('admin'), async (c) => {
  const b = await c.req.json();
  if (!b.name || !b.email || (b.password || '').length < 8 || !ROLES.includes(b.role)) return c.json({ error: 'Dados inválidos (palavra-passe mín. 8)' }, 400);
  try { await run(c, 'INSERT INTO users(name,email,password_hash,role) VALUES (?,?,?,?)', b.name, b.email, await hash(b.password), b.role); } catch { return c.json({ error: 'E-mail já existe' }, 409); }
  await audit(c, 'utilizador_criado', { email: b.email, role: b.role }); return c.json({ ok: true }, 201);
});
app.put('/api/users/:id', auth('admin'), async (c) => {
  const b = await c.req.json(), id = +c.req.param('id');
  if (id === c.get('u').id && (b.active === 0 || (b.role && b.role !== 'admin'))) return c.json({ error: 'Não pode remover o seu próprio acesso' }, 400);
  if (b.password) { if (b.password.length < 8) return c.json({ error: 'Palavra-passe mín. 8' }, 400); await run(c, 'UPDATE users SET password_hash=? WHERE id=?', await hash(b.password), id); }
  await run(c, 'UPDATE users SET name=COALESCE(?,name), role=COALESCE(?,role), active=COALESCE(?,active) WHERE id=?', b.name ?? null, b.role ?? null, b.active ?? null, id);
  await audit(c, 'utilizador_alterado', { id, ...b, password: b.password ? '***' : undefined }); return c.json({ ok: true });
});

// ---------- Configurações, departamentos, horários, feriados ----------
app.get('/api/settings', auth(), async (c) => c.json(Object.fromEntries((await all(c, 'SELECT * FROM company_settings')).map((r) => [r.key, r.value]))));
app.put('/api/settings', auth('admin'), async (c) => {
  const b = await c.req.json();
  for (const k of ['company', 'address', 'contacts', 'timezone', 'logo', 'telegram_chat_id', 'notify_emails', 'consecutive_alert']) if (k in b) await run(c, 'INSERT OR REPLACE INTO company_settings VALUES (?,?)', k, String(b[k]));
  await audit(c, 'configuracao_alterada', b); return c.json({ ok: true });
});
app.get('/api/departments', auth(), async (c) => c.json(await all(c, 'SELECT * FROM departments ORDER BY name')));
app.post('/api/departments', auth('admin'), async (c) => { try { await run(c, 'INSERT INTO departments(name) VALUES (?)', (await c.req.json()).name); } catch { return c.json({ error: 'Departamento inválido/duplicado' }, 409); } return c.json({ ok: true }, 201); });
app.get('/api/schedules', auth(), async (c) => c.json(await all(c, 'SELECT * FROM work_schedules')));
app.post('/api/schedules', auth('admin'), async (c) => {
  const b = await c.req.json();
  if (!/^\d\d:\d\d$/.test(b.start_time) || !/^\d\d:\d\d$/.test(b.end_time) || !b.name) return c.json({ error: 'Dados inválidos' }, 400);
  await run(c, 'INSERT INTO work_schedules(name,start_time,end_time,lunch_minutes,tolerance_minutes,work_days) VALUES (?,?,?,?,?,?)', b.name, b.start_time, b.end_time, +b.lunch_minutes || 0, +b.tolerance_minutes || 0, b.work_days || '1,2,3,4,5');
  await audit(c, 'horario_criado', b); return c.json({ ok: true }, 201);
});
app.get('/api/holidays', auth(), async (c) => c.json(await all(c, 'SELECT * FROM holidays ORDER BY date')));
app.post('/api/holidays', auth('admin'), async (c) => { const b = await c.req.json(); try { await run(c, 'INSERT INTO holidays(date,name,scope) VALUES (?,?,?)', b.date, b.name, b.scope || 'nacional'); } catch { return c.json({ error: 'Data inválida ou já existente' }, 409); } return c.json({ ok: true }, 201); });
app.delete('/api/holidays/:id', auth('admin'), async (c) => { await run(c, 'DELETE FROM holidays WHERE id=?', c.req.param('id')); return c.json({ ok: true }); });

// ---------- Funcionários ----------
app.get('/api/employees', auth(), async (c) => c.json(await all(c, `SELECT e.*, d.name department, s.name schedule, r.name rotation FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN work_schedules s ON s.id=e.schedule_id LEFT JOIN rotations r ON r.id=e.rotation_id ORDER BY e.name`)));
app.post('/api/employees', auth('admin'), async (c) => {
  const b = await c.req.json();
  if (!b.code || !b.name) return c.json({ error: 'Código e nome são obrigatórios' }, 400);
  try { await run(c, 'INSERT INTO employees(code,name,department_id,position,phone,email,hired_at,schedule_id,photo_url) VALUES (?,?,?,?,?,?,?,?,?)', b.code, b.name, b.department_id || null, b.position || null, b.phone || null, b.email || null, b.hired_at || null, b.schedule_id || null, b.photo_url || null); }
  catch { return c.json({ error: 'Código já existente' }, 409); }
  await audit(c, 'funcionario_criado', { code: b.code }); return c.json({ ok: true }, 201);
});
app.put('/api/employees/:id', auth('admin'), async (c) => {
  const b = await c.req.json(), n = (k) => b[k] ?? null;
  await run(c, `UPDATE employees SET name=COALESCE(?,name), department_id=COALESCE(?,department_id), position=COALESCE(?,position), phone=COALESCE(?,phone), email=COALESCE(?,email), status=COALESCE(?,status),
    schedule_id=COALESCE(?,schedule_id), photo_url=COALESCE(?,photo_url), rotation_id=CASE WHEN ? IS NULL THEN rotation_id WHEN ?=0 THEN NULL ELSE ? END, rotation_offset=COALESCE(?,rotation_offset) WHERE id=?`,
    n('name'), n('department_id'), n('position'), n('phone'), n('email'), n('status'), n('schedule_id'), n('photo_url'), n('rotation_id'), n('rotation_id'), n('rotation_id'), n('rotation_offset'), c.req.param('id'));
  await audit(c, 'funcionario_alterado', { id: c.req.param('id'), ...b }); return c.json({ ok: true });
});
app.get('/api/rotations', auth(), async (c) => c.json(await all(c, 'SELECT * FROM rotations ORDER BY name')));
app.post('/api/rotations', auth('admin'), async (c) => {
  const b = await c.req.json(), { S } = await loadSched(c.env.DB), p = String(b.pattern || '').split(',').map((x) => x.trim().toUpperCase());
  if (!b.name || !/^\d{4}-\d\d-\d\d$/.test(b.cycle_start || '') || p.length < 2 || p.some((x) => x !== 'F' && !S[+x])) return c.json({ error: 'Escala inválida (padrão: ids de horários e F para folga)' }, 400);
  try { await run(c, 'INSERT INTO rotations(name,cycle_start,pattern) VALUES (?,?,?)', b.name, b.cycle_start, p.join(',')); } catch { return c.json({ error: 'Nome já existente' }, 409); }
  await audit(c, 'escala_criada', b); return c.json({ ok: true }, 201);
});

// ---------- Ficheiros (R2): fotografias, logótipo e anexos ----------
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' };
app.post('/api/files', auth(), async (c) => {
  const f = (await c.req.formData()).get('file');
  if (!f || typeof f === 'string') return c.json({ error: 'Ficheiro em falta' }, 400);
  if (f.size > 5e6) return c.json({ error: 'Máximo 5 MB' }, 413);
  if (!EXT[f.type]) return c.json({ error: 'Apenas PNG, JPG, WEBP ou PDF' }, 415);
  const key = `${crypto.randomUUID()}.${EXT[f.type]}`;
  await c.env.FILES.put(key, f.stream(), { httpMetadata: { contentType: f.type } });
  await audit(c, 'ficheiro_enviado', { key, size: f.size }); return c.json({ url: '/api/files/' + key }, 201);
});
app.get('/api/files/:key', auth(), async (c) => {
  const o = await c.env.FILES.get(c.req.param('key'));
  return o ? new Response(o.body, { headers: { 'Content-Type': o.httpMetadata?.contentType || 'application/octet-stream', 'Cache-Control': 'private, max-age=3600' } }) : c.json({ error: 'Não encontrado' }, 404);
});

// ---------- Controlo diário ----------
function statusOf(e, rec, now, sch, holiday) {
  if (rec) return rec.check_out ? (rec.early_leave_minutes > 0 ? 'saida_antecipada' : 'saida_registada') : rec.late_minutes > 0 ? 'atrasado' : 'pontual';
  if (e.absence) return e.absence;
  if (holiday) return 'feriado';
  if (!sch) return 'descanso';
  return now.minutes > toMin(sch.start_time) + sch.tolerance_minutes ? 'ausente' : 'pendente';
}
app.get('/api/attendance/today', auth(), async (c) => {
  const now = localParts(new Date(), await tzOf(c)), holiday = !!(await one(c, 'SELECT 1 x FROM holidays WHERE date=?', now.date)), SR = await loadSched(c.env.DB);
  const rows = await all(c, `SELECT e.id,e.code,e.name,e.photo_url,e.schedule_id,e.rotation_id,e.rotation_offset,d.name department,
    (SELECT id FROM attendance_records r WHERE r.employee_id=e.id AND (r.work_date=? OR r.check_out IS NULL) ORDER BY r.id DESC LIMIT 1) rec_id,
    (SELECT a.type FROM absences a WHERE a.employee_id=e.id AND a.status='approved' AND a.date_from<=? AND a.date_to>=? LIMIT 1) absence
    FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE e.status='active' ORDER BY e.name`, now.date, now.date, now.date);
  return c.json(await Promise.all(rows.map(async (e) => {
    const rec = e.rec_id ? await one(c, 'SELECT * FROM attendance_records WHERE id=?', e.rec_id) : null, sch = scheduleOn(e, now.date, SR);
    return { id: e.id, code: e.code, name: e.name, photo_url: e.photo_url, department: e.department, start_time: sch?.start_time, end_time: sch?.end_time, check_in: rec?.check_in, check_out: rec?.check_out,
      late_minutes: rec?.late_minutes, status: statusOf(e, rec, now, sch, holiday) };
  })));
});
app.post('/api/attendance/check-in', auth('operator', 'admin'), async (c) => {
  const tz = await tzOf(c), nowD = new Date(), now = localParts(nowD, tz), id = (await c.req.json()).employee_id;
  const e = await one(c, "SELECT * FROM employees WHERE id=? AND status='active'", id);
  if (!e) return c.json({ error: 'Funcionário não encontrado ou inativo' }, 404);
  if (await one(c, 'SELECT 1 FROM attendance_records WHERE employee_id=? AND (work_date=? OR check_out IS NULL)', e.id, now.date)) {
    await audit(c, 'duplicado_bloqueado', { employee_id: e.id });
    await notify(c, 'duplicado', `Tentativa de registo duplicado: ${e.name}`, e.id);
    return c.json({ error: 'Entrada já registada para este turno' }, 409);
  }
  const sch = scheduleOn(e, now.date, await loadSched(c.env.DB));
  if (!sch) return c.json({ error: 'Dia de descanso / folga' }, 409);
  const late = lateOf(sch, now.minutes);
  await run(c, 'INSERT INTO attendance_records(employee_id,work_date,check_in,late_minutes,in_by,ip) VALUES (?,?,?,?,?,?)', e.id, now.date, nowD.toISOString(), late, c.get('u').id, c.req.header('cf-connecting-ip') || '');
  await audit(c, 'check_in', { employee_id: e.id, late });
  if (late) {
    await notify(c, 'atraso', `${e.name} chegou com ${late} min de atraso`, e.id);
    const n = (await one(c, 'SELECT COUNT(*) n FROM attendance_records WHERE employee_id=? AND late_minutes>0 AND work_date LIKE ?', e.id, now.date.slice(0, 7) + '%')).n;
    if (n >= 3) await notify(c, 'excesso_atrasos', `${e.name} tem ${n} atrasos este mês`, e.id, `atrasos:${e.id}:${now.date.slice(0, 7)}:${n}`);
  }
  return c.json({ late_minutes: late }, 201);
});
app.post('/api/attendance/check-out', auth('operator', 'admin'), async (c) => {
  const id = (await c.req.json()).employee_id, nowISO = new Date().toISOString();
  const r = await one(c, 'SELECT * FROM attendance_records WHERE employee_id=? AND check_out IS NULL ORDER BY id DESC', id);
  if (!r) return c.json({ error: 'Saída sem entrada correspondente' }, 409);
  const e = await one(c, 'SELECT * FROM employees WHERE id=?', id), SR = await loadSched(c.env.DB), sch = scheduleOn(e, r.work_date, SR) || SR.S[e.schedule_id];
  if (!sch) return c.json({ error: 'Funcionário sem horário' }, 409);
  const o = outOf(sch, r.check_in, nowISO);
  await run(c, 'UPDATE attendance_records SET check_out=?, worked_minutes=?, overtime_minutes=?, early_leave_minutes=?, out_by=? WHERE id=?', nowISO, o.worked, o.over, o.early, c.get('u').id, r.id);
  await audit(c, 'check_out', { employee_id: id, ...o }); return c.json(o);
});

// ---------- Correções (valor original + corrigido) ----------
app.get('/api/corrections', auth(), async (c) => c.json(await all(c, `SELECT k.*, e.name employee, r.work_date, u.name requested_by_name FROM attendance_corrections k JOIN attendance_records r ON r.id=k.record_id JOIN employees e ON e.id=r.employee_id LEFT JOIN users u ON u.id=k.requested_by ORDER BY k.id DESC LIMIT 100`)));
app.post('/api/corrections', auth(), async (c) => {
  const b = await c.req.json(), tz = await tzOf(c), r = await one(c, 'SELECT * FROM attendance_records WHERE id=?', b.record_id);
  if (!r || !['check_in', 'check_out'].includes(b.field) || !/^\d\d:\d\d$/.test(b.time || '') || !(b.reason || '').trim()) return c.json({ error: 'Dados inválidos (motivo obrigatório)' }, 400);
  let nv = fromLocal(r.work_date, b.time, tz);
  if (b.field === 'check_out' && nv <= r.check_in) nv = new Date(Date.parse(nv) + 864e5).toISOString();
  if (b.field === 'check_in' && r.check_out && nv >= r.check_out) return c.json({ error: 'A entrada tem de ser anterior à saída' }, 400);
  await run(c, 'INSERT INTO attendance_corrections(record_id,field,original_value,new_value,reason,requested_by) VALUES (?,?,?,?,?,?)', r.id, b.field, r[b.field], nv, b.reason, c.get('u').id);
  await notify(c, 'correcao', `Correção de registo solicitada (${b.field === 'check_in' ? 'entrada' : 'saída'})`, r.employee_id);
  await audit(c, 'correcao_pedida', b); return c.json({ ok: true }, 201);
});
app.post('/api/corrections/:id/:decision', auth('admin', 'supervisor'), async (c) => {
  const k = await one(c, "SELECT * FROM attendance_corrections WHERE id=? AND status='pending'", c.req.param('id')), d = c.req.param('decision');
  if (!k || !['approve', 'reject'].includes(d)) return c.json({ error: 'Pedido não encontrado' }, 404);
  if (d === 'approve') {
    await run(c, `UPDATE attendance_records SET ${k.field}=? WHERE id=?`, k.new_value, k.record_id); // k.field validado pelo CHECK da tabela
    const r = await one(c, 'SELECT * FROM attendance_records WHERE id=?', k.record_id), e = await one(c, 'SELECT * FROM employees WHERE id=?', r.employee_id), SR = await loadSched(c.env.DB), sch = scheduleOn(e, r.work_date, SR) || SR.S[e.schedule_id];
    const late = lateOf(sch, localParts(new Date(r.check_in), await tzOf(c)).minutes), o = r.check_out ? outOf(sch, r.check_in, r.check_out) : null;
    await run(c, 'UPDATE attendance_records SET late_minutes=?, worked_minutes=?, overtime_minutes=?, early_leave_minutes=? WHERE id=?', late, o?.worked ?? null, o?.over ?? 0, o?.early ?? 0, r.id);
  }
  await run(c, "UPDATE attendance_corrections SET status=?, decided_by=?, decided_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", d === 'approve' ? 'approved' : 'rejected', c.get('u').id, k.id);
  await audit(c, 'correcao_' + d, { id: k.id, original: k.original_value, novo: k.new_value }); return c.json({ ok: true });
});

// ---------- Faltas, justificações, férias e licenças ----------
app.get('/api/absences', auth(), async (c) => c.json(await all(c, 'SELECT a.*, e.name employee FROM absences a JOIN employees e ON e.id=a.employee_id ORDER BY a.id DESC LIMIT 200')));
app.post('/api/absences', auth(), async (c) => {
  const b = await c.req.json(), u = c.get('u');
  if (!b.employee_id || !b.date_from || !['falta', 'ferias', 'licenca'].includes(b.type)) return c.json({ error: 'Dados inválidos' }, 400);
  const to = b.date_to || b.date_from; if (to < b.date_from) return c.json({ error: 'Período inválido' }, 400);
  const auto = u.role !== 'operator' && b.type !== 'falta'; // férias/licenças criadas por admin/supervisor ficam aprovadas
  await run(c, 'INSERT INTO absences(employee_id,date_from,date_to,type,reason,attachment_url,status,justified,created_by) VALUES (?,?,?,?,?,?,?,?,?)', b.employee_id, b.date_from, to, b.type, b.reason || null, b.attachment_url || null, auto ? 'approved' : 'pending', auto ? 1 : 0, u.id);
  if (!auto) await notify(c, 'justificacao', 'Justificação pendente de aprovação', b.employee_id);
  await audit(c, 'ausencia_registada', b); return c.json({ ok: true }, 201);
});
app.post('/api/absences/:id/:decision', auth('admin', 'supervisor'), async (c) => {
  const d = c.req.param('decision'); if (!['approve', 'reject'].includes(d)) return c.json({ error: 'Decisão inválida' }, 400);
  await run(c, 'UPDATE absences SET status=?, justified=?, decided_by=? WHERE id=?', d === 'approve' ? 'approved' : 'rejected', d === 'approve' ? 1 : 0, c.get('u').id, c.req.param('id'));
  await audit(c, 'ausencia_' + d, { id: c.req.param('id') }); return c.json({ ok: true }); // indicadores recalculados na consulta
});

// ---------- Estatísticas, dashboard, relatórios, calendário ----------
async function stats(c, from, to, empId) {
  const today = localParts(new Date(), await tzOf(c)).date, SR = await loadSched(c.env.DB); if (to > today) to = today;
  const emps = await all(c, `SELECT e.id,e.code,e.name,e.schedule_id,e.rotation_id,e.rotation_offset,d.name department FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE e.status='active' ${empId ? 'AND e.id=' + +empId : ''}`);
  const recs = await all(c, 'SELECT * FROM attendance_records WHERE work_date BETWEEN ? AND ?', from, to);
  const hol = new Set((await all(c, 'SELECT date FROM holidays WHERE date BETWEEN ? AND ?', from, to)).map((h) => h.date));
  const abs = await all(c, "SELECT * FROM absences WHERE status='approved' AND date_to>=? AND date_from<=?", from, to), days = dayList(from, to);
  return emps.map((e) => {
    const my = recs.filter((r) => r.employee_id === e.id), ab = abs.filter((a) => a.employee_id === e.id);
    let expected = 0, excused = 0, justified = 0;
    for (const [d] of days) {
      if (!scheduleOn(e, d, SR) || hol.has(d)) continue;
      const a = ab.find((x) => x.date_from <= d && d <= x.date_to);
      if (a && (a.type !== 'falta' || a.justified)) a.type === 'falta' ? justified++ : excused++; else expected++;
    }
    const sum = (k) => my.reduce((t, r) => t + (r[k] || 0), 0);
    return { id: e.id, code: e.code, name: e.name, department: e.department, expected, present: my.length, justified, excused, unjustified: Math.max(0, expected - my.length),
      late_count: my.filter((r) => r.late_minutes > 0).length, late_minutes: sum('late_minutes'), early: my.filter((r) => r.early_leave_minutes > 0).length,
      worked_min: sum('worked_minutes'), overtime_min: sum('overtime_minutes'), pct: expected ? Math.min(100, Math.round((my.length / expected) * 1000) / 10) : 100 };
  });
}
app.get('/api/dashboard', auth('admin', 'supervisor'), async (c) => {
  const now = localParts(new Date(), await tzOf(c)), E = await stats(c, now.date.slice(0, 7) + '-01', now.date), SR = await loadSched(c.env.DB);
  const today = await all(c, 'SELECT * FROM attendance_records WHERE work_date=?', now.date);
  const act = await all(c, "SELECT schedule_id,rotation_id,rotation_offset FROM employees WHERE status='active'"), planned = act.filter((e) => scheduleOn(e, now.date, SR)).length;
  return c.json({ employees: E, total: (await one(c, 'SELECT COUNT(*) n FROM employees')).n, active: act.length, presentToday: today.length, lateToday: today.filter((r) => r.late_minutes > 0).length,
    noCheckOut: today.filter((r) => !r.check_out).length, absentToday: Math.max(0, planned - today.length),
    last7: (await all(c, 'SELECT work_date day, COUNT(*) presentes, SUM(late_minutes>0) atrasos FROM attendance_records GROUP BY work_date ORDER BY work_date DESC LIMIT 7')).reverse(),
    monthly: (await all(c, 'SELECT substr(work_date,1,7) mes, COUNT(*) presentes, SUM(late_minutes>0) atrasos FROM attendance_records GROUP BY mes ORDER BY mes DESC LIMIT 12')).reverse() });
});
app.get('/api/reports/summary', auth('admin', 'supervisor'), async (c) => { const today = localParts(new Date(), await tzOf(c)).date, { from = today.slice(0, 7) + '-01', to = today, employee_id } = c.req.query(); return c.json(await stats(c, from, to, employee_id)); });
app.get('/api/reports/attendance', auth(), async (c) => {
  const { from = '1970-01-01', to = '2999-12-31', employee_id } = c.req.query();
  return c.json(await all(c, `SELECT r.id, e.code, e.name, d.name department, r.work_date, r.check_in, r.check_out, r.late_minutes, r.worked_minutes, r.overtime_minutes, r.early_leave_minutes
    FROM attendance_records r JOIN employees e ON e.id=r.employee_id LEFT JOIN departments d ON d.id=e.department_id WHERE r.work_date BETWEEN ? AND ? ${employee_id ? 'AND e.id=' + +employee_id : ''} ORDER BY r.work_date DESC, e.name LIMIT 5000`, from, to));
});
app.get('/api/calendar', auth(), async (c) => {
  const m = c.req.query('month') || localParts(new Date(), await tzOf(c)).date.slice(0, 7), emp = +c.req.query('employee_id') || 0, from = m + '-01', to = m + '-31', f = emp ? 'AND employee_id=' + emp : '';
  return c.json({
    records: await all(c, `SELECT r.work_date, r.late_minutes, r.check_in, r.check_out, e.name FROM attendance_records r JOIN employees e ON e.id=r.employee_id WHERE r.work_date BETWEEN ? AND ? ${f.replace('employee_id', 'r.employee_id')}`, from, to),
    absences: await all(c, `SELECT a.date_from, a.date_to, a.type, a.status, e.name FROM absences a JOIN employees e ON e.id=a.employee_id WHERE a.status!='rejected' AND a.date_to>=? AND a.date_from<=? ${f.replace('employee_id', 'a.employee_id')}`, from, to),
    holidays: await all(c, 'SELECT date, name FROM holidays WHERE date BETWEEN ? AND ?', from, to) });
});

// ---------- Notificações e auditoria ----------
app.get('/api/notifications', auth(), async (c) => c.json({ unread: (await one(c, 'SELECT COUNT(*) n FROM notifications WHERE read=0')).n, items: await all(c, 'SELECT * FROM notifications ORDER BY id DESC LIMIT 100') }));
app.post('/api/notifications/read', auth(), async (c) => { await run(c, 'UPDATE notifications SET read=1'); return c.json({ ok: true }); });
app.get('/api/audit', auth('admin', 'supervisor'), async (c) => c.json(await all(c, 'SELECT a.*, u.name user FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200')));

// ---------- Tarefa agendada (Cron): sem entrada, sem saída e faltas consecutivas ----------
async function job(env, ctx) {
  const c = { env, executionCtx: ctx }, now = localParts(new Date(), await tzOf(c)), SR = await loadSched(env.DB), since = addDays(now.date, -20);
  const st = Object.fromEntries((await all(c, 'SELECT * FROM company_settings')).map((r) => [r.key, r.value])), limit = +st.consecutive_alert || 3;
  const hol = new Set((await all(c, 'SELECT date FROM holidays WHERE date>=?', since)).map((h) => h.date));
  const emps = await all(c, "SELECT id,name,hired_at,schedule_id,rotation_id,rotation_offset FROM employees WHERE status='active'");
  const recs = await all(c, 'SELECT employee_id, work_date FROM attendance_records WHERE work_date>=?', since);
  const abs = await all(c, "SELECT employee_id,date_from,date_to FROM absences WHERE status='approved' AND date_to>=?", since);
  const covered = (e, d) => recs.some((r) => r.employee_id === e.id && r.work_date === d) || abs.some((a) => a.employee_id === e.id && a.date_from <= d && d <= a.date_to);
  for (const e of emps) {
    const sch = scheduleOn(e, now.date, SR);
    if (!hol.has(now.date) && sch && now.minutes > toMin(sch.start_time) + sch.tolerance_minutes && !covered(e, now.date))
      await notify(c, 'sem_entrada', `${e.name} não registou entrada`, e.id, `sem_entrada:${e.id}:${now.date}`);
    let n = 0;
    for (let i = 1; i <= 15; i++) {
      const d = addDays(now.date, -i);
      if (e.hired_at && d < e.hired_at) break;
      if (!scheduleOn(e, d, SR) || hol.has(d)) continue;
      if (covered(e, d)) break;
      n++;
    }
    if (n >= limit) await notify(c, 'faltas_consecutivas', `${e.name} tem ${n} faltas consecutivas`, e.id, `consec:${e.id}:${now.date}`);
  }
  const open = await all(c, 'SELECT r.id, r.employee_id, r.check_in, r.work_date, e.name, e.schedule_id, e.rotation_id, e.rotation_offset FROM attendance_records r JOIN employees e ON e.id=r.employee_id WHERE r.check_out IS NULL');
  for (const r of open) {
    const sch = scheduleOn(r, r.work_date, SR) || SR.S[r.schedule_id];
    if (sch && (Date.now() - Date.parse(r.check_in)) / 60000 > ((toMin(sch.end_time) - toMin(sch.start_time) + 1440) % 1440) + 60) await notify(c, 'sem_saida', `${r.name} não registou saída`, r.employee_id, `sem_saida:${r.id}`);
  }
}
app.post('/api/admin/run-checks', auth('admin'), async (c) => { await job(c.env, c.executionCtx); return c.json({ ok: true }); }); // execução manual dos alertas
export default { fetch: app.fetch, scheduled: (_e, env, ctx) => ctx.waitUntil(job(env, ctx).catch((e) => console.error('job falhou', e))) };
