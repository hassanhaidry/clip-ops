# Design system

The values are in [tokens.css](tokens.css).

**The idea:** it works like your editing timeline. Each account is a track, each post is a clip on it, and the playhead is now. The striped tail on a post is the time left to submit its link.

## Rules

1. **Colour means a platform, an urgency, or the one main action.** The main action and the current screen are blue. Other buttons and menus stay grey.
2. **Colour is never the only clue.** Platforms always have their name, states always have words.
3. **One solid button per decision**, and its label says what happens: "Approve for 2 channels", not "Submit".
4. **Every clip is a 9:16 frame**, in three sizes. Real thumbnails replace the title text.
5. **One family: Inter.** Numbers use tabular figures, so columns line up.
6. **Lucide icons, no emoji.**
7. **The page title tells you what to do**, such as "Submit 2 links. The first closes in 8 min."
8. **Dark first, with motion that means something.** Panels have hairline borders. Cards lift on hover, screens slide in, and stat numbers count up when they change. All of it stops for people who turn on Reduce motion.
9. **A stat strip tops the screens with numbers** (Today, Channels, Numbers): one row of tiles, like a scoreboard.

## Screens

| Screen | Question it answers | What's on it |
|---|---|---|
| Today | What do I do now? | Stat strip, timeline, Do next list, money, rendering |
| Clips | Where is everything? | Six columns: Making, Your review, Uploading, Posted, Submitted, Printing. Duplicates and Closed below |
| Clip (opens over any screen) | Is it good to go? | Preview, rule checks, caption, channel picker, approve or send back |
| Night | Is tonight's grid full? | Stat strip, tonight's slots in time order, the next 7 nights, by channel, clips waiting for a slot, the slot settings |
| Campaigns | What are the rules and the pay? | Paste a brief, pay terms, must and must-not lists |
| Channels | How are my channels doing? | Totals, a card per channel that filters the list, the latest videos with views and likes |
| Numbers | What did it earn, and does it match? | Stat strip of money by stage; a views chart like Content Rewards' own (one big total, Cumulative or Daily, platform and range pickers, a smooth glowing curve, Views by platform bars); every post as a grid of video cards like Content Rewards' submissions (tabs by review, sort, play the video, open it on YouTube), or as a table |
| Guide | How does it work, and what's my next step? | Seven steps for the first clip, who does what on every clip, requests to copy for Claude |
| Settings | What's connected? | A menu of sections. Your channels: setup progress, a card per channel (route, Chrome profile, campaigns, Content Rewards link, edit, remove) and Link another account, where you paste a profile link. Then Content Rewards, Devices and Appearance |

Each screen also has a three-step how-to. It shows until you press Got it, and "How this works" brings it back.

On a phone the menu moves to the bottom and Do next comes before the timeline.

## Files

`tokens.css` colours, type, spacing. `app.css` components. The screens are in `web/src/`. After a change, restart with `npm start`.
