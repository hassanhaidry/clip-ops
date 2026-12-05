import { useState } from 'react';
import * as L from '../../logic/logic.ts';
import { Btn, Field, Frame, I, NAME, Plat, Tag, clock, dayName, num, useApp, useFind } from './parts.tsx';
import { Help, HelpButton } from './Guide.tsx';

const GAPS = [60, 90, 120, 150, 180, 240, 300, 360];
const hours = (m: number) => `${m / 60} hour${m === 60 ? '' : 's'}`;

/** The slot plan: which channels, how many slots each, and when. */
function Plan({ done }: { done: () => void }) {
  const { s: { world: w, night: n }, act } = useApp(), [f, setF] = useState(n), set = (o: Partial<L.Night>) => setF({ ...f, ...o }), bad = L.nightProblem(f);
  const order = (ids: number[]) => w.accounts.filter(a => ids.includes(a.id)).map(a => a.id), last = L.nightSlots(f, L.slotAt(Date.now(), 0, '00:00')).at(-1);
  return <form className="stack" onSubmit={e => { e.preventDefault(); act('night.save', f, f.on ? 'Night slots saved' : 'Night slots saved, but turned off').then(r => r && done()); }}>
    <label className="chan nplan-on"><input type="checkbox" checked={f.on} onChange={e => set({ on: e.target.checked })} /><span><b>Use night slots</b><span className="small quiet"> When you approve a clip, it can go straight into the next free slot.</span></span></label>
    <div className="nums"><Field label="First slot"><input className="field num" type="time" value={f.start} onChange={e => set({ start: e.target.value })} /></Field>
      <Field label="Slots per channel"><input className="field num" type="number" min={1} max={8} value={f.perChannel} onChange={e => set({ perChannel: Math.round(+e.target.value) })} /></Field>
      <Field label="Between a channel's slots"><select className="field" value={f.gapMin} onChange={e => set({ gapMin: +e.target.value })}>{GAPS.map(g => <option key={g} value={g}>{hours(g)}</option>)}</select></Field>
      <Field label="Between channels (min)"><input className="field num" type="number" min={5} max={60} step={5} value={f.staggerMin} onChange={e => set({ staggerMin: Math.round(+e.target.value) })} /></Field></div>
    <div><span className="small quiet">Channels, in the order they post. Leave out any channel on hold.</span><ul>{w.accounts.map(a => { const manual = L.routeFor(a, w.devices) === 'manual'; return <li className="chan" key={a.id}><input type="checkbox" id={`n${a.id}`} disabled={manual && !f.accountIds.includes(a.id)} checked={f.accountIds.includes(a.id)} onChange={e => set({ accountIds: order(e.target.checked ? [...f.accountIds, a.id] : f.accountIds.filter(x => x !== a.id)) })} /><label htmlFor={`n${a.id}`}><Plat a={a} /><span className="small quiet">{a.handle}{manual ? '. You post here yourself, so it can\'t have night slots.' : ''}</span></label><span /></li>; })}</ul></div>
    <p className={bad ? 'where urgent' : 'small quiet'}>{bad ? <><I n="warn" /><span>{bad}</span></> : `${f.accountIds.length * f.perChannel} posts a night, from ${f.start} to ${last ? clock(last.at) : f.start}. Posts that already have a time keep it.`}</p>
    <div className="row"><button className="btn main" disabled={!!bad}>Save night slots</button><Btn onClick={done}>Cancel</Btn></div></form>;
}

