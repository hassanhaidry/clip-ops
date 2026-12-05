import { useEffect, useState } from 'react';
import * as L from '../../logic/logic.ts';
import { Btn, Field, I, NAME, PLATS, Tag, clock, dayName, num, useApp, useCopy } from './parts.tsx';
import { Help, HelpButton } from './Guide.tsx';
import { RouteSelect } from './Clips.tsx';

const SECTIONS = { accounts: ['Your channels', 'link'], runs: ['Posting runs', 'night'], rewards: ['Content Rewards', 'cash'], devices: ['Devices', 'phone'], appearance: ['Appearance', 'sun'] } as const;
type Section = keyof typeof SECTIONS;

/** What a pasted profile link says: the platform, the name, and for YouTube the channel id when it's in there. */
export function readProfile(raw: string): { platform: L.Platform; handle: string; channelRef?: string } | null {
  const t = raw.trim(); if (!t) return null;
  let u: URL; try { u = new URL(/^https?:\/\//.test(t) ? t : 'https://' + t); } catch { return null; }
  const host = u.hostname.replace(/^(www|m)\./, ''), seg = u.pathname.split('/').filter(Boolean), id = /UC[\w-]{22}/.exec(u.pathname)?.[0];
  if (host === 'tiktok.com' && seg[0]?.startsWith('@') && seg[0].length > 1) return { platform: 'tiktok', handle: seg[0] };
  if (host === 'instagram.com' && seg[0] && !['p', 'reel', 'reels', 'stories', 'explore', 'accounts'].includes(seg[0])) return { platform: 'instagram', handle: '@' + seg[0] };
  if (host.endsWith('youtube.com')) { if (seg[0]?.startsWith('@') && seg[0].length > 1) return { platform: 'youtube', handle: seg[0], channelRef: id }; if (id) return { platform: 'youtube', handle: '', channelRef: id }; }
  return null;
}
const same = (a: string, b: string) => a.replace(/^@/, '').toLowerCase() === b.replace(/^@/, '').toLowerCase();

/** The theme lives on the page, so every switch tells the others. */
export function useTheme() {
  const [t, setT] = useState(document.documentElement.dataset.theme ?? 'dark');
  useEffect(() => { const f = () => setT(document.documentElement.dataset.theme ?? 'dark'); addEventListener('clip-theme', f); return () => removeEventListener('clip-theme', f); }, []);
  return [t, (next: string) => { document.documentElement.dataset.theme = next; try { localStorage.clipTheme = next; } catch { /* private window */ } dispatchEvent(new Event('clip-theme')); }] as const;
}

const Logo = ({ p }: { p: L.Platform }) => <span className={`plogo ${p}`} aria-hidden="true"><I n={p} /></span>;

function AccountForm({ a, init, done }: { a?: L.Account; init?: Partial<L.Account>; done: () => void }) {
  const { s: { world: w }, act } = useApp(), copy = useCopy(), known = [...new Map(w.accounts.filter(x => x.chromeName).map(x => [x.chromeName!, x.chromeProfile ?? ''])).entries()];
  const [f, setF] = useState({ platform: a?.platform ?? init?.platform ?? 'youtube', handle: a?.handle ?? init?.handle ?? '', chromeName: a?.chromeName ?? '', chromeProfile: a?.chromeProfile ?? '', campaignIds: a?.campaignIds ?? (w.campaigns.length === 1 ? [w.campaigns[0].id] : []) });
  return <form className="stack" onSubmit={e => { e.preventDefault(); act('account.save', { ...f, id: a?.id, route: a?.route, channelRef: a ? a.channelRef : init?.channelRef }, a ? 'Saved' : 'Channel added').then(r => r && done()); }}>
    <div className="nums"><Field label="Platform"><select className="field" disabled={!!a || !!init?.platform} value={f.platform} onChange={e => setF({ ...f, platform: e.target.value as L.Platform })}>{PLATS.map(p => <option key={p} value={p}>{NAME[p]}</option>)}</select></Field><Field label="Account name"><input className="field" required placeholder="@name" value={f.handle} onChange={e => setF({ ...f, handle: e.target.value })} /></Field><Field label="Chrome profile name"><input className="field" list="chrome-names" placeholder="The name you see in Chrome" value={f.chromeName} onChange={e => setF({ ...f, chromeName: e.target.value, chromeProfile: known.find(k => k[0] === e.target.value)?.[1] ?? (known.some(k => k[1] === f.chromeProfile) ? '' : f.chromeProfile) })} /><datalist id="chrome-names">{known.map(k => <option key={k[0]} value={k[0]} />)}</datalist></Field></div>
    <div className="stack tight"><Field label="Profile Path (once per Chrome profile, you can add it later)"><input className="field" placeholder="Paste it here" value={f.chromeProfile} onChange={e => setF({ ...f, chromeProfile: e.target.value })} /></Field><p className="row small quiet"><span>In that Chrome window, go to chrome://version and copy the line called Profile Path.</span><Btn icon="copy" onClick={() => copy('chrome://version', 'Copied. Paste it in that Chrome window.')}>Copy the address</Btn></p></div>
    <fieldset><legend className="small quiet">Campaigns it posts for</legend><div className="row">{w.campaigns.map(c => <label className="chip" key={c.id}><input type="checkbox" checked={f.campaignIds.includes(c.id)} onChange={e => setF({ ...f, campaignIds: e.target.checked ? [...f.campaignIds, c.id] : f.campaignIds.filter(x => x !== c.id) })} />{c.name}</label>)}</div></fieldset>
    <div className="row"><button className="btn main">{a ? 'Save' : 'Add this channel'}</button><Btn onClick={done}>Cancel</Btn></div></form>;
}

/** One channel: who it is, how it posts, and whether Content Rewards knows it. */
function Account({ a }: { a: L.Account }) {
  const { s: { world: w }, act, open } = useApp(), [edit, setEdit] = useState(false), linked = L.linkedOnWhop(a, w), vids = w.videos!.filter(x => x.accountId === a.id), posts = w.posts.filter(p => p.accountId === a.id), camps = a.campaignIds.map(x => w.campaigns.find(c => c.id === x)?.name).filter(Boolean);
  return <li className={`acc ${a.platform} ${edit ? 'open' : ''}`}><Logo p={a.platform} />
    <div className="body"><div className="row"><b className="handle">{a.handle}</b>{linked === null ? <Tag>Content Rewards not checked</Tag> : <Tag tone={linked ? 'good' : 'soon'} icon={linked ? 'check' : 'warn'}>{linked ? 'Linked on Content Rewards' : 'Not linked on Content Rewards'}</Tag>}</div>
      <p className="small quiet">{NAME[a.platform]} · {a.chromeName ? `Chrome profile ${a.chromeName}` : 'No Chrome profile yet'}{!a.chromeProfile && a.chromeName ? ', path missing' : ''} · {camps.length ? camps.join(', ') : 'No campaign'}</p>
      <p className="small">{posts.length ? `${num(posts.length)} post${posts.length > 1 ? 's' : ''} here` : 'Nothing posted yet'}{vids.length > 0 && <span className="quiet"> · {vids.filter(x => x.privacy === 'public').length} public on the channel, Claude looked {dayName(vids[0].seenAt, Date.now()).toLowerCase()} {clock(vids[0].seenAt)}</span>}</p>
      {edit ? <div className="editbox"><AccountForm a={a} done={() => setEdit(false)} /></div> : <div className="row"><RouteSelect a={a} save={route => act('account.save', { ...a, route }, 'Saved')} />{a.chromeProfile && <Btn onClick={() => open('channel', a.id)}>Test it</Btn>}</div>}</div>
    <div className="tools"><button className="icon" aria-label={`Edit ${a.handle}`} title="Edit" onClick={() => setEdit(!edit)}><I n="pencil" /></button><button className="icon danger" aria-label={`Remove ${a.handle}`} disabled={posts.length > 0} title={posts.length ? 'It has posts here, so it stays with their history' : 'Remove'} onClick={() => confirm(`Remove ${a.handle} from Clip Ops? Nothing changes on ${NAME[a.platform]}.`) && act('account.remove', { id: a.id }, 'Removed')}><I n="trash" /></button></div></li>;
}

/** Paste a profile link, then pick its Chrome profile and campaigns. */
function LinkAccount() {
  const { s: { world: w } } = useApp(), [v, setV] = useState(''), [found, setFound] = useState<ReturnType<typeof readProfile>>(null), [byHand, setByHand] = useState(false), seen = readProfile(v), dup = seen?.handle && w.accounts.find(a => a.platform === seen.platform && same(a.handle, seen.handle));
  const reset = () => { setFound(null); setByHand(false); setV(''); };
  if (found || byHand) return <section className="sheet stack linkbox"><div className="row between"><h2 className="row">{found && <Logo p={found.platform} />}{found ? `Almost there: ${found.handle || NAME[found.platform] + ' channel'}` : 'Add a channel by hand'}</h2><Btn icon="x" onClick={reset}>Cancel</Btn></div><p className="quiet">Pick the Chrome profile where it's signed in, and the campaigns it posts for. No password, ever.</p><AccountForm init={found ?? undefined} done={reset} /></section>;
  return <section className="sheet stack linkbox"><h2>Link another account</h2><p className="quiet">Paste the link to your YouTube, TikTok or Instagram profile.</p>
    <form className="linkrow" onSubmit={e => { e.preventDefault(); if (seen && !dup) setFound(seen); }}><span className="field linkin">{seen ? <Logo p={seen.platform} /> : <I n="link" />}<input aria-label="Profile link" value={v} onChange={e => setV(e.target.value)} placeholder="https://www.tiktok.com/@yourname" /></span><button className="btn main" disabled={!seen || !!dup}>Link account<I n="arrow" /></button></form>
    <p className="small quiet">{!v.trim() ? 'For example youtube.com/@name, tiktok.com/@name or instagram.com/name.' : dup ? `${dup.handle} is already here.` : seen ? `${NAME[seen.platform]}${seen.handle ? ' ' + seen.handle : ''}${seen.channelRef ? ', channel id found' : ''}` : 'That isn\'t a profile link yet.'} <button className="link quiet" onClick={() => setByHand(true)}>Add one by hand</button></p></section>;
}

function Setup() {
  const { s: { world: w } } = useApp(), go = (s: Section) => { location.hash = 'settings/' + s; };
  const steps: [string, boolean, Section][] = [['Channels added', w.accounts.length > 0, 'accounts'], ['Each has a Chrome profile', w.accounts.length > 0 && w.accounts.every(a => a.chromeName && a.chromeProfile), 'accounts'], ['Content Rewards sign-in', !!w.whop?.chromeProfile, 'rewards'], ['Linked on Content Rewards', w.accounts.length > 0 && w.accounts.every(a => L.linkedOnWhop(a, w)), 'rewards']], done = steps.filter(s => s[1]).length;
  return <section className="sheet stack"><div className="setuphead"><span className="plogo me"><I n="accounts" /></span><div><h2>Channel setup</h2><p className="small quiet">So Claude can post and submit for you.</p></div><div className="meter"><span className="small quiet">{done} of {steps.length} complete</span><b className="num">{Math.round(done / steps.length * 100)}%</b><i><i style={{ width: `${done / steps.length * 100}%` }} /></i></div></div>
    <div className="checks">{steps.map(([t, ok, s]) => <button key={t} className={`check ${ok ? 'ok' : ''}`} onClick={() => go(s)}><span className="tick">{ok ? <I n="check" /> : null}</span>{t}<I n="arrowup" /></button>)}</div></section>;
}

function WhopBox() {
  const { s: { world: w }, act, open } = useApp(), copy = useCopy(), x = w.whop, [edit, setEdit] = useState(false), [f, setF] = useState({ user: '', chromeName: '', chromeProfile: '' }), on = (k: keyof typeof f) => ({ className: 'field', value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const start = () => { setF({ user: x?.user ?? '', chromeName: x?.chromeName ?? '', chromeProfile: x?.chromeProfile ?? '' }); setEdit(true); };
  return <section className="sheet stack"><div className="row between"><h2>Content Rewards (Whop)</h2><div className="row">{!edit && x?.chromeProfile && <Btn icon="arrowup" onClick={() => open('whop')}>Linked accounts</Btn>}{!edit && x && <Btn onClick={start}>Edit</Btn>}</div></div>
    {edit ? <form className="stack" onSubmit={e => { e.preventDefault(); act('whop.save', f, 'Saved').then(r => r && setEdit(false)); }}><div className="nums"><Field label="Your name there"><input placeholder="Shown at the top right" {...on('user')} /></Field><Field label="Chrome profile name"><input placeholder="The name you see in Chrome" {...on('chromeName')} /></Field><Field label="Profile Path"><input required placeholder="Paste it here" {...on('chromeProfile')} /></Field></div><p className="row small quiet"><span>In the Chrome window where you're signed in, go to chrome://version and copy the line called Profile Path.</span><Btn icon="copy" onClick={() => copy('chrome://version', 'Copied. Paste it in that Chrome window.')}>Copy the address</Btn></p><div className="row"><button className="btn main">Save</button><Btn onClick={() => setEdit(false)}>Cancel</Btn></div></form>
      : !x?.chromeProfile ? <><p className="quiet">Where you submit links. Tell the app which Chrome profile you're signed in with.</p><div><Btn main onClick={start}>Set it up</Btn></div></>
      : <><dl className="pairs wide"><dt>Signed in as</dt><dd>{x.user ?? 'Not set'}</dd><dt>Chrome profile</dt><dd>{x.chromeName ?? x.chromeProfile}</dd><dt>Linked channels</dt><dd>{x.seenAt ? <><ul className="linked">{x.linked.map(l => <li key={l.platform + l.handle} className={`plat ${l.platform}`}>{l.handle}<span className="quiet">{NAME[l.platform]}</span></li>)}</ul>{!x.linked.length && 'None'}<span className="small quiet">Claude looked {dayName(x.seenAt, Date.now()).toLowerCase()}, {clock(x.seenAt)}</span></> : 'Not looked at yet'}</dd></dl>
        <button className="refer" onClick={() => open('whop')}><span className="plogo me"><I n="link" /></span><span><b>See your linked accounts on Content Rewards</b><span className="small quiet">Opens its Settings in your {x.chromeName ?? 'Content Rewards'} Chrome window. The Accounts tab lists every linked channel.</span></span><I n="arrowup" /></button>
        <label className="row"><input type="checkbox" checked={x.auto} onChange={e => act('whop.save', { auto: e.target.checked }, 'Saved')} /><span>Claude submits the links of clips I approved, and ticks “I've read the requirements” for me</span></label>
        <p className="small quiet">Linking a channel is yours to do, on that same Accounts tab. Then ask Claude to check your linked channels.</p></>}</section>;
}
function Devices() {
  const { s: { world: w }, open } = useApp(), say = { iphone: 'Claude works in the iPhone Mirroring window. Keep the phone locked and nearby.', ipad: 'Apple has no mirroring for iPad, so you tap Post on this one.', mac_chrome: 'Where your channels and Content Rewards are signed in.' };
  return <section className="sheet stack"><h2>Devices</h2><ul className="devlist">{w.devices!.map(d => <li key={d.id}><div className="row between"><h3>{d.name}</h3>{d.kind === 'ipad' ? <Tag>You use this one</Tag> : <Tag tone={d.ready ? 'good' : ''} icon={d.ready ? 'check' : undefined}>{d.kind === 'iphone' ? d.ready ? 'Mirroring is open' : 'Mirroring is closed' : d.ready ? 'Open' : 'Closed'}</Tag>}</div><p className="small quiet">{say[d.kind]}</p>{d.kind === 'iphone' && !d.ready && <Btn onClick={() => open('mirroring')}>Open iPhone Mirroring</Btn>}</li>)}</ul></section>;
}
/** The watchdog: Clip Ops starts a Claude run by itself when a post is coming up. */
function Runs() {
  const { s: { watch: x }, now, act, open } = useApp(), r0 = x.runs[0], busy = r0 && !r0.endedAt;
  const say = (r: typeof r0) => !r.endedAt ? 'Running now' : r.code === 0 ? 'Finished' : r.code == null ? 'Ended' : 'Stopped with a problem';
  return <section className="sheet stack"><h2>Posting runs</h2>
    <label className="chan nplan-on"><input type="checkbox" checked={x.on} onChange={e => act('watch.save', { on: e.target.checked }, e.target.checked ? 'Claude runs start by themselves again' : 'Claude runs won\'t start by themselves')} /><span><b>Start Claude by itself for each post</b><span className="small quiet"> Clip Ops wakes 10 minutes before a post's time and starts one Claude run, which posts it and submits the link. The Claude app doesn't need to be open, but keep the lid open and the channels' Chrome windows open.</span></span></label>
    <p className={busy ? 'where' : 'quiet'}>{busy ? <><I n="night" /><span>{`A run is going since ${clock(r0.startedAt)}: ${r0.why.join(', ')}.`}</span></> : x.next ? `Next run: ${dayName(x.next.at, now)}, ${clock(Math.max(x.next.at, now))}, to ${x.next.why[0].toLowerCase()}${x.next.why.slice(1)}.` : 'Nothing to post yet. Approve a clip with a time and a run is planned for it.'}</p>
    {x.runs.length > 0 && <><h3>Latest runs</h3><ul className="runlist">{x.runs.map((r, i) => <li key={r.id} className="row between"><span className="stack0"><span><b className="num">{dayName(r.startedAt, now)}, {clock(r.startedAt)}</b> <span className={r.endedAt && r.code ? 'urgent' : 'quiet'}>{say(r)}{r.endedAt ? ` after ${Math.max(1, Math.round((r.endedAt - r.startedAt) / 60000))} min` : ''}</span></span><span className="small quiet">{r.why.join(' · ')}</span></span><Btn onClick={() => open('runlog', i)}>Log</Btn></li>)}</ul></>}</section>;
}
function Appearance() {
  const [t, set] = useTheme();
  return <section className="sheet stack"><h2>Appearance</h2><div className="themes">{(['dark', 'light'] as const).map(k => <button key={k} className={`theme ${k}`} aria-pressed={t === k} onClick={() => set(k)}><span className="mini-ui"><i /><i /><i /></span><span className="row"><I n={k === 'dark' ? 'moon' : 'sun'} />{k === 'dark' ? 'Dark' : 'Light'}</span></button>)}</div><p className="small quiet">Movement on the screens stops when Reduce motion is on in your Mac's Accessibility settings.</p></section>;
}

export function Settings({ section }: { section?: string }) {
  const { s: { world: w } } = useApp(), now: Section = section && section in SECTIONS ? section as Section : 'accounts', links = w.accounts.length;
  return <><header className="head row between"><div><h1>Settings</h1><p className="quiet">No passwords are kept here.</p></div>{now === 'accounts' && <HelpButton id="accounts" />}</header>
    <div className="settings"><nav className="secnav" aria-label="Settings">{(Object.keys(SECTIONS) as Section[]).map(k => <button key={k} aria-current={now === k ? 'page' : undefined} onClick={() => { location.hash = 'settings/' + k; }}><I n={SECTIONS[k][1]} />{SECTIONS[k][0]}{k === 'accounts' && links > 0 && <span className="badge num">{links}</span>}</button>)}</nav>
      <div className="stack secbody" key={now}>{now === 'accounts' ? <><Help id="accounts" /><Setup /><section className="sheet stack"><div className="row between"><h2>Your channels</h2><span className="small quiet">{links} linked</span></div>{links ? <ul className="accs">{[...w.accounts].sort((a, b) => PLATS.indexOf(a.platform) - PLATS.indexOf(b.platform)).map(a => <Account key={a.id} a={a} />)}</ul> : <p className="empty">No channels yet. Paste one below.</p>}</section><LinkAccount /></>
        : now === 'runs' ? <Runs /> : now === 'rewards' ? <WhopBox /> : now === 'devices' ? <Devices /> : <Appearance />}</div></div></>;
}
