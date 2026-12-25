// One local index for finding things in meeting notes. The search box, "Ask
// this meeting" and "Ask all meetings" all use it, so they agree on what
// exists. It lives in memory, is rebuilt from the notes, and never leaves the PC.
//
// Text is split into passages of a few sentences. A hit always carries the
// meeting, the exact line, its time and the original wording.

const PASSAGE_CHARS = 480;
const BATCH = 200;

const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}\u200c\u200d]*(?:['’][\p{L}\p{M}]+)*[+#]*/gu;
const COMPOUND = /[\p{L}\p{N}_]+(?:[./\\_:@-]+[\p{L}\p{N}_]+)+/gu;
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const CLOSED = new Set((
  // Words that say how something is asked, not what it is about.
  'a an and any are as at be been being but by can could did do does for from give had has have he her hers him his how i if in into is it its just let me my no not of on or our ours out over please she should so some than that the their them then there these they this those to too up us was we were what whats when where which who whom whose why will with would you your yours about across after all also again before between during ever every each during through until while '
  + 'anyone anybody anything everybody everyone everything someone somebody something nothing nobody call calls meeting meetings note notes recording recordings transcript conversation discussion discuss discussed talk talked talking mention mentioned mentions say said says saying speak spoke tell told ask asked happen happened happening main key point points takeaway takeaways summary summarise summarize summarised summarized recap overview topic topics thing things end start beginning middle first last latest recent next list show find explain describe decide decided decides decision decisions agree agreed agreement week weeks today yesterday month months day days time times '
  + 'ਕੀ ਕਿਸ ਕਿਸਨੇ ਕੌਣ ਕਦੋਂ ਕਿੱਥੇ ਨੇ ਦਾ ਦੇ ਦੀ ਨੂੰ ਵਿੱਚ ਵਿਚ ਹੈ ਹਨ ਸੀ ਬਾਰੇ ਅਤੇ क्या किस किसने कौन कब कहाँ ने का के की को में है हैं था थी बारे और کیا کس کون کب کہاں نے کا کے کی کو میں ہے ہیں تھا اور'
).split(/\s+/));

// Latin accents are folded; Punjabi, Hindi and Urdu signs are part of the word.
function keyOf(word) {
  return word.normalize('NFD').replace(/[\u0300-\u036f\u200c\u200d]/g, '').normalize('NFC').toLocaleLowerCase('en').replace(/['’]s$/u, '').replace(/['’]/gu, '');
}

function tokenize(text) {
  const source = String(text || '').normalize('NFC');
  const tokens = [];
  for (const match of source.matchAll(WORD)) {
    const raw = match[0];
    if (UNSPACED.test(raw)) {
      const letters = [...raw];
      if (letters.length < 2) tokens.push({ key: keyOf(raw), raw, at: match.index });
      for (let index = 0; index + 1 < letters.length; index += 1) tokens.push({ key: letters[index] + letters[index + 1], raw: letters[index] + letters[index + 1], at: match.index + index });
      continue;
    }
    const key = keyOf(raw);
    if (key) tokens.push({ key, raw, at: match.index });
  }
  for (const match of source.matchAll(COMPOUND)) tokens.push({ key: keyOf(match[0]), raw: match[0], at: match.index, compound: true });
  return tokens;
}

function distance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = current;
  }
  return previous[b.length];
}

