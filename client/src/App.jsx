import { useEffect, useState } from 'react';
import { api, getToken } from './api.js';
import { Dashboard, Daily, Employees, Reports } from './pages.jsx';
import { Calendar, Absences, Corrections, Notifications, Users, Settings, Audit } from './pages2.jsx';

function Login({ onOk }) {
  const reset = new URLSearchParams(location.search).get('reset');
  const [f, setF] = useState({ email: '', password: '' }), [err, setErr] = useState(''), [mode, setMode] = useState(reset ? 'reset' : 'login');
  const go = async () => {
    try {
      if (mode === 'login') { const r = await api('/auth/login', { method: 'POST', body: f }); localStorage.setItem('token', r.token); localStorage.setItem('user', JSON.stringify(r.user)); onOk(r.user); }
      else if (mode === 'forgot') { await api('/auth/forgot', { method: 'POST', body: { email: f.email } }); setErr('Se o e-mail existir, enviámos um link de recuperação.'); }
      else { await api('/auth/reset', { method: 'POST', body: { token: reset, password: f.password } }); history.replaceState({}, '', '/'); setMode('login'); setErr('Palavra-passe alterada. Faça login.'); }
    } catch (e) { setErr(e.message); }
  };
  return (<div className="login card"><h2>Assiduidade</h2>
    {mode !== 'reset' && <input placeholder="E-mail" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}
    {mode !== 'forgot' && <input type="password" placeholder={mode === 'reset' ? 'Nova palavra-passe (mín. 8)' : 'Palavra-passe'} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && go()} />}
    <button className="btn" onClick={go}>{{ login: 'Entrar', forgot: 'Enviar link', reset: 'Guardar' }[mode]}</button>
    {mode === 'login' && <a href="#" onClick={(e) => { e.preventDefault(); setMode('forgot'); setErr(''); }}>Esqueci a palavra-passe</a>}
    {mode === 'forgot' && <a href="#" onClick={(e) => { e.preventDefault(); setMode('login'); setErr(''); }}>Voltar</a>}<span className="err">{err}</span></div>);
}

export default function App() {
  const [user, setUser] = useState(getToken() ? JSON.parse(localStorage.getItem('user') || 'null') : null);
  const [tab, setTab] = useState('daily'), [dark, setDark] = useState(matchMedia('(prefers-color-scheme: dark)').matches), [unread, setUnread] = useState(0);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, [dark]);
  useEffect(() => { if (!user) return; const f = () => api('/notifications').then((d) => setUnread(d.unread)).catch(() => {}); f(); const t = setInterval(f, 30000); return () => clearInterval(t); }, [user]);
  if (!user) return <Login onOk={(u) => { setUser(u); setTab(u.role === 'operator' ? 'daily' : 'dash'); }} />;
  const r = user.role, mgr = r !== 'operator';
  const tabs = [...(mgr ? [['dash', 'Dashboard']] : []), ['daily', 'Controlo diário'], ['emp', 'Funcionários'], ['cal', 'Calendário'], ['abs', 'Faltas e justificações'], ['cor', 'Correções'],
    ...(mgr ? [['rep', 'Relatórios']] : []), ['not', 'Notificações'], ...(r === 'admin' ? [['usr', 'Utilizadores']] : []), ...(mgr ? [['aud', 'Auditoria']] : []), ...(r === 'admin' ? [['cfg', 'Configurações']] : [])];
  const page = { dash: <Dashboard />, daily: <Daily role={r} />, emp: <Employees role={r} />, cal: <Calendar />, abs: <Absences role={r} />, cor: <Corrections role={r} />, rep: <Reports />,
    not: <Notifications onRead={() => setUnread(0)} />, usr: <Users />, aud: <Audit />, cfg: <Settings /> }[tab];
  return (<div className="layout"><nav className="side"><h2>Assiduidade</h2>
    {tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on bell' : 'bell'} onClick={() => setTab(k)}>{l}{k === 'not' && unread > 0 && <i>{unread}</i>}</button>)}
    <button onClick={() => setDark(!dark)}>{dark ? '☀ Tema claro' : '🌙 Tema escuro'}</button><button onClick={() => { localStorage.clear(); setUser(null); }}>Sair ({user.name})</button></nav>
    <main className="main">{page}</main></div>);
}
