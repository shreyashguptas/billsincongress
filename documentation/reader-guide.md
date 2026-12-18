# Reader guide

Everything the site does, where its data comes from, what the AI does and does not do,
what is collected about you, and the known limits — in plain language. The
[README](../README.md) is the short version; [overview.md](overview.md) is the
architecture and operations reference.

## Why this exists

Congress.gov already publishes everything you need to follow legislation. But it is built for legislative staff, not for citizens. Titles are jargon, status codes are cryptic, and you have to know what you are looking for before you can find it.

Bills in Congress takes exactly the same primary data and reorganises it the way a newspaper of record would: clearly indexed, plainly labelled, fast to read, and honest about what it does and does not know.

It is free to read, has no ads, and you do not need an account to read anything on it. An optional paid plan, **Pro**, emails you when bills you follow move and raises the daily question allowance; nothing that was free before it existed went behind it.

---

## What's actually on the site

### The front page — one Congress at a glance

The home page is a dashboard for a single Congress at a time (by default the newest one we hold bills for; a picker switches between them).

It opens with **who's writing America's laws**, drawn like a chamber of Congress. The outer seats are every bill introduced, split by the sponsor's party; the inner seats are the bills that became law, one seat each. Hover or tap a party to see its own numbers. A small "party not recorded" group counts bill numbers Congress.gov lists with no sponsor at all — in the 117th Congress, eleven House bill numbers held back for the Speaker and the Minority Leader — and the assistant can list them if you ask.

Right under the chamber is a box for asking a question. As you type, bills whose title or number matches appear under it straight away. Pick one to go straight to its page, or press Enter to ask your question instead. The one exception: if you typed a bill number that matches exactly one bill, Enter opens that bill. Under the box are three quick links built from the live numbers, such as the bills that became law this Congress. Each one opens the full list rather than asking the AI, which cannot read hundreds of bills at once.

Below that, it shows:

- **Four headline counts** — bills and resolutions introduced, how many came from each chamber, and how many became law. The counts include resolutions, which are not bills, and say so; the odds of becoming law ("about 1 in 140 that could") count only bills and joint resolutions, because the other resolutions never go to the President.
- **Where bills stand** — the bills stuck in committee as one small block, and every bill that got further zoomed in, one square per bill, stage by stage. It is a blunt picture: in the 119th Congress, close to 90% of everything introduced has not made it out of committee. Under that headline, one line says what a committee is: a small group of members who study a bill before anyone else votes on it. The first row past committee is "Out of committee": bills a committee has approved and sent to the floor, waiting for a vote. The rows for one and both chambers say how many of their measures are resolutions that are already finished there, since a House or Senate resolution only ever needs its own chamber.
- **What Congress is working on** — a wheel of the biggest policy areas, one dot per group of bills, with full names and counts beside it.
- **Leading sponsors** — the ten members who introduced the most bills, as a bar chart coloured by party. Members are counted by Congress.gov's own member id, so someone whose bills spell their name two ways ("Jacky" and "Jacklyn" Rosen) is one member, and two members who share a name (the 118th's Senator and Representative Robert Menendez) are two.
- **Where bills come from** — a map of the states shaded by how many bills their members sponsored, with a per-member view so big states don't win just by being big. On a phone, the first tap on a state shows its numbers and a second opens its bills.
- **Introductions month by month** — hover, tap or drag across it to read any month's counts. Bills introduced growing upward and, growing downward, how many of each month's bills went on to become law, each on its own scale. A written sentence names the busiest month, the quietest full month, and the month whose bills produced the most laws. Laws sit under the month the bill was filed, not the month it was signed.
- **Volume across recent Congresses** — how this Congress compares with the two before it.

Nearly every number on the page is clickable. Click a stage, a sponsor or a state and you land in the bill list already filtered to it. A policy area on the current Congress takes you somewhere better: that topic's own browse page, which explains what the grouping means before it lists the bills.

### Every bill, browsable

`/bills` is the full browser. You can search by title or bill number, start typing a sponsor's name to pick them from a list, and filter by status, Congress, policy area (33 of them), state, date introduced, date last acted on, and bill type. The status choice "Just introduced" means the bills introduced in the last 30 days, whatever has happened to them since (in an earlier Congress, which has no bills that recent, it still means the bills that never got past introduction): almost every bill is sent to a committee the day it is introduced, so the bills still at the bare "introduced" stage are a handful of numbers reserved for party leaders, not new bills. Bill titles don't name their sponsors, so a member's name typed into the title search finds nothing; when that happens and the name belongs to exactly one member, the empty page offers to show that member's bills instead. A question typed there ("how many bills about school lunch…") finds nothing for the same reason, so the empty page offers to ask it, and the assistant answers it with the list's other filters but not the search words. A search address like `billsincongress.com/search?q=education`, which some browsers use for site search, opens `/bills` searching for those words. Every filter is in the page address, so you can bookmark or share a filtered list. On a bill page, **All bills** returns to the list you last had in that tab, with its filters; the header's **Bills** always opens the full list.

The list is in date order, newest first, and a Sort menu above it changes which date. Where it starts depends on what you have chosen:

- **An Outcome** (such as "Became law"): the day each bill reached it, so the newest laws come first.
- **"Just introduced"**: the day each bill was introduced.
- **A title search**: best match.
- **Anything else**: the bill's latest action.

From there you can switch to latest action or date introduced, and back. Each row shows the date the list is sorted on, with a label saying which date it is.

Each filter's own control displays what it is currently set to, with a running "N filters applied · Clear all" line under the row, and every filter is written into the address bar — so a filtered view can be bookmarked, shared, or walked back through with the browser's Back button. The numbered page links at the bottom follow the filters too: page 2 of a search is page 2 of that search. Filters are deliberately *not* remembered between visits, because silently re-applying last week's filters is how people end up staring at an unexplained empty page.

### Forty ways in

