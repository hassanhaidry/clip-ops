# How the system decides things

The rules live in [logic.ts](logic.ts) and are tested in [logic.test.ts](logic.test.ts). The dashboard and Claude both go through them. Run the tests with `npm run check`.

## A clip's life

```
idea -> editing -> rendering -> review -> approved
           ^                      |
           +---- sent back -------+        (drop it any time before approval, except mid-render)
```

Approval is the only way to post. You can take it back until a channel has the clip. After that it is final: to change the clip, make a new one.

Approving doesn't post anything by itself. A clip needs a time, or you tell Claude to post it now. Claude starts 10 minutes before its time on YouTube, uploads it as private and makes it public on time. Other routes start at their time. More than an hour late, it's held until you pick a new time.

## The board

| Column | Means |
|---|---|
| Making | Claude is making it. The card says what it's doing and which Claude chat it's in. Click the chat to open it |
| Your review | Yours to check and approve. Anything that stopped Claude after that comes back here in red, with the part to fix |
| Uploading | Approved, with a time. Claude's turn, or yours on a channel you post to yourself |
| Posted | Public, with its channel name. The link isn't submitted yet |
| Submitted | The link is in, on Content Rewards or wherever the campaign takes it |
| Printing | It has the campaign's minimum views. Content Rewards' count decides once there is one |
| Duplicates | The same video file is already public on every channel it could go to |
| Closed | Finished earning, dropped, or too late to submit |

**Back in red.** A failed upload, a missed time (over an hour), or a post Claude started and never confirmed. If it needs another title or caption, you can change it there as long as no channel has the clip. Picking a new time sends it on again. A clip that only needs a time or a channel comes back too, but not in red. If a public clip's link can't be submitted, it stays in Posted and turns red. Each problem also sends one notification on the Mac.

**Not submitted yet.** A clip isn't done until its link is in. After 8 minutes, or as soon as the run that posted it gets stuck, another Claude chat can take over the submit. After 12 minutes the Mac calls you, with a notification and out loud, and again every 4 minutes until it's submitted or the window closes. If only you can submit it, the calls start at once. The Mac stays awake until then.

**You can approve only when all of these are true**
- The campaign is active and you've confirmed its rules.
- Every rule passes. A broken rule means send it back. An "unsure" rule needs you to watch and tap "Looks fine".
- Who checked it is kept: the app (automatic rules like a hashtag), Claude while making the clip, or you. So you only watch the clip; the rules Claude marked unsure or broken are the only ones shown to you. Filing a new video clears the checks.
- The post caption is filled in.

YouTube uses the clip's own title when it has one. Otherwise it's the clip name without its number, plus #shorts.

**Paid partnership** is a switch on each clip. It starts on when a "must" rule of the campaign mentions paid partnership or paid promotion, and off otherwise. You can change it until posting starts. It only says whether the platform's own box gets ticked. Nothing is added to the video.

## The campaign folder

One folder per campaign, and one inside it for every video, such as `Video 02 - My Best Clip`. Save a new video loose in the campaign folder. About 2 minutes after it's finished saving, it goes to Your review and moves into its own folder. Videos older than the campaign, or already on a channel, wait until you add them. A new version of a clip still in review replaces it. `details.md` beside it has the title, the description and every place it was posted, with the date, time, channel and link. `README.md` in the campaign folder lists them all, so anyone who opens the folder knows what's what. The app writes these files after every change and never touches one it didn't write. An older version of a video moves to `Old versions`. Nothing is deleted.

## Where an approved clip goes

You pick from the accounts linked to its campaign. All of them start ticked. Each gets the clip once, and the database refuses a second copy.

Each account uses the route you chose, if it's ready. If not, YouTube uses your Chrome profile once it's set, and otherwise you post it yourself. The iPhone is only used when you chose it. The routes and the order of a run are in [POSTING.md](../POSTING.md).

Posting pauses at 100 YouTube uploads a day in total, 50 Instagram posts a day per account, or 5 unfinished TikTok drafts in 24 hours.

## The 30-minute clock

It starts when the post goes live. When you post something yourself, pick how long ago it was when you paste the link.

| Time left | Looks |
|---|---|
| Over 15 min | Plain |
| 15 min or less | Amber |
| 5 min or less | Red |
| None | Missed. Content Rewards won't take it, so it leaves your list |

## What "Do next" shows first

1. Links to submit, least time first
2. Failed uploads, then posts that missed their time
3. Posts that are yours to put up
4. Approved clips that need a time
5. Clips to review
6. Campaign rules to confirm
7. View counts that don't match

## Money

- **Expected pay** = views / 1,000 x rate, up to the cap, minus the fee. Under the minimum it is $0.
- Content Rewards' view count is used when there is one, because that's what they pay on. Before that, the platform's count.
- Pools and retainers show no estimate, since pay depends on other people or on the whole cycle.
- If Content Rewards counts over 10% fewer views than the platform, the post is flagged. Their count is held against the platform's count from the same moment, not today's.
- A clip moves to Closed 40 days after submission: 30 days of earning, then a last 10-day payout round.

## Channel numbers

- They come from YouTube's public list of each channel: the latest 15 videos with views and likes. No login and no key. The app reads it only when asked: the Channels screen's button, or `cli views` once per posting batch. The user turned the automatic 15-minute reading off on 2026-12-05.
- A failed try keeps the old numbers and says how old they are.
- **In 24 hours** = views now minus the views a day ago. A video posted in the last 24 hours starts from 0. An older video shows a dash until the app has watched it for a day.
- These lists only hold public videos and no file names, so they never decide what's a duplicate.
- A channel you only watch isn't an account: it can't be picked for a clip.

## Where a clip renders

[box](https://box.simular.ai), an optional cloud computer, if it's up and has at least 34 credits (about 10 minutes). Otherwise the Mac, but only with nothing else rendering, plugged in, and 10 GB free. Otherwise it waits and says why.

## Numbers I chose

These are my starting points, all at the top of `logic.ts` or in `submitWindow`: the 15 and 5 minute warnings, the 10% view gap, the 34 credits and the 10 GB limit.

## Campaign budget

Claude reads each active campaign's budget from its Content Rewards page on every scheduled run (every 2 hours) and saves what's used and the total. Under 70% used is plenty, so keep posting. From 70% it's getting low, from 90% it's almost gone, and at 100% posting more earns nothing. A reading over 5 hours old is shown as old.
