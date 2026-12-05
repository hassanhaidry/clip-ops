import { createContext, useContext, useState, type ReactNode } from 'react';
import type * as L from '../../logic/logic.ts';
import { isDuplicate } from '../../logic/logic.ts';
import { Btn, I, Tag, useApp, useCopy } from './parts.tsx';

// ---------- A short how-to on each screen. Shows until you close it, and comes back when you ask. ----------
const HELP: Record<string, { title: string; steps: [string, string][] }> = {
  today: { title: 'Your list for right now', steps: [['Start at the top', 'Do next puts whatever runs out first at the top.'], ['Watch the stripes', 'Each block is a post. Its striped tail is the time left to submit the link.'], ['Check the money', 'See what\'s paid, what\'s approved and what\'s still in review.']] },
  clips: { title: 'Every clip, from idea to payout', steps: [['Save the video', 'New videos in the campaign\'s folder show up in Your review by themselves.'], ['Approve it', 'Watch it, check the rules, then pick channels and a time. The rest is Claude\'s.'], ['Look for red', 'If Claude gets stuck, the clip comes back to Your review in red with what to fix.'], ['Open the chat', 'A clip shows the Claude chat it\'s in. Click it to go there.']] },
  calendar: { title: 'When each clip goes out', steps: [['Point at a post', 'You see the video, its caption and where it is. Click to open it.'], ['Drag to move it', 'To another day, or onto a free time. “Change time” takes any time you like.'], ['Claude posts it', 'Locking the screen is fine. Keep the lid open, the Mac plugged in, and Claude and Chrome open.']] },
  night: { title: 'A fixed posting grid, every night', steps: [['Set the slots once', 'Pick the channels, how many slots each, and when the first one is. Channels post a few minutes apart, one upload at a time.'], ['Approve into a slot', 'Approve a clip for the next night slot. The app picks the channel with the earliest free slot that doesn\'t have it.'], ['Claude does the rest', 'At each slot Claude posts it and submits the link. Keep the Mac on, plugged in, with the lid open.']] },
  campaigns: { title: 'What each campaign wants and pays', steps: [['Add a campaign', 'Paste its link and the whole brief.'], ['Get the rules in', 'Ask Claude to read the brief, or type the rules yourself.'], ['Confirm them', 'Every clip is checked against these rules. None can be approved until you confirm.']] },
  channels: { title: 'How every channel is doing', steps: [['Look at the cards', 'Each one is a YouTube channel. Click it to see only its videos.'], ['Sort the videos', 'Newest, most views, or what grew most in 24 hours.'], ['Check when you want', 'It only checks when you press the button, or once when Claude posts a new batch. YouTube\'s public count can run a little behind Studio.']] },
  numbers: { title: 'Their count against yours', steps: [['Enter the views', 'YouTube\'s come in by themselves. Open a submitted clip to type TikTok\'s or Instagram\'s, and what Content Rewards counted.'], ['Look for amber', 'It marks posts where the two counts are more than 10% apart.'], ['Add each payment', 'Compare what you expected with what reached you.']] },
  accounts: { title: 'The channels you post to', steps: [['Add each channel', 'Just its name and campaigns. Never a password.'], ['Set its Chrome profile', 'So “Open YouTube” opens the window where that channel is signed in.'], ['Set up Content Rewards', 'Give its Chrome profile, link your channels there, and choose if Claude submits.']] },
  review: { title: 'Check it, then send it', steps: [['Watch it', 'Claude checked the rules while making it, and the app checked the caption. You only see a rule if one needs your eye.'], ['Pick channels and a time', 'Untick any channel that shouldn\'t get it.'], ['Approve', 'Claude posts only what you approved. The caption is locked after this.']] },
  posting: { title: 'Post it, then submit the link', steps: [['Give it a time', 'Claude posts it in your Chrome at that time.'], ['Or post it yourself', 'Paste the link and say when, so the countdown is right.'], ['Submit on Whop', 'Copy the link, add it to the campaign, then mark it submitted.']] },
};
const read = (): string[] => { try { return JSON.parse(localStorage.clipHelpSeen ?? '[]'); } catch { return []; } };
const H = createContext<{ seen: string[]; set: (id: string, seen: boolean) => void }>(null!);
export function HelpProvider({ children }: { children: ReactNode }) {
  const [seen, setSeen] = useState(read);
  const set = (id: string, on: boolean) => { const n = on ? [...new Set([...seen, id])] : seen.filter(x => x !== id); setSeen(n); try { localStorage.clipHelpSeen = JSON.stringify(n); } catch { /* private window */ } };
  return <H.Provider value={{ seen, set }}>{children}</H.Provider>;
}
export function HelpButton({ id }: { id: string }) { const h = useContext(H); return h.seen.includes(id) ? <Btn icon="ask" onClick={() => h.set(id, false)}>How this works</Btn> : null; }
export function Help({ id }: { id: string }) {
  const h = useContext(H), t = HELP[id]; if (h.seen.includes(id)) return null;
  return <section className="help" aria-label={`How this works: ${t.title}`}><div className="row between"><h2>{t.title}</h2><Btn icon="check" onClick={() => h.set(id, true)}>Got it</Btn></div><ol>{t.steps.map(([a, b]) => <li key={a}><b>{a}</b><span>{b}</span></li>)}</ol></section>;
}

