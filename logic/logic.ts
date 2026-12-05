// Clip Ops rules. Pure functions: no database, no network, no clock of their own.
// Times are milliseconds since 1970; pass `now` in.

export type Platform = 'youtube' | 'instagram' | 'tiktok';
export type Check = 'pass' | 'fail' | 'unsure';
export type ClipStatus = 'idea' | 'editing' | 'rendering' | 'review' | 'approved' | 'rejected';

export interface Rule { id: number; kind: 'must' | 'must_not'; text: string; confirmed: boolean; auto?: string | null }
export interface Campaign {
  id: number; name: string; payModel: 'cpm' | 'per_post' | 'retainer' | 'pool';
  rateUsd: number; minViews: number; maxPayUsd: number | null; feePct: number;
  submitWithinMin: number; status: 'draft' | 'active' | 'paused' | 'ended'; rules: Rule[];
  sourceUrl?: string | null; briefText?: string | null; folder?: string | null; captionTemplate?: string | null;
  multiChannel?: boolean;   // false = one clip may go to one channel only
  budgetUsd?: number | null; budgetUsedUsd?: number | null; budgetAt?: number | null;   // as Content Rewards shows it, read by a posting run when it's over 3 hours old
}
export interface Account { id: number; platform: Platform; handle: string; connected: boolean; campaignIds: number[]; route?: Route | null; channelRef?: string | null; chromeName?: string | null; chromeProfile?: string | null }
/** A video that is really on a channel, as last seen. */
export interface ChannelVideo { accountId: number; videoId: string; file: string | null; title: string; privacy: 'public' | 'unlisted' | 'scheduled' | 'private'; publishedAt: number | null; views: number | null; seenAt: number }
/** A video as YouTube's public list of a channel shows it. */
export interface FeedItem { videoId: string; title: string; short: boolean; publishedAt: number; views: number; likes: number | null }
/** `gained` = views in the last 24 hours, null until the app has watched it that long. */
export interface FeedVideo extends FeedItem { ref: string; gained: number | null }
/** A YouTube channel on the Channels screen. No account = you only watch its numbers. */
export interface Channel { ref: string; name: string; accountId: number | null; readAt: number | null; error: string | null; videos: FeedVideo[] }
export interface Device { id: number; kind: 'iphone' | 'ipad' | 'mac_chrome'; name: string; ready: boolean }
export interface Clip {
  id: number; campaignId: number; title: string; caption: string; postTitle?: string | null;
  paidPartnership?: boolean | null;   // your choice for this clip, null = what the campaign's rules ask for
  status: ClipStatus; checks: Record<number, Check>; checkedBy?: Record<number, 'system' | 'you' | 'claude'>; checkNotes?: Record<number, string>; seconds?: number | null; file?: string | null; hasFile?: boolean;
  chatId?: string | null; chatTitle?: string | null; doing?: string | null; doingAt?: number | null;   // the Claude chat making it, and its last word
}
/** The section of a clip you have to fix. */
export type Part = 'title' | 'caption' | 'video' | 'channel' | 'time';
export interface Post {
  id: number; clipId: number; accountId: number;
  status: 'queued' | 'posting' | 'draft_sent' | 'posted' | 'failed';   // posting = started, not confirmed.
  url: string | null; draftSentAt: number | null; postedAt: number | null; submittedAt: number | null;
  review: 'not_submitted' | 'pending' | 'approved' | 'rejected' | 'deleted';   // deleted: taken down by the user, usually for low views
  platformViews: number | null; crViews: number | null; paidUsd: number; platformThen?: number | null;   // the platform's count from when theirs was written down
  route?: Route | null; failNote?: string | null; reviewNote?: string | null;
  dueAt?: number | null;   // the time you picked
  failPart?: Part | null; chatId?: string | null;
}
/** Where links are submitted. `auto` is your go-ahead for Claude to tick the requirements box and submit clips you approved. */
export interface Whop { chromeName: string | null; chromeProfile: string | null; user: string | null; auto: boolean; linked: { platform: Platform; handle: string }[]; seenAt: number | null }
export interface World { campaigns: Campaign[]; accounts: Account[]; clips: Clip[]; posts: Post[]; devices?: Device[]; videos?: ChannelVideo[]; whop?: Whop | null }

