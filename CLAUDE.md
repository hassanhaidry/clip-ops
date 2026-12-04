# Clip Ops

A local dashboard for clipping campaigns. `npm start` runs it at http://localhost:4180 and must be running for the commands below. `npm run check` type-checks and runs the tests. Real data is in `data/` (never commit it, never edit the database by hand). When `schema.sql` changes, raise `VERSION` in `server/store.ts` and the real database is rebuilt to match on the next start.

## Doing things for the user

Everything goes through one command, which enforces the rules in [logic/LOGIC.md](logic/LOGIC.md). If it says "Refused", tell the user why. Don't work around it.

```
npm run -s cli -- state [campaigns|accounts|clips|posts]
npm run -s cli -- files <campaignId>          finished videos not added yet
npm run -s cli -- next <clipId>               the one thing to do next for an approved clip
npm run -s cli -- due                         clips whose time has come, for a scheduled run
npm run -s cli -- wait <minutes>              the same, but waits until one is due
npm run -s cli -- unsubmitted <minutes>       waits until a live link still has to be submitted
npm run -s cli -- upload <clipId>             a copy under 10 MB for Chrome
npm run -s cli -- do <action> '<json>'        every action is listed in server/store.ts
```

**"Read the brief"**: take `briefText` from the campaign, save the pay terms with `campaign.save {id, ...}` and each requirement with `rule.save`. Never run `rules.confirm`: the user confirms.

**"Make clips"**: use the user's own clip-making skill if there is one. When you start a clip, `clip.start {campaignId, title: "DEMO 04 - Working title", doing: "Cutting", chatTitle: "<this chat's title>"}` puts it in Making, and `clip.step {id, to: "rendering", doing: "Rendering"}` says what's happening. The command adds this chat's id by itself, so the user can open the chat from the clip. One number is one clip: the finished video lands on it even if the title changed. Save the finished video loose in the campaign folder, with `same name.md` beside it holding `## Title` (for YouTube) and `## Description`. The app puts it in the user's review within a few minutes, with that title and description, and moves it into its own folder. `clip.file {campaignId, file}` does it at once.

**The campaign folder**: the app writes `README.md` there and `details.md` in each video's folder after every change. Don't edit them, change things through the app. `folder.tidy {campaignId}` sorts videos that are still loose. Never rename a video file: its name is how duplicates are found.

**"Approve X for YouTube and Instagram"**: the user's words are the approval. Use only the channels they named. If a rule still needs an eye, ask them to look. Don't mark it as fine yourself.

**"Post X"**: loop on `next <clipId>` until it says nothing:
- `post`: run `post.start` first, then post by the route shown, then `post.live {id, url}`. If it fails, `post.failed {id, note, part}`. It goes back to the user's review in red and they get a notification, so write the note for them: what went wrong, in one short sentence. `part` is what they have to fix: `title`, `caption`, `video`, `channel` or `time`. Leave it out if it's none of those.
- `check`: it was started but not confirmed. Look at the channel before anything else. If it's live, save its link. If it's uploaded but private, finish it, unless it's over an hour past its time: then leave it private, `post.failed`, and tell the user. If not, `post.retry`.
- `hand_over`: send the TikTok draft, then `post.draft_sent`.
- `submit`: if `whop.blocker` is null, follow "Submitting on Content Rewards" below. Otherwise give the user the link, the minutes left and the blocker. If submitting itself fails, `post.submit_failed {id, note}` shows it to them in red.

