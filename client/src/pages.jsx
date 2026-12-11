import { useEffect, useState } from 'react';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { api, upload, fileBlob } from './api.js';

export const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) : '—');
export const T = ({ cols, rows }) => (<div className="scroll"><table><thead><tr>{cols.map(([h]) => <th key={h}>{h}</th>)}</tr></thead>
  <tbody>{rows.map((r, i) => <tr key={r.id ?? i}>{cols.map(([h, f]) => <td key={h}>{f(r)}</td>)}</tr>)}</tbody></table></div>);
export const useLoad = (path, init = []) => { const [d, setD] = useState(init); const load = () => api(path).then(setD).catch(() => {}); useEffect(() => { load(); }, [path]); return [d, load]; };
const Chart = ({ title, children }) => <div className="card" style={{ height: 270 }}><small>{title}</small><ResponsiveContainer width="100%" height="90%">{children}</ResponsiveContainer></div>;
export const LABEL = { pontual: 'Pontual', atrasado: 'Atrasado', ausente: 'Ausente', pendente: 'Pendente', descanso: 'Descanso', feriado: 'Feriado', ferias: 'Férias', licenca: 'Licença', falta: 'Falta justificada',
  saida_registada: 'Saída registada', saida_antecipada: 'Saída antecipada', approved: 'Aprovada', rejected: 'Rejeitada' };
export const Badge = ({ s }) => <span className={'badge ' + s}>{LABEL[s] || s}</span>;

export function Dashboard() {
  const [d, setD] = useState(null);
  useEffect(() => { const f = () => api('/dashboard').then(setD).catch(() => {}); f(); const t = setInterval(f, 15000); return () => clearInterval(t); }, []);
  if (!d) return <p>A carregar…</p>;
  const E = d.employees, sum = (k) => E.reduce((a, e) => a + e[k], 0), exp = sum('expected');
  const cards = [['Funcionários', d.total], ['Ativos', d.active], ['Presentes hoje', d.presentToday], ['Ausentes / sem entrada', d.absentToday], ['Atrasados hoje', d.lateToday], ['Sem saída', d.noCheckOut],
    ['Faltas no mês', sum('unjustified')], ['Assiduidade', (exp ? Math.min(100, Math.round(sum('present') / exp * 1000) / 10) : 100) + '%'], ['Horas trabalhadas', (sum('worked_min') / 60).toFixed(1)],
    ['Horas extra', (sum('overtime_min') / 60).toFixed(1)], ['Saídas antecipadas', sum('early')]];
  const dep = Object.values(E.reduce((m, e) => { const k = e.department || '—'; (m[k] ||= { name: k, ex: 0, pr: 0 }); m[k].ex += e.expected; m[k].pr += e.present; return m; }, {})).map((x) => ({ name: x.name, pct: x.ex ? Math.min(100, Math.round(x.pr / x.ex * 100)) : 100 }));
  const top = [...E].sort((a, b) => b.late_count + b.unjustified - a.late_count - a.unjustified).slice(0, 6).map((e) => ({ name: e.name, atrasos: e.late_count, faltas: e.unjustified }));
  const hours = E.map((e) => ({ name: e.name, horas: +(e.worked_min / 60).toFixed(1) }));
  return (<><div className="cards">{cards.map(([k, v]) => <div className="card" key={k}><small>{k}</small><b>{v}</b></div>)}</div>
    <div className="two">
      <Chart title="Assiduidade diária (últimos 7 dias)"><BarChart data={d.last7}><XAxis dataKey="day" /><YAxis allowDecimals={false} /><Tooltip /><Legend /><Bar dataKey="presentes" name="Presenças" fill="#2563eb" /><Bar dataKey="atrasos" name="Atrasos" fill="#f59e0b" /></BarChart></Chart>
      <Chart title="Evolução mensal"><LineChart data={d.monthly}><XAxis dataKey="mes" /><YAxis allowDecimals={false} /><Tooltip /><Legend /><Line dataKey="presentes" name="Presenças" stroke="#2563eb" /><Line dataKey="atrasos" name="Atrasos" stroke="#f59e0b" /></LineChart></Chart>
      <Chart title="Assiduidade por departamento (%)"><BarChart data={dep}><XAxis dataKey="name" /><YAxis domain={[0, 100]} /><Tooltip /><Bar dataKey="pct" name="%" fill="#16a34a" /></BarChart></Chart>
      <Chart title="Mais atrasos e faltas"><BarChart data={top}><XAxis dataKey="name" /><YAxis allowDecimals={false} /><Tooltip /><Legend /><Bar dataKey="atrasos" fill="#f59e0b" /><Bar dataKey="faltas" fill="#dc2626" /></BarChart></Chart>
      <Chart title="Horas trabalhadas por funcionário (mês)"><BarChart data={hours}><XAxis dataKey="name" /><YAxis /><Tooltip /><Bar dataKey="horas" fill="#8b5cf6" /></BarChart></Chart>
    </div></>);
}