const bare = (h: string) => h.trim().replace(/^@/, '').toLowerCase();
/** Is this channel linked on Content Rewards? null = Claude hasn't looked yet. */
export function linkedOnWhop(a: Pick<Account, 'platform' | 'handle'>, w: World): boolean | null {
  return w.whop?.seenAt ? w.whop.linked.some(x => x.platform === a.platform && bare(x.handle) === bare(a.handle)) : null;
}
/** Why Claude can't submit this post's link, or null when it can. */
export function submitBlocker(a: Account, camp: Campaign, w: World): string | null {
  if (!w.whop?.auto) return 'Claude isn\'t allowed to submit links yet. Turn it on under Accounts.';
  if (!w.whop.chromeProfile) return 'Set the Chrome profile for Content Rewards under Accounts.';
  if (!/^https:\/\/(www\.)?contentrewards\.com\/c\/campaigns\//.test(camp.sourceUrl ?? '')) return `Add the Content Rewards link to ${camp.name}.`;
  if (linkedOnWhop(a, w) === false) return `${a.handle} isn't linked on Content Rewards. Link it in their settings.`;
  return null;
}

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export const LIMITS = {
  youtubePerDay: 100,      // per API project
  instagramPerDay: 50,     // Meta's page says 50 and 100; the lower one is safe
  tiktokOpenDrafts: 5,     // unfinished drafts in any 24 hours
  viewGapPct: 10,          // ask for a look when the two view counts differ by more
  takeOverMin: 8,          // a live link the posting run hasn't submitted goes to another Claude chat
  alarmMin: 12,            // then you are called
  alarmEveryMin: 4,
  earningDays: 40,         // 30 days of tracking plus a last 7 + 3 day payout round
  boxCreditsPerClip: 34,   // 10 minutes awake at 200 credits an hour
  macFreeGb: 10,
  prepMin: 10,             // Claude starts this early, uploads as private, then makes it public on time
  lateMin: 60,             // a post this late is held, so it never goes out while you're asleep
};

// ---------- Clips ----------

export const MOVES: Record<ClipStatus, ClipStatus[]> = {
  idea: ['editing', 'rejected'],
  editing: ['rendering', 'rejected'],
  rendering: ['review', 'editing'],
  review: ['approved', 'editing', 'rejected'],
  approved: [],
  rejected: [],
};
export const canMove = (from: ClipStatus, to: ClipStatus) => MOVES[from].includes(to);

/** Reasons a clip can't be approved yet. Empty means you can approve it. */
export function approvalBlockers(clip: Clip, campaign: Campaign): string[] {
  const out: string[] = [];
  if (clip.status !== 'review') out.push('The clip is not ready for review.');
  if (campaign.status !== 'active') out.push('The campaign is not active.');
  if (campaign.rules.some(r => !r.confirmed)) out.push('Confirm the campaign rules first.');
  if (!clip.caption.trim()) out.push('Add a post caption.');
  for (const r of campaign.rules) {
    const c = clip.checks[r.id];
    if (c === 'fail') out.push(`Breaks a rule: ${r.text}`);
    else if (c !== 'pass') out.push(`Needs your eye: ${r.text}`);
  }
  return out;
}

/** Rules the app can check alone: 'caption:#DEMO' and 'seconds:20-60'. null means someone has to look. */
export function autoCheck(auto: string | null | undefined, clip: { caption: string; seconds?: number | null }): Check | null {
  const [kind, arg = ''] = (auto ?? '').split(/:(.*)/s);
  if (kind === 'caption') return clip.caption.toLowerCase().split(/\s+/).some(w => w.replace(/[.,!?]+$/, '') === arg.toLowerCase()) ? 'pass' : 'fail';
  const m = kind === 'seconds' && arg.match(/^(\d+)-(\d+)$/);
  if (!m) return null;
  return clip.seconds == null ? 'unsure' : clip.seconds >= +m[1] && clip.seconds <= +m[2] ? 'pass' : 'fail';
}

// ---------- What's already on the channels ----------

/** The clip's copies on one channel, matched by the original file name. */
export const copiesOn = (clip: Clip, accountId: number, w: World) =>
  clip.file ? (w.videos ?? []).filter(v => v.accountId === accountId && v.file?.toLowerCase() === clip.file!.toLowerCase()) : [];
/** A copy people can already see, or will.  Posting there again would be a duplicate. */
export const liveCopy = (clip: Clip, accountId: number, w: World) => copiesOn(clip, accountId, w).find(v => v.privacy !== 'private') ?? null;
/** A hidden copy. Make this one public instead of uploading the file again. */
export const hiddenCopy = (clip: Clip, accountId: number, w: World) => copiesOn(clip, accountId, w).find(v => v.privacy === 'private') ?? null;

const started = (p: Post) => p.status !== 'queued' && p.status !== 'failed';
/** Already out on every channel it could go to, and not posted from here. Nothing is left to do with it. */
export function isDuplicate(clip: Clip, w: World): boolean {
  if (clip.status === 'rejected' || w.posts.some(p => p.clipId === clip.id && started(p))) return false;
  const on = w.accounts.filter(a => a.campaignIds.includes(clip.campaignId)), live = on.filter(a => liveCopy(clip, a.id, w));
  return live.length > 0 && (live.length === on.length || oneChannel(clip, w));
}
const oneChannel = (clip: Clip, w: World) => w.campaigns.find(c => c.id === clip.campaignId)?.multiChannel === false;

/** Whether paid partnership gets turned on when the clip is posted: your choice for the clip, or else what the campaign's rules ask for. */
export const asksPaid = (camp: Campaign) => camp.rules.some(r => r.kind === 'must' && /paid (partnership|promotion)/i.test(r.text));
export const paidOn = (clip: Clip, camp: Campaign) => clip.paidPartnership ?? asksPaid(camp);

/** What the video is called on YouTube: its own title, or the clip title without its number. */
export const postTitle = (clip: Clip) => clip.postTitle || `${plainTitle(clip.title).slice(0, 90).trim()} #shorts`;
/** 'DEMO 02 - My Clip' without its number, and the number alone. One number is one clip, even if its title changes while it's being made. */
export const plainTitle = (t: string) => t.replace(/^[A-Za-z]{2,12} \d+ - /, '');
export const clipNo = (t: string) => t.match(/^[A-Za-z]{2,12} \d+\b/)?.[0].toLowerCase() ?? null;

// ---------- The calendar ----------

/** none: no time picked. wait: not yet. due: Claude can take it now. late: its time passed too long ago, so pick a new one. */
export type Timing = 'none' | 'wait' | 'due' | 'late';
export function timing(p: Post, now: number): Timing {
  if (p.dueAt == null) return 'none';
  return now < p.dueAt - (p.route === 'chrome' ? LIMITS.prepMin * MIN : 0) ? 'wait' : now - p.dueAt > LIMITS.lateMin * MIN ? 'late' : 'due';
}
/** The next free posting times, for posts going to these accounts. `times` are 'HH:MM' on this Mac's clock. */
export function freeSlots(times: string[], w: World, accountIds: number[], now: number, days = 14): number[] {
  const taken = new Set(w.posts.filter(p => p.dueAt != null && accountIds.includes(p.accountId)).map(p => p.dueAt)), out: number[] = [];
  for (let d = 0; d < days; d++) for (const t of times) { const at = slotAt(now, d, t); if (at > now && !taken.has(at)) out.push(at); }
  return out;
}
export function slotAt(now: number, daysAhead: number, time: string): number {
  const d = new Date(now), [h, m] = time.split(':').map(Number); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + daysAhead, h, m).getTime();
}

