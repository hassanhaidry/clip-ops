import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import * as L from './logic.ts';

const now = Date.UTC(2026, 11, 4, 12);
const camp = (o = {}): L.Campaign => ({ id: 1, name: 'DEMO', payModel: 'cpm', rateUsd: 0.65, minViews: 5000, maxPayUsd: 500, feePct: 10,
  submitWithinMin: 30, status: 'active', rules: [{ id: 1, kind: 'must', text: 'Has #DEMO', confirmed: true }], ...o });
const acc = (id: number, platform: L.Platform, connected = true): L.Account => ({ id, platform, handle: 'h' + id, connected, campaignIds: [1] });
const clip = (o = {}): L.Clip => ({ id: 1, campaignId: 1, title: 't', caption: 'c', status: 'review', checks: { 1: 'pass' }, ...o });
const post = (o = {}): L.Post => ({ id: 1, clipId: 1, accountId: 1, status: 'posted', url: 'u', draftSentAt: null, postedAt: now, submittedAt: null,
  review: 'not_submitted', platformViews: null, crViews: null, paidUsd: 0, ...o });

test('approval needs every rule passed, confirmed, and an active campaign', () => {
  assert.deepEqual(L.approvalBlockers(clip(), camp()), []);
  for (const checks of [{ 1: 'fail' }, { 1: 'unsure' }, {}]) assert.equal(L.approvalBlockers(clip({ checks }), camp()).length, 1);
  assert.equal(L.approvalBlockers(clip({ caption: ' ' }), camp({ status: 'paused' })).length, 2);
  assert.ok(!L.canMove('editing', 'approved') && L.canMove('review', 'approved'));
});
test('submission window changes tone and closes at exactly 30 minutes', () => {
  const at = (m: number) => L.submitWindow(post({ postedAt: now - m * L.MIN }), camp(), now);
  assert.deepEqual([0, 15, 25, 29.9, 30].map(m => at(m)!.tone), ['calm', 'soon', 'urgent', 'urgent', 'missed']);
  assert.equal(at(29.9)!.minutesLeft, 1);
  assert.equal(L.submitWindow(post({ submittedAt: now }), camp(), now), null);
});
test('a live link that is not submitted is taken over, then you are called until it is', () => {
  const whop = { auto: true, linked: [], seenAt: null, user: 'u', chromeName: 'c', chromeProfile: 'p' };
  const w = (o = {}, x = {}) => ({ campaigns: [camp({ sourceUrl: 'https://contentrewards.com/c/campaigns/1' })], accounts: [acc(1, 'youtube')], clips: [clip({ status: 'approved' })], posts: [post(o)], whop, ...x }) as L.World;
  const left = (m: number, o = {}) => L.leftToSubmit(w({ postedAt: now - m * L.MIN, ...o }), now).length;
  assert.deepEqual([1, 7.9, 8, 29, 30].map(m => left(m)), [0, 0, 1, 1, 0]);
  assert.equal(left(1, { failNote: 'blocked' }), 1, 'straight away when the run got stuck');
  assert.equal(left(10, { submittedAt: now }), 0);
  const call = (m: number, o = {}, x = {}) => { const q = w({ postedAt: now - m * L.MIN, ...o }, x); return L.submitAlarm(q.posts[0], q, now)?.call ?? null; };
  assert.deepEqual([11, 12, 15, 16, 28, 30].map(m => call(m)), [null, 0, 0, 1, 4, null]);
  assert.equal(call(0, {}, { whop: { ...whop, auto: false } }), 0, 'at once when only you can submit it');
  assert.equal(call(20, { submittedAt: now }), null);
  assert.equal(L.awakeUntil(w({ postedAt: now - 5 * L.MIN, dueAt: now - 5 * L.MIN }), now), now + 25 * L.MIN, 'the Mac stays awake until it is submitted');
  assert.equal(L.awakeUntil(w({ postedAt: now - 5 * L.MIN, submittedAt: now }), now), null);
});
test('posting limits', () => {
  const tt = acc(1, 'tiktok');
  const drafts = (n: number, age = 0) => Array.from({ length: n }, (_, i) => post({ id: i, status: 'draft_sent', draftSentAt: now - age }));
  const w = (posts: L.Post[], accounts = [tt]) => ({ campaigns: [camp()], accounts, clips: [clip()], posts });
  assert.equal(L.postBlocker(tt, w(drafts(4)), now), null);
  assert.match(L.postBlocker(tt, w(drafts(5)), now)!, /draft/);
  assert.equal(L.postBlocker(tt, w(drafts(5, L.DAY)), now), null);
  const ig = acc(1, 'instagram');
  assert.match(L.postBlocker(ig, w(Array.from({ length: 50 }, (_, i) => post({ id: i })), [ig]), now)!, /Instagram/);
  assert.equal(L.routeFor(acc(1, 'tiktok', false)), 'manual');
  assert.equal(L.targetsFor(clip(), w([post()])).length, 0, 'never posts a clip twice to one account');
});
test('routes: the iPhone is used only when chosen and ready', () => {
  const phone = (ready: boolean): L.Device[] => [{ id: 1, kind: 'iphone', name: 'iPhone', ready }];
  const ig = acc(1, 'instagram', false);
  assert.equal(L.routeFor(ig, phone(true)), 'manual');
  assert.equal(L.routeFor({ ...ig, route: 'iphone' }, phone(true)), 'iphone');
  assert.equal(L.routeFor({ ...ig, connected: true, route: 'iphone' }, phone(false)), 'api');
  assert.ok(!L.routeOptions(acc(1, 'youtube'), phone(true)).some(o => o.route === 'iphone'));
});
test('only picked channels go out, and a live link is submitted before the next post', () => {
  const accounts = [acc(1, 'youtube'), acc(2, 'tiktok'), acc(3, 'instagram', false), acc(4, 'instagram')];
  const w: L.World = { campaigns: [camp()], accounts, clips: [clip()], posts: [] };
  const plan = L.planPosts(clip(), w, [1, 2, 3], now);
  assert.deepEqual([plan.go.map(g => [g.account.id, g.route]), plan.skip.map(s => s.account.id)], [[[1, 'api'], [2, 'draft'], [3, 'manual']], []]);
  plan.go.pop();
  w.posts = plan.go.map((g, i) => post({ id: i + 1, accountId: g.account.id, status: 'queued', postedAt: null, url: null, route: g.route }));
  const step = () => { const s = L.nextRunStep(w, 1, now); return s && s.do + s.post.id; };
  const seen = [step()]; Object.assign(w.posts[1], { status: 'draft_sent', draftSentAt: now });
  seen.push(step()); w.posts[0].status = 'posting';
  seen.push(step()); Object.assign(w.posts[0], { status: 'posted', postedAt: now, url: 'u' });
  w.posts.push(post({ id: 3, accountId: 4, status: 'queued', postedAt: null, url: null, route: 'api' }));
  seen.push(step()); w.posts[0].submittedAt = now;
  seen.push(step()); Object.assign(w.posts[2], { status: 'posted', postedAt: now, url: 'u', submittedAt: now });
  seen.push(step());
  assert.deepEqual(seen, ['hand_over2', 'post1', 'check1', 'submit1', 'post3', null]);
});
test('automatic rule checks', () => {
  const c = (caption: string, seconds: number | null = 30) => ({ caption, seconds });
  assert.deepEqual([L.autoCheck('caption:#DEMO', c('Hi\n#demo.')), L.autoCheck('caption:#DEMO', c('#DEMOfan')), L.autoCheck('seconds:20-60', c('', 61)), L.autoCheck('seconds:20-60', c('', null)), L.autoCheck(null, c(''))],
    ['pass', 'fail', 'fail', 'unsure', null]);
});
test('daily gains come from running totals', () => {
  const w = { campaigns: [], accounts: [acc(1, 'youtube')], clips: [], posts: [post()] }, d = [0, 1, 2].map(k => now + k * L.DAY);
  const at = (k: number, views: number) => ({ postId: 1, views, at: d[0] + k * L.DAY });
  assert.deepEqual(L.dailyGains([at(-.5, 100), at(.2, 150), at(.9, 180), at(2.1, 500)], w, d).youtube, [80, 0, 320]);
  assert.deepEqual(L.viewTotals([at(-.5, 100), at(.2, 150), at(.9, 180), at(2.1, 500)], w, d).youtube, [180, 180, 500], 'the total at the end of each day');
});
test('most urgent action comes first and missed windows are left out', () => {
  const w = { campaigns: [camp()], accounts: [acc(1, 'youtube'), acc(2, 'tiktok')], clips: [clip({ status: 'approved' }), clip({ id: 2 })],
    posts: [post({ id: 1, postedAt: now - 5 * L.MIN }), post({ id: 2, postedAt: now - 22 * L.MIN }), post({ id: 3, postedAt: now - 50 * L.MIN }),
      post({ id: 4, accountId: 2, status: 'draft_sent', postedAt: null, draftSentAt: now })] };
  assert.deepEqual(L.nextActions(w, now).map(a => a.postId ?? a.kind), [2, 1, 4, 'review']);
});
test('board and money stages', () => {
  const w = (...posts: L.Post[]) => ({ campaigns: [camp()], accounts: [acc(1, 'youtube')], clips: [], posts });
  const c = clip({ status: 'approved' });
  assert.equal(L.boardColumn(c, w(), now), 'review', 'no channel is yours to fix');
  const q = (o = {}) => post({ status: 'queued', postedAt: null, url: null, route: 'chrome', dueAt: now + L.HOUR, ...o }), at = (o = {}) => { const x = w(q(o)), n = L.needsYou(c, x, now)[0]; return [L.boardColumn(c, x, now), n?.tone, n?.part]; };
  assert.deepEqual([at(), at({ dueAt: null }), at({ dueAt: now - 2 * L.HOUR }), at({ status: 'failed', failPart: 'caption' }), at({ status: 'posting' }), at({ status: 'posting', dueAt: now - 2 * L.HOUR }), at({ route: 'manual', dueAt: null })],
    [['posting', undefined, undefined], ['review', 'soon', 'time'], ['review', 'urgent', 'time'], ['review', 'urgent', 'caption'], ['posting', undefined, undefined], ['review', 'urgent', 'channel'], ['posting', undefined, undefined]]);
  assert.equal(L.boardColumn(c, w(post()), now), 'posted');
  assert.equal(L.boardColumn(c, w(post({ submittedAt: now, platformViews: 4999 })), now), 'submitted');
  assert.equal(L.boardColumn(c, w(post({ submittedAt: now, platformViews: 5000 })), now), 'printing');
  assert.equal(L.boardColumn(c, w(post({ submittedAt: now, platformViews: 9000, crViews: 4000 })), now), 'submitted', 'their count decides');
  assert.equal(L.boardColumn(c, w(post({ postedAt: now - L.HOUR })), now), 'closed');
  const s = (o: object) => L.moneyStage(post({ submittedAt: now, review: 'approved', ...o }), camp(), now);
  assert.deepEqual([s({ review: 'pending' }), s({ crViews: 4999 }), s({ crViews: 10000 }), s({ crViews: 10000, paidUsd: 5.85 }), s({ review: 'rejected' })],
    ['in_review', 'below_minimum', 'owed', 'paid', 'lost']);
  assert.equal(L.viewGap(post({ platformViews: 1000, crViews: 890 }))!.state, 'check');
  assert.equal(L.viewGap(post({ platformViews: 1000, crViews: 900 }))!.state, 'ok');
});
test('renderer choice protects the Mac', () => {
  const m = (box: object, mac = {}) => L.pickRenderer({ box: { up: true, credits: 5000, ...box }, mac: { onBattery: false, freeGb: 50, rendering: false, ...mac } }).where;
  assert.equal(m({}), 'box');
  assert.equal(m({ credits: 5 }), 'mac');
  for (const mac of [{ onBattery: true }, { freeGb: 9 }, { rendering: true }]) assert.equal(m({ up: false }, mac), 'wait');
});
test('expected pay here matches the database view', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  db.exec("INSERT INTO accounts(id,platform,handle) VALUES(1,'youtube','a')");
  const want = new Map<number, number | null>(); let id = 0;
  for (const payModel of ['cpm', 'per_post', 'pool'] as const) for (const review of ['pending', 'rejected'] as const)
    for (const cr of [null, 0, 4999, 5000, 10000, 769231, 5e6]) {
      id++; const c = camp({ payModel });
      db.prepare('INSERT INTO campaigns(id,name,pay_model,rate_usd,min_views,max_pay_usd) VALUES(?,?,?,?,?,?)').run(id, 'x', payModel, 0.65, 5000, 500);
      db.prepare('INSERT INTO clips(id,campaign_id,title) VALUES(?,?,?)').run(id, id, 't');
      db.prepare('INSERT INTO posts(id,clip_id,account_id,review) VALUES(?,?,1,?)').run(id, id, review);
      db.prepare("INSERT INTO view_snapshots(post_id,source,views) VALUES(?,'platform',20000)").run(id);
      if (cr !== null) db.prepare("INSERT INTO view_snapshots(post_id,source,views) VALUES(?,'content_rewards',?)").run(id, cr);
      want.set(id, L.expectedNet(post({ review, crViews: cr, platformViews: 20000 }), c));
    }
  const rows = db.prepare('SELECT post_id, expected_net_usd e FROM post_results').all() as any[];
  assert.equal(rows.length, id);
  for (const r of rows) assert.equal(r.e, want.get(r.post_id), `post ${r.post_id}`);
});