export function Daily({ role }) {
  const [rows, load] = useLoad('/attendance/today'), [q, setQ] = useState(''), [msg, setMsg] = useState('');
  useEffect(() => { const t = setInterval(load, 15000); return () => clearInterval(t); }, []);
  const act = async (id, k) => { setMsg(''); try { await api('/attendance/' + k, { method: 'POST', body: { employee_id: id } }); } catch (e) { setMsg(e.message); } load(); };
  const can = role === 'operator' || role === 'admin';
  return (<><div className="row"><input placeholder="Pesquisar nome, código, departamento" value={q} onChange={(e) => setQ(e.target.value)} /><span className="err">{msg}</span></div>
    <T rows={rows.filter((r) => (r.name + r.code + (r.department || '')).toLowerCase().includes(q.toLowerCase()))} cols={[['', (r) => <AuthImg src={r.photo_url} />], ['Código', (r) => r.code], ['Nome', (r) => r.name], ['Dept.', (r) => r.department],
      ['Previsto', (r) => `${r.start_time}–${r.end_time}`], ['Entrada', (r) => hhmm(r.check_in)], ['Saída', (r) => hhmm(r.check_out)], ['Estado', (r) => <Badge s={r.status} />],
      ['', (r) => can && (!r.check_in ? <button className="btn" onClick={() => act(r.id, 'check-in')}>CHECK-IN</button> : !r.check_out ? <button className="btn out" onClick={() => act(r.id, 'check-out')}>CHECK-OUT</button> : '✓')]]} /></>);
}

export function AuthImg({ src, size = 32 }) {
  const [u, setU] = useState(null);
  useEffect(() => { let x; if (src) fileBlob(src).then((b) => { x = URL.createObjectURL(b); setU(x); }).catch(() => {}); return () => x && URL.revokeObjectURL(x); }, [src]);
  return u ? <img src={u} width={size} height={size} alt="" style={{ borderRadius: '50%', objectFit: 'cover' }} /> : <span style={{ display: 'inline-block', width: size, height: size, borderRadius: '50%', background: 'var(--line)' }} />;
}