// ---------- Night: a fixed posting grid ----------

/**
 * Every channel in `accountIds` gets `perChannel` slots a night, `gapMin` apart, from `start` on this Mac's clock.
 * The channels follow each other `staggerMin` apart, in this order, so only one upload runs at a time.
 * A clip approved for "the next night slot" takes the earliest free one, on a channel that doesn't have it yet.
 */
export interface Night { on: boolean; start: string; perChannel: number; gapMin: number; staggerMin: number; accountIds: number[] }
export interface Slot { accountId: number; at: number; round: number }
export const NIGHT: Night = { on: false, start: '18:00', perChannel: 2, gapMin: 180, staggerMin: 10, accountIds: [] };
const NIGHT_LEAD = 15 * MIN;   // a slot closer than this is skipped, so Claude's run has time to get ready

/** Why this plan can't be saved, or null. */
export function nightProblem(n: Night): string | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(n.start)) return 'The first slot looks like 18:00.';
  if (!Number.isInteger(n.perChannel) || n.perChannel < 1 || n.perChannel > 8) return 'Pick 1 to 8 slots per channel.';
  if (!Number.isInteger(n.gapMin) || n.gapMin < 30 || n.perChannel * n.gapMin > 24 * 60) return 'Slots must be at least 30 minutes apart, and a night must fit in 24 hours.';
  if (!Number.isInteger(n.staggerMin) || n.staggerMin < 5 || n.staggerMin > 60) return 'Channels must be 5 to 60 minutes apart.';
  if (n.accountIds.length * n.staggerMin > n.gapMin) return `${n.accountIds.length} channels ${n.staggerMin} minutes apart don't fit in ${n.gapMin} minutes. Space the slots out more, or the channels less.`;
  if (n.on && !n.accountIds.length) return 'Pick at least one channel.';
  return null;
}
/** The slots of the night that starts on the day of `day`, in time order. */
export function nightSlots(n: Night, day: number): Slot[] {
  const first = slotAt(day, 0, n.start), out: Slot[] = [];
  for (let round = 0; round < n.perChannel; round++) n.accountIds.forEach((accountId, i) => out.push({ accountId, round, at: first + (round * n.gapMin + i * n.staggerMin) * MIN }));
  return out.sort((a, b) => a.at - b.at);
}
/** The start of the day whose night is on now, or comes next: the first one whose last slot isn't an hour past yet. A night from 00:00 that's over is followed by tomorrow's. */
export function tonight(n: Night, now: number): number {
  for (const d of [-1, 0, 1]) { const day = slotAt(now, d, '00:00'), last = nightSlots(n, day).at(-1); if (!last || now < last.at + LIMITS.lateMin * MIN) return day; }
  return slotAt(now, 1, '00:00');
}
/** The post sitting in a slot: on that channel, with its time closer than half the gap and at most 30 minutes away. */
export function inSlot<T extends Pick<Post, 'accountId' | 'dueAt'>>(s: Slot, n: Night, posts: T[]): T | null {
  const near = Math.min(n.gapMin / 2, 30) * MIN;
  return posts.filter(p => p.accountId === s.accountId && p.dueAt != null && Math.abs(p.dueAt - s.at) < near).sort((a, b) => Math.abs(a.dueAt! - s.at) - Math.abs(b.dueAt! - s.at))[0] ?? null;
}
/** The free slots still ahead, earliest first, over the next `nights`. */
export function freeNightSlots(n: Night, w: World, now: number, nights = 14, taken: Pick<Post, 'accountId' | 'dueAt'>[] = w.posts): Slot[] {
  const out: Slot[] = [], d0 = tonight(n, now);
  for (let d = 0; d < nights; d++) for (const s of nightSlots(n, slotAt(d0, d, '00:00'))) if (s.at > now + NIGHT_LEAD && !inSlot(s, n, taken)) out.push(s);
  return out;
}
/** Night channels that can still take this clip: linked to its campaign, without it, and not at a limit. */
const nightTargets = (clip: Clip, w: World, n: Night, now: number) => targetsFor(clip, w).filter(a => n.accountIds.includes(a.id) && !postBlocker(a, w, now) && routeFor(a, w.devices) !== 'manual');