Between the front page and roughly 56,500 individual bill pages sit 42 browse pages: two by chamber (House, Senate), seven by stage (newly introduced, in committee, passed one chamber, passed both chambers, on the President's desk, became law, vetoed) and 33 by policy topic. "Newly introduced" lists the last 30 days of bills, newest first, for the same reason as the "Just introduced" filter above.

Each one is written as a document, not just a filtered list with a new heading. Every one carries a plain-language explanation of what that grouping actually means — what "in committee" really implies, why most bills stop there, what a concurrent resolution is for.

Each list is in date order, newest first, and one click turns it around to oldest first. The date is the one that page is about: on "Bills that became law" it is the day each bill became law, on "Vetoed bills" the day of the veto, on "Passed one chamber" the day it passed. The House, Senate and topic pages go by each bill's most recent action. Every row shows its date with a label saying which date it is, so the order you see is the order the page claims.

### A page for every bill

Each bill page reads top to bottom in the order most people ask about a bill: what it is, what it does, where it stands, then the detail.

- **The top**: the bill number and Congress, its policy area, the official title, when it was introduced and who sponsored it ("Sponsored by", with party and state).
- **In short** — one sentence saying what the bill does, right under the title, when Congress has published a summary: that summary's first sentence, word for word, and the page says so. A short title the summary opens with ("…Act of 2024 or the JUDGES Act of 2024") is left off. When the summary opens with a heading rather than a sentence ("DIVISION A--INCREASING AMERICAN ENERGY PRODUCTION…"), there is no In short, only a link down to the summary. When Congress has not published one, one small line says there is no plain-language summary yet (or, for a measure that expired when its Congress ended, that Congress did not publish one) and links to "What the record says" further down; the page does not repeat the title in other words. It never guesses.
- **Where it stands** — the current stage, with one plain sentence under it saying what that stage means (for a pocket veto, that the President let it die while Congress was away and no vote can overrule it; for a measure whose two-year Congress ended before it finished, no such line: it expired, and the card says so), how many days the bill has been on its way (or took to become law), and the road with every step named. On a computer this sits beside the title. Resolutions that cannot become law get a shorter road that ends where they are finished: a simple resolution (H.Res., S.Res.) has three steps and ends at "Agreed to by the House" or "by the Senate"; a concurrent resolution (H.Con.Res., S.Con.Res.) has four and ends at "Agreed to by both chambers". A sentence under the road says why: neither ever goes to the President, and neither is a law. A joint resolution proposing a change to the Constitution has five steps and ends at "To the states": it needs two in three votes in each chamber, never goes to the President, and counts only if three in four states approve it. Its status card links to what a joint resolution is rather than "How a bill becomes law". The same shorter road and the same words appear wherever the site shows a stage: the bill lists, the bill cards in answers, your account page and the alert emails. Under the road, **What happens next**: one sentence naming the next step on the measure's road ("Next on the road: the full House would have to vote on it."), or "Nothing more" once it is finished or its Congress has ended. It is a rule of how Congress works, not a forecast about this bill; where the usual road has exceptions, it says "usually" (a bill in committee usually needs the committee's approval to reach the floor, but not always). "Passed both chambers" means each chamber has passed a version, not necessarily the same one, so both would have to agree on one text before it can go to the President. A joint resolution proposing a constitutional amendment goes to the states instead, never to the President, once both chambers agree on one text, each by two-thirds. For a bill on the President's desk it gives the whole rule: 10 days, not counting Sundays, from when it arrives; if the President neither signs nor vetoes it, it becomes law anyway, unless Congress has adjourned in a way that stops the President from sending it back, in which case it dies (a pocket veto). For a vetoed bill it gives the override rule (two-thirds of each chamber; a pocket veto cannot be overridden); when the record shows a pocket veto, it says no vote can override it; and when the record shows a chamber voted on overriding the veto and fell short, that vote with its date and tally. A measure from a Congress that has ended says it expired, in the status card and in the paragraph that describes it, never that it is still in committee. A measure that can still move also shows how many days are left in the two-year Congress; a vetoed bill does not, since a veto is not a step on the way. Then the link to the official PDF where one exists, and the Save and Email me updates buttons.
- **The official plain-English summary**, when Congress has published one. It picks up after its first sentence, which is already printed under the title as "In short", so nothing is read twice. Beside it is a "What does this bill actually do?" button that asks the question in the Ask panel. Summaries are written some time after a bill is introduced, so coverage depends heavily on age: in a live sample of 120 bill pages, every bill checked from the 117th Congress had one, about 4 in 10 from the 118th did not, and about 7 in 10 from the current 119th did not. Where there is none, an **"At a glance"** paragraph takes its place: a short plain-language paragraph assembled from the record itself, which says in words that there is no summary yet. It contains no invented detail; every clause in it is a field the database actually holds.
- **The journey** — how the bill got where it is, drawn to scale: one bar segment per stage, as long as the bill stayed in it, and under each one the number of days and what happened then — the committee vote, each chamber's passage with its yes and no tally, the signature and the public law number, and for a vetoed bill any vote on overriding the veto, with its tally. All of it is read from the bill's official actions on Congress.gov. Its headline says how it ended and when ("Became law on Sep 25, 2026"); how many days it took is the number in the status card above. On a phone it starts folded to the stages and their lengths, and "Show every step" opens the dated moments. A bill still on its way also shows how many days are left in the two-year Congress, because a bill still in Congress when it ends dies with it (one already on the President's desk can still be signed in its 10 days; a proposed amendment dies unless both chambers have passed it by two-thirds).
- **Historical context for bills stuck in committee**, under the journey — how long this one has been there, and what share of past bills that sat that long ever left committee. It is labelled as a description of that group of past bills, not a prediction about this one. A bill already out of committee does not show it, and neither does one whose Congress has ended: it expired, so it is no longer waiting in committee.
- **The sponsor**, with their **official accounts**: X, Facebook, Instagram and YouTube, and their official website. An account appears only when the member's own .house.gov or .senate.gov website links that exact account; see [Members' official accounts](#members-official-accounts) for how that is checked. A member who has left office shows none, because official accounts are archived or handed on when a member leaves.
- **The cosponsors**: every member who has signed on, as Congress.gov lists them, original cosponsors first and then by the day they joined, each with their official accounts. The page shows the first ten and a button loads the rest. A member who withdrew is not listed or counted, as on Congress.gov. A bill whose cosponsors the site has not fetched yet shows nothing, rather than "none".
- **Among its peers** — every bill and resolution on the same topic in the same Congress, one dot each, coloured by stage, with this one ringed: "Of 2,181 Health bills and resolutions this Congress, this is the only one that became law." The counts are recounted in full after every nightly update that changes a bill, and the page says when; the ring only appears when the bill has not changed since that count.
- **Keep reading** — up to five more bills on the same topic in the same Congress, the most recently acted on first, each with its stage, then links to the bill's topic, stage and chamber lists (a resolution gets no stage list, since those are worded for bills on their way to law).
- **Words to know** — the civics words that page used, defined in plain text, its own kind of measure first (a simple resolution's list opens by saying it is not a law), at most nine, then a link to every word in Learn. On a phone it is folded under one button.

### A page for every member

Each member of Congress in office has a page (`/members/<id>`, reached by clicking a sponsor's or a cosponsor's name): their seat, party, official accounts and website, and their ten newest bills and ten newest cosponsorships in the current Congress, newest first. The page gives no totals; "All of their bills" opens the bill list filtered to them, which counts properly. A member who has left office keeps a page for links already shared, without accounts, and search engines are asked not to list it.

### Sharing a bill

Every bill page has a **Share** button. On a phone it opens your phone's own share sheet — Messages, WhatsApp, Mail, AirDrop, whatever you have — and on a computer one click copies the link. The link is always the bill's plain address, `billsincongress.com/bills/<bill>`, with nothing added to track who shared it or who opened it.

Paste that link into iMessage, WhatsApp, Slack, an email or a post, and it unfurls into a picture of where the bill stands: its current stage in large type and the same track as the page (seven steps for a bill, three or four for a resolution). The bill's number and title appear as the preview's own text underneath, so the picture does not repeat them. It is drawn from the record at the moment the preview is made, so it states the stage the bill is at then. A preview already sitting in a conversation is a picture and does not change when the bill moves later.

The home page and the status, chamber and topic pages unfurl the same way, into their headline figure for the current Congress — how many bills and resolutions were introduced and where they all stand, how many became law, how many a chamber introduced, how a topic ranks against the others. Every number on those pictures is a complete count; one the site could not count in full is left off rather than estimated.

### Ask the record

A question panel is available from every page — including the topic and status pages and the `/learn` guide — and it follows you as you move around the site, so a conversation survives navigation. On a phone or tablet, and in any window too short for a fixed top bar, you open it with **Ask** in the top bar, beside the search; on a computer, with the **Ask** button in the bottom-right corner, which slips out of the way while you scroll down and comes back when you scroll up (it stays put if your system asks for reduced motion), and every page leaves room at its foot so that button never covers the last line. On a bill page, where the status card fills that corner, Ask is in the top bar at every size. In a window under 500px tall (a phone on its side, or a page zoomed to 200% and more) the top bar scrolls away with the page instead of staying pinned, and the panel opens to the full height of the screen.

It adapts to the room it has. On a wide screen it docks to the right and you can drag it wider or narrower; the page and the navigation bar reflow beside it rather than being covered, and your chosen width is remembered. On a narrower window it sits alongside the page as a rail. On a phone it is a sheet that rises from the bottom, below the navigation, so you can still move around the site while it is open. Drag it down (or flick it) to put it away; on a tablet held sideways, drag it off to the right. Menus, filter pickers and other panels that slide in close the same way, with a finger or a mouse.

It also knows what you are looking at. Ask "what does this do?" on a bill page and it knows which bill; ask on a filtered list and it answers about those bills rather than all of them. A bill in an answer is clickable where the answer names it: when the answer lists bills, each one is a card you can tap, and a bill named in a sentence is a link. If you tap a bill inside an answer, the panel steps aside so you can read it (a source for the bill you are already on takes you to that part of its page: the timeline, the summary or the top), and a bar offers to bring the conversation back exactly as you left it — including anything you had half typed.

You never have to click into the question box. On a computer the home page's box is ready for typing as soon as the page loads, and after an answer the box is still selected, so you can type the follow-up straight away; you can even type it while the answer is still being written, and if you press Enter before the answer is finished, your follow-up is sent as soon as it is.

**Press / to ask.** Anywhere on the site, the slash key (**/**) takes you to the question box, opening the Ask panel if it is closed. It is the only single-key shortcut on the site: letters, numbers and every other key do what they normally do. Until 4 November 2026 any letter typed with nothing selected went into the question box, and that got in the way of people who use letters to get around — speech input ("click Comer"), a screen reader's single-letter jumps (H for the next heading), and keyboard-hint extensions like Vimium — so it was narrowed to this one key. Even / is left alone while you are typing in a box, using a checkbox, a slider, a drop-down, a menu or a dialog, and when you hold Ctrl, Alt, Cmd or AltGr with it; it works from the page itself, a link or a button. On a computer the Ask button, the home page's box and the line under the box in the Ask panel show the key as a reminder. A touch screen shows none of those reminders, but it does show the footer's **/ to ask** switch, because a tablet or phone with a keyboard attached can press / too (and once you have pressed it there, the line under the box in the Ask panel appears as well).

To turn it off, set **/ to ask** to Off in the footer of any page (beside the Light/Dark switch), or choose "Turn off" under the box in the Ask panel. Both are the same setting, remembered in this browser only (one local-storage entry, `bic_ask_shortcut`, written only while it is off, that never leaves the browser). With it off, / does nothing and you click the Ask button or the question box instead. If you only want to get out of the box after pressing / by mistake, Escape closes the panel and Tab moves on.

**A test on bill pages.** Since December 2026 half of the readers who land on a bill page also see its three suggested questions near the top, under the short summary, instead of only at the foot of the page. It is an A/B test, run with PostHog feature flags: which half you are in is decided by PostHog's anonymous ID for your browser, and it measures whether readers who see the questions near the top ask one and stay longer. Nothing else about the page changes, and the questions themselves are the same.

**A second test on bill pages.** Also since December 2026, a separate coin flip shows half of bill-page readers a "What next" section right after the summary: three more bills from the same sponsor in the same Congress (their newest) and three more on the same topic (the most recently acted on), each with a link to the full list. In that half the sponsor's name and the topic tag at the top of the page are links too. It measures whether those readers go on to open another page and stay longer. "Keep reading" at the foot of the page is the same for everyone.

Under every answer it asks "Was this answer right?". A "No" tells us which answer to check against the records; it is how wrong answers get found and fixed.

It is not a general-purpose chatbot. It answers from this site's own database of Congressional records, and every source it cites is checked against the specific records it was actually shown. See [About the AI](#about-the-ai) below, which is the most important disclosure on this page.

### Follow a bill (Pro)

Every bill page has an **Email me updates** button. On Pro ($5 a month or $50 a year), it follows the bill: on any morning one of your followed bills has a new action or a new status, you get one email early in the morning (11:00 UTC, which is 6 or 7 AM Eastern depending on daylight saving), listing exactly what happened — each action quoted as Congress.gov records it, with a link back to the bill. No news, no email. Up to 100 bills per reader.

What "new" means is exact rather than approximate: each followed bill remembers the latest action date it has reported and a fingerprint of every action on that day, so a second action posted late for yesterday is still reported, and an action listed twice by two congressional offices appears once. Every email has a one-click unsubscribe that works without signing in.

Pro also raises the question limit from 100 a day to 500. Payment is handled by Stripe; card details never reach this site. Cancel from your account page at any time.

Pressing **Email me updates** without Pro opens a window over the bill that compares Free and Pro side by side, with a button for each way to pay. After paying you come back to that bill, already following it. The [Pro page](https://billsincongress.com/pro) shows the same comparison first, then explains the rest in pictures. Your account page shows your plan, how many questions you have left today, and each bill you follow or saved with the stage it has reached.

### How Congress works

`/learn` explains how Congress works in pictures, simply enough for a child of about eight: one short caption per picture and no paragraphs.

- **Who is Congress?** People vote, they pick people to speak for them, and those people meet in two rooms. Both rooms are drawn seat by seat — all 435 House seats and 100 Senate seats — and picking your state fills in the seats it sends.
- **How an idea becomes a law**, in six pictures, each in the colour that stage has everywhere else on the site: the idea is written down as a bill, a small group checks it, one room votes yes, the other room votes yes, the President signs, and it is a law.
- **Most bills never make it:** 100 dots, 2 of them green. About 2 in 100 bills became law in the last two full Congresses (639 of 31,807, 2021–2024).
- **Words you'll see:** every civics word the site uses, about thirty of them, each in one or two plain sentences ("Committee: a small group of members who study bills on one subject, like health or farms, before the whole room votes. Most bills stop here."), grouped as who and where, what they vote on, the steps on the road, and how a room votes. Each word has its own link (`/learn#word-committee`).
- Buttons onward to the bills that became law and to every bill.

The page is drawn on the server and ships almost no JavaScript of its own; the state picker is its only interactive part.

**The same words, where you meet them.** Everywhere else on the site, the first time one of those words appears in a sentence it has a dotted underline: "resolution" and "sponsor" in the home page's opening line, "by voice vote" and "Public Law 119-105" in its timeline, and the key words in each list page's opening paragraph. Labels, headings and stage names are never underlined, so a dotted word is never mistaken for a link; the words they use are in the page's "Words to know". Tap, click or press Enter on it and its plain meaning opens in a small box, with a link to the full list in Learn. With a keyboard, Tab goes from that link on to whatever follows the word, Shift+Tab goes back to the word, and Escape closes the box. A tap reaches only the word you tapped, even where two of these words sit on lines next to each other. The definitions are written for this site, not by AI, and live in one file, `lib/glossary.ts`. A bill's status panel prints what its current stage means in one plain sentence under the stage's name ("It is with a small group of members, who decide whether it moves on. Most bills stop here."), so you never have to tap to learn the most important word, and links to "How a bill becomes law" (a resolution's to what a resolution is). Every bill page ends with **Words to know**: the words that page used, its own kind of measure first, at most nine, as plain text you can read without tapping anything (folded under one button on a phone). It is there for screen readers and printouts too.

### For teachers

`/teachers` is for teachers who use the site in class. It describes class tools that are not built yet (assign bills with one class code, see the questions a class asked without names, see how members voted on the assigned bills, see how many students opened each bill as a count, never names), each marked "Coming", and asks six questions: school email, school name, what you teach, about how many students, which tools would help, and whether you would pay $50 a year for them. Nothing is sold there: it is a test of whether teachers want these tools before they are built. Reading every bill stays free.

Visitors who arrive from Google Classroom, Canvas, Teams or Schoology see one line under the header, "Teaching with this?", with a link to that page. It is not a pop-up, and closing it keeps it closed on that browser. The footer links to the page too.

### On your Home Screen

The site installs like an app: on an iPhone or iPad, use **Share → Add to Home Screen** in the browser (the footer's **Install the app** button walks you through it); on Android, Chrome and Edge the footer button raises the browser's own install prompt. It then opens full screen from its own icon. On Android and on a computer, a long press or right-click on that icon offers shortcuts to all bills, bills that became law, and your saved bills.

It is the same site, not a copy: there is no offline reading and no push notification. If you open it with no connection you get a short "You're offline" page instead of the browser's error screen. The small background script that makes this work (a service worker) keeps that one page on your device and nothing else — no bills, no pages you have read.

### Reading comfort

The design is neutral on purpose. The site itself has no colour of its own: everything you click is black on off-white. Colour appears only where it carries information — a topic, a stage, a party — and party red and blue appear only where the data is about party. The rules are written down in [`brand.md`](brand.md).

Light, dark, and follow-your-system themes. A layout that works on a phone. Every animation on the site respects your operating system's "reduce motion" setting. Text follows your browser's font size setting, labels, dates, chart keys and map codes included, and nothing on the site is set smaller than 13px at the default size (section labels in capitals, 12px). Dates and counts are set in the same typeface as the words around them; the fixed-width face is kept for identifiers like "H.R. 1276". Every link and button gives a finger at least 44px to tap and a mouse at least 24px to click, even where the link itself is a single short word (a word inside a sentence answers over its own line, so a tap never lands on the line above or below), and on a touch screen the theme switch names each theme (Light, Dark, System) beside its icon where there is room. With a larger browser font the header gives way rather than overlapping: on a narrow phone the wordmark, then the word "Ask" (its icon stays), then the logo mark and finally the search icon step aside (the menu has the logo, Home and the Bills page's search), and lists and fact boxes wrap instead of pushing the page sideways. Keyboard navigation, skip links, and screen-reader labels on the charts and seat diagrams; a screen reader reads a link by its words, without the arrow at its end. No single letter does anything on the site; the one single-key shortcut, / to ask, can be turned off in the footer. The bill lists and browse pages are server-rendered as ordinary links, so they still work with JavaScript switched off.

---

## Where the data comes from

Every bill record on this site comes from one place: the **[official Congress.gov API](https://api.congress.gov/)**, a public service of the Library of Congress. There is no scraping, no second provider, and no intermediary. (The one exception on the site is the assistant's clearly labelled web search — see [About the AI](#about-the-ai).)

| | |
| --- | --- |
| **Source** | Congress.gov API v3 (Library of Congress) |
| **Coverage** | The current Congress and the two before it — the 117th, 118th and 119th (2021–2026) |
| **Size** | About 56,500 bills and resolutions (October 2026) |
| **Kinds of legislation** | All eight — House and Senate bills, joint resolutions, concurrent resolutions and simple resolutions |
| **Refresh** | Nightly, with weekly and monthly safety nets |
| **Data rights** | U.S. government work, public domain |
| **Affiliation** | Independent. Not affiliated with, endorsed by, or operated by the U.S. government |

### Members' official accounts

No government source lists members' social media: Congress.gov, the House Clerk's member list and the Senate's member list carry none. The most official source is each member's own website, so that is what decides.

1. **Suggested** by the [congress-legislators](https://github.com/unitedstates/congress-legislators) project, a volunteer-kept, public-domain file whose policy is official, taxpayer-funded accounts only. It is copied once a day.
2. **Confirmed** by the member's own .house.gov or .senate.gov home page, fetched once a day. An account is shown only when the latest successful fetch of that page found that exact account; if later fetches fail, that confirmation stands for at most 30 days. For YouTube, which has several kinds of address for one channel, the link takes you to the exact address that page uses. A link to a post or a tweet does not count, since a page can embed other people's.
3. **Corrected** by hand where the member's own site links a different account from the file: a renamed account, a typo, or (in one case) the House's own office accounts listed as a member's. Each correction names the member's page that proves it, is checked the same way every day, and is offered back to the volunteer project as a public correction, so everyone who uses its list gets it too. The site keeps reading that project's own list as its maintainers merge changes, never our own copy of it, so it picks up their updates the next morning. Three members (the Speaker and two party whips) are shown with the leadership office accounts their own sites link; the volunteer list keeps their personal accounts, since an office account passes to whoever holds the office next. A correction of ours would still cover a later change to that member's account, so each day's copy also lists for us every correction the project's list now carries or has moved past, and we delete those rather than leave them in place.

When we started on 1 November 2026 the member's own site confirmed 1,347 of the 1,423 House accounts the file and our corrections suggested, and 433 of 439 House members had at least one. Accounts a member's home page does not link are not shown.

### How it stays current

Ten scheduled jobs keep the database in step with Congress, an eleventh sends bill-alert emails, a twelfth deletes profile-photo uploads that were never attached to an account, a thirteenth deletes old feedback pictures, and two more keep members' official accounts current:

| When | What it does |
| --- | --- |
| Daily, 01:00 UTC | Pull every bill **in the current Congress** that Congress.gov reports as changed in the last 26 hours |
| Daily, 04:00 UTC | Rebuild the current Congress's precomputed statistics behind the dashboard (they are also rebuilt right after each nightly update that changes a bill) |
| Thursday, 04:00 UTC | Rebuild the precomputed statistics for earlier Congresses, after Wednesday's repairs |
| Sunday, 02:00 UTC | Re-pull everything in the current Congress changed in the last seven days, as a safety net |
| Monday, 06:00 UTC | Compare the full live list for all three Congresses against ours and fetch anything missing entirely |
| Wednesday, 03:00 UTC | Repair bills that were only half-fetched |
| Friday, 04:30 UTC | Recompute the historical committee statistics shown on bill pages |
| 1st of the month, 05:00 UTC | Re-fetch the current Congress from scratch |
| Twice daily, 01:30 and 13:30 UTC | Tell search engines which bill pages changed |
| Daily, 11:00 UTC | Email Pro readers whose followed bills moved since their last alert |
| Daily, 08:00 UTC | Delete profile-photo uploads that no account uses |
| Daily, 09:15 UTC | Delete pictures sent with feedback once they are 180 days old |
| Daily, 07:40 UTC | Copy the suggested social media accounts from the congress-legislators project |
| Daily, 08:10 UTC | Check each member's own website and confirm only the accounts it links |

The sync throttles itself deliberately — three quarters of a second between calls, backing off on rate limits and pausing when Congress.gov's remaining quota runs low. It also skips the bill-record update when nothing a reader would see has changed, so a routine re-pull does not stamp a fake "updated" date on 18,000 bills or announce fake updates to search engines.

The `/bills` page and the hub pages carry a live "Updated *n* hours ago" indicator: the last sync that checked every bill type, including a night when Congress.gov had nothing new. If a sync fails partway, the indicator keeps the previous time rather than claim a check that did not happen.

### What is stored, and what is not

**Held:** a bill's identity and title, its sponsor and cosponsors, the date it was introduced, its action history (up to 2,000 actions), its official Congressional Research Service summary where one exists, its policy area and legislative subjects, and links to the official PDF and text versions. For each current member: their official website and the social media accounts that website links (shown on bill pages; the assistant does not read them).

**Not held — and the assistant is instructed never to claim otherwise:**

- Vote tallies and roll-call results.
- Committee hearing schedules.
- Member biographies, committee assignments or contact details (beyond the official website and accounts above).
- Floor speeches and debate transcripts.
- The full legal text of bills. There is a link to the official PDF, not a copy of it.

### The one number computed here

A bill's position in Congress is **not** a field the government hands out. It is derived here, by reading the bill's action history into a nine-rung ladder:

| Stage | Label |
| ---: | --- |
| 20 | Introduced |
| 40 | In Committee |
| 50 | Out of Committee |
| 60 | Passed One Chamber |
| 80 | Passed Both Chambers |
| 85 | Vetoed |
| 90 | To President |
| 95 | Signed by President |
| 100 | Became Law |

That derivation is a judgement, and it is the one place where this site could be wrong in a way Congress.gov is not. It is written down in the open, in [`convex/billStage.ts`](../convex/billStage.ts), and it has tests. One example of what it has to handle: the Library of Congress attaches the same action code to both "Signed by President" and "Vetoed by President", which at one point caused real vetoes here to be displayed as bills signed into law. Another: the House's own floor log never says a bill "passed the House" — it says "On passage Passed by the Yeas and Nays" — and until 30 September 2026 this site missed that wording, so 3,766 bills and resolutions that had passed a chamber were shown as still in committee or just introduced, and 11 bills whose *rule* for debate had passed the House were shown as passed themselves.

### The summaries are Congress's own

The plain-English summary on a bill page is written by the **Congressional Research Service**, a nonpartisan government body. It is served here as plain text — the HTML markup is removed and the opening repetition of the bill's own title is trimmed. Nothing else is altered: no rewriting, no condensing, no AI.

---

## About the AI

The question panel is the only place in the interface where a machine writes prose you read. Here is exactly what it does.

**It reads this site's data, not the open internet** — with one labelled exception described below. The model cannot query the database freely. It picks from six curated datasets — bills, actions, official summaries, topics, sponsors and precomputed statistics — and passes filters to lookups written by hand on the server. It never writes a query of its own.

**Invented citations cannot reach you.** Every record handed to the model carries a reference handle. When the answer comes back, every handle it cited is checked against the exact records it was actually given that turn. Anything it made up is deleted from the text before the answer is displayed, and a bill card for a bill that does not exist simply does not render. The number of fabricated citations caught this way is tracked as a health metric. This filters the *citations*, not the sentences around them — the prose can still get something wrong. Because of this check, the answer is finished and checked before any of it reaches you; the word-by-word writing you see in the panel is the page pacing out that finished text, not the model thinking live.

**It is told to admit what is missing.** When a lookup returns nothing, the model is instructed to say the site does not hold it, or to run the labelled web search, rather than fall back on general knowledge. It is specifically told never to state co-sponsor counts, vote tallies or hearing schedules: it cannot look cosponsors up, so it points you to the bill's page, which lists them. These are prompt instructions, not hard blocks — unlike the citation check, nothing inspects the finished answer for them.

**It is told how much of a list it actually read.** Every lookup says whether it covered the whole set or only part of it, and whether its rows are in a real order. A count, a ranking or "the most recent" may come only from a lookup that read everything or was sorted by the database, and when several bills share first place (53 measures were last acted on the same day in late October 2026), the lookup says how many, so the answer does not name one of them as *the* one. Rankings of states by the bills their members sponsored come from the same precomputed counts as the home page's state map.

**Web search is a labelled exception.** When the answer genuinely is not in this site's data, the model may search the open web. When it does, it must state in one sentence what is missing here, and that sentence is shown to you word for word. Sources are then printed in two separate blocks: *From our database* and *Not from our database*. Before the model reads them, any result that is about a different bill is thrown away: many bills share a short title (there are two "GAP Act"s in this Congress), and the search engine cannot tell them apart. The check reads the bill number and Congress written in each page's address and title, so a page that names no bill at all, such as a sponsor's press release, still gets through. The search also opens the most relevant result and reads it, usually the bill's own text on govinfo.gov, so the model works from whole sentences of the page rather than the search engine's short snippets. Where a snippet is all there is, any place it was cut short is marked, and the model is told never to finish the sentence itself.

**Your question is never handed to the search engine verbatim.** A search phrase is rejected before it leaves the server if it contains first-person words or simply repeats your question, so the model has to rephrase into a neutral query. Your question text does still go to the AI provider that writes the answer — that is unavoidable — but not to the search engine as you typed it.

**Its instructions are versioned and tested.** The wording that tells the model how to answer lives in PostHog's prompt management, where every change is a numbered version. Every answer is recorded with the version that wrote it, so a wrong answer can be traced to the exact instructions behind it, and two versions can be compared on real questions before one replaces the other. What has to be right (the list of data the model can read, today's date, which Congresses have ended) is filled in by the site's code, not by the editable wording, and a version that breaks the expected format is ignored in favour of the copy built into the site. Each answer is also checked automatically afterwards for internal jargon, leftover formatting and visible "thinking out loud", and by a second AI model for statements the records it looked up do not support.

**It owns its mistakes.** If you question an answer ("are you sure?"), it looks again, and if its earlier answer was wrong it says so in its first sentence before giving the corrected one. If the earlier answer holds, it says so.

**Answers are short on purpose.** The model is told to put the answer in the first sentence, keep most answers to one to three sentences plus bill cards, and stop: no closing summary or offer to help further.

**Its thinking is kept out of the answer.** The model thinks privately, in a separate place that is never shown to you; every model in use works this way. It is recorded with the question for review: Claude's as the short summary Anthropic writes of it, the last-resort model's (gpt-oss) in full. Before October 2026 the model had no such space and sometimes thought out loud in the answer itself ("Let me also check…", "That's a good answer"), so as a safety net, before an answer is displayed, code removes that thinking, including a draft it wrote and then reconsidered (but only when the final answer repeats the draft's figures), and keeps the answer it settled on. A sentence that carries a figure is never mistaken for thinking, and the whole answer is never removed.

**You can see its work.** When an answer involved lookups, it shows a log of them.

**Every answer is recorded so wrong ones can be found.** Each question is recorded in PostHog as a trace: what the model was sent (the instructions, the conversation so far, the records it looked up), what it replied, and the tokens, cost and time each step took. A reader's "No" under an answer points at its trace. The text of a trace is deleted after 30 days; the counts stay. The point is the loop in [`overview.md`](overview.md#recording-and-the-wrong-answer-loop): a wrong answer found this way becomes a case in the accuracy tests before it is fixed.

**The model itself:** Anthropic's Claude Sonnet 5.5, called directly through Anthropic's own API and paid for with this site's own Anthropic account. Since 23 October 2026 it writes the answers because it is the most accurate model the site can afford: an answer costs about 12 cents and a typical one takes about ten seconds. Before that, the smaller Claude Haiku 5.5 wrote them.

**If Claude Sonnet fails, a backup finishes the answer.** First Anthropic's Claude Haiku 5.5, a smaller model on the same account, which carries on from the records already looked up. If that fails too, or if Anthropic's service is down altogether, OpenAI's open-weight gpt-oss-120b, the model before Claude, reached through OpenRouter and run by Cerebras, or by Groq or Amazon Bedrock when Cerebras is busy. If a request errors or is refused, the rest of that answer moves to the next model, so an outage costs you a little time, not the answer. The labelled web search runs on Claude Sonnet 5.5 with Anthropic's own web search, then Claude Haiku 5.5; if both fail, it runs on gpt-oss-120b with the Exa search engine.

**What happens to your question there.** Claude requests go only to Anthropic, never to another company that also runs Claude, and every one asks Anthropic to run it on servers in the United States. The site records where Anthropic says each request ran and logs an error if it was ever anywhere else. Claude requests do **not** have zero data retention: Anthropic keeps what it was sent (your question, the conversation so far and the records looked up) and the answer for up to 30 days, then deletes them, and its commercial terms do not let it train models on them. The site will only call a Claude model whose price it has on file, so a mistaken switch to a pricier model fails instead of quietly multiplying the bill. The gpt-oss-120b requests carry a zero-retention flag, so they are only served by providers that keep nothing, plus a no-training flag and a maximum price per million tokens, so a repriced provider is skipped rather than silently billed. gpt-oss routing is pinned to a short allowlist of providers chosen for US data processing — OpenRouter's true region-locking is an enterprise feature, so this is an allowlist, not a hard geographic guarantee.

**Limits:** five questions a day without an account, 100 with a free one, 500 on Pro. Questions are capped at 2,000 characters, and bill searches at 120; a box shows a count as you get close and says the limit in words when you reach it. For the few bills whose official summary runs to hundreds of pages, the assistant reads only its opening and says so.

**And the honest part:** AI answers can still be incomplete, outdated, or plainly wrong. The grounding machinery makes fabricated *sources* very hard, but it does not make the prose correct. Treat any answer as a starting point and click through to the record. For anything official, use Congress.gov. If an answer is wrong, tap **No** under it.

---

## What is collected about you

The full detail is in the [Privacy Policy](https://billsincongress.com/privacy). The short version:

- **Product analytics run on every page** (PostHog, US cloud) — pages visited, clicks, performance, errors, and session replay. Replay hides what you type into form fields, and hides your name, email address and profile photo wherever the site shows them. There is currently no cookie banner and no opt-out control on the site.
- **The full text of every question you ask the assistant is sent to PostHog** as part of that analytics data (the `answer_question_submitted` event), whether or not you are signed in. If you ask about a bills list narrowed by a title search, the words you searched for go with it.
- **Every answer is recorded in PostHog, with the conversation it came from** — the question, the earlier turns, the public records the assistant looked up and the answer — whether or not you are signed in. PostHog deletes that text after 30 days and keeps the counts (tokens, cost, time). A wrong answer may be kept longer as a test case.
- **Your question also goes to the AI that writes the answer.** That is Anthropic (Claude), called directly and run on US servers, and Anthropic keeps the request and the answer for up to 30 days and does not train on them. When an answer falls back to gpt-oss-120b, the rest of it goes through OpenRouter to a provider that keeps nothing. See "The model itself" above.
- **If you tap "No" under an answer, the answer goes to PostHog too** (the `answer_rated` event): your question, the one before it if it was a follow-up, the answer as you saw it, and the sources it cited — so it can be checked. Tapping "Yes" records only that you did.
- **Each answer also leaves one server log line in PostHog**, saying whether it was answered or failed, how long it took, and which bill page it was asked on. It carries the same analytics ID and session ID as the rest of your visit, so we can open the session replay of an answer that went wrong. The line itself does not carry the question or the answer (the record above does). PostHog keeps these lines for 14 days.
- **Searches and filters on the bills list reach PostHog through the page address.** The search words and every filter, sponsor names included, are written into the URL (`/bills?title=farm`), and analytics records the full URL of every page viewed. The suggestions under the home page's question box, and the search boxes inside the filter pickers (typing to find a sponsor, say), are recorded as a length rather than the text: the suggestions until you ask the question or open "See all matching bills", the pickers until you choose an option, which then goes into the URL. The last list address is also kept in your browser's session storage for that tab, so a bill page's **All bills** link can return to it; it is gone when you close the tab.
- **Pressing Share is recorded** — which bill, and whether the link was shared, copied or cancelled. Not where it went or to whom: your phone's share sheet does not tell the site which app you picked, and the shared link carries no tracking code. Analytics also note whether you are using the site in a browser or as the installed app, and when the browser reports an install.
- **If you are not signed in, your conversation in the Ask panel is never stored.** It lives in the page and disappears when you leave. To be precise: each question is sent to the server along with the conversation so far, so the assistant can follow the thread — that part is unavoidable — but none of it is written to the database (it still reaches PostHog, as above). The table that holds saved conversations requires an account, so an anonymous one cannot be recorded even by mistake. You are also issued a 60-day cookie holding a random ID, which is how the five-a-day limit is counted.
- **If you sign in, conversations are saved to your account**, visible only to you, and you can delete them one at a time or all at once. Signing in also links your analytics activity to your account, including your email address and name.
- **Account emails are sent through PostHog**: the sign-up verification code and the password-reset code. PostHog is the same company that runs the analytics. To deliver one, PostHog receives your email address and the message, keeps a record of the send (including the code, which expires after 15 minutes), and records whether it was delivered or bounced. These emails carry no tracking pixels and no rewritten links.
- **If you subscribe to Pro, Stripe handles the payment.** Your card details go to Stripe and never reach this site. When you start checkout, the site gives Stripe your email address and name, so receipts and the billing page are in your name. What this site stores is your Stripe customer and subscription IDs, the plan's status and price, and when it renews or ends.
- **If you follow bills on Pro, the list of bills you follow is stored with your account**, along with when each was last emailed. Alert emails are sent through PostHog like the account emails, and PostHog keeps a record of each send. Alert emails carry no tracking pixels and no rewritten links.
- **If you add a profile photo, a small copy of it is stored with your account.** It is cropped and shrunk in your browser to a 512-pixel square (tens of kilobytes) before it is sent; the original file never leaves your device. It is kept in the site's database file storage (Convex), and its address is only ever given to you — though, like a Google or Slack profile picture, anyone who had that exact address could open it. Replacing or removing it deletes the stored copy. If you signed in with Google, your Google profile picture is shown until you upload your own or remove it; it is loaded from Google, not copied here.
- **Feedback you send is kept in the analytics too.** The Feedback button (top bar on wider screens; the menu or the footer on phones and tablets) sends your message, whether it is an issue or an idea, and the page you were on to PostHog, linked to that visit's session replay. A picture you attach is first shrunk and stripped of its hidden details (a photo's location, the camera) in your browser, then stored in this site's database under a long random link and deleted after 180 days. The link is unlisted but not private: anyone who has it can open the picture. Nothing asks for your name or email.
- **One quick question, once.** On your third page of a visit, a small card in the corner asks "Did you find what you were looking for?", with an optional "What was missing?" if you say no. It never comes back on that browser, never appears on sign-in, account or billing pages, and stops for everyone after 1,000 answers. Your answer goes to PostHog. The site remembers that it asked with one local-storage flag (`bic_found_it_seen`) and counts pages with two session-storage entries; none of them leaves the browser.
- **If you are a teacher and fill in the form on `/teachers`, your email address and school are stored in this site's database (Convex)** with your answers, and nowhere else: not in the analytics, not in session replay (what you type is hidden there), not in any email. The analytics record only the multiple-choice answers. The site's owner reads the list to write to teachers about class tools. Email **hi@billsincongress.com** to have yours deleted. The form is for adults; students never type anything. Visits from Google Classroom, Canvas, Teams or Schoology are remembered for the visit with one session-storage entry (`bic_school_site`), and closing the "Teaching with this?" line sets one local-storage flag (`bic_teacher_banner_dismissed`); neither leaves the browser.
- **No IP addresses are stored in this site's own database.**
- **Nothing is sold, and there are no ads or advertising trackers.**

An account is free and gets you three things: bookmarking bills, saved conversation history, and a higher daily question allowance. Pro, the one paid plan, adds bill alerts and a higher allowance still. Signed out, the header offers "Sign up" or "Sign in" depending on whether an account has been signed in on that browser before; it remembers that with a single local-storage flag (`bic_known_account`) holding no email or account id, kept after sign-out and never sent to the server. You can change your password from your account page, and reset a forgotten one from the sign-in page with a code sent to your email. Account deletion is handled by emailing **hi@billsincongress.com** — there is no self-serve delete button yet. If you are on Pro, cancel first from your account page (Manage billing) so you are not charged again.

---

## Open by default

- **The code** is all here, MIT licensed. Every data transformation, every prompt, every guardrail.
- **The data** is public domain, published by the U.S. government. If you want it in bulk, take it from [Congress.gov](https://api.congress.gov/) directly rather than scraping this site.
- **The sitemap** lists every bill page — 56,000-plus URLs, split into one file per quarter of each Congress, each bill dated by the bill's latest action — so search engines can reach every bill rather than the handful a crawler could find by clicking. Each bill page also links to five more bills on its topic and to its topic, stage and chamber lists, so bills are reachable by following links too.
- **[`/llms.txt`](https://billsincongress.com/llms.txt)** tells AI systems what this site is, how its URLs are built, and asks them to cite it with a link.
- **Crawler policy:** bots that answer someone's question and link back — ChatGPT search, Perplexity, Google, Bing, Apple — are welcome. Eighteen named crawlers that harvest content to train models are blocked in `robots.txt`, and Cloudflare also turns away fifteen named training crawlers (GPTBot, ClaudeBot, Common Crawl and others) whether or not they honour `robots.txt`. It blocks them by name rather than by Cloudflare's "AI training" category, because that category also holds Google's, Bing's and Apple's search crawlers. Automated traffic Cloudflare cannot identify as a known bot, including scrapers that pretend to be a browser, is shown a challenge first. So is a visit to a bill page from outside the US that arrives with no link it came from. Any one address making more than 100 requests in ten seconds (not counting the page's scripts and styles) is paused for ten seconds. Known search engines and AI assistants fetching a page for a person are exempt from all of these.

---

## Known limits

Stated plainly, because they affect what you can trust:

- **Coverage stops at the 117th Congress.** Anything older is not here. A bill missing from a search is not evidence it does not exist.
- **A filtered list can still stop short of its own count.** The browse query gives up after scanning 1,200 records, so a filter whose matches are thinly spread can run out early. Filters by sponsor, state, topic and status now use an index and return everything; other combinations may not — and when that happens the page says "partial list" rather than pretending it is the whole set. Search and the sitemap are the reliable ways to reach a specific bill.
- **Browsing is depth-capped** even without a filter — roughly 510 results on `/bills`, 500 on a browse page.
- **Members' names are shown as Congress.gov records them, in mixed case.** Some Congresses record a member only in capitals ("ROSA DELAURO"); the site takes the capitals of each name from Congress.gov's official full name for that member ("DeLauro") rather than guessing them, and puts a first name the full name spells another way in plain title case ("William" Pascrell, whose full name says "Bill"). Members are counted by Congress.gov's member id, so one member spelled two ways ("Jacky" and "Jacklyn" Rosen) is one entry, and the name shown is the one on most of their bills.
- **Search matches titles and bill numbers only**, never the text of a bill. A bill about a subject whose title does not mention it will not turn up that way.
- **Older Congresses are not actively refreshed.** The nightly, weekly and monthly jobs track the current Congress only; the Monday reconciliation adds bills that were never synced but does not re-check ones already stored. An upstream correction to a 2022 bill may not be picked up.
- **There is no documented or supported public API and no bulk download.** The backend does answer read-only bill queries without a key — that is what makes a local clone show real data — but it is not a supported interface and may change without notice. For bulk data, use Congress.gov.
- **Bill alerts trail Congress.gov.** They go out once a day, after the overnight sync, and Congress.gov itself can post an action a day or more after it happens. An alert says what the record shows, not what happened on the floor an hour ago.
- **The assistant cannot see cosponsors.** Bill pages and member pages list them; the question panel cannot answer "who cosponsored this" and says so.
- **Cosponsor lists fill in over about a day and a half after launch.** Every stored bill needs its own Congress.gov lookup, paced to leave room for the nightly sync, newest Congress first. Until a bill is reached its page shows no cosponsors section (never "none"), and a member page's cosponsorships cover only the bills reached so far.
- **Cosponsor lists can trail Congress.gov.** They are refreshed whenever the nightly sync picks a bill up as changed, and every bill in the current Congress at the monthly re-pull.
- **Alerts cover actions and status only** — not new cosponsors (which bill pages show), and not amendments, text versions or hearings, which this site does not store.
- **Senators' social accounts are not shown yet.** senate.gov refuses automated visits from the networks we tried, so a senator's accounts cannot be confirmed against their own site; their box shows only their official website until that check works.
- **A member's own site can link a dead account.** Two did on 1 November 2026 (YouTube addresses that no longer exist); those were corrected or hidden by hand. X, Facebook and Instagram turn away automated visits, so the site cannot tell whether an account the member links still exists.
- **An account is confirmed from the member's home page only.** A member whose home page links an account only on a deeper page (their contact page, say) shows no account for that platform. It is hidden, never guessed.
- **New members can take a day or more to show accounts.** A member appears once the volunteer file or our corrections suggest an account and their own site links it.
- **Bill alerts are paid; saving a bill is not.** Saving bookmarks a bill for free; it does not email you.

If you spot something wrong, that is the most useful thing you can send. See below.
