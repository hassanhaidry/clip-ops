// A proof that Clip Ops can post and submit without Claude: a script drives a real Chrome on this Mac.
// That Chrome has its own profile in data/robot/chrome. You sign in to YouTube and Content Rewards there once, yourself.
//   npm run -s robot -- check   opens that Chrome and says who is signed in. Changes nothing.
//   npm run -s robot -- proof   waits for both sign-ins, asks you to lock the Mac, uploads one PRIVATE test video,
//                               and opens the submit form without sending anything. The result is in data/robot/proof-result.md.
import { chromium } from 'playwright-core';
import type { BrowserContext, Locator, Page } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), HOME = join(process.env.CLIPOPS_DATA ?? join(ROOT, 'data'), 'robot');
const PROFILE = join(HOME, 'chrome'), PORT = Number(process.env.CLIPOPS_CHROME_PORT ?? 9422), APP = `http://localhost:${process.env.CLIPOPS_PORT ?? 4180}/api/`;
const RUN = join(HOME, 'runs', new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')), TEST = join(HOME, 'clip-ops-test.mp4'), TITLE = 'Clip Ops test (delete me)';
/** The only agreement the script may meet on the submit form. Any other wording stops it. */
const WORDING = "I've read the requirements and accept that non-compliant clips may be auto-rejected";

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const log = (text: string) => { const line = `${new Date().toLocaleTimeString('en-GB')} ${text}`; console.log(line); appendFileSync(join(RUN, 'log.txt'), line + '\n'); };
const locked = () => { try { return execFileSync('ioreg', ['-n', 'Root', '-d1'], { encoding: 'utf8' }).includes('"CGSSessionScreenIsLocked"=Yes'); } catch { return false; } };
/** Shows a notification and says it out loud, so you hear it from across the room. */
const tell = (text: string, aloud = true) => {
  log(text);
  spawn('osascript', ['-e', 'on run a', '-e', 'display notification (item 1 of a) with title "Clip Ops" sound name "Glass"', '-e', 'end run', text], { stdio: 'ignore' }).on('error', () => {});
  if (aloud) spawn('say', ['Clip Ops. ' + text], { stdio: 'ignore' }).on('error', () => {});
};
let shots = 0;
const shot = (page: Page, name: string) => page.screenshot({ path: join(RUN, `${String(++shots).padStart(2, '0')}-${name}.png`), timeout: 10000 }).then(() => {}, () => log(`No screenshot for ${name}.`));

type Setup = { channel: string; campaign: string; whopUser?: string };
/** The channel and the campaign come from Clip Ops, so nothing about you is written in this file. */
async function setup(): Promise<Setup> {
  const s: any = await fetch(APP + 'state').then(r => r.json(), () => null);
  if (!s?.world) throw new Error("Clip Ops isn't running. Start it with: npm start");
  const yt = s.world.accounts.find((a: any) => a.platform === 'youtube' && a.channelRef), campaign = JSON.stringify(s).match(/https:\/\/contentrewards\.com\/c\/campaigns\/[\w-]+/)?.[0];
  if (!yt) throw new Error('No YouTube channel with its id is saved in Clip Ops.');
  if (!campaign) throw new Error('No campaign with a Content Rewards link is saved in Clip Ops.');
  return { channel: yt.channelRef, campaign, whopUser: s.world.accounts.find((a: any) => a.platform === 'whop')?.handle ?? s.world.whop?.user };
}

async function chrome(): Promise<BrowserContext> {
  const up = () => fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok, () => false);
  if (!await up()) {
    mkdirSync(PROFILE, { recursive: true });
    // Started the normal way, so it is a real Chrome. The last three switches keep pages working while the screen is locked.
    spawn('open', ['-na', 'Google Chrome', '--args', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
      '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'], { stdio: 'ignore' });
    for (let i = 0; i < 60 && !await up(); i++) await sleep(500);
    if (!await up()) throw new Error("The Clip Ops Chrome didn't start. If its window is already open, quit that Chrome and try again.");
  }
  // A Chrome with no window open can't be driven, so give it a tab first.
  const tabs: { type: string }[] = await fetch(`http://127.0.0.1:${PORT}/json/list`).then(r => r.json(), () => []);
  if (!tabs.some(t => t.type === 'page')) { await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' }).catch(() => {}); await sleep(1500); }
  const ctx = (await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)).contexts()[0]; ctx.setDefaultTimeout(30000); return ctx;
}

/** Who is signed in, read from the open tabs without reloading them, so it never interrupts you while you type. */
async function who(ctx: BrowserContext, s: Setup) {
  let youtube = false, whop = false;
  for (const p of ctx.pages()) {
    const host = URL.canParse(p.url()) ? new URL(p.url()).hostname : '';
    if (host === 'studio.youtube.com') youtube = true;
    if ((host === 'contentrewards.com' || host.endsWith('.contentrewards.com')) && !new URL(p.url()).pathname.startsWith('/login')) {
      const t = await p.locator('body').innerText({ timeout: 3000 }).catch(() => '');
      whop ||= (!!s.whopUser && t.toLowerCase().includes(s.whopUser.replace(/^@/, '').toLowerCase())) || (t.length > 200 && !/\b(sign|log) in\b/i.test(t));
    }
  }
  return { youtube, whop };
}