export interface Placement { clipId: number; postId: number | null; accountId: number; at: number }
/**
 * Where approved clips go, oldest first. A post that has a channel but no time gets that channel's earliest free slot.
 * A clip with no channel yet goes to whichever night channel is free first. With `clipIds`, only those clips.
 * Nothing is placed while the plan is off.
 */
export function fillNight(w: World, n: Night, now: number, clipIds?: number[], nights = 14): Placement[] {
  if (!n.on) return [];
  const taken: Pick<Post, 'accountId' | 'dueAt'>[] = [...w.posts], out: Placement[] = [];
  const put = (clipId: number, postId: number | null, accountIds: number[]) => {
    const s = freeNightSlots(n, w, now, nights, taken).find(x => accountIds.includes(x.accountId)); if (!s) return;
    taken.push({ accountId: s.accountId, dueAt: s.at }); out.push({ clipId, postId, accountId: s.accountId, at: s.at });
  };
  for (const c of w.clips.filter(c => c.status === 'approved' && (!clipIds || clipIds.includes(c.id))).sort((a, b) => a.id - b.id)) {
    const posts = w.posts.filter(p => p.clipId === c.id);
    if (!posts.length) { put(c.id, null, nightTargets(c, w, n, now).map(a => a.id)); continue; }
    for (const p of posts) if (p.status === 'queued' && p.dueAt == null && p.route !== 'manual' && n.accountIds.includes(p.accountId) && !liveCopy(c, p.accountId, w)) put(c.id, p.id, [p.accountId]);
  }
  return out;
}
/** Where a clip would go if you approved it for the next night slot, or why it can't. */
export function nightPick(clip: Clip, w: World, n: Night, now: number): { accountId: number; at: number } | { why: string } {
  if (!n.on || !n.accountIds.length) return { why: 'Night slots are off. Turn them on on the Night screen.' };
  const to = nightTargets(clip, w, n, now); if (!to.length) return { why: 'None of the night channels can take this clip.' };
  const s = freeNightSlots(n, w, now).find(x => to.some(a => a.id === x.accountId)); return s ? { accountId: s.accountId, at: s.at } : { why: 'Every night slot in the next 14 nights is taken.' };
}

/** How long the Mac has to stay awake: until Claude's last post in the next 24 hours, plus time to be late and to submit, and until every live link is submitted or too late. null = nothing to wait for. */
export function awakeUntil(w: World, now: number): number | null {
  const at = w.posts.filter(p => (p.status === 'queued' || p.status === 'posting') && p.route !== 'manual' && p.dueAt != null && p.dueAt < now + DAY && now < p.dueAt + (LIMITS.lateMin + 30) * MIN && !(p.status === 'queued' && liveCopy(w.clips.find(c => c.id === p.clipId)!, p.accountId, w))).map(p => p.dueAt!);
  const ends = [...at.map(t => t + (LIMITS.lateMin + 30) * MIN), ...w.posts.map(p => openWindow(p, w, now)?.deadline ?? 0)], end = Math.max(0, ...ends);
  return end || null;
}

// ---------- Posting ----------

export type Route = 'chrome' | 'api' | 'draft' | 'iphone' | 'manual';
/** who: 'claude' finishes the post, 'you' means you tap or upload it yourself. */
export interface RouteOption { route: Route; who: 'claude' | 'you'; ready: boolean }
export function routeOptions(a: Account, devices: Device[] = []): RouteOption[] {
  const iphone: RouteOption = { route: 'iphone', who: 'claude', ready: devices.some(d => d.kind === 'iphone' && d.ready) };
  const api: RouteOption = { route: 'api', who: 'claude', ready: a.connected };
  const manual: RouteOption = { route: 'manual', who: 'you', ready: true };
  const chrome: RouteOption = { route: 'chrome', who: 'claude', ready: !!a.chromeProfile };
  // An outside connection is only offered on an account that has one.
  if (a.platform === 'youtube') return [chrome, ...(a.connected ? [api] : []), manual];
  if (a.platform === 'instagram') return [...(a.connected ? [api] : []), iphone, manual];
  return [...(a.connected ? [{ route: 'draft', who: 'you', ready: true } as RouteOption] : []), iphone, manual];
}
/** Your choice if it's ready. Otherwise the first ready route, but never the iPhone unless you chose it. */
export function routeFor(a: Account, devices: Device[] = []): Route {
  const ready = routeOptions(a, devices).filter(o => o.ready);
  return (ready.find(o => o.route === a.route) ?? ready.find(o => o.route !== 'iphone'))!.route;
}