// ---------- Where you are, worked out from what's really in the database ----------
export interface Step { title: string; text: string; done: boolean; button: string; to: string | number; say?: string }
export function firstRun(w: L.World): Step[] {
  const camp = w.campaigns.find(c => c.status === 'active') ?? w.campaigns[0], live = w.campaigns.some(c => c.status === 'active' && c.rules.length > 0 && c.rules.every(r => r.confirmed)), name = camp?.name;
  const clip = [...w.clips].reverse().find(c => c.status === 'review' && !isDuplicate(c, w)) ?? w.clips.find(c => w.posts.some(p => p.clipId === c.id && !p.submittedAt)) ?? w.clips.find(c => w.posts.some(p => p.clipId === c.id)), at = clip?.id ?? 'clips', some = (f: (p: L.Post) => unknown) => w.posts.some(p => f(p));
  return [
    { title: camp ? `Confirm the ${name} rules` : 'Add your first campaign', text: camp ? 'Read them against the brief, fix what\'s wrong, then confirm.' : 'Paste its link and brief, then add the rules.', done: live, button: camp ? 'Read the rules' : 'Add a campaign', to: camp ? `campaigns/${camp.id}` : 'campaigns' },
    { title: 'Add your channels', text: `The YouTube, TikTok and Instagram accounts you post ${name ? name + ' ' : ''}clips to.`, done: w.accounts.some(a => a.campaignIds.length), button: 'Add a channel', to: 'accounts' },
    { title: 'Bring in a finished video', text: `Pick one from the ${name ?? 'campaign'} folder, or ask Claude to make one.`, done: w.clips.some(c => c.hasFile) || w.posts.length > 0, button: 'Add a clip', to: 'clips/add', say: `Make one ${name ? name + ' ' : ''}clip and add it to Clip Ops` },
    { title: 'Approve it for your channels', text: 'Watch it, check the rules, then pick where and when it goes out.', done: w.posts.length > 0, button: 'Review the clip', to: at },
    { title: 'Give it a time', text: 'Claude posts it then. The 30-minute countdown starts at that moment.', done: some(p => p.postedAt || p.dueAt), button: 'Open the calendar', to: 'calendar' },
    { title: 'Submit the link on Whop', text: w.whop?.auto ? 'Claude does this right after posting. Or add it yourself and mark it submitted here.' : 'Add it to the right campaign, then mark it submitted here.', done: some(p => p.submittedAt), button: 'Open the clip', to: at },
    { title: 'Record its views', text: 'YouTube\'s come in by themselves. Type what the others show and what Content Rewards counted.', done: some(p => p.platformViews != null || p.crViews != null), button: 'Open the clip', to: at },
  ];
}
export const nextStep = (w: L.World) => firstRun(w).find(s => !s.done);
export function StepButton({ s }: { s: Step }) { const { go, clip } = useApp(); return <Btn main onClick={() => typeof s.to === 'number' ? clip(s.to) : go(s.to)}>{s.button}</Btn>; }

