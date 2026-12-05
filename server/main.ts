// Local server: only this Mac can reach it.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, copyFileSync, createReadStream, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, statfsSync, utimesSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Store, Refused, chatId } from './store.ts';
import { readFeed } from './feeds.ts';
import * as L from '../logic/logic.ts';

const ROOT = resolve(import.meta.dirname, '..'), DATA = resolve(ROOT, process.env.CLIPOPS_DATA ?? 'data'), PORT = Number(process.env.CLIPOPS_PORT ?? 4180);
const run = promisify(execFile), running = (n: string) => run('pgrep', ['-x', n]).then(() => true, () => false);
const store = new Store(DATA, file => { try { const s = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8', timeout: 15000 })); return { seconds: s > 0 ? Math.round(s * 10) / 10 : null }; } catch { return { seconds: null }; } });
/** Tells you on this Mac when Claude can't go on without you. */
function ping() {
  const w = store.world(), now = Date.now(), old: string[] = store.setting('pinged') ?? [], keys: string[] = [];
  const tell = (key: string, title: string, text: string) => { keys.push(key); if (!old.includes(key)) run('osascript', ['-e', 'on run a', '-e', 'display notification (item 2 of a) with title (item 1 of a) sound name "Glass"', '-e', 'end run', title, text]).catch(() => {}); };
  for (const c of w.clips) for (const n of L.needsYou(c, w, now)) if (n.tone === 'urgent') tell(`${n.post!.id}:${n.post!.dueAt}:${n.note}`, `Back in your review: ${c.title}`, n.note);
  for (const p of w.posts) { // a live link on the clock: shown and said out loud, again and again until it's submitted
    const a = L.submitAlarm(p, w, now); if (!a) continue; const title = w.clips.find(c => c.id === p.clipId)!.title, key = `${p.id}:submit:${a.call}`, left = `${a.minutesLeft} ${a.minutesLeft === 1 ? 'minute' : 'minutes'} left`;
    if (!old.includes(key)) run('say', [`Clip Ops. ${title.split(' - ')[0]} is not submitted. ${left}.`]).catch(() => {});
    tell(key, `Submit this now: ${title}`, `${left}. Open Clip Ops for the link.`);
  }
  if (keys.join() !== old.join()) store.remember('pinged', keys);
}
/** Stops the Mac from falling asleep by itself while posts are coming. The screen can be off and locked. A closed lid still sleeps.
 *  It runs on its own, so it holds even if this app stops. Not for test copies. */
async function stayAwake() {
  if (process.env.CLIPOPS_DATA) return;
  const until = L.awakeUntil(store.world(), Date.now()), old: { pid: number; until: number } | null = store.setting('awake');
  const alive = !!old && await run('ps', ['-p', String(old.pid), '-o', 'comm=']).then(r => /caffeinate$/.test(r.stdout.trim()), () => false); if (alive ? old!.until === until : !until) return;
  if (alive) process.kill(old!.pid);
  if (!until) return store.remember('awake', null);
  const p = spawn('/usr/bin/caffeinate', ['-i', '-t', String(Math.ceil((until - Date.now()) / 1000))], { detached: true, stdio: 'ignore' }); p.on('error', e => console.error('The Mac could not be kept awake.', e)); p.unref(); if (p.pid) store.remember('awake', { pid: p.pid, until });
}
let checking = Promise.resolve(); const awake = () => { checking = checking.then(stayAwake).catch(e => console.error('The Mac could not be kept awake.', e)); };
/** The text files beside the videos. If a folder can't be written, the app still works. */
function records() { try { store.intake(); store.records(); } catch (e) { console.error('The campaign folder could not be updated.', e); } try { ping(); } catch (e) { console.error('The notification could not be sent.', e); } awake(); }
store.backup(); records(); setInterval(() => store.backup(), L.HOUR).unref(); setInterval(records, L.MIN).unref();

/** The watchdog. It only starts Claude: one run when a post is coming up or a live link still has to be submitted, never two at once.
 *  The wake time comes from the posts, so approving or moving one changes it at once. Test copies don't start runs unless CLIPOPS_WATCH is set. */
interface Run { id: string; pid: number | null; startedAt: number; endedAt: number | null; code: number | null; why: string[]; log: string }
const CLAUDE = process.env.CLIPOPS_CLAUDE ?? join(process.env.HOME ?? '', '.local/bin/claude');
const alive = (pid: number | null) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };
const runs = (): Run[] => store.setting('watchRuns') ?? [], saveRuns = (r: Run[]) => store.remember('watchRuns', r.slice(0, 30));
let ticking = false;
async function watch() {
  if (ticking || (process.env.CLIPOPS_DATA && !process.env.CLIPOPS_WATCH) || store.setting('watch')?.on === false) return;
  ticking = true; try {
    const now = Date.now(), all = runs(), last = all[0];
    if (last && !last.endedAt) {
      if (alive(last.pid)) { if (now - last.startedAt > L.WATCH.maxRunMin * L.MIN) { console.error(`The posting run from ${new Date(last.startedAt).toTimeString().slice(0, 5)} ran too long, so it was stopped.`); try { process.kill(-last.pid!, 'SIGTERM'); } catch { process.kill(last.pid!, 'SIGTERM'); } } return; }
      last.endedAt = now; saveRuns(all); // ended while the app was restarting
    }
    if (last?.endedAt && now - last.endedAt < L.WATCH.restMin * L.MIN) return;
    const w = store.world(), ready = L.wakes(w, now).filter(x => x.at <= now), tries: Record<string, number> = store.setting('watchTries') ?? {};
    const todo = ready.filter(x => (tries[x.key] ?? 0) < L.WATCH.tries), gaveUp = ready.filter(x => (tries[x.key] ?? 0) === L.WATCH.tries);
    for (const x of gaveUp) { tries[x.key] = L.WATCH.tries + 1; run('osascript', ['-e', 'on run a', '-e', 'display notification (item 2 of a) with title (item 1 of a) sound name "Glass"', '-e', 'end run', 'Clip Ops needs you', `${x.why}: two Claude runs couldn't do it. Open Clip Ops.`]).catch(() => {}); }
    const keep = new Set(L.wakes(w, now).map(x => x.key)); for (const k of Object.keys(tries)) if (!keep.has(k)) delete tries[k];
    if (!todo.length) return store.remember('watchTries', tries);
    const free = await run('memory_pressure', ['-Q']).then(r => Number(/(\d+)%/.exec(r.stdout)?.[1] ?? 100), () => 100);
    if (free < 15) return void console.error(`Only ${free}% memory free, so the posting run waits a minute.`); // never pile up on a small Mac
    for (const x of todo) tries[x.key] = (tries[x.key] ?? 0) + 1; store.remember('watchTries', tries);
    const id = randomUUID(), dir = join(DATA, 'runs'), log = join(dir, `${new Date(now).toISOString().slice(0, 16).replace(':', '-')}.log`); mkdirSync(dir, { recursive: true });
    const prompt = `${readFileSync(join(ROOT, 'server', 'run.md'), 'utf8')}\nWhy you were started:\n${todo.map(x => `- ${x.why} (clip ${x.clipId}, post ${x.postId})`).join('\n')}\n`;
    const fd = openSync(log, 'a'), child: ChildProcess = spawn('/usr/bin/nice', ['-n', '10', CLAUDE, '--chrome', '-p', prompt, '--permission-mode', 'auto', '--session-id', id, '--name', `Clip Ops run ${new Date(now).toTimeString().slice(0, 5)}`], { cwd: ROOT, detached: true, stdio: ['ignore', fd, fd] });
    closeSync(fd); child.on('error', e => console.error('The posting run could not start.', e));
    const r: Run = { id, pid: child.pid ?? null, startedAt: now, endedAt: child.pid ? null : now, code: null, why: todo.map(x => x.why), log }; saveRuns([r, ...all]);
    child.on('exit', code => { const rs = runs(), me = rs.find(x => x.id === id); if (me) { me.endedAt = Date.now(); me.code = code; saveRuns(rs); } });
    child.unref();
  } finally { ticking = false; }
}
setInterval(() => watch().catch(e => console.error('The watchdog stumbled.', e)), 30_000).unref(); setTimeout(() => watch().catch(() => {}), 5000).unref();

/** Reads the public view counts from YouTube, one channel after the other. Only when asked (the Channels screen's button, or `cli views` once per posting batch): the user turned the automatic reading off on 2026-12-05. */
const tried = new Map<string, { at: number; ok: boolean }>(); let reading: Promise<void> | null = null;
function readFeeds(fresh = 15 * L.MIN) {
  return reading ??= (async () => {
    for (const { ref, readAt, error } of store.channels()) {
      const last = tried.get(ref); if (last && (readAt || error) && Date.now() - last.at < (last.ok ? fresh : Math.min(fresh, 5 * L.MIN))) continue;
      const got = await readFeed(ref); tried.set(ref, { at: Date.now(), ok: !got.error });
      try { store.act('feed.save', got); } catch (e) { if (!(e instanceof Refused)) console.error('The view counts could not be saved.', e); } // refused = removed while it was being read
    }
  })().finally(() => { reading = null; });
}

let cache: { at: number; v: any } | null = null;
async function machine() {
  if (cache && Date.now() - cache.at < 4000) return cache.v;
  const [iphone, chrome, rendering, batt] = await Promise.all([running('iPhone Mirroring'), running('Google Chrome'), running('ffmpeg'), run('pmset', ['-g', 'batt']).then(r => /Battery Power/.test(r.stdout), () => false)]);
  const d = statfsSync(ROOT), devices: L.Device[] = [{ id: 1, kind: 'iphone', name: 'iPhone', ready: iphone }, { id: 2, kind: 'ipad', name: 'iPad', ready: true }, { id: 3, kind: 'mac_chrome', name: 'Chrome on this Mac', ready: chrome }];
  const v = { devices, mac: { onBattery: batt, freeGb: Math.floor(d.bavail * d.bsize / 1e9), rendering } }; cache = { at: Date.now(), v }; return v;
}
async function state() { const m = await machine(); return { world: store.world(m.devices), snapshots: store.snapshots(), channels: store.channels(), mac: m.mac, box: store.setting('box'), times: store.times(), night: store.night(), runs: store.setting('runs'), awake: store.setting('awake')?.until ?? null, watch: { on: store.setting('watch')?.on !== false, runs: runs().slice(0, 10), next: L.wakes(store.world(), Date.now())[0] ?? null } }; }

/** What Claude needs to carry out the next step for a clip. */
async function next(clipId: number, timed = false) {
  const w = store.world((await machine()).devices), s = w.clips.some(c => c.id === clipId) ? L.nextRunStep(w, clipId, Date.now(), timed) : null; if (!s) return { do: 'nothing', why: 'Nothing is ready for Claude on this clip. A post with a time waits for it.' };
  const clip = w.clips.find(c => c.id === clipId)!, camp = w.campaigns.find(c => c.id === clip.campaignId)!, a = w.accounts.find(x => x.id === s.post.accountId)!;
  const row = store.one('SELECT c.file_path, a.connection_ref FROM clips c, accounts a WHERE c.id=? AND a.id=?', clipId, a.id)!;
  return { do: s.do, postId: s.post.id, route: s.post.route, url: s.post.url, title: clip.title, postTitle: L.postTitle(clip), copyOnChannel: L.copiesOn(clip, a.id, w)[0] ?? null, dueAt: s.post.dueAt ? new Date(s.post.dueAt).toString() : null, caption: clip.caption, paidPartnership: L.paidOn(clip, camp), file: row.file_path, campaign: camp.name, campaignUrl: camp.sourceUrl, account: { platform: a.platform, handle: a.handle, chromeName: a.chromeName, chromeProfile: a.chromeProfile, channelRef: a.channelRef, connectionRef: row.connection_ref }, minutesLeft: L.submitWindow(s.post, camp, Date.now())?.minutesLeft, ...(s.do === 'submit' ? { whop: { ...w.whop, linked: L.linkedOnWhop(a, w), blocker: L.submitBlocker(a, camp, w) } } : {}) };
}
/** For Claude's posting runs: only what you approved and gave a time that has come. */
async function due() {
  const w = store.world((await machine()).devices), now = Date.now(), name = (p: L.Post) => ({ clipId: p.clipId, title: w.clips.find(c => c.id === p.clipId)!.title, postId: p.id, at: new Date(p.dueAt!).toString() });
  const q = w.posts.filter(p => p.dueAt != null && p.status === 'queued' && p.route !== 'manual');
  return { now: new Date(now).toString(), clips: [...new Set([...q.filter(p => L.timing(p, now) === 'due'), ...w.posts.filter(p => p.status === 'posting' && p.dueAt != null && now - p.dueAt > 10 * L.MIN)].map(p => p.clipId))].filter(id => L.nextRunStep(w, id, now, true)), late: q.filter(p => L.timing(p, now) === 'late').map(name), later: q.filter(p => L.timing(p, now) === 'wait').map(name) };
}
/** Claude's Chrome upload tool takes files under 10 MB, so this makes a smaller copy with the same name. */
const copying = new Map<number, Promise<string>>();
async function smallCopy(clipId: number): Promise<string> {
  const r = store.one('SELECT file_path, seconds FROM clips WHERE id=?', clipId); if (!r?.file_path || !existsSync(r.file_path)) throw new Refused('The video file has moved or been deleted.');
  const dir = join(DATA, 'uploads', String(clipId)), out = join(dir, basename(r.file_path)), src = statSync(r.file_path), tmp = join(dir, 'part.mp4'); mkdirSync(dir, { recursive: true });
  if (existsSync(out) && statSync(out).mtimeMs > src.mtimeMs) return out;
  if (src.size < 9.5e6) { copyFileSync(r.file_path, out); utimesSync(out, new Date(), new Date()); return out; }
  if (!r.seconds) throw new Refused('The length of this video isn\'t known, so it can\'t be made smaller.');
  const kbps = Math.floor(9.2e6 * 8 / r.seconds / 1000) - 165; if (kbps < 500) throw new Refused('This video is too long to fit under 10 MB and still look good. Post it yourself.');
  const pass = (n: number, rest: string[]) => run('nice', ['ffmpeg', '-v', 'error', '-y', '-i', r.file_path, '-c:v', 'libx265', '-preset', 'medium', '-b:v', `${kbps}k`, ...(kbps < 1100 ? ['-vf', 'scale=720:-2'] : []), '-pix_fmt', 'yuv420p', '-x265-params', `pass=${n}:stats=pass.log:log-level=error:pools=2`, ...rest], { cwd: dir, timeout: 600000 });
  await pass(1, ['-an', '-f', 'null', '/dev/null']); await pass(2, ['-tag:v', 'hvc1', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', tmp]);
  for (const f of readdirSync(dir)) if (f.startsWith('pass.log')) rmSync(join(dir, f));
  if (statSync(tmp).size >= 10e6) throw new Refused('The smaller copy is still over 10 MB.'); renameSync(tmp, out); return out;
}
const UPLOAD: Record<L.Platform, string> = { youtube: 'https://www.youtube.com/upload', tiktok: 'https://www.tiktok.com/tiktokstudio/upload', instagram: 'https://www.instagram.com/' };
async function open(what: string, id: number) {
  if (what === 'mirroring') { cache = null; return void await run('open', ['-a', 'iPhone Mirroring']); }
  if (what === 'folder') return void await run('open', ['-a', 'Finder', store.folder(id)]);
  if (what === 'finder') { const r = store.one('SELECT file_path FROM clips WHERE id=?', id); if (!r?.file_path || !existsSync(r.file_path)) throw new Refused('The video file has moved or been deleted.'); return void await run('open', ['-R', r.file_path]); }
  if (what === 'channel') { const a = store.one('SELECT platform, chrome_name, chrome_profile FROM accounts WHERE id=?', id); if (!a) throw new Refused('That account doesn\'t exist.'); if (!a.chrome_profile) throw new Refused(a.chrome_name ? `Add the Profile Path for ${a.chrome_name} on the Accounts screen first, so the right channel opens.` : 'Set this account\'s Chrome profile on the Accounts screen first, so the right channel opens.'); return void await run('open', ['-na', 'Google Chrome', '--args', ...(a.chrome_profile ? [`--profile-directory=${a.chrome_profile}`] : []), UPLOAD[a.platform as L.Platform]]); }
  if (what === 'chat' || what === 'post-chat') { // the chat in the Claude desktop app that has this clip
    const c = chatId(store.one(`SELECT chat_id FROM ${what === 'chat' ? 'clips' : 'posts'} WHERE id=?`, id)?.chat_id); if (!c) throw new Refused('No Claude chat is linked to this clip.');
    return void await run('open', [`claude://claude.ai/epitaxy/${c}`]).catch(() => { throw new Refused('The Claude desktop app didn\'t open. Is it installed on this Mac?'); });
  }
  if (what === 'whop') { // the campaign's page, or the place to link channels, in the Content Rewards window
    const w = store.setting('whop'), url = id ? store.one('SELECT source_url FROM campaigns WHERE id=?', id)?.source_url : 'https://contentrewards.com/c/settings'; if (!url) throw new Refused('Add the campaign\'s link first.');
    if (!w?.chromeProfile) throw new Refused('Set the Chrome profile for Content Rewards in Settings first.'); return void await run('open', ['-na', 'Google Chrome', '--args', `--profile-directory=${w.chromeProfile}`, url]);
  }
  if (what === 'runlog') { const r = runs()[id]; if (!r || !existsSync(r.log)) throw new Refused('That run left no log.'); return void await run('open', ['-e', r.log]); }
  throw new Refused('Can\'t open that.');
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime' };
function file(req: IncomingMessage, res: ServerResponse, path: string) {
  if (!existsSync(path) || !statSync(path).isFile()) return json(res, 404, { error: 'Not found.' });
  const size = statSync(path).size, m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? ''), type = TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
  if (!m || (!m[1] && !m[2])) { res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' }); return void createReadStream(path).on('error', () => res.destroy()).pipe(res); }
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])), to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (from > to) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return void res.end(); }
  res.writeHead(206, { 'content-type': type, 'cache-control': 'no-cache', 'content-length': to - from + 1, 'content-range': `bytes ${from}-${to}/${size}`, 'accept-ranges': 'bytes' }); createReadStream(path, { start: from, end: to }).on('error', () => res.destroy()).pipe(res);
}
function json(res: ServerResponse, code: number, body: unknown) { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); }
async function body(req: IncomingMessage) { let s = ''; for await (const c of req) { s += c; if (s.length > 1e6) throw new Refused('Too much text.'); } try { return JSON.parse(s || '{}'); } catch { throw new Refused('Bad request.'); } }

const hosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
createServer(async (req, res) => {
  try {
    // Other websites must not be able to read or change anything here.
    if (!hosts.includes(req.headers.host ?? '') || (req.headers.origin && !hosts.some(h => req.headers.origin === 'http://' + h))) return json(res, 403, { error: 'Open Clip Ops on this Mac.' });
    const u = new URL(req.url!, 'http://localhost'), [, a, b, c] = u.pathname.split('/');
    if (a === 'api' && req.method === 'POST') {
      if (!/^application\/json/.test(req.headers['content-type'] ?? '')) return json(res, 415, { error: 'Bad request.' });
      const p = await body(req);
      const result = b === 'open' ? (await open(String(p.what), Number(p.id)), {}) : b === 'refresh' ? (await readFeeds(L.MIN), {}) : b === 'act' ? store.act(String(p.action), p.data ?? {}, (await machine()).devices) : null; if (b === 'act') records();
      return result ? json(res, 200, { result, state: await state() }) : json(res, 404, { error: 'Not found.' });
    }
    if (req.method !== 'GET') return json(res, 405, { error: 'Not allowed.' });
    if (a === 'api') {
      if (b === 'state') return json(res, 200, await state());
      if (b === 'files') return json(res, 200, store.files(Number(c)));
      if (b === 'next') return json(res, 200, await next(Number(c), u.searchParams.has('timed')));
      if (b === 'upload') { const id = Number(c); if (!copying.has(id)) copying.set(id, smallCopy(id).finally(() => copying.delete(id))); return json(res, 200, { file: await copying.get(id) }); }
      if (b === 'due') return json(res, 200, await due());
      if (b === 'video' || b === 'poster') {
        const r = store.one('SELECT file_path FROM clips WHERE id=?', Number(c)); if (!r?.file_path || !existsSync(r.file_path)) return json(res, 404, { error: 'The video file has moved or been deleted.' });
        if (b === 'video') return file(req, res, r.file_path);
        const dir = join(DATA, 'posters'), out = join(dir, `${Number(c)}-${Math.floor(statSync(r.file_path).mtimeMs)}.jpg`); mkdirSync(dir, { recursive: true });
        if (!existsSync(out)) await run('ffmpeg', ['-v', 'error', '-y', '-ss', '1', '-i', r.file_path, '-frames:v', '1', '-vf', 'scale=360:-2', out], { timeout: 20000 });
        return file(req, res, out);
      }
      return json(res, 404, { error: 'Not found.' });
    }
    const path = resolve(ROOT, 'dist', '.' + decodeURIComponent(u.pathname)); return file(req, res, path.startsWith(join(ROOT, 'dist') + '/') && existsSync(path) ? path : join(ROOT, 'dist', 'index.html'));
  } catch (e: any) { if (!(e instanceof Refused)) console.error(e); if (!res.headersSent) json(res, e instanceof Refused ? 400 : 500, { error: e instanceof Refused ? e.message : 'Something broke. The details are in the Terminal window running Clip Ops.' }); else res.destroy(); }
}).listen(PORT, '127.0.0.1', () => console.log(`Clip Ops is running at http://localhost:${PORT}`));