/** Why this account can't take another post right now, or null. */
export function postBlocker(a: Account, w: World, now: number): string | null {
  const recent = (t: number | null) => t !== null && now - t < DAY;
  const platformOf = (p: Post) => w.accounts.find(x => x.id === p.accountId)?.platform;
  const route = routeFor(a, w.devices);
  if (route === 'api' && a.platform === 'youtube' &&
      w.posts.filter(p => platformOf(p) === 'youtube' && recent(p.postedAt)).length >= LIMITS.youtubePerDay)
    return 'YouTube upload limit reached for today.';
  if (route === 'api' && a.platform === 'instagram' &&
      w.posts.filter(p => p.accountId === a.id && recent(p.postedAt)).length >= LIMITS.instagramPerDay)
    return 'Instagram limit reached for today.';
  if (route === 'draft' &&
      w.posts.filter(p => p.accountId === a.id && p.status === 'draft_sent' && recent(p.draftSentAt)).length >= LIMITS.tiktokOpenDrafts)
    return 'Finish a TikTok draft first. Five are already waiting.';
  return null;
}

/** Accounts a clip can still go to: its campaign's accounts that don't have it yet. */
export function targetsFor(clip: Clip, w: World): Account[] {
  if (oneChannel(clip, w) && (w.posts.some(p => p.clipId === clip.id) || w.accounts.some(a => liveCopy(clip, a.id, w)))) return [];
  return w.accounts.filter(a => a.campaignIds.includes(clip.campaignId) &&
    !w.posts.some(p => p.clipId === clip.id && p.accountId === a.id) && !liveCopy(clip, a.id, w));
}

/** Splits the channels you picked into ones that can go now and ones that can't, with the reason. */
export function planPosts(clip: Clip, w: World, picked: number[], now: number) {
  const go: { account: Account; route: Route }[] = [], skip: { account: Account; why: string }[] = [];
  for (const account of targetsFor(clip, w).filter(a => picked.includes(a.id))) {
    const why = go.length && oneChannel(clip, w) ? 'This campaign allows one channel per clip.' : postBlocker(account, w, now);
    if (why) skip.push({ account, why }); else go.push({ account, route: routeFor(account, w.devices) });
  }
  return { go, skip };
}

/**
 * The next thing Claude does for one clip, worked out from saved posts so a stopped run can carry on.
 * A live link is submitted before anything else is posted, because its clock is running.
 * A post with a time is held until then. `timed` is for a run no one asked for: it also skips posts without a time.
 */
export function nextRunStep(w: World, clipId: number, now: number, timed = false): { do: 'submit' | 'check' | 'hand_over' | 'post'; post: Post } | null {
  const clip = w.clips.find(x => x.id === clipId)!, camp = w.campaigns.find(c => c.id === clip.campaignId)!;
  const posts = w.posts.filter(p => p.clipId === clipId);
  const live = posts.map(post => ({ post, win: submitWindow(post, camp, now) }))
    .filter(x => x.post.url && x.win && x.win.tone !== 'missed').sort((a, b) => a.win!.deadline - b.win!.deadline)[0];
  if (live) return { do: 'submit', post: live.post };
  // Started but never confirmed: look at the channel before doing anything, or it could go out twice.
  const half = posts.find(p => p.status === 'posting');
  if (half) return { do: 'check', post: half };
  const ready: Timing[] = timed ? ['due'] : ['due', 'none'];
  const queued = posts.filter(p => p.status === 'queued' && p.route !== 'manual' && ready.includes(timing(p, now)) && !liveCopy(clip, p.accountId, w));
  const hand = queued.find(p => p.route === 'draft');
  if (hand) return { do: 'hand_over', post: hand };
  return queued[0] ? { do: 'post', post: queued[0] } : null;
}

// ---------- The submission window ----------

export type WindowTone = 'calm' | 'soon' | 'urgent' | 'missed';
export interface SubmitWindow { deadline: number; minutesLeft: number; tone: WindowTone }
export function submitWindow(p: Post, c: Campaign, now: number): SubmitWindow | null {
  if (p.status !== 'posted' || p.postedAt === null || p.submittedAt !== null) return null;
  const deadline = p.postedAt + c.submitWithinMin * MIN;
  const left = (deadline - now) / MIN;
  const tone: WindowTone = left <= 0 ? 'missed' : left <= 5 ? 'urgent' : left <= 15 ? 'soon' : 'calm';
  return { deadline, minutesLeft: Math.max(0, Math.ceil(left)), tone };
}

/** The submission window of a live link, while it can still be submitted. */
function openWindow(p: Post, w: World, now: number): SubmitWindow | null {
  const camp = w.campaigns.find(c => c.id === w.clips.find(x => x.id === p.clipId)?.campaignId), win = camp ? submitWindow(p, camp, now) : null; return win && win.tone !== 'missed' ? win : null;
}
/** Live links the run that posted them didn't submit: it got stuck, or it has had long enough. Another Claude chat takes them over. */
export const leftToSubmit = (w: World, now: number): Post[] => w.posts.filter(p => openWindow(p, w, now) && (!!p.failNote || now - p.postedAt! >= LIMITS.takeOverMin * MIN)).sort((a, b) => a.postedAt! - b.postedAt!);
/** Calls you when a link still isn't submitted: straight away if only you can do it, else once Claude has had its turn. The number goes up each time you should be called again. */
export function submitAlarm(p: Post, w: World, now: number): { call: number; minutesLeft: number } | null {
  const win = openWindow(p, w, now); if (!win) return null;
  const camp = w.campaigns.find(c => c.id === w.clips.find(x => x.id === p.clipId)!.campaignId)!, late = now - p.postedAt! - (submitBlocker(w.accounts.find(a => a.id === p.accountId)!, camp, w) ? 0 : LIMITS.alarmMin * MIN);
  return late < 0 ? null : { call: Math.floor(late / (LIMITS.alarmEveryMin * MIN)), minutesLeft: win.minutesLeft };
}