// ---------- The Guide screen ----------
export function Guide() {
  const { s: { world: w } } = useApp(), copy = useCopy(), steps = firstRun(w), next = steps.findIndex(x => !x.done), done = steps.filter(x => x.done).length, name = w.campaigns.find(c => c.status === 'active')?.name ?? w.campaigns[0]?.name ?? '', on = w.accounts.some(a => a.platform === 'youtube' && a.chromeProfile);
  const lanes: { t: string; you: string; claude: string; note?: string; when?: string }[] = [
    { t: 'Make', you: 'Say how many clips you want.', claude: 'Makes them in your style and adds them here.' },
    { t: 'Approve', you: 'Watch each one. Pick its channels and time.', claude: 'Waits. It won\'t post a clip you haven\'t approved.' },
    { t: 'Post', you: 'Post to TikTok and Instagram for now.', claude: 'Posts to YouTube in your Chrome at that time.', note: on ? undefined : 'Needs the Chrome profile' },
    { t: 'Submit', you: w.whop?.auto ? 'Link each new channel on Content Rewards.' : 'Add the link on Whop within the time limit.', claude: w.whop?.auto ? 'Submits the link as soon as the clip is public.' : 'Takes this over once you turn it on.', note: w.whop?.auto ? undefined : 'Turn it on under Accounts' },
    { t: 'Get paid', you: 'Copy views and payments from Content Rewards.', claude: 'Fills them in if you paste them in the chat.' },
  ];
  const say = [`Make 3 ${name ? name + ' ' : ''}clips and add them to Clip Ops`, 'Read the brief for my new campaign in Clip Ops and fill in its rules', 'Post what I approved', 'Look at my YouTube channel and update Clip Ops', 'Here are my Content Rewards numbers, update Clip Ops'];
  return <><header className="head"><h1>{next < 0 ? 'How Clip Ops works' : `Next: ${steps[next].title[0].toLowerCase()}${steps[next].title.slice(1)}`}</h1><p className="quiet">{next < 0 ? 'You\'ve taken a clip all the way through. This page stays here for reference.' : `Your first clip, start to finish. ${done} of ${steps.length} steps done.`}</p></header>
    {next >= 0 && <section className="sheet"><h2>Your first clip</h2><ol className="setup">{steps.map((x, k) => <li key={x.title} className={x.done ? 'done' : k === next ? 'now' : ''} aria-current={k === next ? 'step' : undefined}><span className="mark">{x.done ? <I n="check" /> : k + 1}</span><div><h3>{x.title}{x.done && <span className="sr">, done</span>}</h3>{!x.done && <p className="quiet">{x.text}</p>}{k === next && <div className="row" style={{ marginTop: 10 }}><StepButton s={x} />{x.say && <Btn icon="copy" onClick={() => copy(x.say!, 'Copied. Paste it to Claude.')}>Copy a request for Claude</Btn>}</div>}</div></li>)}</ol></section>}
    <section className="sheet stack" style={{ marginTop: next >= 0 ? 16 : 0 }}><h2>{next < 0 ? 'Every clip' : 'Every clip after that'}</h2><div className="lanes"><div className="side" aria-hidden="true"><span /><b>You</b><b>Claude</b></div>{lanes.map(l => <div className="stage" key={l.t}><h3>{l.t}</h3><p className="you"><b className="who2">You</b>{l.you}</p><p className="cl"><b className="who2">Claude</b>{l.claude}{l.note && <Tag tone="soon">{l.note}</Tag>}</p></div>)}</div></section>
    <section className="sheet stack" style={{ marginTop: 16 }}><h2>Things to ask Claude</h2><p className="quiet">Say these in a Claude chat opened in the Clip Ops folder. Changes show up here by themselves.</p><ul>{say.map(t => <li className="rule ask-row" key={t}><span>{t}</span><Btn icon="copy" aria-label={`Copy: ${t}`} onClick={() => copy(t, 'Copied. Paste it to Claude.')}>Copy</Btn></li>)}</ul></section></>;
}
