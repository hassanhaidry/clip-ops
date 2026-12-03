# Design system

The values are in [tokens.css](tokens.css).

**The idea:** it works like your editing timeline. Each account is a track, each post is a clip on it, and the playhead is now. The striped tail on a post is the time left to submit its link.

## Rules

1. **Colour means a platform or an urgency. Nothing else.** Buttons, menus and charts of money stay grey.
2. **Colour is never the only clue.** Platforms always have their name, states always have words.
3. **One solid button per decision**, and its label says what happens: "Approve for 2 channels", not "Submit".
4. **Every clip is a 9:16 frame**, in three sizes. Real thumbnails replace the title text.
5. **Narrow type for numbers and times**, normal width for reading. One family: Archivo.
6. **Lucide icons, no emoji.**
7. **The page title tells you what to do**, such as "Submit 2 links. The first closes in 8 min."

## Screens

| Screen | Question it answers | What's on it |
|---|---|---|
| Today | What do I do now? | Timeline, Do next list, money, rendering |
| Clips | Where is everything? | Six columns: Making, Your review, Uploading, Posted, Submitted, Printing. Duplicates and Closed below |
| Clip (opens over any screen) | Is it good to go? | Preview, rule checks, caption, channel picker, approve or send back |
| Campaigns | What are the rules and the pay? | Paste a brief, pay terms, must and must-not lists |
| Numbers | What did it earn, and does it match? | Money by stage, views per day, every post side by side |
| Guide | How does it work, and what's my next step? | Seven steps for the first clip, who does what on every clip, requests to copy for Claude |
| Accounts | What's connected? | Devices, then each account's campaigns, route, Chrome profile and sign-in state |

Each screen also has a three-step how-to. It shows until you press Got it, and "How this works" brings it back.

On a phone the menu moves to the bottom and Do next comes before the timeline.

## Files

`tokens.css` colours, type, spacing. `app.css` components. The screens are in `web/src/`. After a change, restart with `npm start`.
