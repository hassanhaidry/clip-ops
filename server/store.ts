// The database and every change the app can make. The dashboard and Claude's commands both go through `act`.
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync, readFileSync, readdirSync, realpathSync, statSync, existsSync, rmSync } from 'node:fs';
import { dirname, basename, join, sep } from 'node:path';
import { homedir } from 'node:os';
import * as L from '../logic/logic.ts';
import * as F from './folders.ts';

export class Refused extends Error {}
const no = (why: string): never => { throw new Refused(why); };
const toSql = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const toMs = (s: unknown) => (s ? Date.parse(String(s).replace(' ', 'T') + 'Z') : null);
const home = (p: string) => p.replace(/^~(?=\/|$)/, homedir());
const VERSION = 8; // raise it when schema.sql changes
const HOSTS: Record<L.Platform, string[]> = { youtube: ['youtube.com', 'youtu.be'], instagram: ['instagram.com'], tiktok: ['tiktok.com'] };

const MAKING: L.ClipStatus[] = ['idea', 'editing', 'rendering'];
/** A chat in the Claude desktop app. Anything else is ignored, so it can never open something different. */
export const chatId = (v: unknown) => (/^local_[A-Za-z0-9-]{1,64}$/.test(String(v ?? '')) ? String(v) : null);
type Row = Record<string, any>;
export interface Input { [k: string]: any }
export interface Probe { (file: string): { seconds: number | null } }