const vid = (o = {}): L.ChannelVideo => ({ accountId: 1, videoId: 'v', file: 'A.mp4', title: 't', privacy: 'public', publishedAt: now, views: 5, seenAt: now, ...o });
test('a clip already public on every channel is a duplicate, a private copy is not', () => {
  const c = clip({ file: 'a.MP4' }), w = (o = {}): L.World => ({ campaigns: [camp()], accounts: [acc(1, 'youtube')], clips: [c], posts: [], videos: [vid()], ...o });
  assert.deepEqual([L.isDuplicate(c, w()), L.boardColumn(c, w(), now), L.targetsFor(c, w()).length, L.nextActions(w(), now).length], [true, 'duplicate', 0, 0]);
  const hidden = w({ videos: [vid({ privacy: 'private' })] }); assert.deepEqual([L.isDuplicate(c, hidden), L.hiddenCopy(c, 1, hidden)?.videoId, L.targetsFor(c, hidden).length], [false, 'v', 1]);
  assert.equal(L.isDuplicate(c, w({ videos: [vid({ privacy: 'scheduled' })] })), true);
  const two = [acc(1, 'youtube'), acc(2, 'tiktok')]; assert.deepEqual([L.isDuplicate(c, w({ accounts: two })), L.targetsFor(c, w({ accounts: two })).map(a => a.id)], [false, [2]]);
  assert.equal(L.isDuplicate(c, w({ accounts: two, campaigns: [camp({ multiChannel: false })] })), true);
  assert.equal(L.isDuplicate(c, w({ posts: [post()] })), false, 'our own post is not a duplicate of itself');
  const q = w({ posts: [post({ status: 'queued', postedAt: null, url: null, route: 'chrome' })] }); assert.equal(L.nextRunStep(q, 1, now), null);
  assert.equal(L.planPosts(c, w({ accounts: two, videos: [], campaigns: [camp({ multiChannel: false })] }), [1, 2], now).go.length, 1);
});
test('a timed post is taken when its time allows, and held when it is too late', () => {
  const at = (dueAt: number | null, route: L.Route = 'chrome') => post({ status: 'queued', postedAt: null, url: null, route, dueAt }), t = (d: number, r?: L.Route) => L.timing(at(now + d, r), now);
  assert.deepEqual([t(11 * L.MIN), t(10 * L.MIN), t(10 * L.MIN, 'iphone'), t(0, 'iphone'), t(-60 * L.MIN), t(-61 * L.MIN), L.timing(at(null), now)], ['wait', 'due', 'wait', 'due', 'due', 'late', 'none']);
  const step = (p: L.Post, timed: boolean, n = now) => L.nextRunStep({ campaigns: [camp()], accounts: [acc(1, 'youtube')], clips: [clip({ status: 'approved' })], posts: [p] }, 1, n, timed)?.do ?? null;
  assert.deepEqual([step(at(null), true), step(at(null), false), step(at(now + 5 * L.MIN), true), step(at(now - 2 * L.HOUR), false)], [null, 'post', 'post', null]);
});
test('free times skip the past and what is taken on that channel', () => {
  const n = new Date(2026, 11, 4, 13).getTime(), at = (d: number, h: number) => new Date(2026, 11, 4 + d, h).getTime(), w: L.World = { campaigns: [], accounts: [], clips: [], posts: [post({ dueAt: at(0, 17) })] };
  assert.deepEqual(L.freeSlots(['12:00', '17:00'], w, [1], n, 2), [at(1, 12), at(1, 17)]); assert.deepEqual(L.freeSlots(['12:00', '17:00'], w, [2], n, 1), [at(0, 17)]);
});
test('the Mac stays awake until the last post of the next day', () => {
  const q = (h: number, o = {}) => post({ id: h, accountId: h, status: 'queued', postedAt: null, url: null, route: 'chrome', dueAt: now + h * L.HOUR, ...o }), w = (...posts: L.Post[]) => ({ campaigns: [camp()], accounts: [], clips: [clip()], posts }), h = (...p: L.Post[]) => { const t = L.awakeUntil(w(...p), now); return t && (t - now) / L.HOUR; };
  assert.deepEqual([h(), h(q(2), q(5), q(30)), h(q(3, { route: 'manual' })), h(q(-2)), h(q(1, { status: 'failed' }))], [null, 6.5, null, null, null]);
});
test('budget left and when to keep posting', () => {
  const c = (used: number | null, total: number | null, at: number | null = now) => ({ id: 1, name: 'x', payModel: 'cpm', rateUsd: 1, minViews: 0, maxPayUsd: null, feePct: 10, submitWithinMin: 30, status: 'active', rules: [], budgetUsd: total, budgetUsedUsd: used, budgetAt: at }) as L.Campaign;
  assert.equal(L.budgetLeft(c(null, null), now), null);
  assert.deepEqual(L.budgetLeft(c(800, 10000), now), { used: 800, total: 10000, left: 9200, pct: 8, tone: 'plenty', old: false });
  assert.equal(L.budgetLeft(c(9500, 10000), now)!.tone, 'almost'); assert.equal(L.budgetLeft(c(10000, 10000), now)!.tone, 'gone');
  assert.equal(L.budgetLeft(c(1, 10, now - 6 * L.HOUR), now)!.old, true, 'a reading older than a few runs is old');
});
test('rule summary says who checked what', () => {
  const camp = { id: 1, name: 'x', payModel: 'cpm', rateUsd: 1, minViews: 0, maxPayUsd: null, feePct: 10, submitWithinMin: 30, status: 'active', rules: [1, 2, 3, 4].map(id => ({ id, kind: 'must', text: 'r' + id, confirmed: true })) } as L.Campaign;
  const clip = { checks: { 1: 'pass', 2: 'pass', 3: 'fail' }, checkedBy: { 1: 'system', 2: 'claude', 3: 'claude' } } as unknown as L.Clip, s = L.ruleSummary(clip, camp);
  assert.deepEqual([s.all, s.app, s.claude, s.you, s.fail.map(r => r.id), s.open.map(r => r.id)], [4, 1, 1, 0, [3], [4]]);
});
test('night slots: channels follow each other, and approved clips take the earliest free slot', () => {
  const n: L.Night = { on: true, start: '18:00', perChannel: 2, gapMin: 180, staggerMin: 10, accountIds: [1, 2] }, day = new Date(2026, 11, 4).getTime(), at = (h: number, m = 0) => new Date(2026, 11, 4, h, m).getTime();
  assert.deepEqual(L.nightSlots(n, day).map(s => [s.accountId, s.at]), [[1, at(18)], [2, at(18, 10)], [1, at(21)], [2, at(21, 10)]]);
  assert.equal(L.nightProblem({ ...n, staggerMin: 50, gapMin: 90 }), '2 channels 50 minutes apart don\'t fit in 90 minutes. Space the slots out more, or the channels less.');
  assert.match(L.nightProblem({ ...n, perChannel: 9 })!, /1 to 8/); assert.equal(L.nightProblem(n), null);
  const w = (posts: L.Post[] = [], clips = [clip({ id: 1, status: 'approved' }), clip({ id: 2, status: 'approved' }), clip({ id: 3, status: 'approved' })]) => ({ campaigns: [camp()], accounts: [{ ...acc(1, 'youtube'), chromeProfile: 'P' }, { ...acc(2, 'youtube'), chromeProfile: 'P' }, { ...acc(3, 'youtube'), chromeProfile: 'P' }], clips, posts }) as L.World;
  const noon = at(12), put = L.fillNight(w(), n, noon);
  assert.deepEqual(put.map(x => [x.clipId, x.accountId, x.at]), [[1, 1, at(18)], [2, 2, at(18, 10)], [3, 1, at(21)]], 'one channel each, earliest first, never a held channel');
  const queued = post({ id: 9, clipId: 2, accountId: 2, status: 'queued', url: null, postedAt: null, dueAt: null, route: 'chrome' }), taken = post({ id: 8, clipId: 1, accountId: 1, status: 'queued', url: null, postedAt: null, dueAt: at(18, 5), route: 'chrome' });
  assert.deepEqual(L.fillNight(w([queued, taken]), n, noon).map(x => [x.clipId, x.postId, x.accountId, x.at]), [[2, 9, 2, at(18, 10)], [3, null, 1, at(21)]], 'its own channel, and a slot with a post near it is taken');
  assert.deepEqual(L.fillNight(w(), { ...n, on: false }, noon), []);
  assert.deepEqual(L.nightPick(clip({ status: 'review' }), w(), n, at(17, 50)), { accountId: 2, at: at(18, 10) }, 'too close to get ready is skipped');
  assert.equal(L.tonight(n, at(21, 30)), day); assert.equal(L.tonight(n, at(23, 30)), new Date(2026, 11, 5).getTime(), 'once its slots are over, the next night');
  assert.equal(L.tonight({ ...n, start: '00:00' }, at(22)), new Date(2026, 11, 5).getTime(), 'a night from midnight is the one coming up'); assert.equal(L.tonight({ ...n, perChannel: 3 }, new Date(2026, 11, 5, 0, 30).getTime()), day, 'after midnight it is still last night');
  assert.equal(L.tonight({ ...n, perChannel: 1 }, new Date(2026, 11, 5, 0, 30).getTime()), new Date(2026, 11, 5).getTime());
});