const SUFFIX = /^(?:s|es|d|ed|ing|al|er|ers|ion|ions|ment|ments|ly|e)$/;
// The same word in another form ("approve", "approval"), or a close spelling
// of a longer name. Short words and identifiers must match exactly.
function related(query, word) {
  if (query === word) return 1;
  if (query.length < 4 || word.length < 3 || /[\p{N}+#./\\_@:-]/u.test(query + word)) return 0;
  let shared = 0;
  while (shared < query.length && shared < word.length && query[shared] === word[shared]) shared += 1;
  if (shared >= 4 && (shared === query.length || SUFFIX.test(query.slice(shared))) && (shared === word.length || SUFFIX.test(word.slice(shared)))) return 0.8;
  if (query.length >= 5 && query[0] === word[0] && distance(query, word, query.length >= 8 ? 2 : 1) <= (query.length >= 8 ? 2 : 1)) return 0.55;
  return 0;
}

// Splits a question into what must be found. Names, codes and short capitals
// ("Q2", "AI", "n8n", "Mira") have to be present for an answer to exist.
function readQuery(query) {
  const terms = [];
  const text = String(query || '');
  const seen = new Set();
  const shouting = text === text.toLocaleUpperCase() && /\p{Lu}.*\p{Lu}/u.test(text) && /\s/.test(text.trim());
  const compounds = [...text.normalize('NFC').matchAll(COMPOUND)];
  for (const token of tokenize(text)) {
    const inside = !token.compound && compounds.some(match => token.at >= match.index && token.at < match.index + match[0].length);
    if (inside || seen.has(token.key)) continue;
    const identifier = Boolean(token.compound) || /[\p{N}+#]/u.test(token.raw) || (!shouting && /^\p{Lu}{2,}$/u.test(token.raw));
    if (CLOSED.has(token.key) && !identifier) continue;
    if (token.raw.length === 1 && !identifier && /[a-z]/i.test(token.raw)) continue;
    seen.add(token.key);
    const opensSentence = !/\S/.test(text.slice(0, token.at)) || /[.!?]\s*$/.test(text.slice(0, token.at));
    terms.push({ key: token.key, raw: token.raw, identifier, required: identifier || (!opensSentence && !shouting && /^\p{Lu}/u.test(token.raw)) });
  }
  return terms;
}

const fold = value => String(value || '').normalize('NFC').toLocaleLowerCase();

function createPassageIndex() {
  const ids = new Map();
  const words = [];
  const uses = [];
  const free = [];
  const entries = new Map();
  let syncing = Promise.resolve();

  function idFor(key) {
    let id = ids.get(key);
    if (id === undefined) { id = free.length ? free.pop() : words.length; words[id] = key; uses[id] = 0; ids.set(key, id); }
    uses[id] += 1;
    return id;
  }
  const encode = text => Uint32Array.from(tokenize(text), token => idFor(token.key));
  // Removing a note also removes any word only that note contained.
  function release(entry) {
    for (const passage of entry.passages) for (const id of passage.tokens) { uses[id] -= 1; if (!uses[id]) { ids.delete(words[id]); words[id] = null; free.push(id); } }
  }

  function build(note) {
    const passages = [];
    const add = (kind, text, extra = {}) => { if (String(text || '').trim()) passages.push({ kind, tokens: encode(text), ...extra }); };
    add('title', note.title);
    const segments = Array.isArray(note.segments) ? note.segments : [];
    let from = 0, size = 0;
    const flush = to => { if (to > from) add('transcript', segments.slice(from, to).map(item => item.text).join(' '), { from, to }); from = to; size = 0; };
    segments.forEach((segment, index) => {
      if (size && (size + segment.text.length > PASSAGE_CHARS || segment.partId !== segments[index - 1].partId)) flush(index);
      size += segment.text.length + 1;
    });
    flush(segments.length);
    if (!segments.length) add('transcript', note.transcript, { whole: 'transcript' });
    String(note.thoughts || '').split(/\n\s*\n|\n(?=[-*#\d])/).forEach(block => add('thoughts', block, { block }));
    (note.highlights || []).forEach(mark => { if (mark.label) add('mark', mark.label, { block: mark.label, at: mark.at }); });
    (note.actions || []).forEach(item => add('task', [item.text, item.owner, item.due].join(' '), { block: item.text, segmentIds: item.segmentIds }));
    (note.claims || []).filter(item => !item.dismissed).forEach(item => add('claim', item.text, { block: item.text, segmentIds: item.segmentIds }));
    add('summary', note.summary, { block: note.summary });
    return { note, stamp: note.updatedAt, passages };
  }

  // Brings the index up to date with the notes. Unchanged notes cost nothing.
  function sync(notes) {
    const run = syncing.then(async () => {
      const alive = new Set(notes.map(note => note.id));
      for (const [id, entry] of entries) if (!alive.has(id)) { release(entry); entries.delete(id); }
      let work = 0;
      for (const note of notes) {
        const known = entries.get(note.id);
        if (known && (known.note === note || (known.stamp && known.stamp === note.updatedAt))) { known.note = note; continue; }
        if (known) release(known);
        entries.set(note.id, build(note));
        work += 1;
        if (work % BATCH === 0) await new Promise(resolve => setImmediate(resolve));
      }
      return { notes: entries.size, updated: work };
    });
    syncing = run.catch(() => undefined);
    return run;
  }

  // The scope is applied first: nothing outside it is scored or returned.
  function scoped({ noteIds = null, from = '', to = '' } = {}) {
    const wanted = noteIds ? new Set(noteIds) : null;
    const after = from ? Date.parse(from) : -Infinity, before = to ? Date.parse(to) : Infinity;
    return [...entries.values()].filter(({ note }) => {
      if (wanted && !wanted.has(note.id)) return false;
      if (after === -Infinity && before === Infinity) return true;
      const at = Date.parse(note.createdAt);
      return at >= after && at < before;
    });
  }

  function expand(term) {
    const matched = new Map();
    const exact = ids.get(term.key);
    if (exact !== undefined) matched.set(exact, 1);
    if (!term.identifier) for (const [word, id] of ids) { if (id === exact) continue; const weight = related(term.key, word); if (weight) matched.set(id, weight); }
    return matched;
  }

  // Picks the line inside a passage that carries the match, with its own time.
  function hitOf(entry, passage, terms, score) {
    const { note } = entry;
    const base = { noteId: note.id, title: note.title, createdAt: note.createdAt, kind: passage.kind, score: Math.round(score * 1000) / 1000 };
    if (passage.kind === 'transcript' && passage.to) {
      const lines = note.segments.slice(passage.from, passage.to);
      let best = 0, top = -1;
      lines.forEach((line, index) => {
        const present = tokenize(line.text).map(token => token.key);
        const value = terms.reduce((sum, term) => sum + Math.max(0, ...present.map(word => (term.identifier ? Number(word === term.key) : related(term.key, word)))) * (term.identifier ? 1.5 : 1), 0);
        if (value > top) { top = value; best = index; }
      });
      const line = lines[best], place = passage.from + best;
      const near = offset => { const other = note.segments[place + offset]; return other && other.partId === line.partId ? { segmentId: other.id, start: other.start, speaker: other.speaker || '', text: other.text } : null; };
      return { ...base, segmentId: line.id, start: line.start, end: line.end, speaker: line.speaker || '', quote: line.text, before: near(-1), after: near(1), untimed: line.untimed === true };
    }
    if (passage.whole) return { ...base, quote: String(note[passage.whole]).slice(0, 600) };
    const evidence = passage.segmentIds?.length ? note.segments.find(line => passage.segmentIds.includes(line.id)) : null;
    const text = passage.block || note.title;
    return { ...base, quote: text.length > 600 ? `${text.slice(0, 600)}…` : text, ...(evidence ? { segmentId: evidence.id, start: evidence.start } : Number.isFinite(passage.at) ? { start: passage.at } : {}) };
  }

  function rank(terms, scope, { kinds, limit }) {
    const wanted = terms.map(expand);
    // Most words match nothing, so they are skipped before the terms are looked at.
    const relevant = new Uint8Array(words.length);
    for (const matched of wanted) for (const id of matched.keys()) relevant[id] = 1;
    const groups = scoped(scope).map(entry => ({ entry, passages: entry.passages.filter(passage => !kinds || kinds.includes(passage.kind) || passage.kind === 'title') }));
    const total = groups.reduce((sum, group) => sum + group.passages.length, 0) || 1;
    const seenIn = new Float64Array(terms.length);
    const rows = [];
    for (const { entry, passages } of groups) {
      const inTitle = new Set();
      const found = [];
      for (const passage of passages) {
        const counts = new Float64Array(terms.length);
        let any = false;
        for (const id of passage.tokens) {
          if (!relevant[id]) continue;
          for (let index = 0; index < wanted.length; index += 1) { const weight = wanted[index].get(id); if (weight) { counts[index] += weight; any = true; } }
        }
        if (!any) continue;
        counts.forEach((count, index) => { if (count) seenIn[index] += 1; });
        if (passage.kind === 'title') counts.forEach((count, index) => { if (count) inTitle.add(index); });
        found.push({ passage, counts });
      }
      if (found.length) rows.push({ entry, inTitle, found });
    }
    const idf = terms.map((term, index) => Math.log(1 + (total - seenIn[index] + 0.5) / (seenIn[index] + 0.5)) * (term.identifier ? 1.5 : 1));
    const whole = terms.map(term => term.key).join(' ');
    const results = [];
    for (const { entry, inTitle, found } of rows) {
      const exactTitle = tokenize(entry.note.title).map(token => token.key).join(' ') === whole;
      const covered = new Set(inTitle);
      const marks = (entry.note.highlights || []).map(mark => mark.at);
      for (const { passage, counts } of found) {
        let score = 0, hit = 0;
        counts.forEach((count, index) => {
          if (!count) return;
          covered.add(index); hit += 1;
          score += idf[index] * (count * 2.2) / (count + 1.2 * (0.25 + 0.75 * passage.tokens.length / 80));
        });
        if (passage.kind !== 'title') for (const index of inTitle) score += 0.4 * idf[index];
        score *= 0.5 + 0.5 * (hit / terms.length);
        if (passage.kind === 'title') score *= exactTitle ? 4 : 1.2;
        if (passage.kind === 'summary') score *= 0.7;
        if (passage.kind === 'transcript' && marks.length && passage.to) { const first = entry.note.segments[passage.from], last = entry.note.segments[passage.to - 1]; if (marks.some(at => at >= first.start - 5 && at <= last.end + 5)) score *= 1.2; }
        results.push({ entry, passage, score, covered });
      }
    }
    results.sort((a, b) => b.score - a.score || Date.parse(b.entry.note.createdAt) - Date.parse(a.entry.note.createdAt) || 0);
    return { results: limit ? results.slice(0, limit) : results, total: results.length };
  }

  // Finds the exact characters, wherever they are, including inside a word.
  function exactSearch(text, scope, { kinds, limit }) {
    const needle = fold(text).trim();
    const hits = [];
    let total = 0;
    if (!needle) return { hits, total };
    for (const entry of scoped(scope).sort((a, b) => Date.parse(b.note.createdAt) - Date.parse(a.note.createdAt))) for (const passage of entry.passages) {
      if (kinds && !kinds.includes(passage.kind)) continue;
      const { note } = entry;
      if (passage.kind === 'transcript' && passage.to) {
        const lines = note.segments.slice(passage.from, Math.min(note.segments.length, passage.to + 1));
        lines.slice(0, passage.to - passage.from).forEach((line, index) => {
          const own = fold(line.text).includes(needle);
          if (!own && !(lines[index + 1] && !fold(lines[index + 1].text).includes(needle) && fold(`${line.text} ${lines[index + 1].text}`).includes(needle))) return;
          total += 1;
          if (hits.length < limit) hits.push({ noteId: note.id, title: note.title, createdAt: note.createdAt, kind: 'transcript', segmentId: line.id, start: line.start, end: line.end, speaker: line.speaker || '', quote: line.text, score: 1 });
        });
      } else {
        const text2 = passage.kind === 'title' ? note.title : passage.whole ? note[passage.whole] : passage.block;
        const at = fold(text2).indexOf(needle);
        if (at < 0) continue;
        total += 1;
        if (hits.length < limit) hits.push({ ...hitOf(entry, passage, [], 1), quote: text2.length > 300 ? `${at > 80 ? '…' : ''}${text2.slice(Math.max(0, at - 80), at + 220)}…` : text2 });
      }
    }
    return { hits, total };
  }

  return Object.freeze({
    sync,
    search(query, { limit = 50, kinds = null, exact = false, ...scope } = {}) {
      const quoted = /^\s*["“](.+)["”]\s*$/u.exec(String(query || ''));
      const terms = readQuery(query);
      // In a search box every word counts, even "decided" or "call".
      const words = terms.length ? terms : tokenize(query).map(token => ({ key: token.key, raw: token.raw, identifier: false, required: false }));
      if (!exact && !quoted && words.length) {
        const { results, total } = rank(words, scope, { kinds, limit: 0 });
        const complete = results.filter(row => words.every((term, index) => !term.identifier || row.covered.has(index)));
        const best = complete.filter(row => row.covered.size >= Math.ceil(words.length / 2));
        if (best.length) return { hits: best.slice(0, limit).map(row => hitOf(row.entry, row.passage, words, row.score)), total: best.length, matched: total, exact: false };
      }
      return { ...exactSearch(quoted ? quoted[1] : query, scope, { kinds, limit }), exact: true };
    },

    // What may be shown to an AI as proof. Generated text (summaries, earlier
    // claims) is never evidence. With nothing relevant the list is empty and
    // the caller must not send a request.
    evidence(question, { limit = 8, ...scope } = {}) {
      const terms = readQuery(question);
      if (!terms.length) return { broad: true, hits: [], missing: [] };
      const { results } = rank(terms, scope, { kinds: ['transcript', 'thoughts', 'mark'], limit: 0 });
      const needed = Math.ceil(terms.length / 2);
      const good = results.filter(row => row.passage.kind !== 'title' && row.covered.size >= needed && terms.every((term, index) => !term.required || row.covered.has(index)));
      const missing = terms.filter((_, index) => !results.some(row => row.covered.has(index))).map(term => term.raw);
      return { broad: false, hits: good.slice(0, limit).map(row => hitOf(row.entry, row.passage, terms, row.score)), missing };
    },
    stats: () => ({ notes: entries.size, passages: [...entries.values()].reduce((sum, entry) => sum + entry.passages.length, 0), words: ids.size }),
    has: word => ids.has(keyOf(word)),
  });
}

module.exports = { createPassageIndex, tokenize, readQuery, keyOf, related };