export class Store {
  db: DatabaseSync; dir: string; probe: Probe;
  constructor(dir: string, probe: Probe = () => ({ seconds: null })) {
    this.dir = dir; this.probe = probe;
    if (dir !== ':memory:') mkdirSync(join(dir, 'backups'), { recursive: true });
    this.db = new DatabaseSync(dir === ':memory:' ? dir : join(dir, 'clipops.db'));
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
    const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
    if (!this.one('SELECT 1 FROM sqlite_master WHERE name = ?', 'campaigns')) this.db.exec(schema);
    else if (this.one('PRAGMA user_version')!.user_version < VERSION) this.upgrade(schema);
    this.db.exec(`PRAGMA user_version = ${VERSION}`);
  }
  /** Rebuilds an older database to match schema.sql, keeping every row. A copy of the old one stays in backups. */
  private upgrade(schema: string) {
    if (this.dir !== ':memory:') this.db.prepare('VACUUM INTO ?').run(join(this.dir, 'backups', `before-v${VERSION}-${Date.now()}.db`));
    const cols = (db: string, t: string) => this.all(`SELECT name FROM pragma_table_info('${t}', '${db}')`).map(r => r.name as string);
    const old = this.all("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%'"), tables = old.filter(o => o.type === 'table').map(o => o.name as string);
    this.db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE');
    try {
      for (const t of tables) this.db.exec(`CREATE TEMP TABLE "old_${t}" AS SELECT * FROM main."${t}"`);
      for (const o of old.filter(o => o.type === 'view')) this.db.exec(`DROP VIEW "${o.name}"`);
      for (const t of tables) this.db.exec(`DROP TABLE main."${t}"`);
      this.db.exec(schema.replace(/^PRAGMA.*$/m, ''));
      for (const t of tables) { const keep = cols('temp', `old_${t}`).filter(c => cols('main', t).includes(c)).join(', '); this.db.exec(`INSERT INTO main."${t}" (${keep}) SELECT ${keep} FROM temp."old_${t}"; DROP TABLE temp."old_${t}"`); }
      if (this.all('PRAGMA foreign_key_check').length) throw new Error('The database upgrade did not check out, so nothing was changed.');
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    this.db.exec('PRAGMA foreign_keys = ON');
  }
  all(sql: string, ...a: SQLInputValue[]): Row[] { return this.db.prepare(sql).all(...a) as Row[]; }
  one(sql: string, ...a: SQLInputValue[]): Row | undefined { return this.db.prepare(sql).get(...a) as Row | undefined; }
  run(sql: string, ...a: SQLInputValue[]) { return Number(this.db.prepare(sql).run(...a).lastInsertRowid); }

  /** One copy a day, the newest 14 kept. */
  backup(now = Date.now()) {
    const dir = join(this.dir, 'backups'), file = join(dir, `clipops-${toSql(now).slice(0, 10)}.db`);
    if (!existsSync(file)) this.db.prepare('VACUUM INTO ?').run(file);
    for (const f of readdirSync(dir).filter(f => /^clipops-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().slice(0, -14)) rmSync(join(dir, f));
  }

  world(devices: L.Device[] = []): L.World {
    const rules = this.all('SELECT * FROM rules ORDER BY id'), checks = this.all('SELECT * FROM clip_checks'), links = this.all('SELECT * FROM campaign_accounts');
    const last = (src: string) => new Map(this.all(`SELECT post_id, views FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY post_id ORDER BY taken_at DESC, id DESC) n FROM view_snapshots WHERE source = ?) WHERE n = 1`, src).map(r => [r.post_id, r.views]));
    const pv = last('platform'), cv = last('content_rewards'), paid = new Map(this.all('SELECT post_id, SUM(net_usd) s FROM payouts GROUP BY post_id').map(r => [r.post_id, r.s]));
    const live = new Map(this.all('SELECT video_id, views FROM feed_videos').map(r => [r.video_id, r.views])), both = (a?: number, b?: number) => (a == null && b == null ? null : Math.max(a ?? 0, b ?? 0));
    // The platform's count from when Content Rewards' was written down, so a count that keeps growing isn't held against an old one.
    const then = (id: number) => cv.has(id) ? this.one(`SELECT v.views FROM view_snapshots v, (SELECT datetime(MAX(taken_at), '+5 minutes') t FROM view_snapshots WHERE post_id = ? AND source = 'content_rewards') c WHERE v.post_id = ? AND v.source = 'platform' ORDER BY v.taken_at > c.t, CASE WHEN v.taken_at > c.t THEN julianday(v.taken_at) ELSE -julianday(v.taken_at) END, v.id DESC LIMIT 1`, id, id)?.views ?? null : null;
    return {
      devices, whop: this.setting('whop'),
      campaigns: this.all('SELECT * FROM campaigns ORDER BY id').map(c => ({ id: c.id, name: c.name, payModel: c.pay_model, rateUsd: c.rate_usd ?? 0, minViews: c.min_views, maxPayUsd: c.max_pay_usd, feePct: c.fee_pct,
        submitWithinMin: c.submit_within_min, status: c.status, sourceUrl: c.source_url, briefText: c.brief_text, folder: c.folder, captionTemplate: c.caption_template, multiChannel: !!c.multi_channel, budgetUsd: c.budget_usd, budgetUsedUsd: c.budget_used_usd, budgetAt: toMs(c.budget_at),
        rules: rules.filter(r => r.campaign_id === c.id).map(r => ({ id: r.id, kind: r.kind, text: r.text, confirmed: !!r.confirmed, auto: r.auto })) })),
      accounts: this.all("SELECT * FROM accounts WHERE active = 1 AND platform IN ('youtube','tiktok','instagram') ORDER BY id").map(a => ({ id: a.id, platform: a.platform, handle: a.handle, connected: !!a.connection_ref, channelRef: a.channel_ref,
        chromeName: a.chrome_name, chromeProfile: a.chrome_profile, route: a.route, campaignIds: links.filter(l => l.account_id === a.id).map(l => l.campaign_id) })),
      clips: this.all('SELECT * FROM clips ORDER BY id').map(c => ({ id: c.id, campaignId: c.campaign_id, title: c.title, postTitle: c.post_title, caption: c.caption ?? '', paidPartnership: c.paid_partnership == null ? null : !!c.paid_partnership, status: c.status, seconds: c.seconds, hasFile: !!c.file_path, file: c.file_path ? basename(c.file_path) : null,
        chatId: c.chat_id, chatTitle: c.chat_title, doing: c.doing, doingAt: toMs(c.doing_at),
        checks: Object.fromEntries(checks.filter(k => k.clip_id === c.id).map(k => [k.rule_id, k.result])), checkedBy: Object.fromEntries(checks.filter(k => k.clip_id === c.id).map(k => [k.rule_id, k.checked_by])), checkNotes: Object.fromEntries(checks.filter(k => k.clip_id === c.id && k.note).map(k => [k.rule_id, k.note])) })),
      posts: this.all('SELECT * FROM posts ORDER BY id').map(p => ({ id: p.id, clipId: p.clip_id, accountId: p.account_id, status: p.status, route: p.route, url: p.url, failNote: p.fail_note, failPart: p.fail_part, chatId: p.chat_id, reviewNote: p.review_note,
        draftSentAt: toMs(p.draft_sent_at), dueAt: toMs(p.due_at), postedAt: toMs(p.posted_at), submittedAt: toMs(p.submitted_at), review: p.review, platformViews: both(pv.get(p.id), live.get(videoId(p.url))), platformThen: then(p.id), crViews: cv.get(p.id) ?? null, paidUsd: paid.get(p.id) ?? 0 })),
      videos: this.all('SELECT * FROM channel_videos ORDER BY published_at DESC').map(v => ({ accountId: v.account_id, videoId: v.video_id, file: v.file, title: v.title, privacy: v.privacy, publishedAt: toMs(v.published_at), views: v.views, seenAt: toMs(v.seen_at)! })),
    };
  }
  /** The last count of each day for every post. */
  snapshots(): L.Snapshot[] { return this.all("SELECT post_id, views, taken_at FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY post_id, date(taken_at, 'localtime') ORDER BY taken_at DESC, id DESC) n FROM view_snapshots WHERE source = 'platform') WHERE n = 1").map(r => ({ postId: r.post_id, views: r.views, at: toMs(r.taken_at)! })); }
  /** The YouTube channels whose public numbers are shown: the ones you post to, then the ones you only watch. */
  channels(now = Date.now()): L.Channel[] {
    const feeds = this.all('SELECT * FROM feeds'), mine = this.all("SELECT id, handle, channel_ref FROM accounts WHERE active = 1 AND platform = 'youtube' AND channel_ref IS NOT NULL ORDER BY id");
    const videos = this.all('SELECT f.*, (SELECT views FROM feed_views h WHERE h.video_id = f.video_id AND h.taken_at <= ? ORDER BY h.taken_at DESC LIMIT 1) before FROM feed_videos f ORDER BY f.published_at DESC', toSql(now - L.DAY));
    const one = (ref: string, accountId: number | null, name: string): L.Channel => { const f = feeds.find(x => x.channel_ref === ref); return { ref, accountId, name: f?.name || name, readAt: toMs(f?.read_at), error: f?.error ?? null, videos: videos.filter(v => v.channel_ref === ref).map(v => { const at = toMs(v.published_at)!, before = v.before ?? (now - at < L.DAY ? 0 : null); return { ref, videoId: v.video_id, title: v.title, short: !!v.short, publishedAt: at, views: v.views, likes: v.likes, gained: before === null ? null : v.views - before }; }) }; };
    return [...mine.filter((a, i) => mine.findIndex(x => x.channel_ref === a.channel_ref) === i).map(a => one(a.channel_ref, a.id, a.handle)), ...feeds.filter(f => f.watched && !mine.some(a => a.channel_ref === f.channel_ref)).map(f => one(f.channel_ref, null, 'New channel'))];
  }
  remember(key: string, v: unknown) { this.save(key, v); }
  private save(key: string, v: unknown) { this.run('INSERT INTO settings(key, value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(v)); }
  setting(key: string) { const r = this.one('SELECT value FROM settings WHERE key = ?', key); return r ? JSON.parse(r.value) : null; }

  /** Posting times on this Mac's clock, and the times Claude's scheduled runs were last set to. */
  times(): string[] { return this.setting('times') ?? ['12:00', '17:00', '22:00']; }
  /** The night slot plan. Channels that were removed drop out of it. */
  night(): L.Night { const n = { ...L.NIGHT, ...this.setting('night') }, ids = new Set(this.all('SELECT id FROM accounts WHERE active = 1').map(r => r.id)); return { ...n, accountIds: n.accountIds.filter((id: number) => ids.has(id)) }; }

  /** The campaign's folder on this Mac, or null if it isn't set or isn't there. */
  private root(campaignId: number) { const f = this.one('SELECT folder FROM campaigns WHERE id = ?', campaignId)?.folder; return f && existsSync(home(f)) ? realpathSync(home(f)) : null; }
  /** Finished videos in the campaign's folder that aren't clips yet, newest first. */
  files(campaignId: number) {
    const c = this.one('SELECT folder FROM campaigns WHERE id = ?', campaignId); if (!c?.folder) return [];
    const root = this.root(campaignId) ?? no(`The folder ${c.folder} doesn't exist.`), w = this.world(), used = new Set(this.all('SELECT file_path FROM clips WHERE file_path IS NOT NULL').map(r => r.file_path));
    return F.videosIn(root).filter((f, i, all) => !used.has(f) && all.findIndex(x => basename(x) === basename(f)) === i)
      .map(f => ({ name: basename(f), at: statSync(f).mtimeMs, mb: Math.round(statSync(f).size / 1e6), on: w.accounts.filter(a => L.liveCopy({ file: basename(f) } as L.Clip, a.id, w)).map(a => a.platform) })).sort((a, b) => b.at - a.at);
  }
  private filePath(campaignId: number, name: string) {
    const c = this.one('SELECT folder FROM campaigns WHERE id = ?', campaignId); if (!c?.folder) no('Set the folder for this campaign first.');
    if (basename(name) !== name || !F.isVideo(name)) no('Pick a video from the campaign folder.');
    const root = this.root(campaignId) ?? no(`The folder ${c!.folder} doesn't exist.`), full = F.videosIn(root).find(f => basename(f) === name) ?? no(`${name} isn't in the folder any more.`);
    const real = realpathSync(full); if (!real.startsWith(root + sep)) no('That file is outside the campaign folder.');
    if (this.one('SELECT 1 FROM clips WHERE file_path IN (?, ?)', real, F.homeFor(root, real))) no('That video is already a clip.');
    return { root, file: real };
  }
  /** Where a campaign's videos are, for opening it in Finder. */
  folder(campaignId: number) { return this.root(campaignId) ?? no('That campaign\'s folder isn\'t set, or it isn\'t there any more.'); }
  /** Moves a loose video into its own folder. A clip still in review, with its text untouched, takes the notes beside it. */
  private moveHome(root: string, f: string) {
    const r = this.one('SELECT * FROM clips WHERE file_path = ?', f), n = F.readNotes(f), undo = F.moveIn(root, f);
    try {
      if (r) this.run('UPDATE clips SET file_path=? WHERE id=?', F.homeFor(root, f), r.id);
      if (r?.status === 'review' && !r.post_title && r.caption === caption(this.world().campaigns.find(c => c.id === r.campaign_id)!, r.title)) { this.run('UPDATE clips SET caption=?, post_title=? WHERE id=?', n.description ?? r.caption, n.title?.slice(0, 100) ?? null, r.id); this.recheck(r.id); }
    } catch (e) { undo(); throw e; }
    return undo;
  }
  /** Puts newly finished videos in Your review. Older videos, and ones already on a channel, are left for you to add. */
  intake(now = Date.now()) {
    const added: string[] = [], quiet = (f: () => void) => { try { f(); } catch (e) { if (!(e instanceof Refused)) throw e; } };
    for (const c of this.all("SELECT id, created_at FROM campaigns WHERE status = 'active'")) {
      const root = this.root(c.id); if (!root) continue;
      for (const f of F.loose(root)) {
        const st = statSync(f), w = this.world(), name = basename(f); if (now - Math.max(st.mtimeMs, st.ctimeMs) < 2 * L.MIN || st.mtimeMs < toMs(c.created_at)! || realpathSync(f) !== f) continue;
        if (this.one('SELECT 1 FROM clips WHERE file_path = ?', f) || w.accounts.some(a => L.liveCopy({ file: name } as L.Clip, a.id, w))) continue;
        const old = w.clips.find(x => x.campaignId === c.id && (x.file === name || (!x.hasFile && x.title === F.bare(f)))) ?? w.clips.find(x => x.campaignId === c.id && MAKING.includes(x.status) && L.clipNo(x.title) !== null && L.clipNo(x.title) === L.clipNo(name)); if (old && ['approved', 'rejected'].includes(old.status)) continue;
        quiet(() => { if (old?.status === 'review') this.act('clip.move', { id: old.id, to: 'editing' }, [], now); this.act('clip.file', { campaignId: c.id, id: old?.id, file: name }, [], now); added.push(name); });
      }
      for (const r of this.all("SELECT id, file_path FROM clips WHERE campaign_id = ? AND status = 'review' AND file_path IS NOT NULL", c.id)) if (dirname(r.file_path) === root && existsSync(r.file_path)) this.moveHome(root, r.file_path);
      for (const r of this.all("SELECT id, file_path, caption, post_title FROM clips WHERE campaign_id = ? AND status = 'review' AND file_path IS NOT NULL", c.id)) {
        const n = F.lateNotes(root, r.file_path); if (n) { this.run('UPDATE clips SET caption=?, post_title=? WHERE id=?', n.description ?? r.caption, n.title?.slice(0, 100) ?? r.post_title, r.id); this.recheck(r.id); }
      }
    }
    return added;
  }
  /** Writes README.md and every details.md, and finds videos whose folder was renamed in Finder. */
  records(now = Date.now()) {
    for (const c of this.all('SELECT id FROM campaigns')) {
      const root = this.root(c.id); if (!root) continue;
      const files = F.videosIn(root), rows = this.all('SELECT id, file_path FROM clips WHERE campaign_id = ? AND file_path IS NOT NULL', c.id);
      for (const r of rows.filter(r => !existsSync(r.file_path))) { const at = files.filter(f => basename(f) === basename(r.file_path) && !rows.some(x => x.file_path === f)); if (at.length === 1) { this.run('UPDATE clips SET file_path=? WHERE id=?', at[0], r.id); r.file_path = at[0]; } }
      const w = this.world(), camp = w.campaigns.find(x => x.id === c.id)!, videos = files.map(file => ({ file, clip: w.clips.find(x => x.id === rows.find(r => r.file_path === file)?.id) ?? null })).sort((a, b) => basename(a.file).localeCompare(basename(b.file)));
      for (const v of videos) if (dirname(v.file) !== root) F.writeRecord(join(dirname(v.file), 'details.md'), F.details(v.clip, v.file, camp, w, now));
      F.writeRecord(join(root, 'README.md'), F.overview(camp, videos, root, w, now));
    }
  }
  private recheck(clipId: number) {
    const clip = this.one('SELECT * FROM clips WHERE id = ?', clipId)!;
    for (const r of this.all('SELECT * FROM rules WHERE campaign_id = ?', clip.campaign_id)) {
      const res = L.autoCheck(r.auto, { caption: clip.caption ?? '', seconds: clip.seconds });
      if (res) this.setCheck(clipId, r.id, res, 'system');
    }
  }
  private setCheck(clipId: number, ruleId: number, result: string, by: string, note: string | null = null) {
    this.run('INSERT INTO clip_checks(clip_id, rule_id, result, checked_by, note) VALUES(?,?,?,?,?) ON CONFLICT(clip_id, rule_id) DO UPDATE SET result = excluded.result, checked_by = excluded.checked_by, note = excluded.note', clipId, ruleId, result, by, note);
  }
  private chat(clipId: number, p: Input) { const id = chatId(p.chat); if (id) this.run('UPDATE clips SET chat_title=CASE WHEN chat_id=? THEN COALESCE(?, chat_title) ELSE ? END, chat_id=? WHERE id=?', id, p.chatTitle || null, p.chatTitle || null, id, clipId); }
  private say(clipId: number, doing: unknown, now: number) { this.run('UPDATE clips SET doing=?, doing_at=? WHERE id=?', String(doing).trim().slice(0, 120), toSql(now), clipId); }
  private queue(clip: L.Clip, w: L.World, ids: number[], now: number, at: unknown = null) {
    const { go, skip } = L.planPosts(clip, w, ids, now);
    if (!go.length) no(skip[0]?.why ?? 'Pick at least one channel that doesn\'t have this clip yet.');
    for (const g of go) this.run("INSERT INTO posts(clip_id, account_id, status, route, due_at) VALUES(?,?,'queued',?,?)", clip.id, g.account.id, g.route, dueTime(at, w, g.account.id, now));
    return { queued: go.map(g => `${g.account.platform} ${g.account.handle} (${g.route})`), skipped: skip.map(s => `${s.account.handle}: ${s.why}`) };
  }

  act(name: string, p: Input, devices: L.Device[] = [], now = Date.now()): any {
    const fn = this.actions[name]; if (!fn) no(`There is no action called ${name}.`);
    this.db.exec('BEGIN IMMEDIATE');
    try { const out = fn!(p, this.world(devices), now); this.db.exec('COMMIT'); return out ?? {}; }
    catch (e: any) { this.db.exec('ROLLBACK'); if (/UNIQUE constraint/.test(e.message)) throw new Refused(/posts\.url/.test(e.message) ? 'That link is already saved on another post.' : 'That already exists.'); if (/constraint|cannot be bound/i.test(e.message)) throw new Refused('Something in that form isn\'t valid.'); throw e; }
  }

  actions: Record<string, (p: Input, w: L.World, now: number) => any> = {
    'campaign.save': (p, w) => {
      if (p.id) p = { ...need(w.campaigns, p.id, 'campaign'), ...p }; // an edit keeps whatever it doesn't mention
      const n = (v: any) => (v === '' || v == null ? null : Number(v)); const name = String(p.name ?? '').trim(); if (!name) no('Give the campaign a name.');
      for (const k of ['rateUsd', 'minViews', 'maxPayUsd', 'feePct', 'submitWithinMin']) { const v = n(p[k]); if (v !== null && !(v >= 0)) no('Pay numbers must be zero or more.'); }
      if (p.sourceUrl && !/^https:\/\//.test(p.sourceUrl)) no('The campaign link must start with https://');
      const v = [name, p.sourceUrl || null, p.briefText || null, p.payModel || 'cpm', n(p.rateUsd), n(p.minViews) ?? 0, n(p.maxPayUsd), n(p.feePct) ?? 10, n(p.submitWithinMin) || 30, p.folder || null, p.captionTemplate || null, p.multiChannel === false || p.multiChannel === 'false' ? 0 : 1];
      if (p.id) { this.run('UPDATE campaigns SET name=?, source_url=?, brief_text=?, pay_model=?, rate_usd=?, min_views=?, max_pay_usd=?, fee_pct=?, submit_within_min=?, folder=?, caption_template=?, multi_channel=? WHERE id=?', ...v, p.id); return { id: p.id }; }
      return { id: this.run("INSERT INTO campaigns(name, source_url, brief_text, pay_model, rate_usd, min_views, max_pay_usd, fee_pct, submit_within_min, folder, caption_template, multi_channel, status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'draft')", ...v) };
    },
    /** The budget as the campaign page shows it, read by Claude on every scheduled run. */
    'campaign.budget': (p, w, now) => {
      const c = need(w.campaigns, p.id, 'campaign'), total = Number(p.total), used = Number(p.used);
      if (!(total > 0) || !(used >= 0)) no('Send the budget as two numbers: used and total, in dollars.'); if (used > total * 1.05) no('More is used than the whole budget. Read it again.');
      this.run('UPDATE campaigns SET budget_usd=?, budget_used_usd=?, budget_at=? WHERE id=?', total, Math.min(used, total), toSql(now), c.id);
    },
    'campaign.status': (p, w) => { const c = need(w.campaigns, p.id, 'campaign'); if (p.status === 'active' && (!c.rules.length || c.rules.some(r => !r.confirmed))) no('Add the rules and confirm them first.'); this.run('UPDATE campaigns SET status=? WHERE id=?', p.status, c.id); },
    'rule.save': (p, w) => {
      const c = need(w.campaigns, p.campaignId, 'campaign'), text = String(p.text ?? '').trim(); if (!text) no('Write the rule.');
      if (p.auto && !/^(caption:\S+|seconds:\d+-\d+)$/.test(p.auto)) no('An automatic check looks like caption:#DEMO or seconds:20-60.');
      const id = p.id ? (this.run('UPDATE rules SET kind=?, text=?, auto=?, confirmed=0 WHERE id=? AND campaign_id=?', p.kind, text, p.auto || null, p.id, c.id), p.id) : this.run('INSERT INTO rules(campaign_id, kind, text, auto) VALUES(?,?,?,?)', c.id, p.kind, text, p.auto || null);
      this.run("DELETE FROM clip_checks WHERE rule_id = ? AND clip_id IN (SELECT id FROM clips WHERE status = 'review')", id);
      w.clips.filter(x => x.campaignId === c.id && x.status === 'review').forEach(x => this.recheck(x.id));
      return { id };
    },
    'rule.delete': p => { this.run('DELETE FROM rules WHERE id=?', p.id); },
    'rules.confirm': (p, w) => { const c = need(w.campaigns, p.campaignId, 'campaign'); if (!c.rules.length) no('Add at least one rule first.'); this.run('UPDATE rules SET confirmed=1 WHERE campaign_id=?', c.id); if (c.status === 'draft') this.run("UPDATE campaigns SET status='active' WHERE id=?", c.id); },
    'account.save': (p, w) => {
      if (p.id) { const old = need(w.accounts, p.id, 'account'); p = { ...old, ...(p.chromeName !== undefined && p.chromeName !== old.chromeName ? { chromeProfile: null } : {}), ...p }; } // a new profile name doesn't keep the old one's path
      const handle = String(p.handle ?? '').trim(); if (!handle) no('Add the account name.');
      if (!(p.platform in HOSTS)) no('Pick a platform.');
      const name = String(p.chromeName ?? '').trim() || null; let dir = profileDir(p.chromeProfile);
      if (name && dir) this.run('UPDATE accounts SET chrome_profile=? WHERE chrome_name=?', dir, name); // one profile, one folder, for every account in it
      if (name && !dir) dir = w.accounts.find(a => a.chromeName === name && a.chromeProfile)?.chromeProfile ?? null;
      if (p.route && !L.routeOptions({ platform: p.platform, connected: true, chromeProfile: 'x' } as L.Account).some(o => o.route === p.route)) no('That platform can\'t post that way.');
      let id = p.id;
      if (id) { need(w.accounts, id, 'account'); this.run('UPDATE accounts SET handle=?, chrome_name=?, chrome_profile=?, route=? WHERE id=?', handle, name, dir, p.route || null, id); }
      else id = this.run('INSERT INTO accounts(platform, handle, chrome_name, chrome_profile, route) VALUES(?,?,?,?,?)', p.platform, handle, name, dir, p.route || null);
      if (p.channelRef && !/^UC[\w-]{22}$/.test(p.channelRef)) no('That isn\'t a YouTube channel id.'); this.run('UPDATE accounts SET channel_ref=? WHERE id=?', p.channelRef || null, id);
      this.run('DELETE FROM campaign_accounts WHERE account_id=?', id);
      for (const c of p.campaignIds ?? []) this.run('INSERT INTO campaign_accounts(campaign_id, account_id) VALUES(?,?)', c, id);
      const saved = this.world().accounts.find(x => x.id === Number(id)); if (p.route && saved) this.run("UPDATE posts SET route=? WHERE account_id=? AND status='queued'", L.routeFor(saved, w.devices), id); // waiting posts follow the new choice
      return { id };
    },
    'account.remove': (p, w) => {
      const a = need(w.accounts, p.id, 'account'); if (w.posts.some(x => x.accountId === a.id)) no('That channel has posts here, so it stays with their history.');
      this.run('DELETE FROM accounts WHERE id=?', a.id);
    },
    /** The Content Rewards sign-in. `auto` is the user's own go-ahead, so only set it when they said so. */
    'whop.save': (p, w) => {
      const old = w.whop ?? { chromeName: null, chromeProfile: null, user: null, auto: false, linked: [], seenAt: null }, txt = (k: 'chromeName' | 'user') => p[k] === undefined ? old[k] : String(p[k] ?? '').trim() || null;
      const next = { ...old, chromeName: txt('chromeName'), user: txt('user')?.replace(/^@/, '') ?? null, chromeProfile: p.chromeProfile === undefined ? old.chromeProfile : profileDir(p.chromeProfile), auto: p.auto === undefined ? old.auto : p.auto === true };
      if (next.auto && !next.chromeProfile) no('Add the Profile Path first, so Claude opens the right Chrome window.');
      this.save('whop', next.user !== old.user ? { ...next, linked: [], seenAt: null } : next); // another account has other channels
    },
    /** The channels linked on Content Rewards (Settings, Accounts), read by Claude. Replaces what was saved. */
    'whop.sync': (p, w, now) => {
      if (!w.whop) no('Add your Content Rewards sign-in first.'); if (!Array.isArray(p.accounts)) no('Send the whole list of linked accounts.');
      for (const a of p.accounts) if (!(a?.platform in HOSTS) || !String(a.handle ?? '').trim()) no('Each linked account needs a platform and a name.');
      this.save('whop', { ...w.whop, linked: p.accounts.map((a: any) => ({ platform: a.platform, handle: String(a.handle).trim() })), seenAt: now });
    },
    'account.connect': (p, w) => { need(w.accounts, p.id, 'account'); this.run('UPDATE accounts SET connection_ref=? WHERE id=?', p.connectionRef || null, p.id); },
    /** Everything on a channel right now, read by Claude. Replaces what was saved for it, but keeps file names it already knew. */
    'channel.sync': (p, w, now) => {
      const a = need(w.accounts, p.id, 'account'); if (!Array.isArray(p.videos)) no('Send the whole list of videos on the channel.');
      this.run('DELETE FROM channel_videos WHERE account_id=?', a.id);
      for (const v of p.videos) {
        const at = v.publishedAt ? Date.parse(v.publishedAt) : null; if (at !== null && Number.isNaN(at)) no(`The date on ${v.videoId} isn't valid.`);
        this.run('INSERT INTO channel_videos(account_id, video_id, file, title, privacy, published_at, views, seen_at) VALUES(?,?,?,?,?,?,?,?)', a.id, v.videoId, v.file || w.videos!.find(o => o.accountId === a.id && o.videoId === v.videoId)?.file || null, String(v.title ?? ''), v.privacy, at === null ? null : toSql(at), v.views ?? null, toSql(now));
        const mine = v.privacy === 'private' || v.views == null ? null : w.posts.find(x => x.accountId === a.id && x.status === 'posted' && x.url?.includes(v.videoId));
        if (mine && mine.platformViews !== v.views) this.run("INSERT INTO view_snapshots(post_id, source, views, taken_at) VALUES(?,'platform',?,?)", mine.id, v.views, toSql(now));
      }
      const after = this.world(); return { videos: p.videos.length, duplicates: after.clips.filter(c => L.isDuplicate(c, after)).map(c => c.title) };
    },
    /** One channel's public list, read by the app itself every 15 minutes: {ref, name, videos} or {ref, error}. A failed try keeps the old numbers. */
    'feed.save': (p, w, now) => {
      if (!this.channels(now).some(c => c.ref === p.ref)) no('That channel isn\'t on the Channels screen.'); const at = toSql(now), hourAgo = toSql(now - L.HOUR);
      this.run('INSERT INTO feeds(channel_ref) VALUES(?) ON CONFLICT DO NOTHING', p.ref);
      if (p.error) return void this.run('UPDATE feeds SET error=? WHERE channel_ref=?', String(p.error), p.ref); if (!Array.isArray(p.videos)) no('Send the whole list of videos.');
      this.run('UPDATE feeds SET name=?, read_at=?, error=NULL WHERE channel_ref=?', p.name || null, at, p.ref); this.run('DELETE FROM feed_videos WHERE channel_ref=?', p.ref);
      for (const v of p.videos as L.FeedItem[]) {
        this.run('INSERT OR REPLACE INTO feed_videos(video_id, channel_ref, title, short, published_at, views, likes) VALUES(?,?,?,?,?,?,?)', v.videoId, p.ref, v.title, v.short ? 1 : 0, toSql(v.publishedAt), v.views, v.likes);
        const last = this.one('SELECT views, taken_at FROM feed_views WHERE video_id=? ORDER BY taken_at DESC LIMIT 1', v.videoId); if (!last || (last.views !== v.views && last.taken_at <= hourAgo)) this.run('INSERT INTO feed_views(video_id, views, taken_at) VALUES(?,?,?)', v.videoId, v.views, at);
        const post = v.views ? w.posts.find(x => x.status === 'posted' && videoId(x.url) === v.videoId) : null, old = post && this.one("SELECT views, taken_at FROM view_snapshots WHERE post_id=? AND source='platform' ORDER BY taken_at DESC, id DESC LIMIT 1", post.id);
        if (post && (!old || (old.views !== v.views && old.taken_at <= hourAgo))) this.run("INSERT INTO view_snapshots(post_id, source, views, taken_at) VALUES(?,'platform',?,?)", post.id, v.views, at); // the Numbers screen
      }
      const month = toSql(now - 30 * L.DAY); this.run('DELETE FROM feed_views WHERE taken_at < ? AND EXISTS (SELECT 1 FROM feed_views n WHERE n.video_id = feed_views.video_id AND n.taken_at > feed_views.taken_at AND n.taken_at < ?)', month, month);
    },
    /** A channel you only want to see the numbers of. Takes its id, or any link with the id in it, such as its page in YouTube Studio. */
    'watch.add': (p, _w, now) => {
      const ref = /(?:^|\/|=)(UC[\w-]{22})(?![\w-])/.exec(String(p.channel ?? '').trim())?.[1] ?? no('That has no channel id in it. Open the channel in YouTube Studio and copy that address.'); if (this.channels(now).some(c => c.ref === ref)) no('That channel is already here.');
      this.run('INSERT INTO feeds(channel_ref, watched) VALUES(?,1) ON CONFLICT(channel_ref) DO UPDATE SET watched=1', ref); return { ref };
    },
    'watch.remove': p => { this.run('DELETE FROM feeds WHERE watched=1 AND channel_ref=?', String(p.ref)); },
    'times.save': p => {
      const t = [...new Set<string>((p.times ?? []).filter(Boolean))].sort(); if (!t.length || t.length > 6) no('Pick between one and six posting times.');
      if (t.some(x => !/^([01]\d|2[0-3]):[0-5]\d$/.test(x))) no('A time looks like 17:00.');
      this.save('times', t);
    },
    /** Claude saves this after setting its scheduled runs, so the Calendar can say whether they match. */
    'runs.set': p => { this.save('runs', p.times ?? []); },
    'watch.save': p => { if (typeof p.on !== 'boolean') no('Say on or off.'); this.save('watch', { on: p.on }); }, // the watchdog that starts Claude's posting runs
    'clip.idea': (p, w) => { const c = need(w.campaigns, p.campaignId, 'campaign'), t = String(p.title ?? '').trim(); if (!t) no('Give the clip a title.'); return { id: this.run('INSERT INTO clips(campaign_id, title, caption) VALUES(?,?,?)', c.id, t, caption(c, t)) }; },
    /** Claude calls this when it starts making a clip, so it shows up in Making with the chat it's in. Starting the same number again keeps one clip. */
    'clip.start': (p, w, now) => {
      const c = need(w.campaigns, p.campaignId, 'campaign'), t = String(p.title ?? '').trim(); if (!t) no('Give the clip a title.');
      const same = (x: L.Clip) => x.campaignId === c.id && (x.title === t || (L.clipNo(t) !== null && L.clipNo(x.title) === L.clipNo(t))), old = w.clips.find(x => same(x) && MAKING.includes(x.status)); if (!old && w.clips.some(x => same(x) && x.status !== 'rejected')) no('That clip is already made. Give this one a new number.');
      const id = old?.id ?? this.run('INSERT INTO clips(campaign_id, title, caption) VALUES(?,?,?)', c.id, t, caption(c, t)); if (old && old.title !== t) this.run('UPDATE clips SET title=?, caption=? WHERE id=?', t, caption(c, t), id);
      this.run("UPDATE clips SET status=? WHERE id=?", p.to === 'rendering' ? 'rendering' : 'editing', id); this.chat(id, p); this.say(id, p.doing || 'Started', now); return { id };
    },
    /** What the chat is doing with it now: {id, doing, to: 'editing' | 'rendering'}. */
    'clip.step': (p, w, now) => {
      const c = need(w.clips, p.id, 'clip'); if (!MAKING.includes(c.status)) no('That clip is already made.'); if (p.to && !['editing', 'rendering'].includes(p.to)) no('A clip being made is in editing or rendering.');
      this.run('UPDATE clips SET status=? WHERE id=?', p.to ?? (c.status === 'idea' ? 'editing' : c.status), c.id); this.chat(c.id, p); if (p.doing) this.say(c.id, p.doing, now);
    },
    /** Links a clip to the Claude chat that made it. */
    'clip.chat': (p, w) => { const c = need(w.clips, p.id, 'clip'); if (!chatId(p.chat)) no('That isn\'t a Claude chat id. It starts with local_'); this.chat(c.id, p); },
    'clip.file': (p, w, now) => {
      const old = p.id ? need(w.clips, p.id, 'clip') : null, campaignId = old?.campaignId ?? p.campaignId, c = need(w.campaigns, campaignId, 'campaign');
      if (old && !MAKING.includes(old.status)) no('Send the clip back to editing before changing its video.');
      const { root, file } = this.filePath(c.id, String(p.file)), to = F.homeFor(root, file), name = F.bare(file), { seconds } = this.probe(file), notes = F.readNotes(file);
      // A title that came from another video must not stay on this one.
      const stale = old && old.title !== name && ((L.clipNo(name) !== null && L.clipNo(old.title) === L.clipNo(name)) || F.videosIn(root).some(f => F.bare(f) === old.title)), title = old && !stale ? old.title : name;
      let id = old?.id;
      if (id) { this.run("UPDATE clips SET file_path=?, seconds=?, status='review' WHERE id=?", to, seconds, id); if (stale) this.run('UPDATE clips SET title=?, caption=?, post_title=NULL WHERE id=?', title, caption(c, title), id); this.run('DELETE FROM clip_checks WHERE clip_id=?', id); }
      else id = this.run("INSERT INTO clips(campaign_id, title, caption, file_path, seconds, status, created_at) VALUES(?,?,?,?,?,'review',?)", c.id, title, caption(c, title), to, seconds, toSql(now));
      if (notes.description) this.run('UPDATE clips SET caption=? WHERE id=?', notes.description, id);
      if (notes.title) this.run('UPDATE clips SET post_title=? WHERE id=?', notes.title.slice(0, 100), id);
      this.run('UPDATE clips SET doing=NULL, doing_at=NULL WHERE id=?', id); this.chat(id!, p);
      F.moveIn(root, file); // last, so a refused clip leaves the file where it was
      this.recheck(id); return { id };
    },
    'clip.save': (p, w) => { const c = need(w.clips, p.id, 'clip'), fix = L.canFix(c, w); if (['approved', 'rejected'].includes(c.status) && !L.isDuplicate(c, w) && !fix) no('An approved clip can\'t be changed.'); const t = String(p.title ?? c.title).trim(); if (!t) no('Give the clip a title.'); const yt = String(p.postTitle ?? c.postTitle ?? '').trim(); if (yt.length > 100) no('A YouTube title can be 100 characters at most.'); this.run('UPDATE clips SET title=?, caption=?, post_title=? WHERE id=?', t, String(p.caption ?? c.caption), yt || null, c.id); this.recheck(c.id);
      if (fix) { const now = this.world(), bad = need(now.campaigns, c.campaignId, 'campaign').rules.find(r => need(now.clips, c.id, 'clip').checks[r.id] === 'fail'); if (bad) no(`That breaks a rule: ${bad.text}`); } },
    'clip.paid': (p, w) => {
      const c = need(w.clips, p.id, 'clip'); if (typeof p.on !== 'boolean') no('Say on or off.');
      if (w.posts.some(x => x.clipId === c.id && !['queued', 'failed'].includes(x.status))) no('Posting has already started, so change this on the channel itself.');
      this.run('UPDATE clips SET paid_partnership=? WHERE id=?', p.on ? 1 : 0, c.id);
    },
    /** Gives every loose video in the campaign folder its own folder. Leaves ones still being saved. */
    'folder.tidy': (p, w, now) => {
      const c = need(w.campaigns, p.campaignId, 'campaign'), root = this.root(c.id) ?? no('Set the folder for this campaign first.'), undo: (() => void)[] = [], moved: string[] = [];
      try { for (const f of F.loose(root)) { const to = F.homeFor(root, f); if (now - statSync(f).mtimeMs < 2 * L.MIN || now - statSync(f).ctimeMs < 2 * L.MIN || realpathSync(f) !== f || existsSync(to)) continue; undo.push(this.moveHome(root, f)); moved.push(basename(f)); } }
      catch (e) { undo.reverse().forEach(u => u()); throw e; }
      return { moved };
    },
    'clip.move': (p, w) => {
      const c = need(w.clips, p.id, 'clip'); if (p.to === 'approved' || p.to === 'review') no('Use approve, or add the finished video.');
      if (!L.canMove(c.status, p.to)) no(`A clip can't go from ${c.status} to ${p.to}.`);
      this.run('UPDATE clips SET status=? WHERE id=?', p.to, c.id);
      if (c.status === 'review' && p.to === 'editing') { this.run('UPDATE clips SET file_path=NULL, seconds=NULL WHERE id=?', c.id); this.run('DELETE FROM clip_checks WHERE clip_id=?', c.id); }
    },
    'clip.reopen': (p, w) => {
      const c = need(w.clips, p.id, 'clip'), posts = w.posts.filter(x => x.clipId === c.id); if (c.status !== 'approved') no('That clip isn\'t approved.');
      if (posts.some(x => !['queued', 'failed'].includes(x.status))) no('Posting has already started, so the approval can\'t be taken back.');
      this.run('DELETE FROM posts WHERE clip_id=?', c.id); this.run('DELETE FROM clip_checks WHERE clip_id=?', c.id); this.run("UPDATE clips SET status='review', approved_at=NULL WHERE id=?", c.id); this.recheck(c.id);
    },
    'clip.check': (p, w) => {
      const c = need(w.clips, p.id, 'clip'), camp = need(w.campaigns, c.campaignId, 'campaign'); if (c.status !== 'review') no('Only clips in review are checked.');
      const rules = p.ruleId === 'rest' ? camp.rules.filter(r => !r.auto && c.checks[r.id] !== 'pass' && c.checks[r.id] !== 'fail') : [need(camp.rules, p.ruleId, 'rule')];
      for (const r of rules) { if (r.auto) no('The app checks that rule itself. Change the caption or the video.'); this.setCheck(c.id, r.id, p.result, p.by === 'system' ? 'system' : p.by === 'claude' ? 'claude' : 'you', p.note ?? null); }
    },
    /** {id, accountIds, at} for the channels and time you picked, or {id, night: true} for the next free night slot: the app picks the channel and the time. */
    'clip.approve': (p, w, now) => {
      const c = need(w.clips, p.id, 'clip'), why = L.approvalBlockers(c, need(w.campaigns, c.campaignId, 'campaign')); if (why.length) no(why.join(' '));
      const pick = p.night ? L.nightPick(c, w, this.night(), now) : null, slot = pick && 'why' in pick ? no(pick.why) : pick;
      const out = slot ? this.queue(c, w, [slot.accountId], now, slot.at) : this.queue(c, w, p.accountIds ?? [], now, p.at); this.run("UPDATE clips SET status='approved', approved_at=? WHERE id=?", toSql(now), c.id); return slot ? { ...out, at: new Date(slot.at).toString() } : out;
    },
    /** The night slot plan. Posts that already have a time keep it. */
    'night.save': (p, w) => {
      const old = this.night(), n: L.Night = { on: p.on === undefined ? old.on : p.on === true, start: String(p.start ?? old.start), perChannel: Number(p.perChannel ?? old.perChannel), gapMin: Number(p.gapMin ?? old.gapMin), staggerMin: Number(p.staggerMin ?? old.staggerMin), accountIds: [...new Set<number>((p.accountIds ?? old.accountIds).map(Number))] };
      for (const id of n.accountIds) need(w.accounts, id, 'account'); const bad = L.nightProblem(n); if (bad) no(bad);
      this.save('night', n);
    },
    /** Gives approved clips without a time the next free night slots: their own channel's, or any night channel's if they have none yet. */
    'night.fill': (p, w, now) => {
      const n = this.night(); if (!n.on) no('Night slots are off. Turn them on first.');
      const put = L.fillNight(w, n, now, p.clipIds), title = (id: number) => w.clips.find(c => c.id === id)!.title;
      for (const x of put) { if (x.postId) this.run('UPDATE posts SET due_at=? WHERE id=?', toSql(x.at), x.postId); else this.queue(need(w.clips, x.clipId, 'clip'), this.world(w.devices), [x.accountId], now, x.at); }
      return { placed: put.map(x => `${title(x.clipId)}: ${w.accounts.find(a => a.id === x.accountId)!.handle}, ${new Date(x.at).toString()}`) };
    },
    'clip.add_channels': (p, w, now) => { const c = need(w.clips, p.id, 'clip'); if (c.status !== 'approved') no('Approve the clip first.'); return this.queue(c, w, p.accountIds ?? [], now, p.at); },
    'post.schedule': (p, w, now) => { const x = need(w.posts, p.id, 'post'); if (!['queued', 'failed'].includes(x.status)) no('Only a post that hasn\'t started can get a time.'); const at = dueTime(p.at, w, x.accountId, now, x.id); if (x.status === 'failed' && !at) no('Pick a time, and Claude tries again then.');
      this.run("UPDATE posts SET due_at=?, status='queued', fail_note=NULL, fail_part=NULL WHERE id=?", at, x.id); },
    'post.start': (p, w, now) => { const x = need(w.posts, p.id, 'post'); if (x.status !== 'queued') no(x.status === 'posting' ? 'This was already started. Check the channel before trying again.' : `This post is ${x.status}.`);
      if (L.liveCopy(need(w.clips, x.clipId, 'clip'), x.accountId, w)) no('This video is already on that channel.');
      const t = L.timing(x, now); if (t === 'wait') no('This post is set for later. Clear its time to post it now.'); if (t === 'late') no('It missed its time by over an hour. The user picks a new one.');
      this.run("UPDATE posts SET status='posting', chat_id=? WHERE id=?", chatId(p.chat), x.id); },
    'post.draft_sent': (p, w, now) => { const x = need(w.posts, p.id, 'post'); if (!['queued', 'posting'].includes(x.status)) no(`This post is ${x.status}.`); this.run("UPDATE posts SET status='draft_sent', draft_sent_at=? WHERE id=?", toSql(now), x.id); },
    'post.live': (p, w, now) => {
      const x = need(w.posts, p.id, 'post'), a = need(w.accounts, x.accountId, 'account'); if (x.status === 'posted') no('This post already has a link.');
      const url = postLink(p.url, a.platform);
      const at = p.postedAt ? Number(p.postedAt) : now; if (!(at <= now + L.MIN)) no('The post time is in the future.');
      this.run("UPDATE posts SET status='posted', url=?, posted_at=?, fail_note=NULL, fail_part=NULL WHERE id=?", url, toSql(at), x.id);
    },
    /** Puts the clip back in Your review, in red. `part` is the section the user has to fix: title, caption, video, channel or time. */
    'post.failed': (p, w) => { const x = need(w.posts, p.id, 'post'); if (x.status === 'posted') no('This post is already live.'); this.run("UPDATE posts SET status='failed', fail_note=?, fail_part=?, chat_id=COALESCE(?, chat_id) WHERE id=?", String(p.note ?? '').slice(0, 500) || null, p.part || null, chatId(p.chat), x.id); },
    /** The clip is public, but its link couldn't be submitted. */
    'post.submit_failed': (p, w) => { const x = need(w.posts, p.id, 'post'), note = String(p.note ?? '').trim().slice(0, 500); if (x.status !== 'posted' || x.submittedAt) no('Only a public post that isn\'t submitted yet can have this problem.'); if (!note) no('Say what went wrong.'); this.run('UPDATE posts SET fail_note=?, chat_id=COALESCE(?, chat_id) WHERE id=?', note, chatId(p.chat), x.id); },
    'post.retry': (p, w) => { const x = need(w.posts, p.id, 'post'); if (!['failed', 'posting'].includes(x.status)) no('Only a failed or half-finished post can be tried again.'); this.run("UPDATE posts SET status='queued', fail_note=NULL, fail_part=NULL, due_at=NULL, route=COALESCE(?, route) WHERE id=?", p.route ?? null, x.id); },
    'post.cancel': (p, w) => { const x = need(w.posts, p.id, 'post'); if (!['queued', 'failed'].includes(x.status)) no('It may already be on the channel, so it can\'t be cancelled here.'); this.run('DELETE FROM posts WHERE id=?', x.id); },
    'post.submitted': (p, w, now) => { const x = need(w.posts, p.id, 'post'); if (x.status !== 'posted') no('Post it and save the link first.'); if (x.submittedAt) no('Already submitted.'); this.run("UPDATE posts SET submitted_at=?, review='pending', fail_note=NULL WHERE id=?", toSql(now), x.id); },
    'post.review': (p, w) => { const x = need(w.posts, p.id, 'post'); if (!x.submittedAt) no('Submit the link first.'); if (!['pending', 'approved', 'rejected', 'deleted'].includes(p.review)) no('Pick in review, deleted, approved or rejected.'); this.run('UPDATE posts SET review=?, review_note=? WHERE id=?', p.review, p.note || null, x.id); },
    'post.views': (p, w, now) => { const x = need(w.posts, p.id, 'post'), v = Number(p.views); if (p.views === '' || !Number.isInteger(v) || v < 0) no('Views must be a whole number.'); if (x.status !== 'posted') no('This post isn\'t live yet.'); this.run('INSERT INTO view_snapshots(post_id, source, views, taken_at) VALUES(?,?,?,?)', x.id, p.source, v, toSql(now)); },
    'post.payout': (p, w, now) => { const x = need(w.posts, p.id, 'post'), v = Number(p.netUsd); if (!(v > 0)) no('Enter what you were paid, after fees.'); this.run('INSERT INTO payouts(post_id, net_usd, paid_at) VALUES(?,?,?)', x.id, Math.round(v * 100) / 100, toSql(now)); },
    'payout.undo_last': p => { this.run('DELETE FROM payouts WHERE id = (SELECT MAX(id) FROM payouts WHERE post_id = ?)', p.id); },
    'box.status': (p, _w, now) => { this.save('box', { up: !!p.up, credits: Number(p.credits) || 0, at: now }); },
  };
}
/** The folder name of a Chrome profile. The whole Profile Path is fine too. */
function profileDir(v: unknown): string | null {
  const dir = String(v ?? '').trim().replace(/\/+$/, '').split('/').pop() || null;
  if (dir && !/^(Default|Profile \d+)$/.test(dir)) no('That isn\'t a Profile Path. It ends in "Default" or "Profile" and a number.'); return dir;
}
function need<T extends { id: number }>(list: T[], id: any, what: string): T { const x = list.find(i => i.id === Number(id)); if (!x) throw new Refused(`That ${what} doesn't exist.`); return x; }
/** The video in a YouTube link. */
const videoId = (url: unknown) => /(?:shorts\/|live\/|[?&]v=|youtu\.be\/)([\w-]{11})(?![\w-])/.exec(String(url ?? ''))?.[1] ?? '';
function postLink(link: unknown, platform: L.Platform): string {
  let u: URL; try { u = new URL(String(link).trim()); } catch { return no('Paste the full link, starting with https://'); }
  if (u.protocol !== 'https:' || !HOSTS[platform].some(h => u.hostname === h || u.hostname.endsWith('.' + h)) || u.pathname.length < 2) no(`That isn't a ${{ youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram' }[platform]} post link.`);
  return u.href;
}
/** A picked time, as milliseconds or a date with its time zone. Empty means no time yet. */
function dueTime(at: unknown, w: L.World, accountId: number, now: number, postId?: number): string | null {
  if (at == null || at === '') return null;
  const ms = typeof at === 'number' ? at : Date.parse(String(at)); if (Number.isNaN(ms)) no('That isn\'t a time.');
  if (ms <= now) no('That time has passed. Pick a later one.'); if (ms > now + 60 * L.DAY) no('Pick a time in the next 60 days.');
  if (w.posts.some(x => x.accountId === accountId && x.id !== postId && x.dueAt === ms)) no('Another clip already goes to that channel at that time.');
  return toSql(ms);
}
const caption = (c: L.Campaign, title: string) => (c.captionTemplate || '{title}').replaceAll('{title}', L.plainTitle(title));