// ---------- The watchdog: starts a Claude run when there is posting to do ----------

/** One thing a Claude run has to do, and from when. `key` changes when the post moves on, so a new state is a new try. */
export interface Wake { postId: number; clipId: number; at: number; key: string; why: string }
export const WATCH = {
  maxRunMin: 100,   // a run still going after this is stopped
  restMin: 2,       // between one run ending and the next starting
  tries: 2,         // runs for the same thing before the watchdog gives up and tells you
};
/** Everything a Claude run should do, earliest first. Wake times come from the posts themselves, so moving or approving a post moves the next wake at once. */
export function wakes(w: World, now: number): Wake[] {
  const out: Wake[] = [], clip = (p: Post) => w.clips.find(c => c.id === p.clipId)!, name = (p: Post) => clip(p).title.split(' - ')[0];
  for (const p of w.posts) {
    if (p.route === 'manual') continue;
    if (p.status === 'queued' && p.dueAt != null && timing(p, now) !== 'late' && !liveCopy(clip(p), p.accountId, w))
      out.push({ postId: p.id, clipId: p.clipId, at: p.dueAt - LIMITS.prepMin * MIN, key: `${p.id}:post:${p.dueAt}`, why: `Post ${name(p)} at ${new Date(p.dueAt).toTimeString().slice(0, 5)}` });
    else if (p.status === 'posting' && p.dueAt != null && now < p.dueAt + LIMITS.lateMin * MIN) // started, never confirmed: a run looks at the channel
      out.push({ postId: p.id, clipId: p.clipId, at: p.dueAt + LIMITS.prepMin * MIN, key: `${p.id}:check:${p.dueAt}`, why: `Check ${name(p)} on its channel` });
    else if (p.url && !p.failNote && openWindow(p, w, now)) // live, not submitted, and no run has said it can't
      out.push({ postId: p.id, clipId: p.clipId, at: p.postedAt! + LIMITS.takeOverMin * MIN, key: `${p.id}:submit`, why: `Submit ${name(p)}` });
  }
  return out.sort((a, b) => a.at - b.at);
}

// ---------- Money ----------

/** Expected pay after the fee. null when the model can't be worked out per post. */
export function expectedNet(p: Post, c: Campaign): number | null {
  if (p.review === 'rejected' || p.review === 'deleted') return 0;
  if (c.payModel !== 'cpm' && c.payModel !== 'per_post') return null;
  const views = p.crViews ?? p.platformViews ?? 0;     // their count decides the pay
  if (views < c.minViews) return 0;
  const gross = c.payModel === 'per_post' ? c.rateUsd
    : Math.min((views / 1000) * c.rateUsd, c.maxPayUsd ?? Infinity);
  return Math.round(gross * (1 - c.feePct / 100) * 100) / 100;
}

/** How much budget a campaign has left, and whether it's worth posting more. null until Claude has read it. */
export function budgetLeft(c: Campaign, now: number): { used: number; total: number; left: number; pct: number; tone: 'plenty' | 'low' | 'almost' | 'gone'; old: boolean } | null {
  if (!c.budgetUsd) return null;
  const used = Math.min(c.budgetUsedUsd ?? 0, c.budgetUsd), left = c.budgetUsd - used, pct = used / c.budgetUsd * 100;
  return { used, total: c.budgetUsd, left, pct, tone: left <= 0 ? 'gone' : pct >= 90 ? 'almost' : pct >= 70 ? 'low' : 'plenty', old: !c.budgetAt || now - c.budgetAt > 5 * HOUR };
}
/** A clip's rules at a glance: who checked them, and what still needs you. */
export function ruleSummary(clip: Clip, c: Campaign) {
  const by = (who: string) => c.rules.filter(r => clip.checks[r.id] === 'pass' && (clip.checkedBy?.[r.id] ?? 'you') === who).length;
  return { all: c.rules.length, app: by('system'), claude: by('claude'), you: by('you'), fail: c.rules.filter(r => clip.checks[r.id] === 'fail'), open: c.rules.filter(r => clip.checks[r.id] !== 'pass' && clip.checks[r.id] !== 'fail') };
}

export type MoneyStage = 'not_submitted' | 'in_review' | 'below_minimum' | 'owed' | 'paid' | 'lost';
export function moneyStage(p: Post, c: Campaign, now: number): MoneyStage {
  if (p.review === 'rejected' || p.review === 'deleted' || submitWindow(p, c, now)?.tone === 'missed') return 'lost';
  if (p.submittedAt === null) return 'not_submitted';
  if (p.review !== 'approved') return 'in_review';
  const due = expectedNet(p, c);
  if (due === 0) return 'below_minimum';
  return due !== null && p.paidUsd >= due - 0.01 ? 'paid' : 'owed';
}