/** One slot's state, as the bars, the timeline dots and the channel pills show it. */
type Kind = 'out' | 'live' | 'wait' | 'fail' | 'free' | 'missed';
function kindOf(s: L.Slot, p: L.Post | null, now: number): Kind {
  if (!p) return s.at > now ? 'free' : 'missed';
  if (p.status === 'posted') return p.submittedAt ? 'out' : 'live';
  if (p.status === 'failed' || (p.status === 'queued' && L.timing(p, now) === 'late')) return 'fail';
  return 'wait';
}
const SAY: Record<Kind, string> = { out: 'out and submitted', live: 'live, link not submitted yet', wait: 'Claude posts it', fail: 'needs you', free: 'free', missed: 'passed, empty' };
const left = (t: number, now: number) => { const m = Math.max(1, Math.round((t - now) / L.MIN)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim(); };
/** "Speed 34" and "Start In A Small Community" from "Speed 34 - Start In A Small Community". */
const split = (t: string) => { const m = /^(.*?\d+)\s*-\s*(.+)$/.exec(t); return m ? [m[1], m[2]] : [t, '']; };

export function Night() {
  const { s: { world: w, night: n }, now, act, clip } = useApp(), { clipOf } = useFind(), [off, setOff] = useState(0), [edit, setEdit] = useState(!n.accountIds.length);
  const d0 = L.tonight(n, now), day = L.slotAt(d0, off, '00:00'), grid = L.nightSlots(n, day).map(s => { const p = L.inSlot(s, n, w.posts); return { s, p, k: kindOf(s, p, now), own: false }; });
  // Posts that go out during the night at a time of their own (a failed post given a new time, say) are shown too.
  const g0 = grid[0]?.s.at, g1 = grid.at(-1)?.s.at, used = new Set(grid.map(r => r.p?.id)), extra = g0 == null ? [] : w.posts.filter(p => p.dueAt != null && p.dueAt >= g0 && p.dueAt < g1! + L.LIMITS.lateMin * L.MIN && !used.has(p.id))
    .map(p => { const s: L.Slot = { accountId: p.accountId, at: p.dueAt!, round: -1 }; return { s, p, k: kindOf(s, p, now), own: true }; });
  const rows = [...grid, ...extra].sort((a, b) => a.s.at - b.s.at), ownAt = (r: typeof rows[number]) => !r.p && extra.find(x => x.s.accountId === r.s.accountId)?.s.at;
  const count = (...k: Kind[]) => rows.filter(r => k.includes(r.k)).length, out = count('out', 'live'), wait = count('wait'), empty = count('free'), fail = count('fail'), missed = count('missed'), posts = rows.filter(r => r.p).length;
  const waiting = L.fillNight(w, n, now), week = Array.from({ length: 7 }, (_, k) => { const d = L.slotAt(d0, k, '00:00'), sl = L.nightSlots(n, d); return { d, all: sl.length, in: sl.filter(s => L.inSlot(s, n, w.posts)).length }; });
  const open7 = Math.max(0, L.freeNightSlots(n, w, now, 7).length - waiting.length), acc = (id: number) => w.accounts.find(a => a.id === id);
  const first = g0, last = g1, phase = !first ? 'none' : now < first ? 'before' : now < last! + L.LIMITS.lateMin * L.MIN ? 'running' : 'done';
  const name = off === 0 ? 'Tonight' : dayName(day, now) === 'Tomorrow' ? 'Tomorrow night' : `${dayName(day, now)}, night`;
  const title = !n.on || !n.accountIds.length ? 'Set up your night slots.' : waiting.length ? `${waiting.length} approved clip${waiting.length > 1 ? 's' : ''} waiting for a slot.` : fail ? `${fail} post${fail > 1 ? 's' : ''} tonight need${fail > 1 ? '' : 's'} you.` : off === 0 && empty ? `${empty} free slot${empty > 1 ? 's' : ''} tonight. Approve clips to fill ${empty > 1 ? 'them' : 'it'}.` : off === 0 && phase === 'done' ? `Night finished: ${out} of ${posts} out.` : off === 0 ? `Tonight is full: ${posts} clips.` : `${name}: ${posts} clip${posts === 1 ? '' : 's'} for ${grid.length} slots.`;
  const tag = phase === 'before' ? `${name} · ${clock(first!)} – ${clock(last!)} · starts in ${left(first!, now)}` : phase === 'running' ? `Night running · ${clock(first!)} – ${clock(last!)}` : phase === 'done' ? `Night finished · ${clock(first!)} – ${clock(last!)}` : name;
  const big = phase === 'before' ? posts : out, bigSay = phase === 'before' ? 'clips in' : 'clips out';
  const done = rows.filter(r => r.k === 'out' || r.k === 'live' || r.k === 'missed' || (r.s.at <= now && r.k !== 'wait')), next = rows.filter(r => !done.includes(r));
  const line = (r: typeof rows[number]) => { const a = acc(r.s.accountId), c = r.p && clipOf(r.p), [code, rest] = c ? split(c.title) : ['', ''];
    return <li key={`${r.s.accountId}-${r.s.at}`} className={`nt-row k-${r.k}`}><span className="num nt-time">{clock(r.s.at)}</span><span className="nt-dot" aria-hidden="true" />
      {c ? <button className="nt-clip" onClick={() => clip(c.id)}><Frame c={c} /><span className="nt-txt"><span><b>{code}</b> <span className="quiet">{a?.handle.replace(/^@/, '')}</span></span><span className="small quiet">{r.p!.platformViews != null && `${num(r.p!.platformViews)} views · `}{rest.toUpperCase()}</span><span className={`small nt-say k-${r.k}`}>{SAY[r.k]}{r.own && <span className="quiet"> · own time, not a night slot</span>}</span></span></button>
        : <span className="nt-clip none"><span className="nt-ghost" aria-hidden="true" /><span className="nt-txt"><span className="quiet">{a?.handle.replace(/^@/, '')}</span><span className={`small nt-say k-${r.k}`}>{SAY[r.k]}{ownAt(r) ? <span className="quiet"> · this channel posts at {clock(ownAt(r) as number)} instead</span> : null}</span></span></span>}
      {r.p?.url ? <a className="btn nt-go" href={r.p.url} target="_blank" rel="noreferrer" aria-label={`Open ${c?.title} on ${a ? NAME[a.platform] : ''}`}>{a?.platform === 'youtube' ? 'YT' : a ? NAME[a.platform] : ''}<I n="arrowup" /></a> : <span />}</li>; };
  return <><header className="head row between"><div><h1>{title}</h1>{n.on && n.accountIds.length > 0 && <p className="quiet">{n.accountIds.length} channel{n.accountIds.length > 1 ? 's' : ''}, {n.perChannel} slot{n.perChannel > 1 ? 's' : ''} each, {n.gapMin / 60} hours apart, from {n.start}</p>}</div>
    <div className="row"><HelpButton id="night" /><Btn disabled={off <= -7} onClick={() => setOff(off - 1)}>Earlier</Btn>{off !== 0 && <Btn onClick={() => setOff(0)}>Tonight</Btn>}<Btn disabled={off >= 13} onClick={() => setOff(off + 1)}>Later</Btn><Btn icon="settings" onClick={() => setEdit(!edit)}>Change slots</Btn></div></header><Help id="night" />
    {edit || !n.accountIds.length ? <section className="sheet stack"><h2>Night slots</h2><Plan done={() => setEdit(false)} /></section> : <>
      {!n.on && <p className="state soon" style={{ marginBottom: 16 }}><I n="warn" />Night slots are off, so approved clips don't go into them. Turn them on under Change slots.</p>}
      <div className="ntop">
        <section className="sheet nhero" aria-label={tag}><div className="row between"><span className={`nphase ${phase}`}><i />{tag}</span></div>
          <div className="nbig"><b className="num">{big}</b><span className="num quiet">/{phase === 'before' ? grid.length : posts}</span><span className="nbig-say">{bigSay}<br /><span className="quiet">{phase === 'done' && out === posts ? 'all out' : `${empty} empty`}</span></span></div>
          <div className="nbars" role="img" aria-label={`${out} out, ${wait} waiting, ${empty} empty${fail ? `, ${fail} need you` : ''}`}>{rows.map(r => <i key={`${r.s.accountId}-${r.s.at}`} className={`k-${r.k}${r.own ? ' own' : ''}`} title={`${clock(r.s.at)} ${acc(r.s.accountId)?.handle}: ${r.p ? clipOf(r.p).title + ', ' : ''}${SAY[r.k]}`} />)}</div>
          <p className="nlegend small">{out > 0 && <span className="k-out"><i />{out} out</span>}{wait > 0 && <span className="k-wait"><i />{wait} waiting</span>}{fail > 0 && <span className="k-fail"><i />{fail} need you</span>}{empty > 0 && <span className="k-free"><i />{empty} empty</span>}{missed > 0 && <span className="k-missed"><i />{missed} passed empty</span>}</p></section>
        <section className="sheet stack nweekcard"><div className="row between"><h2>Next 7 nights</h2><span className="small quiet num">{open7} to fill</span></div><ul className="nweek">{week.map((x, k) => <li key={x.d}><button className={k === off ? 'on' : ''} aria-pressed={k === off} onClick={() => setOff(k)}><span className="small">{k === 0 ? 'Tonight' : dayName(x.d, now)}</span><i><i style={{ width: `${x.all ? x.in / x.all * 100 : 0}%` }} /></i><span className="num small">{x.in}/{x.all}</span></button></li>)}</ul></section></div>
      {waiting.length > 0 && n.on && <section className="sheet stack" style={{ marginTop: 16 }}><div className="row between"><h2>Waiting for a slot</h2><Btn main icon="night" onClick={() => act('night.fill', {}, `${waiting.length} clip${waiting.length > 1 ? 's' : ''} put in night slots`)}>{`Put ${waiting.length} in the next free slots`}</Btn></div>
        <ul className="nwait">{waiting.map(x => { const c = w.clips.find(k => k.id === x.clipId)!, a = acc(x.accountId)!; return <li key={`${x.clipId}-${x.accountId}`}><button className="card" onClick={() => clip(c.id)}><Frame c={c} size="s" /><span className="txt"><b>{c.title}</b><span className="small"><Plat a={a} /> {a.handle}</span><span className="small quiet num">{dayName(x.at, now)}, {clock(x.at)}</span></span></button></li>; })}</ul><p className="small quiet">Approved clips with no time yet. Each goes to its own channel, or to the first free one if it has none.</p></section>}
      <div className="nmain">
        <section aria-label={`Timeline, ${grid.length} slots`}><h2 className="ncap">Timeline <span className="quiet small">{grid.length} slots{extra.length > 0 && ` + ${extra.length} at their own time`}</span></h2><div className="sheet ntl">
          {!rows.length ? <p className="empty">No channels have night slots.</p> : <>{done.length > 0 && <><h3 className="ngroup">Done</h3><ol className="nt">{done.map(line)}</ol></>}{next.length > 0 && <><h3 className="ngroup">Coming up</h3><ol className="nt">{next.map(line)}</ol></>}</>}</div></section>
        <section aria-label="By channel"><h2 className="ncap">By channel <span className="quiet small">{n.perChannel} slot{n.perChannel > 1 ? 's' : ''} · {n.gapMin / 60} h apart</span></h2><div className="sheet nbych"><table><thead><tr><th>Channel</th>{Array.from({ length: n.perChannel }, (_, k) => <th key={k} className="c">{k + 1}.</th>)}{extra.length > 0 && <th className="c">Own time</th>}</tr></thead>
          <tbody>{n.accountIds.map(id => <tr key={id}><th scope="row">{acc(id)?.handle.replace(/^@/, '')}</th>{grid.filter(r => r.s.accountId === id).map(r => <td key={r.s.at} className="c">{r.p ? <button className={`npill k-${r.k}`} onClick={() => clip(r.p!.clipId)} title={`${clipOf(r.p).title}: ${SAY[r.k]}`}><i />{clock(r.s.at)}</button> : <span className={`npill k-${r.k}`} title={SAY[r.k]}><i />{clock(r.s.at)}</span>}</td>)}{extra.length > 0 && <td className="c">{extra.filter(r => r.s.accountId === id).map(r => <button key={r.p.id} className={`npill k-${r.k}`} onClick={() => clip(r.p.clipId)} title={`${clipOf(r.p).title}: ${SAY[r.k]}, own time`}><i />{clock(r.s.at)}</button>)}</td>}</tr>)}</tbody></table>
          <p className="nlegend small"><span className="k-out"><i />out</span><span className="k-wait"><i />waiting</span><span className="k-free"><i />free</span></p></div></section></div></>}</>;
}
