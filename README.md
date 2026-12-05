# Clip Ops

A dashboard that runs on your own Mac for clipping campaigns (Whop, Content Rewards and similar). It takes a clip from finished video to payout, and Claude does the posting in your own Chrome.

- **Campaigns:** pay terms, rules and channels for each one. A clip can't be approved until it passes the rules.
- **Calendar:** pick a time, and Claude posts the clip to YouTube at that time. Point at a post for its details, drag it to move it.
- **Board:** every clip shows who has it and what's happening, with a link to its Claude chat. If Claude gets stuck, the clip comes back to you in red and your Mac tells you.
- **Countdown:** how long you have left to submit each link.
- **No double posts:** it knows which videos are already on your channel.
- **Folders:** every video gets its own folder with its title, description and posting history.
- **Channels:** every YouTube channel on one screen, with the views of its latest videos. It updates by itself, without a login.
- **Numbers:** your views, their count, what you should earn and what was paid.

It starts empty. Your campaigns, accounts and videos stay on your Mac, in a `data` folder that Git ignores.

## What you need

- A Mac. Run it there, not on a server: it uses your local video files and your Chrome profiles.
- [Node.js](https://nodejs.org) 24 or newer
- ffmpeg: `brew install ffmpeg`
- For Claude to post: the [Claude desktop app](https://claude.com/download) on a paid plan, and the Claude in Chrome extension in each Chrome profile you post from, signed in to the same Claude account

You can use the dashboard without Claude and post by hand.

## Start it

```bash
git clone https://github.com/hassanhaidry/clip-ops.git
cd clip-ops
npm install
npm start
```

Open http://localhost:4180. The Guide screen takes you through your first clip.

**Easier:** open the folder in the Code tab of the Claude desktop app and say "Set up Clip Ops". Claude checks what's missing and starts it.

## Make it yours

| What | Where |
|---|---|
| Campaigns, pay, rules, video folder, caption starter | Campaigns |
| Channels, Chrome profiles, who posts | Accounts |
| Posting times | Calendar |
| Light or dark | Bottom of the menu |
| Anything else | Ask Claude to change it. The code is yours to edit |

In each campaign, set **Folder with finished videos**. New videos go in there, and each one gets its own folder when you add it.

## Let Claude post on time

In a Claude chat opened in this folder, say "Set up my Clip Ops runs". A run starts every 2 hours and watches your calendar. About 10 minutes before a clip's time it uploads the video as private, then makes it public on time.

The app keeps the Mac from falling asleep while posts are due in the next 24 hours. Keep the lid open and the Mac plugged in, with the Claude app and that channel's Chrome window open. Runs use your Claude plan's limits. Try one clip while you watch before you rely on it.

## Good to know

- YouTube, TikTok and Instagram restrict automated use. Posting this way is your call and your risk. Claude only posts clips you approved, and stops at any warning.
- TikTok and Instagram are posted by you for now. Claude can submit links on Content Rewards once you turn it on under Accounts.
- Never put passwords in the app. It doesn't need them.

## More

[How posting works](POSTING.md), [how it decides things](logic/LOGIC.md), [the design](design/DESIGN.md), [instructions Claude follows](CLAUDE.md)