**Posting to YouTube (route `chrome`)**. Use Claude in Chrome, in the user's own Chrome. Never a connector such as Composio.
1. Find the right window: `list_connected_browsers`, then in each browser open `https://studio.youtube.com/channel/<channelRef>/videos/short`. The right one shows the channel named `chromeName` on the left. Another account, a login or "you don't have permission" means try the next browser (`select_browser`). None right: `post.failed` with that note, and stop.
2. Look at the list (Shorts tab, then Videos tab). If the clip is already Public or Scheduled there, don't upload. Run "Look at my channel" below and tell the user.
3. `post.start`. Then:
   - **`copyOnChannel` is private:** open `https://studio.youtube.com/video/<videoId>/edit`, check that its Filename is the clip's file, and use that video. Don't upload again.
   - **No copy:** `npm run -s cli -- upload <clipId>` makes a copy under 10 MB (about a minute; Claude's upload tool stops at 10 MB). Open `https://studio.youtube.com/channel/<channelRef>/videos/upload?d=ud`, `find` the hidden file input and use `file_upload` with that path. Never click "Select files": it opens a Mac dialog you can't use.
4. Title = `postTitle`, description = `caption`, both exactly. Click a box, cmd+a, type, and end with a space so a hashtag menu closes. Audience: "No, it's not Made for Kids".
5. Never use YouTube's own Schedule. Save it as Private first. With a `dueAt` still ahead, wait for it (a background `sleep` until then), and be on the Visibility choice ready to go. At `dueAt`, choose Public and save. With no `dueAt` ("post it now"), choose Public straight away. Read the dialog in a screenshot before the last button. If Checks shows a problem, leave it private, `post.failed` with the note, and stop.
6. Copy the link (`https://www.youtube.com/shorts/<id>`), check the list says Public, then `post.live {id, url}`. The 30 minutes to submit start now, so tell the user at once.
7. Close the tab you opened.

**Submitting on Content Rewards**. Use Claude in Chrome, in the profile named `whop.chromeName`. It's often not the one the channel is in.
1. `list_connected_browsers`, then in each one open `campaignUrl`. The right one shows `whop.user` at the top right. "Sign in" at the top right means try the next (`select_browser`). Not connected: give the user the link and the minutes left, and stop.
2. Open https://contentrewards.com/c/submissions. If the clip is already at the top for this campaign, the user did it: go to step 5.
3. On the campaign page the button must say "Submit clip". "Join Campaign" means the user has to join first: tell them. Click "Submit clip" and type `url` in "Paste a link".
4. `whop.auto` is the user's own go-ahead to tick "I've read the requirements…", for clips they approved and only with that wording. Tick it and look at a screenshot. Any other agreement, or a check on the form that fails, means stop and tell the user. Click "Submit clip" once. If you can't tell whether it worked, look at the submissions page before trying again.
5. Check that the clip is on the submissions page, then `post.submitted {id}`. Close the tab.

Never connect or remove a channel in their settings: the user does that.

**"Check my linked channels"**: in that same window open https://contentrewards.com/c/settings, the Accounts tab, and save every row that says Connected with `whop.sync {accounts: [{platform, handle}]}`.

**"Look at my YouTube channel"**: read both tabs in Studio and save the whole list with `channel.sync {id: accountId, videos: [{videoId, file, title, privacy, publishedAt, views}]}`. `privacy` is public, unlisted, scheduled or private (a draft is private). `file` is the Filename on the video's edit page, and that's how a duplicate is found, so get it for each video the app doesn't know yet. Known names are kept. It also updates the view counts.

**"Set up Clip Ops"** (first time): check `node --version` (24 or newer), `ffmpeg` and `ffprobe`, and say what's missing. Run `npm install`, `npm start` in the background and `npm run check`. Open http://localhost:4180 and walk the user through the Guide screen, starting with their first campaign. They need the Claude extension on in each Chrome profile they post from and in the one for Content Rewards, signed in to the same Claude account. Turn on `whop.auto` only if they say you may submit for them. Then offer the runs below.

**"Set up my Clip Ops runs"**: one scheduled task in the Claude desktop app named `clip-ops-posting`, every 2 hours (`0 */2 * * *`). Its prompt gives this folder's full path and says to start the app if it isn't running and follow "A scheduled run" below. Ask before creating it. After changing its hours, save them with `runs.set {times: ["10:00", ...]}` so the Calendar shows the truth.

**A scheduled run** starts every 2 hours and keeps watch until the next one. Run `npm run -s cli -- wait 110` in the background: it ends when a clip is 10 minutes from its time, or after 110 minutes. For each clip in `clips`, loop on `next <clipId> timed`, which only returns posts the user approved and gave a time. Never approve, pick a time, add a channel, or take a post listed under `late`. If no Chrome window is connected, stop and say so. Submit each link right after its clip goes public. If `whop.blocker` isn't null, give the user the link and move on to the next clip. Then wait again for what is left of the 110 minutes.

**A clip isn't done until it's submitted.** If a run can't submit, it records `post.submit_failed` at once and doesn't try another way. Then the submit watch takes over.

**"Watch the submits"**: in the chat where the user said you may submit every clip they approve, run `npm run -s cli -- unsubmitted 1440` in the background. It ends when a link is public and its run got stuck or took over 8 minutes. Submit those links ("Submitting on Content Rewards" above, the submissions page first), then start it again. If you're stopped too, tell the user at once with the link and the minutes left, on their phone if you can, and start it again without that post: `unsubmitted 1440 <postId>`. Only a block that this chat meets itself counts: never change settings or permissions to get past one.

The app also calls the user by itself: 12 minutes after a clip goes public without being submitted, and every 4 minutes until it is, it shows a notification and says it out loud. If only the user can submit it, that starts straight away.

**"Here are my numbers"**: `post.views {id, source: 'platform'|'content_rewards', views}`, `post.review`, `post.payout {id, netUsd}`. Skip any row you can't match to a post and say so.

**box**: after checking credits, `box.status {up, credits}`.

## Limits

- Stop and ask on a login, a code, a captcha, a warning or the wrong account.
- No scrolling or other activity to make an account look busy or human.
- No passwords, tokens or keys in this folder.
- One render at a time on the Mac.

## Not built yet

TikTok and Instagram are posted by the user; the iPhone route is untested. Renders aren't started from the app.

## Code

`logic/` rules shared by server and screens. `server/` Node with no dependencies; `folders.ts` looks after the campaign folders. `web/src/` React screens; `Guide.tsx` holds the setup steps and every how-to text. `design/` colours and components. There is no sample data: to try something, start a copy with `CLIPOPS_DATA=<temp folder> CLIPOPS_PORT=4182 node server/main.ts`.
