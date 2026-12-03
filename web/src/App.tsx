import { useCallback, useEffect, useRef, useState } from 'react';
import { nextActions } from '../../logic/logic.ts';
import { C, I, type Ctx, type State } from './parts.tsx';
import { Today } from './Today.tsx';
import { ClipDialog, Clips } from './Clips.tsx';
import { Calendar } from './Calendar.tsx';
import { Guide, HelpProvider, nextStep } from './Guide.tsx';
import { Accounts, Campaigns, Numbers } from './Screens.tsx';

const NAV = { today: 'Today', clips: 'Clips', calendar: 'Calendar', campaigns: 'Campaigns', numbers: 'Numbers', accounts: 'Accounts', guide: 'Guide' };
export function App() {
  const [s, setS] = useState<State | null>(null), [down, setDown] = useState(false), [now, setNow] = useState(Date.now()), [hash, setHash] = useState(location.hash.slice(1)), [clip, setClip] = useState<number | null>(null), [msg, setMsg] = useState(''), timer = useRef(0), seq = useRef(0);
  const toast = useCallback((m: string) => { setMsg(m); clearTimeout(timer.current); timer.current = window.setTimeout(() => setMsg(''), 4500); }, []);
  useEffect(() => {
    // Ask often, so anything Claude does from the command line shows up here by itself.
    const load = async () => { const n = ++seq.current; try { const r = await fetch('/api/state'); if (!r.ok) throw 0; const j = await r.json(); if (n === seq.current) { setHash(h => h || (nextStep(j.world) ? 'guide' : 'today')); setS(j); setDown(false); } } catch { if (n === seq.current) setDown(true); } setNow(Date.now()); };
    load(); const t = setInterval(load, 5000), h = () => { setHash(location.hash.slice(1) || 'today'); scrollTo(0, 0); }; addEventListener('hashchange', h); return () => { clearInterval(t); removeEventListener('hashchange', h); };
  }, []);
  const send = async (path: string, body: object, done?: string) => {
    try { const r = await fetch('/api/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), j = await r.json(); if (!r.ok) { toast(j.error); return null; } seq.current++; setS(j.state); setNow(Date.now()); if (done) toast(done); return j.result; }
    catch { setDown(true); toast('Clip Ops isn\'t running, so that wasn\'t saved.'); return null; }
  };
  if (!s) return <main style={{ padding: 40 }}>{down ? <><h1>Clip Ops isn't running</h1><p>Start it with “npm start” in its folder. This page will connect by itself.</p></> : 'Loading'}</main>;
  const ctx: Ctx = { s, now, toast, clip: setClip, act: (action, data = {}, done) => send('act', { action, data }, done), open: (what, id) => { send('open', { what, id }); }, go: h => { location.hash = h; } };
  const [screen, arg] = hash.split('/'), urgent = nextActions(s.world, now).filter(a => ['submit', 'finish_tiktok', 'post_yourself', 'pick_time', 'retry'].includes(a.kind)).length;
  const theme = () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; try { localStorage.clipTheme = t; } catch { /* private window */ } };
  return <C.Provider value={ctx}><HelpProvider><div className="shell"><nav className="nav" aria-label="Main"><div className="brand">Clip Ops</div>{Object.entries(NAV).map(([k, t]) => <button key={k} aria-current={screen === k ? 'page' : undefined} onClick={() => ctx.go(k)}><I n={k} />{t}{k === 'today' && urgent > 0 && <span className="count num">{urgent}</span>}</button>)}<div className="foot small quiet"><button onClick={theme} style={{ padding: '8px 0' }}>Switch light or dark</button></div></nav>
    <main>{down && <p className="state urgent" role="alert" style={{ marginBottom: 16 }}><I n="warn" />Clip Ops stopped. Changes won't be saved until it's running again.</p>}{screen === 'guide' ? <Guide /> : screen === 'clips' ? <Clips key={arg ?? ''} add={arg === 'add'} /> : screen === 'calendar' ? <Calendar /> : screen === 'campaigns' ? <Campaigns id={Number(arg)} /> : screen === 'numbers' ? <Numbers /> : screen === 'accounts' ? <Accounts /> : <Today />}</main></div>
    <ClipDialog id={clip} /><div className="toast" role="status" popover="manual" ref={e => { if (e) { try { e.hidePopover(); if (msg) e.showPopover(); } catch { /* already in that state */ } } }}>{msg}</div></HelpProvider></C.Provider>;
}