test('the watchdog wakes before each timed post, for a half-done post, and for a link left unsubmitted', () => {
  const at = (m: number) => now + m * L.MIN, q = (o = {}) => post({ status: 'queued', url: null, postedAt: null, route: 'chrome', ...o });
  const w = (posts: L.Post[]) => ({ campaigns: [camp()], accounts: [acc(1, 'youtube'), acc(2, 'youtube')], clips: [clip({ id: 1, status: 'approved', title: 'Speed 4 - Hi' })], posts }) as L.World;
  const plan = w([q({ id: 1, dueAt: at(60) }), q({ id: 2, accountId: 2, dueAt: at(30) }), q({ id: 3, dueAt: null }), q({ id: 4, dueAt: at(-90) }), q({ id: 5, dueAt: at(40), route: 'manual' })]);
  assert.deepEqual(L.wakes(plan, now).map(x => [x.postId, x.at]), [[2, at(20)], [1, at(50)]], '10 minutes early; no time, too late or yours to post: none');
  assert.equal(L.wakes(plan, now)[0].why, `Post Speed 4 at ${new Date(at(30)).toTimeString().slice(0, 5)}`);
  const half = post({ id: 6, status: 'posting', url: null, postedAt: null, dueAt: at(-5), route: 'chrome' });
  assert.deepEqual(L.wakes(w([half]), now).map(x => [x.key, x.at]), [['6:check:' + at(-5), at(5)]], 'started, never confirmed: look after 10 minutes');
  assert.deepEqual(L.wakes(w([{ ...half, dueAt: at(-61) }]), now), [], 'over an hour late: left to you');
  const live = post({ id: 7, postedAt: at(-3), dueAt: at(-3) });
  assert.deepEqual(L.wakes(w([live]), now).map(x => [x.key, x.at]), [['7:submit', at(5)]], 'unsubmitted 8 minutes after going public');
  assert.deepEqual(L.wakes(w([{ ...live, failNote: 'Not linked' }, { ...live, id: 8, submittedAt: now }, { ...live, id: 9, postedAt: at(-40) }]), now), [], 'a run said it can\'t, it\'s done, or the window closed');
});