/** 'check' when the platform shows clearly more views than Content Rewards counts. */
export function viewGap(p: Post): { gap: number; pct: number; state: 'ok' | 'check' } | null {
  const ours = p.platformThen ?? p.platformViews;   // two counts from different days say nothing
  if (ours === null || p.crViews === null || ours === 0) return null;
  const gap = ours - p.crViews;
  const pct = Math.round((gap / ours) * 100);
  return { gap, pct, state: pct > LIMITS.viewGapPct ? 'check' : 'ok' };
}

// ---------- What an approved clip needs from you ----------

/** 'urgent' stopped Claude. 'soon' is only waiting for your choice. */
export interface Need { tone: 'urgent' | 'soon'; part: Part | null; note: string; post: Post | null }
/** Claude started this one and never finished. */
const stuck = (p: Post, now: number) => p.status === 'posting' && p.dueAt != null && now - p.dueAt > LIMITS.lateMin * MIN;
/** Why an approved clip is back in Your review. Empty means Claude has what it needs. */
export function needsYou(clip: Clip, w: World, now: number): Need[] {
  if (clip.status !== 'approved') return [];
  const all = w.posts.filter(p => p.clipId === clip.id), out: Need[] = [];
  if (!all.length) return [{ tone: 'soon', part: 'channel', note: 'It has no channel. Pick one.', post: null }];
  for (const post of all.filter(p => started(p) || !liveCopy(clip, p.accountId, w))) {
    const when = post.status === 'queued' && post.route !== 'manual' ? timing(post, now) : null;
    if (post.status === 'failed') out.push({ tone: 'urgent', part: post.failPart ?? null, note: post.failNote || 'Claude couldn\'t post it.', post });
    else if (stuck(post, now)) out.push({ tone: 'urgent', part: 'channel', note: 'Claude stopped halfway. See if it\'s on the channel.', post });
    else if (when === 'late') out.push({ tone: 'urgent', part: 'time', note: 'It missed its time. Pick a new one.', post });
    else if (when === 'none') out.push({ tone: 'soon', part: 'time', note: 'It needs a time.', post });
  }
  return out.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'urgent' ? -1 : 1));
}
/** A failed clip's title and caption can be changed, as long as no channel has it. */
export const canFix = (clip: Clip, w: World) => { const ps = w.posts.filter(p => p.clipId === clip.id); return clip.status === 'approved' && ps.some(p => p.status === 'failed') && !ps.some(started); };

/** Where this campaign takes its links. */
export function submitPlace(c: Campaign): string {
  const h = /^https:\/\/(?:www\.)?([^/]+)/.exec(c.sourceUrl ?? '')?.[1]; return !h || h === 'contentrewards.com' ? 'Content Rewards' : /(^|\.)whop\.com$/.test(h) ? 'Whop' : h;
}

// ---------- Board ----------

export type Column = 'making' | 'review' | 'posting' | 'posted' | 'submitted' | 'printing' | 'closed' | 'duplicate';
/** The campaign's minimum views are reached. Their count decides once there is one. */
export const reachedMinimum = (p: Post, c: Campaign) => p.submittedAt !== null && p.review !== 'rejected' && p.review !== 'deleted' && (p.crViews ?? p.platformViews ?? 0) >= Math.max(1, c.minViews);
export function boardColumn(clip: Clip, w: World, now: number): Column {
  if (clip.status === 'rejected') return 'closed';
  if (isDuplicate(clip, w)) return 'duplicate';
  if (clip.status === 'review' || needsYou(clip, w, now).length) return 'review';   // anything that's yours to do
  if (clip.status !== 'approved') return 'making';
  const c = w.campaigns.find(x => x.id === clip.campaignId)!;
  const posts = w.posts.filter(p => p.clipId === clip.id);
  const lost = (p: Post) => moneyStage(p, c, now) === 'lost';
  if (posts.some(p => p.status !== 'posted')) return 'posting';
  if (posts.some(p => p.submittedAt === null && !lost(p))) return 'posted';
  const over = (p: Post) => lost(p) || now - p.submittedAt! > LIMITS.earningDays * DAY;
  return posts.every(over) ? 'closed' : posts.some(p => reachedMinimum(p, c)) ? 'printing' : 'submitted';
}

// ---------- What to do next ----------