export function Employees({ role }) {
  const [rows, load] = useLoad('/employees'), [deps] = useLoad('/departments'), [sch] = useLoad('/schedules'), [rots] = useLoad('/rotations'), [f, setF] = useState({ code: '', name: '' }), [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value }), adm = role === 'admin';
  const add = async () => { try { await api('/employees', { method: 'POST', body: f }); setF({ code: '', name: '' }); setErr(''); load(); } catch (e) { setErr(e.message); } };
  const put = async (id, body) => { try { await api('/employees/' + id, { method: 'PUT', body }); setErr(''); load(); } catch (e) { setErr(e.message); } };
  const photo = async (id, file) => { try { await put(id, { photo_url: await upload(file) }); } catch (e) { setErr(e.message); } };
  return (<>{adm && <div className="row"><input placeholder="Código" value={f.code} onChange={set('code')} /><input placeholder="Nome completo" value={f.name} onChange={set('name')} />
    <input placeholder="Cargo" onChange={set('position')} /><input placeholder="Telefone" onChange={set('phone')} /><input placeholder="E-mail" onChange={set('email')} /><input type="date" title="Data de admissão" onChange={set('hired_at')} />
    <select onChange={set('department_id')}><option value="">Departamento</option>{deps.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
    <select onChange={set('schedule_id')}><option value="">Horário</option>{sch.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
    <button className="btn" onClick={add}>Adicionar</button></div>}<span className="err">{err}</span>
    <T rows={rows} cols={[['Foto', (r) => <><AuthImg src={r.photo_url} />{adm && <input type="file" accept="image/png,image/jpeg,image/webp" style={{ width: 90 }} onChange={(e) => photo(r.id, e.target.files[0])} />}</>],
      ['Código', (r) => r.code], ['Nome', (r) => r.name], ['Cargo', (r) => r.position], ['Departamento', (r) => r.department],
      ['Horário', (r) => adm ? <select value={r.schedule_id || ''} onChange={(e) => put(r.id, { schedule_id: +e.target.value })}>{sch.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select> : r.schedule],
      ['Escala rotativa', (r) => adm ? <><select value={r.rotation_id || 0} onChange={(e) => put(r.id, { rotation_id: +e.target.value })}><option value={0}>— horário fixo —</option>{rots.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        {r.rotation_id && <input type="number" title="Deslocamento no ciclo (dias)" style={{ width: 60 }} defaultValue={r.rotation_offset} onBlur={(e) => put(r.id, { rotation_offset: +e.target.value })} />}</> : r.rotation],
      ['Estado', (r) => adm ? <select value={r.status} onChange={(e) => put(r.id, { status: e.target.value })}><option value="active">Ativo</option><option value="inactive">Inativo</option><option value="suspended">Suspenso</option></select> : r.status]]} /></>);
}

const fmtH = (m) => (m / 60).toFixed(1);
export function Reports() {
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 8) + '01'), [to, setTo] = useState(new Date().toISOString().slice(0, 10)), [emp, setEmp] = useState('');
  const [emps] = useLoad('/employees'), [sum, setSum] = useState([]), [rec, setRec] = useState([]), [st] = useLoad('/settings', {});
  const load = async () => { const q = `?from=${from}&to=${to}${emp ? '&employee_id=' + emp : ''}`; setSum(await api('/reports/summary' + q)); setRec(await api('/reports/attendance' + q)); };
  useEffect(() => { load(); }, []);
  const S = sum.map((e) => ({ Código: e.code, Nome: e.name, Departamento: e.department || '', 'Dias previstos': e.expected, Presenças: e.present, 'Faltas injust.': e.unjustified, 'Faltas just.': e.justified,
    'Férias/Licença': e.excused, Atrasos: e.late_count, 'Min. atraso': e.late_minutes, 'Saídas antec.': e.early, 'Horas': +fmtH(e.worked_min), 'Horas extra': +fmtH(e.overtime_min), 'Assiduidade %': e.pct }));
  const R = rec.map((r) => ({ Data: r.work_date, Código: r.code, Nome: r.name, Entrada: hhmm(r.check_in), Saída: hhmm(r.check_out), 'Atraso (min)': r.late_minutes, 'Trabalhado (min)': r.worked_minutes ?? '', 'Extra (min)': r.overtime_minutes }));
  const dl = (name, blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); };
  const csv = () => { const rows = emp ? R : S; if (!rows.length) return; const c = Object.keys(rows[0]); dl('assiduidade.csv', new Blob([[c.join(';'), ...rows.map((r) => c.map((k) => JSON.stringify(r[k] ?? '')).join(';'))].join('\n')], { type: 'text/csv' })); };
  const xlsx = () => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(S), 'Resumo'); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(R), 'Registos'); XLSX.writeFile(wb, 'assiduidade.xlsx'); };
  const pdf = async () => {
    const d = new jsPDF({ orientation: 'landscape' }), user = JSON.parse(localStorage.getItem('user') || '{}');
    let x = 14;
    if (st.logo) try { const b = await fileBlob(st.logo), data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }); d.addImage(data, b.type.includes('png') ? 'PNG' : b.type.includes('webp') ? 'WEBP' : 'JPEG', 14, 6, 18, 18); x = 36; } catch { /* sem logótipo */ }
    d.setFontSize(16); d.text(st.company || 'Empresa', x, 14); d.setFontSize(10); d.text([st.address, st.contacts].filter(Boolean).join(' · '), x, 20);
    d.setFontSize(13); d.text(`Relatório de assiduidade${emp ? ' individual' : ''}`, 14, 30); d.setFontSize(10); d.text(`Período: ${from} a ${to}`, 14, 36);
    autoTable(d, { startY: 40, head: [Object.keys(S[0] || {})], body: S.map(Object.values), styles: { fontSize: 7 } });
    if (emp && R.length) autoTable(d, { head: [Object.keys(R[0])], body: R.map(Object.values), styles: { fontSize: 7 } });
    const y = d.lastAutoTable.finalY + 14; d.text(`Emitido em ${new Date().toLocaleString('pt-PT')} por ${user.name || ''}`, 14, y);
    d.text('Assinatura: ______________________', 14, y + 18); d.text('Carimbo:', 140, y + 18); d.save('assiduidade.pdf');
  };
  return (<><div className="row"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
    <select value={emp} onChange={(e) => setEmp(e.target.value)}><option value="">Todos os funcionários</option>{emps.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
    <button className="btn" onClick={load}>Consultar</button><button className="btn" onClick={pdf}>PDF</button><button className="btn" onClick={xlsx}>Excel</button><button className="btn" onClick={csv}>CSV</button><button className="btn" onClick={() => window.print()}>Imprimir</button></div>
    <T rows={S} cols={Object.keys(S[0] || {}).map((k) => [k, (r) => r[k]])} />
    <h3>Registos</h3><T rows={R} cols={Object.keys(R[0] || {}).map((k) => [k, (r) => r[k]])} /></>);
}
