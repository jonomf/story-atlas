# Story Atlas

Claude writes the code for this project; Jono reviews previews on his phone and approves.

Renamed from Book Graph (repo `jonomf/story-atlas`, Pages at `jonomf.github.io/story-atlas`). Browser storage keeps the old names (`bookgraph:` keys, IndexedDB `bookgraph`) so saved positions, pictures and titles carry over; don't rename them.

## Decisions so far
- A hosted web app, phone first. No Obsidian integration.
- Capture is automatic, extracted from the book's text. Only images the user attaches; nothing generated.
- Public-domain books first. Long-term plan: The Hound of the Baskervilles, then Pride and Prejudice, Dracula, The Count of Monte Cristo.
- Later phases use the Claude API on Jono's key through a Cloudflare Worker, extracting only chapters as they are reached. That Worker is for Jono's own use only: never let other people spend Jono's money (no shared, open endpoint on his key; require sign-in or keep it private).
- AI options for everyone else always run on their own account: their Claude plan (Claude-hosted page) or their own API key or server.

## This prototype
- Static page, no external services. Each book lives in `books/<id>/` (`text.txt` + pre-written extraction in `data.js`); `BOOKS` in `src/build.js` lists them.
- Two public-domain stories (A Scandal in Bohemia, The Red-Headed League), one film (The Empire Strikes Back) and one in-copyright novel for audiobook listening (Under the Dome). Hold off on more until asked (token cost).
- Copyrighted books (`kind: 'summary'`, e.g. Under the Dome): no text from the book. `text.txt` is Claude's own chapter notes from published summaries, under `# Chapter title` headings matching the book so audiobook listeners can find their place. When a source does not say which chapter an event is in, put it in the later chapter (never early).
- Films (`book.kind: 'film'`): no screenplay or copyrighted text in the repo. `text.txt` is Claude's own scene notes; facts quote the notes. Sequences are `# Name` headings.
- Every fact, link, question and name reveal carries a quote that must appear verbatim in its scene. `node src/build.js` enforces this; keep it that way.
- Spoiler safety lives in the as-of helpers in `src/app.html` (`visible`, `nameAt`, `obsAt`, `relsAt`, `resolve`). Every view must read through them.
- Reading position and pictures are stored per book in the browser (`pos:<book>`, `img:<book>:<entity>`).
- Wide screens (960px and up): the text column width and hidden state are stored as `readW` and `readOff`. Phones show the text as its own tab instead.
- Added titles (`src/add.js`) have the same shape as bundled ones plus `user: true`, `origin` (`wikipedia` | `text`) and `ai.done` (analyzed scenes). Stored in IndexedDB `bookgraph/titles`.
- Wikipedia scan is deterministic: same article, same graph. Co-occurrence links are labelled `appears with` and hidden when a labelled link joins the same pair (`relsAt`). Wikidata family ties only where a sentence names both people and the relationship.
- AI analysis: one call per scene, only up to the reading position, results kept only if quotes are in that scene (`applyAI`). Providers: `sample` capability on claude.ai (viewer's plan), user's API key (direct browser access header), or a user server speaking the Messages API. Settings in local storage `ai`.
- The Claude-hosted copy declares `capabilities: {sample: {}}`; it can't reach Wikipedia (CSP).
- Audiobook sync: jonomf/audiobook-widget opens `#listen--<book>--<chapter>--<pct><c|b>` (or `?listen=` on Pages). `listenLink`/`applyListen` in `src/app.html` match the book by title, the chapter by name, then by a number the listener confirmed once (`listen:<book>:<chapter>`, `listenoff:<book>`), else ask. The scene lags ~10% behind the position, never ahead.
- Following (`src/follow.js`, Android app in `android/`): the app is a WebView of the Pages site that asks the Media app (jonomf/media-widget, `ReadingProvider`) for the current audiobook every 5 seconds and calls `atlasListen(payload)`. Phone only, no server: Jono chose this over syncing all devices. Missing books are added from Wikipedia automatically, only when the title matches and the article names the author. Titles without chapters use an estimated share of the book, 10% behind. Moving the slider or switching books pauses following. Both apps must be signed with the same key; never commit it here (public repo). The build reads it from media-widget each run (`.github/workflows/android.yml`).
- Rebuild `index.html` after any change in `src/` or `books/`, and commit both.