export interface Action {
  kind: 'submit' | 'finish_tiktok' | 'post_yourself' | 'pick_time' | 'retry' | 'reconnect' | 'review' | 'confirm_rules' | 'check_views';
  rank: number; postId?: number; clipId?: number; accountId?: number; campaignId?: number; minutesLeft?: number;
}
/** Most urgent first. A missed window is not here: nothing can be done about it. */
export function nextActions(w: World, now: number): Action[] {
  const out: Action[] = [];
  for (const p of w.posts) {
    const clip = w.clips.find(c => c.id === p.clipId)!;
    const camp = w.campaigns.find(c => c.id === clip.campaignId)!;
    const win = submitWindow(p, camp, now);
    const ids = { postId: p.id, clipId: clip.id, accountId: p.accountId }, when = timing(p, now);
    if (!started(p) && liveCopy(clip, p.accountId, w)) continue;   // already on that channel
    if (win && win.tone !== 'missed') out.push({ kind: 'submit', rank: 100 + win.minutesLeft, minutesLeft: win.minutesLeft, ...ids });
    if (p.status === 'failed' || stuck(p, now)) out.push({ kind: 'retry', rank: 1000, ...ids });
    if (p.status === 'queued' && p.route === 'manual' && when !== 'wait') out.push({ kind: 'post_yourself', rank: 2500, ...ids });
    if (p.status === 'queued' && p.route !== 'manual' && (when === 'late' || when === 'none')) out.push({ kind: 'pick_time', rank: when === 'late' ? 1500 : 3500, ...ids });
    if (p.status === 'draft_sent') out.push({ kind: 'finish_tiktok', rank: 2000, ...ids });
    if (p.review === 'approved' && viewGap(p)?.state === 'check') out.push({ kind: 'check_views', rank: 6000, ...ids });
  }
  for (const a of w.accounts)
    if (!a.connected && (a.route === 'api' || a.route === 'draft') &&
        w.campaigns.some(c => c.status === 'active' && a.campaignIds.includes(c.id)))
      out.push({ kind: 'reconnect', rank: 3000, accountId: a.id });
  for (const c of w.clips) if (c.status === 'review' && !isDuplicate(c, w)) out.push({ kind: 'review', rank: 4000, clipId: c.id });
  for (const c of w.campaigns)
    if (c.status !== 'ended' && c.rules.some(r => !r.confirmed)) out.push({ kind: 'confirm_rules', rank: 5000, campaignId: c.id });
  return out.sort((a, b) => a.rank - b.rank);
}

// ---------- Rendering ----------

export interface Machines { box: { up: boolean; credits: number }; mac: { onBattery: boolean; freeGb: number; rendering: boolean } }
export function pickRenderer(m: Machines): { where: 'box' | 'mac' | 'wait'; why: string } {
  if (m.box.up && m.box.credits >= LIMITS.boxCreditsPerClip) return { where: 'box', why: 'box is up and has credits.' };
  const boxWhy = m.box.up ? 'box is out of credits' : 'box is down';
  if (m.mac.rendering) return { where: 'wait', why: `${boxWhy} and the Mac is already rendering one clip.` };
  if (m.mac.onBattery) return { where: 'wait', why: `${boxWhy} and the Mac is on battery.` };
  if (m.mac.freeGb < LIMITS.macFreeGb) return { where: 'wait', why: `${boxWhy} and the Mac has under ${LIMITS.macFreeGb} GB free.` };
  return { where: 'mac', why: `${boxWhy}, so the Mac takes one clip at low priority.` };
}

// ---------- Views over time ----------

export interface Snapshot { postId: number; views: number; at: number }
/** Views gained per day and platform, from the running totals. `days` are the start times of each day, oldest first. */
export function dailyGains(snaps: Snapshot[], w: World, days: number[]): Record<Platform, number[]> {
  const out: Record<Platform, number[]> = { youtube: days.map(() => 0), tiktok: days.map(() => 0), instagram: days.map(() => 0) };
  for (const p of w.posts) {
    const mine = snaps.filter(s => s.postId === p.id).sort((a, b) => a.at - b.at);
    const platform = w.accounts.find(a => a.id === p.accountId)?.platform;
    if (!platform) continue;
    const totalBefore = (t: number) => mine.filter(s => s.at < t).at(-1)?.views ?? 0;
    days.forEach((d, i) => { out[platform][i] += Math.max(0, totalBefore(days[i + 1] ?? Infinity) - totalBefore(d)); });
  }
  return out;
}

/** Total views at the end of each day per platform, from the running totals: what a cumulative chart draws. */
export function viewTotals(snaps: Snapshot[], w: World, days: number[]): Record<Platform, number[]> {
  const out: Record<Platform, number[]> = { youtube: days.map(() => 0), tiktok: days.map(() => 0), instagram: days.map(() => 0) };
  for (const p of w.posts) {
    const mine = snaps.filter(s => s.postId === p.id).sort((a, b) => a.at - b.at), platform = w.accounts.find(a => a.id === p.accountId)?.platform;
    if (!platform) continue;
    days.forEach((d, i) => { out[platform][i] += mine.filter(s => s.at < (days[i + 1] ?? d + DAY)).at(-1)?.views ?? 0; });
  }
  return out;
}

// ---------- Your channels ----------

/** What a set of videos adds up to. `gained` leaves out videos that haven't been watched for a day yet. */
export function channelSum(videos: FeedVideo[], now: number) {
  const sum = (f: (v: FeedVideo) => number) => videos.reduce((n, v) => n + f(v), 0), known = videos.filter(v => v.gained !== null);
  return { views: sum(v => v.views), likes: sum(v => v.likes ?? 0), gained: known.length ? sum(v => v.gained ?? 0) : null, partial: known.length < videos.length, week: videos.filter(v => now - v.publishedAt < 7 * DAY).length, average: videos.length ? Math.round(sum(v => v.views) / videos.length) : null };
}
