/* ---------- Following the audiobook (Story Atlas Android app) ---------- */
// The Android app (android/) loads this page and calls atlasListen(payload) every few seconds with what the Media
// app says is being read: { status: 'ok' | 'nomedia' | 'noaccess', resume, books: [{ title, chapter, author, posMs,
// durMs, queueIndex, queueSize, playing, at }] }, newest first. Nothing here runs in a normal browser.
//
// The open book follows the newest audiobook. Moving the slider or switching books by hand pauses following until
// the bar is tapped, the app is reopened, or a different audiobook starts. Books that aren't in the library are
// added from Wikipedia. The place shown lags behind the listener, never ahead.
const F = { data: null, ready: false, key: null, paused: false, applied: null, busy: false, miss: null, linkNext: false, ask: null };
const WHOLE_BOOK_MS = 6 * 3600e3; // an item longer than this is the whole book, not a chapter
const MISS_RETRY_MS = 24 * 3600e3;

const cleanTitle = t => canon(t)
  .replace(/\s*[([][^)\]]*[)\]]/g, '')
  .replace(/\s*[:,–—-]\s*(an?|the)\s+([\w']+\s+){0,2}(novel|novella|thriller|mystery|memoir|story)\b.*$/i, '')
  .replace(/\s*[:,–—-]\s*(unabridged|book|volume|vol\.?)\b.*$/i, '')
  .trim();
const titleKey = t => lslug(cleanTitle(t)) || lslug(t);
const isScreen = b => b.book.kind === 'film' || /^(film|tv)\b/i.test(b.book.byline || '');

function followBook(r) {
  const key = titleKey(r.title), linked = store.get('listenbook:' + key, null);
  return LIB.books.find(b => b.id === linked) || LIB.books.find(b => !isScreen(b) && titleKey(b.book.title) === key) || null;
}

const NUM_WORDS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
function chapterNumber(cs) {
  let m = cs.match(/(?:^|-)(?:ch|chapter|track)-(\d{1,3})(?:-|$)/) || cs.match(/^(\d{1,3})(?:-|$)/);
  if (m) return +m[1];
  m = cs.match(/(?:^|-)(?:ch|chapter)-([a-z]+)(?:-([a-z]+))?/);
  if (!m) return null;
  if (TENS[m[1]]) { const u = NUM_WORDS.indexOf(m[2]); return TENS[m[1]] + (u > 0 && u < 10 ? u : 0); }
  const n = NUM_WORDS.indexOf(m[1]);
  return n > 0 ? n : null;
}
const itemShare = r => r.posMs >= 0 && r.durMs > 0 ? Math.min(1, r.posMs / r.durMs) : null;

// How far through the whole book, 0 to 1, or null when it can't be told yet.
function bookShare(b, r) {
  const share = itemShare(r), cs = lslug(r.chapter);
  if (share != null && r.durMs > WHOLE_BOOK_MS) return share;
  if (r.queueSize > 2 && r.queueIndex >= 0) return Math.min(1, (r.queueIndex + (share || 0)) / r.queueSize);
  const of = cs.match(/(?:^|-)(\d{1,3})-of-(\d{1,3})(?:-|$)/);
  const n = of ? +of[1] : chapterNumber(cs), total = of ? +of[2] : store.get('listentotal:' + b.id, null);
  if (n != null) return total ? Math.max(0, Math.min(1, (n - 1 + (share || 0)) / total)) : null;
  if (/(^|-)(end|closing)-credits|(^|-)(epilogue|afterword|acknowledge?ments)(-|$)/.test(cs)) return 1;
  if (/(^|-)(opening|prologue|introduction|foreword|dedication|epigraph|preface)(-|$)/.test(cs)) return 0;
  return null;
}

// Where in the book the listener is: { sid, label }, or { ask } when one answer from them is needed first.
function followPlace(b, r) {
  const L = { book: titleKey(r.title), ch: lslug(r.chapter), pct: null, unit: 'c' };
  const share = itemShare(r);
  if (share != null) { L.pct = Math.floor(share * 100); L.unit = r.durMs > WHOLE_BOOK_MS ? 'b' : 'c'; }
  const chs = b.origin === 'wikipedia' ? [] : chapters(b);
  if (chs.length) {
    const i = listenChapter(L.ch, chs, b);
    return i < 0 ? { ask: 'chapter', L } : { sid: listenScene(chs[i], L), label: chs[i].name };
  }
  const p = bookShare(b, r), n = b.scenes.length;
  if (p == null) return { ask: chapterNumber(L.ch) != null ? 'total' : 'none', L };
  return { sid: p >= 0.98 ? n : Math.min(n, 1 + Math.floor(Math.max(0, p - 0.1) * n)), label: `about ${Math.round(p * 100)}% through` };
}

/* Finding a book on Wikipedia: the title must match and the article must name the author, or it isn't added. */
async function findBookArticle(title, author) {
  const bare = t => titleKey(t).replace(/^(the|an?)-/, '');
  const main = cleanTitle(title).split(/\s*:\s*/)[0]; // "Dune Messiah: Dune Chronicles" is filed as "Dune Messiah"
  const want = new Set([bare(title), bare(main)]);
  const names = String(author || '').split(/,|&|;|\band\b/).map(s => canon(s).replace(/\b(jr|sr|phd|md)\.?$/i, '').trim().split(' ').pop()).filter(s => s.length > 2);
  const screen = /\([^)]*\b(film|tv|series|miniseries|soundtrack|album|game|play|musical|opera|franchise|comics?|song|band)\b[^)]*\)/i;
  const seen = new Set();
  for (const q of [`${main} ${names.length ? String(author).split(/,|&|;/)[0] : ''} novel`, `${cleanTitle(title)} novel`]) {
    const hits = (await wpSearch(q)).map(x => x.title)
      .filter(t => !seen.has(t) && !screen.test(t) && want.has(bare(t)));
    hits.forEach(t => seen.add(t));
    if (!hits.length) continue;
    const j = await mwApi(WP, { action: 'query', prop: 'extracts', exintro: '1', explaintext: '1', exlimit: 'max', redirects: '1', titles: hits.join('|') });
    const pages = (j.query?.pages || []).filter(p => p.extract).filter(p => {
      const first = p.extract.slice(0, 400);
      const book = first.search(/\b(novel|novella|book|story|stories|memoir|tale)\b/i);
      const other = first.search(/\b(film|miniseries|television|album|video game|musical)\b/i);
      if (book < 0 || (other >= 0 && other < book)) return false;
      return !names.length || names.some(n => p.extract.toLowerCase().includes(n.toLowerCase()));
    });
    pages.sort((a, b) => (bare(b.title) === bare(title)) - (bare(a.title) === bare(title)) || /\((.* )?(novel|book)\)/i.test(b.title) - /\((.* )?(novel|book)\)/i.test(a.title));
    if (pages.length) return pages[0].title;
  }
  return null;
}
async function followAdd(r, key) {
  F.busy = true; F.miss = null; drawFollow('Looking it up on Wikipedia…');
  try {
    const page = await findBookArticle(r.title, r.author);
    if (!page) throw new Error('No matching Wikipedia article');
    const b = await scanWikipedia(page, () => {});
    if (!b.entities.length) throw new Error('No names in its plot summary');
    b.id = uniqueBookId(b.id);
    LIB.books.push(b);
    await saveTitle(b);
    store.set('listenbook:' + key, b.id); store.set('listenmiss:' + key, null);
  } catch (e) {
    console.warn('Not added:', e.message);
    if (e.message === 'NETWORK' || /^Wikipedia answered/.test(e.message)) F.miss = { at: Date.now() - MISS_RETRY_MS + 60e3, net: true }; // offline: try again in a minute
    else { F.miss = { at: Date.now() }; store.set('listenmiss:' + key, F.miss); }
  }
  F.busy = false;
  followTick();
}

function atlasListen(payload) {
  if (payload.resume) { F.paused = false; F.applied = null; }
  F.data = payload;
  if (F.ready) followTick();
}
window.atlasListen = atlasListen;

function followTick() {
  if (!F.data || !F.ready) return;
  const books = F.data.books || [], r = books[0];
  if (!r) return drawFollow();
  const key = titleKey(r.title);
  if (key !== F.key) Object.assign(F, { key, paused: false, applied: null, linkNext: false, miss: store.get('listenmiss:' + key, null) });
  followOthers(books.slice(1));
  const b = followBook(r);
  if (!b) {
    if (!F.busy && (!F.miss || Date.now() - F.miss.at > MISS_RETRY_MS)) { followAdd(r, key); return; }
    return drawFollow();
  }
  const place = followPlace(b, r);
  F.ask = place.ask ? { ...place, book: b } : null;
  // Leave the page alone while something else is open: the library, or an earlier scene being reread.
  if (!F.paused && !S.lib && S.view == null) {
    if (S.book !== b.id) switchBook(b.id, { follow: true });
    const at = b.id + ':' + place.sid;
    if (place.sid && F.applied !== at) { F.applied = at; setPos(place.sid, { follow: true }); store.set('heard:' + b.id, place.sid); }
  }
  drawFollow(place.label);
}
// Other recent audiobooks that are already in the library keep their places up to date too.
function followOthers(list) {
  list.forEach(r => {
    const b = followBook(r);
    if (!b || b.id === S.book || !r.at) return;
    const place = followPlace(b, r);
    if (place.sid && store.get('heard:' + b.id, null) !== place.sid) { store.set('heard:' + b.id, place.sid); store.set('pos:' + b.id, place.sid); }
  });
}
// The reader moved the slider or opened another book.
function followMoved() { if (F.data && F.ready && !F.paused) { F.paused = true; drawFollow(); } }

function drawFollow(label) {
  const el = $('#follow'), r = F.data && F.data.books && F.data.books[0];
  if (!F.data) { el.hidden = true; return; }
  let state = 'on', text;
  if (!r) {
    state = 'off';
    text = F.data.status === 'nomedia' ? 'Update the Media app to follow your audiobooks'
      : F.data.status === 'noaccess' ? 'Turn on notification access in the Media app to follow your audiobooks'
      : 'Play an audiobook and this page will follow it';
  } else {
    const t = cleanTitle(r.title) || r.title, b = followBook(r);
    if (!b) { state = F.busy ? 'on' : 'ask'; text = F.busy ? `${t}: ${label || 'adding from Wikipedia…'}` : F.miss && F.miss.net ? `${t}: can't reach Wikipedia, will try again` : `${t}: no plot found on Wikipedia. Tap to add it yourself`; }
    else if (F.paused) { state = 'off'; text = `Paused. Tap to follow ${t}`; }
    else if (F.ask) { state = 'ask'; text = F.ask.ask === 'chapter' ? `${t}: tap to match your chapter` : F.ask.ask === 'total' ? `${t}: tap to say how many chapters it has` : `${t}: set your place with the slider`; }
    else text = ['Following ' + t, r.chapter && r.chapter !== label ? r.chapter : null, label].filter(Boolean).join(' · ');
  }
  el.hidden = false; el.dataset.state = state;
  if ($('#follow-t').textContent !== text) $('#follow-t').textContent = text;
}
function askTotal(b, r) {
  S.sel = null; S.lib = 'listen';
  $('#sheet').innerHTML = `<div class="sheet-h gutter"><div><span class="type">Follow your audiobook</span><h2 id="sheet-title">How many chapters?</h2></div>
      <button class="x" type="button" data-act="close" aria-label="Close">×</button></div>
    <div class="sheet-b gutter"><p class="listen-msg">Your audiobook says <b>${esc(r.chapter)}</b>. With the number of chapters in <b>${esc(cleanTitle(r.title))}</b>, Story Atlas can work out how far through you are. It only asks once per book.</p>
    <form class="addform" id="total-form" data-for="${esc(b.id)}"><input class="search" id="total-n" type="number" inputmode="numeric" min="${chapterNumber(lslug(r.chapter)) || 1}" max="999" required aria-label="Number of chapters"><button class="btn primary" type="submit" style="height:auto">Save</button></form></div>`;
  $('#sheet').hidden = false; $('#scrim').hidden = false; $('#total-n').focus();
}
$('#follow').addEventListener('click', () => {
  const r = F.data && F.data.books && F.data.books[0];
  if (!r) return;
  const b = followBook(r);
  if (!b) {
    if (F.busy) return;
    F.linkNext = true; openLibrary('wp');
    const q = $('#wp-q'); if (q) { q.value = cleanTitle(r.title); q.scrollIntoView({ block: 'center' }); }
    return;
  }
  const wasPaused = F.paused;
  F.paused = false; F.applied = null;
  followTick();
  if (F.ask && F.ask.ask === 'chapter') askChapter(F.ask.L, chapters());
  else if (F.ask && F.ask.ask === 'total') askTotal(b, r);
  else if (!wasPaused) showTab(S.tab);
});
document.addEventListener('submit', ev => {
  if (ev.target.id !== 'total-form') return;
  ev.preventDefault();
  store.set('listentotal:' + ev.target.dataset.for, +$('#total-n').value);
  closeSheet(); F.applied = null; followTick();
});
