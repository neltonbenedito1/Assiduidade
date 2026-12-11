import { useState } from 'react';
import { api, upload, openFile } from './api.js';
import { T, useLoad, hhmm, Badge, LABEL, AuthImg } from './pages.jsx';

const guard = (set) => async (fn) => { try { await fn(); set(''); } catch (e) { set(e.message); } };

export function Calendar() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7)), [emp, setEmp] = useState(''), [sel, setSel] = useState(null);
  const [emps] = useLoad('/employees'), [d] = useLoad(`/calendar?month=${month}${emp ? '&employee_id=' + emp : ''}`, { records: [], absences: [], holidays: [] });
  const first = new Date(month + '-01T12:00:00Z').getUTCDay(), n = new Date(+month.slice(0, 4), +month.slice(5), 0).getDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  const on = (x) => ({ r: d.records.filter((r) => r.work_date === x), a: d.absences.filter((a) => a.date_from <= x && x <= a.date_to), h: d.holidays.find((h) => h.date === x) });
  const s = sel && on(sel);
  return (<><div className="row"><input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
    <select value={emp} onChange={(e) => setEmp(e.target.value)}><option value="">Todos</option>{emps.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></div>
    <div className="grid7">{['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((x) => <div className="hd" key={x}>{x}</div>)}
      {cells.map((x, i) => { if (!x) return <div key={i} />; const { r, a, h } = on(x); return (<div key={x} className={'day' + (h ? ' hol' : '') + (sel === x ? ' sel' : '')} onClick={() => setSel(x)}>
        <b>{+x.slice(8)}</b>{h && <span className="tag">🎉 {h.name}</span>}{r.length > 0 && <span className="tag">✔ {r.length}</span>}{r.some((y) => y.late_minutes > 0) && <span className="tag">⏰ {r.filter((y) => y.late_minutes > 0).length}</span>}
        {a.length > 0 && <span className="tag">🏖 {a.length}</span>}</div>); })}</div>
    {s && <><h3>{sel}</h3>{s.h && <p>Feriado: {s.h.name}</p>}
      <T rows={s.r} cols={[['Funcionário', (r) => r.name], ['Entrada', (r) => hhmm(r.check_in)], ['Saída', (r) => hhmm(r.check_out)], ['Atraso', (r) => r.late_minutes + ' min']]} />
      <T rows={s.a} cols={[['Ausência', (r) => r.name], ['Tipo', (r) => LABEL[r.type] || r.type], ['Período', (r) => `${r.date_from} → ${r.date_to}`], ['Estado', (r) => r.status]]} /></>}</>);
}

export function Absences({ role }) {
  const [rows, load] = useLoad('/absences'), [emps] = useLoad('/employees'), [f, setF] = useState({ type: 'falta' }), [err, setErr] = useState('');
  const mgr = role !== 'operator', set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const dec = (id, d) => api(`/absences/${id}/${d}`, { method: 'POST' }).then(load);
  return (<><div className="row"><select onChange={set('employee_id')}><option value="">Funcionário</option>{emps.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
    <select value={f.type} onChange={set('type')}><option value="falta">Falta</option>{mgr && <option value="ferias">Férias</option>}{mgr && <option value="licenca">Licença</option>}</select>
    <input type="date" onChange={set('date_from')} /><input type="date" onChange={set('date_to')} /><input placeholder="Motivo / atestado / declaração" onChange={set('reason')} /><input type="file" accept="image/*,application/pdf" title="Anexar atestado/declaração" onChange={async (e) => { try { const u = await upload(e.target.files[0]); setF((x) => ({ ...x, attachment_url: u })); setErr(''); } catch (x) { setErr(x.message); } }} />
    <button className="btn" onClick={() => guard(setErr)(async () => { await api('/absences', { method: 'POST', body: f }); load(); })}>Registar</button><span className="err">{err}</span></div>
    <T rows={rows} cols={[['Funcionário', (r) => r.employee], ['Tipo', (r) => r.type], ['Período', (r) => `${r.date_from} → ${r.date_to}`], ['Motivo', (r) => r.reason], ['Documento', (r) => r.attachment_url ? <a href="#" onClick={(e) => { e.preventDefault(); openFile(r.attachment_url); }}>abrir</a> : ''],
      ['Estado', (r) => <Badge s={r.status === 'pending' ? 'pending' : r.status} />], ['', (r) => mgr && r.status === 'pending' && <><button className="btn sm" onClick={() => dec(r.id, 'approve')}>Aprovar</button><button className="btn sm out" onClick={() => dec(r.id, 'reject')}>Rejeitar</button></>]]} /></>);
}

export function Corrections({ role }) {
  const [rows, load] = useLoad('/corrections'), [recs] = useLoad(`/reports/attendance?from=${new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10)}`), [f, setF] = useState({ field: 'check_in' }), [err, setErr] = useState('');
  const mgr = role !== 'operator', set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const dec = (id, d) => api(`/corrections/${id}/${d}`, { method: 'POST' }).then(load);
  return (<><div className="row"><select onChange={set('record_id')}><option value="">Registo (últimos 14 dias)</option>{recs.map((r) => <option key={r.id} value={r.id}>{r.work_date} · {r.name} · {hhmm(r.check_in)}–{hhmm(r.check_out)}</option>)}</select>
    <select value={f.field} onChange={set('field')}><option value="check_in">Entrada</option><option value="check_out">Saída</option></select><input type="time" onChange={set('time')} /><input placeholder="Motivo (obrigatório)" onChange={set('reason')} />
    <button className="btn" onClick={() => guard(setErr)(async () => { await api('/corrections', { method: 'POST', body: f }); load(); })}>Solicitar correção</button><span className="err">{err}</span></div>
    <T rows={rows} cols={[['Data', (r) => r.work_date], ['Funcionário', (r) => r.employee], ['Campo', (r) => r.field === 'check_in' ? 'Entrada' : 'Saída'], ['Valor original', (r) => hhmm(r.original_value)], ['Valor corrigido', (r) => hhmm(r.new_value)],
      ['Motivo', (r) => r.reason], ['Pedido por', (r) => r.requested_by_name], ['Estado', (r) => <Badge s={r.status === 'pending' ? 'pending' : r.status} />],
      ['', (r) => mgr && r.status === 'pending' && <><button className="btn sm" onClick={() => dec(r.id, 'approve')}>Aprovar</button><button className="btn sm out" onClick={() => dec(r.id, 'reject')}>Rejeitar</button></>]]} /></>);
}

export function Notifications({ onRead }) {
  const [d, load] = useLoad('/notifications', { items: [] });
  return (<><div className="row"><button className="btn" onClick={async () => { await api('/notifications/read', { method: 'POST' }); load(); onRead(); }}>Marcar todas como lidas</button></div>
    <T rows={d.items} cols={[['Data (UTC)', (r) => r.created_at.slice(0, 16).replace('T', ' ')], ['Tipo', (r) => r.type], ['Mensagem', (r) => <span style={{ fontWeight: r.read ? 400 : 700 }}>{r.message}</span>]]} /></>);
}

export function Users() {
  const [rows, load] = useLoad('/users'), [f, setF] = useState({ role: 'operator' }), [err, setErr] = useState(''), set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const put = (id, body) => guard(setErr)(async () => { await api('/users/' + id, { method: 'PUT', body }); load(); });
  return (<><div className="row"><input placeholder="Nome" onChange={set('name')} /><input placeholder="E-mail" onChange={set('email')} /><input type="password" placeholder="Palavra-passe (mín. 8)" onChange={set('password')} />
    <select value={f.role} onChange={set('role')}><option value="operator">Operador</option><option value="supervisor">Supervisor</option><option value="admin">Administrador</option></select>
    <button className="btn" onClick={() => guard(setErr)(async () => { await api('/users', { method: 'POST', body: f }); load(); })}>Criar</button><span className="err">{err}</span></div>
    <T rows={rows} cols={[['Nome', (r) => r.name], ['E-mail', (r) => r.email], ['Perfil', (r) => <select value={r.role} onChange={(e) => put(r.id, { role: e.target.value })}><option value="operator">Operador</option><option value="supervisor">Supervisor</option><option value="admin">Administrador</option></select>],
      ['Ativo', (r) => <input type="checkbox" checked={!!r.active} onChange={(e) => put(r.id, { active: e.target.checked ? 1 : 0 })} />],
      ['', (r) => <button className="btn sm" onClick={() => { const p = prompt('Nova palavra-passe para ' + r.name); if (p) put(r.id, { password: p }); }}>Repor palavra-passe</button>]]} /></>);
}

export function Settings() {
  const [st, loadS] = useLoad('/settings', {}), [hol, loadH] = useLoad('/holidays'), [deps, loadD] = useLoad('/departments'), [sch, loadC] = useLoad('/schedules');
  const [s, setS] = useState(null), [h, setH] = useState({}), [dn, setDn] = useState(''), [c, setC] = useState({ work_days: '1,2,3,4,5', lunch_minutes: 60, tolerance_minutes: 10 }), [err, setErr] = useState(''), [rots, loadR] = useLoad('/rotations'), [rot, setRot] = useState({ pattern: [] });
  const cur = s || st, DN = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'], days = c.work_days.split(',').filter(Boolean).map(Number);
  const g = guard(setErr);
  return (<div className="two"><div className="card"><h3>Empresa</h3><div className="row" style={{ flexDirection: 'column' }}>
      {[['company', 'Nome da empresa'], ['address', 'Endereço'], ['contacts', 'Contactos'], ['timezone', 'Fuso horário (ex.: Africa/Maputo)'], ['telegram_chat_id', 'Telegram chat ID (alertas)'], ['notify_emails', 'E-mails para alertas (separados por vírgula)'], ['consecutive_alert', 'Alertar após N faltas consecutivas']].map(([k, l]) => <input key={k} placeholder={l} value={cur[k] || ''} onChange={(e) => setS({ ...cur, [k]: e.target.value })} />)}
      <label>Logótipo: <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => g(async () => { setS({ ...cur, logo: await upload(e.target.files[0]) }); })} /></label>{cur.logo && <AuthImg src={cur.logo} size={40} />}
      <button className="btn" onClick={() => g(async () => { await api('/settings', { method: 'PUT', body: cur }); setS(null); loadS(); })}>Guardar</button><span className="err">{err}</span></div></div>
    <div className="card"><h3>Feriados</h3><div className="row"><input type="date" onChange={(e) => setH({ ...h, date: e.target.value })} /><input placeholder="Nome" onChange={(e) => setH({ ...h, name: e.target.value })} />
      <select onChange={(e) => setH({ ...h, scope: e.target.value })}><option value="nacional">Nacional</option><option value="local">Local</option><option value="institucional">Institucional</option></select>
      <button className="btn" onClick={() => g(async () => { await api('/holidays', { method: 'POST', body: h }); loadH(); })}>Adicionar</button></div>
      <T rows={hol} cols={[['Data', (r) => r.date], ['Nome', (r) => r.name], ['Tipo', (r) => r.scope], ['', (r) => <button className="btn sm out" onClick={async () => { await api('/holidays/' + r.id, { method: 'DELETE' }); loadH(); }}>×</button>]]} /></div>
    <div className="card"><h3>Departamentos</h3><div className="row"><input placeholder="Novo departamento" value={dn} onChange={(e) => setDn(e.target.value)} /><button className="btn" onClick={() => g(async () => { await api('/departments', { method: 'POST', body: { name: dn } }); setDn(''); loadD(); })}>Adicionar</button></div>
      <T rows={deps} cols={[['Nome', (r) => r.name]]} /></div>
    <div className="card"><h3>Horários e turnos</h3><div className="row"><input placeholder="Nome" onChange={(e) => setC({ ...c, name: e.target.value })} /><input type="time" onChange={(e) => setC({ ...c, start_time: e.target.value })} /><input type="time" onChange={(e) => setC({ ...c, end_time: e.target.value })} />
      <input type="number" placeholder="Almoço (min)" style={{ width: 110 }} onChange={(e) => setC({ ...c, lunch_minutes: e.target.value })} /><input type="number" placeholder="Tolerância (min)" style={{ width: 120 }} onChange={(e) => setC({ ...c, tolerance_minutes: e.target.value })} />
      {DN.map((n, i) => <label key={n}><input type="checkbox" checked={days.includes(i)} onChange={() => setC({ ...c, work_days: (days.includes(i) ? days.filter((x) => x !== i) : [...days, i]).join(',') })} />{n}</label>)}
      <button className="btn" onClick={() => g(async () => { await api('/schedules', { method: 'POST', body: c }); loadC(); })}>Criar</button></div>
      <T rows={sch} cols={[['Nome', (r) => r.name], ['Horário', (r) => `${r.start_time}–${r.end_time}`], ['Tol.', (r) => r.tolerance_minutes], ['Dias', (r) => r.work_days]]} /></div>
    <div className="card"><h3>Escalas rotativas</h3><div className="row"><input placeholder="Nome (ex.: 2x2)" onChange={(e) => setRot({ ...rot, name: e.target.value })} /><input type="date" title="Início do ciclo" onChange={(e) => setRot({ ...rot, cycle_start: e.target.value })} />
      {rot.pattern.map((p, i) => <select key={i} value={p} onChange={(e) => setRot({ ...rot, pattern: rot.pattern.map((x, j) => (j === i ? e.target.value : x)) })}><option value="F">Folga</option>{sch.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>)}
      <button className="btn sm" onClick={() => setRot({ ...rot, pattern: [...rot.pattern, 'F'] })}>+ dia</button>
      <button className="btn" onClick={() => g(async () => { await api('/rotations', { method: 'POST', body: { ...rot, pattern: rot.pattern.join(',') } }); loadR(); })}>Criar escala</button></div>
      <T rows={rots} cols={[['Nome', (r) => r.name], ['Início', (r) => r.cycle_start], ['Ciclo (id horário / F)', (r) => r.pattern]]} /></div></div>);
}

export function Audit() {
  const [rows] = useLoad('/audit');
  return <T rows={rows} cols={[['Data (UTC)', (r) => r.created_at], ['Utilizador', (r) => r.user], ['Ação', (r) => r.action], ['Detalhe', (r) => r.detail], ['IP', (r) => r.ip]]} />;
}