/** Types into one of YouTube's text boxes the way a person does: click, select all, type. */
async function type(page: Page, box: Locator, text: string) { await box.click(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type(text, { delay: 15 }); }

async function channel(ctx: BrowserContext, s: Setup): Promise<string> {
  const page = await ctx.newPage(); await page.goto(`https://studio.youtube.com/channel/${s.channel}/videos/short`, { waitUntil: 'domcontentloaded' }); await sleep(6000);
  const u = new URL(page.url()), text = await page.locator('body').innerText().catch(() => ''), name = (await page.locator('#entity-name').first().innerText({ timeout: 8000 }).catch(() => '')).trim();
  await shot(page, 'channel');
  if (u.hostname !== 'studio.youtube.com' || !u.pathname.includes(s.channel)) throw new Error('YouTube opened something else: ' + u.hostname + u.pathname.slice(0, 40));
  if (/don.t have permission/i.test(text)) throw new Error("This Google account can't open the channel.");
  await page.close(); return 'The channel page opened' + (name ? `: ${name}.` : '.');
}

/** Uploads a file and saves it as Private. Never Public, and never YouTube's own Schedule. Returns the video's id. */
async function uploadPrivate(ctx: BrowserContext, s: Setup, file: string): Promise<string> {
  const page = await ctx.newPage(); await page.goto(`https://studio.youtube.com/channel/${s.channel}/videos/upload?d=ud`, { waitUntil: 'domcontentloaded' });
  await page.locator('input[type="file"]').first().waitFor({ state: 'attached' });
  // The file is handed over by its path, so there is no size limit and the original goes up untouched.
  const cdp = await ctx.newCDPSession(page), { result } = await cdp.send('Runtime.evaluate', { expression: `document.querySelector('input[type="file"]')` });
  if (!result.objectId) throw new Error('YouTube has no file box on its upload page.');
  await cdp.send('DOM.setFileInputFiles', { objectId: result.objectId, files: [file] });
  const d = page.locator('ytcp-uploads-dialog');
  const title = d.locator('#title-textarea #textbox').or(d.getByRole('textbox', { name: /title/i })).first(); await title.waitFor({ timeout: 90000 });
  await type(page, title, TITLE);
  await type(page, d.locator('#description-textarea #textbox').or(d.getByRole('textbox', { name: /tell viewers|description/i })).first(), 'A test by Clip Ops. Safe to delete.');
  await shot(page, 'details');
  const notKids = d.locator('[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]').or(d.getByRole('radio', { name: /not made for kids/i })).first(); await notKids.scrollIntoViewIfNeeded(); await notKids.click();
  const priv = d.locator('[name="PRIVATE"]').or(d.getByRole('radio', { name: /^Private/i })).first();
  for (let i = 0; i < 4 && !await priv.isVisible(); i++) { await d.locator('#next-button').click(); await sleep(1500); }
  await priv.click();
  const href = await d.locator('a[href*="youtu.be/"], a[href*="youtube.com/shorts/"], a[href*="youtube.com/watch"]').first().getAttribute('href'), id = href?.match(/(?:youtu\.be\/|shorts\/|v=)([\w-]{11})/)?.[1];
  if (!id) throw new Error('YouTube showed no link for the video.');
  // Save only once the whole file is up, or YouTube asks to keep the tab open.
  for (let i = 0; i < 300 && /uploading/i.test(await d.locator('.progress-label').first().innerText({ timeout: 5000 }).catch(() => '')); i++) await sleep(2000);
  await sleep(2000); await shot(page, 'visibility-private');
  await d.locator('#done-button').click(); await sleep(6000); await shot(page, 'saved'); await page.close(); return id;
}

async function isPrivate(ctx: BrowserContext, id: string, file: string): Promise<string> {
  const page = await ctx.newPage(); await page.goto(`https://studio.youtube.com/video/${id}/edit`, { waitUntil: 'domcontentloaded' }); await sleep(8000);
  const t = await page.locator('body').innerText(); await shot(page, 'video-page');
  if (!/\bPrivate\b/.test(t)) throw new Error("The video's page doesn't say Private.");
  await page.close(); return `youtu.be/${id} is Private` + (t.includes(basename(file)) ? ' and kept its file name.' : '. Its file name is not shown.');
}

/** Opens the submit form, checks the agreement's wording, and closes it. It ticks nothing and sends nothing. */
async function submitForm(ctx: BrowserContext, s: Setup): Promise<string> {
  const page = await ctx.newPage(); await page.goto(s.campaign, { waitUntil: 'domcontentloaded' }); await sleep(6000);
  const open = page.getByRole('button', { name: /^submit clip$/i }).or(page.getByRole('link', { name: /^submit clip$/i })).first();
  if (!await open.isVisible().catch(() => false)) { await shot(page, 'campaign'); throw new Error('The campaign page has no "Submit clip" button.'); }
  await open.click(); await sleep(3000);
  const t = (await page.locator('body').innerText()).replace(/[‘’]/g, "'"), boxes = await page.getByRole('checkbox').count(), link = await page.getByPlaceholder(/link/i).count();
  await shot(page, 'submit-form');
  if (!t.includes(WORDING)) throw new Error("The form doesn't show the agreement you approved, word for word.");
  await page.keyboard.press('Escape'); await sleep(500); await page.close();
  return `The form opened and closed, nothing was sent. The agreement matches, with ${boxes} tick ${boxes === 1 ? 'box' : 'boxes'} and ${link ? 'a link box' : 'no link box'}.`;
}

const cmd = process.argv[2];
if (cmd !== 'check' && cmd !== 'proof') { console.log('npm run -s robot -- check    who is signed in, changes nothing\nnpm run -s robot -- proof    the whole test: sign in, lock the Mac, read data/robot/proof-result.md'); process.exit(0); }
mkdirSync(RUN, { recursive: true });
const s = await setup(), ctx = await chrome();
const has = (hosts: string[]) => ctx.pages().some(p => hosts.some(h => p.url().includes(h)));
if (!has(['studio.youtube.com', 'accounts.google.com'])) await (await ctx.newPage()).goto(`https://studio.youtube.com/channel/${s.channel}/videos/short`, { waitUntil: 'domcontentloaded' }).catch(() => {});
if (!has(['contentrewards.com', 'whop.com'])) await (await ctx.newPage()).goto('https://contentrewards.com/c/submissions', { waitUntil: 'domcontentloaded' }).catch(() => {});
await sleep(5000);
let w = await who(ctx, s);
const status = () => `YouTube: ${w.youtube ? 'signed in' : 'not signed in'}. Content Rewards: ${w.whop ? 'signed in' : 'not signed in'}.`;
if (cmd === 'check') { log(status()); process.exit(0); }

spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore', detached: true }).unref();   // the Mac stays awake until this ends
if (!w.youtube || !w.whop) { tell('Sign in to YouTube and Content Rewards in the new Chrome window.'); for (const p of ctx.pages()) if (/accounts\.google|contentrewards/.test(p.url())) await p.bringToFront().catch(() => {}); }
for (let i = 0, last = ''; (!w.youtube || !w.whop) && i < 360; i++, w = await who(ctx, s)) {   // up to 30 minutes
  if (!ctx.pages().length) { tell('The test Chrome window was closed, so the test stopped.', false); process.exit(1); }   // closing it is your way to say not now
  if (status() !== last) log(last = status()); await sleep(5000);
}
if (!w.youtube || !w.whop) { tell('Nobody signed in to both, so the test stopped. Start it again when you are ready.', false); process.exit(1); }
log(status());

tell('Both are signed in. Lock the Mac now and leave it locked for four minutes.');
let wasLocked = false; for (let i = 0; i < 120 && !(wasLocked = locked()); i++) await sleep(5000);   // up to 10 minutes
if (wasLocked) { log('The screen is locked. Starting in 45 seconds.'); await sleep(45000); } else log('The screen was never locked, so this run says nothing about a locked Mac.');

if (!existsSync(TEST)) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', TEST]);
const rows: string[] = []; let id = '', passed = 0, lockedAll = wasLocked;
const step = async (name: string, run: () => Promise<string>) => {
  const before = locked(); let ok = true, note: string;
  try { note = await run(); passed++; } catch (e) {
    ok = false; note = String((e as Error).message).split('\n')[0];
    const p = ctx.pages().at(-1); if (p) { await shot(p, 'failed'); log('On the page: ' + (await p.locator('body').innerText({ timeout: 3000 }).catch(() => '')).replace(/\s+/g, ' ').slice(0, 500)); }
  }
  const still = before && locked(); lockedAll &&= still; log(`${ok ? 'OK' : 'FAILED'}: ${name}. ${note}`);
  rows.push(`| ${name} | ${ok ? 'Yes' : '**No**'} | ${still ? 'Yes' : 'No'} | ${note.replace(/\|/g, '/')} |`); return ok;
};
await step('Open the channel in YouTube Studio', () => channel(ctx, s));
if (await step('Upload a private test video', async () => { id = await uploadPrivate(ctx, s, TEST); return `Saved as youtu.be/${id}.`; })) await step('Check that it is private', () => isPrivate(ctx, id, TEST));
await step('Open the Content Rewards submit form', () => submitForm(ctx, s));

const verdict = passed < rows.length ? `${passed} of ${rows.length} steps worked` : lockedAll ? 'it all worked with the Mac locked' : 'it all worked, but the Mac was not locked the whole time';
writeFileSync(join(HOME, 'proof-result.md'), `# Proof: ${verdict}\n\n${new Date().toLocaleString('en-GB')}\n\n| Step | Worked | Mac locked | What happened |\n|---|---|---|---|\n${rows.join('\n')}\n\n`
  + (id ? `A private video named "${TITLE}" is now on the channel. Delete it in YouTube Studio when you like.\n\n` : '') + `Screenshots and the log are in \`${relative(ROOT, RUN)}\`.\n`);
tell(`The test is done: ${verdict}.`);
process.exit(passed === rows.length ? 0 : 1);
