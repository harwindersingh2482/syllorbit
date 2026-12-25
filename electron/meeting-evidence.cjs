// Checks what an AI says about a meeting against what was actually said.
//
// The transcript is handed over in chunks that together cover every line. Each
// claim that comes back must cite lines from its own chunk; names, dates,
// numbers, negation and conditions are compared with those lines. Whatever
// cannot be supported is blanked or replaced with the original quote. A valid
// citation shows where a claim came from; it does not prove the claim is true.

const { randomUUID } = require('node:crypto');
const { CLAIM_KINDS, CLAIM_STATUSES, SOURCE_LABELS, displaySpeaker, stampOf } = require('./meeting-model.cjs');
const { tokenize, related, keyOf } = require('./passage-index.cjs');

const UNKNOWN_SPEAKERS = new Set([...SOURCE_LABELS, 'You', 'Others', 'Unassigned', 'Nobody', 'None', 'N/A', 'TBD', 'Team', 'Everyone', 'Someone', 'Speaker'].map(name => name.toLowerCase()));
const NO_DATE = /^(?:none|n\/?a|tbd|unknown|not (?:given|stated|specified)|no date.*|asap)?$/i;
const NEGATION = /\b(?:not|never|no longer|cannot|without|nobody|none|\w+n['’]t|dont|wont|cant|didnt|isnt|wasnt)\b|(?<!\p{L})(?:ਨਹੀਂ|ਨਾ|नहीं|मत|नही|نہیں|مت)(?![\p{L}\p{M}])/iu;
const CONDITION = /\b(?:if|unless|provided(?: that)?|assuming|depending on|subject to|pending|as long as|only when|once (?:we|the|it|they|legal|finance|approval))\b|(?<!\p{L})(?:ਜੇ|ਜੇਕਰ|अगर|यदि|اگر)(?![\p{L}\p{M}])/iu;
const TENTATIVE = /\b(?:maybe|perhaps|might|could|possibly|what if|should we|shall we|suggest(?:ed|s)?|propos(?:e|ed|al)|how about|thinking of|I think we|we could|tentative(?:ly)?|not sure)\b/i;
const FIRM = /\b(?:decided|agreed|settled|confirmed|final|approved|let['’]s go with|we(?:['’]ll| will) go with|it is|locked)\b/i;
const DAYS = 'monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december tomorrow tonight today'.split(' ');
const DAY = new RegExp(`\\b(?:${DAYS.join('|')})\\b`, 'gi');
const LIGHT = new Set('the a an to of and or for on in at by with is are was were be will would should it its this that we i you he she they them us our your their as from up out about into over per via'.split(' '));

const digits = text => String(text || '').replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966)).replace(/[੦-੯]/g, d => String(d.charCodeAt(0) - 0xa66)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0)).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660));
const numbersIn = text => (digits(text).match(/\d+(?:[.,:]\d+)*/g) || []).map(value => value.replace(/,(?=\d{2,3}(?:\D|$))/g, ''));
const SPOKEN = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', fifteen: '15', twenty: '20', thirty: '30', fifty: '50', hundred: '100' };
const content = text => tokenize(text).filter(token => !token.compound && !LIGHT.has(token.key) && token.key.length > 1).map(token => token.key);
const script = text => { const counts = { latin: (text.match(/\p{Script=Latin}/gu) || []).length, other: (text.match(/(?!\p{Script=Latin})\p{L}/gu) || []).length }; return counts.other > counts.latin ? 'other' : 'latin'; };

// Splits the transcript so that every line is in at least one chunk. Breaks
// prefer a pause or a change of speaker; the last lines of one chunk are
// repeated at the start of the next so a decision on the border is not lost.
function planChunks(segments, { maxChars = 24000, overlap = 2 } = {}) {
  const lines = (segments || []).filter(segment => segment && String(segment.text || '').trim());
  const cost = segment => segment.text.length + 40;
  const chunks = [];
  let from = 0;
  while (from < lines.length) {
    let to = from, size = 0;
    while (to < lines.length && (to === from || size + cost(lines[to]) <= maxChars)) { size += cost(lines[to]); to += 1; }
    if (to < lines.length) {
      const earliest = from + Math.max(1, Math.floor((to - from) * 0.75));
      let best = to, score = -1;
      for (let index = to; index >= earliest; index -= 1) {
        const pause = lines[index].start - lines[index - 1].end;
        const value = (lines[index].partId !== lines[index - 1].partId ? 10 : 0) + Math.min(5, Math.max(0, pause)) + ((lines[index].speaker || '') !== (lines[index - 1].speaker || '') ? 1.5 : 0);
        if (value > score) { score = value; best = index; }
      }
      to = best;
    }
    const lead = chunks.length ? Math.max(0, from - overlap) : from;
    chunks.push({ index: chunks.length, segments: lines.slice(lead, to), own: lines.slice(from, to), start: lines[from].start, end: lines[to - 1].end });
    from = to;
  }
  return chunks;
}

// The lines as the AI sees them. Short references keep requests small and make
// an invented reference easy to recognise.
function writeChunk(note, chunk) {
  const refs = new Map();
  const text = chunk.segments.map((segment, index) => {
    const ref = `L${index + 1}`;
    refs.set(ref, segment);
    const speaker = displaySpeaker(note, segment.speaker);
    return `${ref} [${segment.untimed ? '--:--' : stampOf(segment.start)}] ${speaker ? `${speaker}: ` : ''}${segment.text}`;
  }).join('\n');
  return { text, refs };
}

function parseClaims(reply) {
  const text = String(reply || '');
  const start = text.search(/[[{]/), end = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
  if (start < 0 || end <= start) throw new Error('AI did not return structured notes');
  let value;
  try { value = JSON.parse(text.slice(start, end + 1)); } catch { throw new Error('AI returned notes that could not be read'); }
  const items = Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : null;
  if (!items) throw new Error('AI did not return structured notes');
  return { recording: value?.recording === 'media' ? 'media' : 'meeting', items: items.filter(item => item && typeof item === 'object').slice(0, 200) };
}

// The sentence among the cited lines that is closest to the claim.
function closestSentence(claim, lines) {
  const wanted = content(claim);
  let best = '', top = -1;
  for (const sentence of lines.flatMap(line => line.text.split(/(?<=[.!?।])\s+/))) {
    const words = content(sentence);
    const score = wanted.filter(word => words.some(other => related(word, other) || related(other, word))).length;
    if (score > top) { top = score; best = sentence; }
  }
  return { text: best, shared: Math.max(0, top), wanted: wanted.length };
}

function findLine(text, lines) {
  let best = null, top = 0;
  for (const line of lines) {
    const { shared, wanted } = closestSentence(text, [line]);
    if (shared >= 2 && shared / wanted >= 0.6 && shared / wanted > top) { top = shared / wanted; best = line; }
  }
  return best ? [best] : [];
}

function namedIn(name, lines, note) {
  const parts = tokenize(name).filter(token => !token.compound).map(token => token.key).filter(word => !LIGHT.has(word));
  if (!parts.length) return false;
  const heard = lines.flatMap(line => tokenize(line.text).map(token => token.key));
  const speakers = lines.map(line => displaySpeaker(note, line.speaker)).filter(label => label && !UNKNOWN_SPEAKERS.has(label.toLowerCase())).flatMap(label => tokenize(label).map(token => token.key));
  return parts.every(word => [...heard, ...speakers].some(other => related(word, other) >= 0.55));
}

function saidDate(due, lines) {
  const said = lines.map(line => line.text).join(' ');
  const heard = new Set(tokenize(digits(said)).map(token => token.key));
  const words = tokenize(digits(due)).filter(token => !token.compound && !['by', 'on', 'before', 'the', 'of', 'end', 'next', 'this', 'at', 'in'].includes(token.key));
  return words.length > 0 && words.every(token => heard.has(token.key) || Object.entries(SPOKEN).some(([word, value]) => value === token.key.replace(/(?:st|nd|rd|th)$/, '') && heard.has(word)));
}

const clip = (text, max) => { const value = String(text || '').replace(/\s+/g, ' ').trim(); return value.length > max ? `${value.slice(0, max - 1)}…` : value; };

// Returns the claim in its supported form, or null when nothing in this chunk
// supports it. `notes` says what was changed, for the coverage report.
function verifyClaim(item, { refs, note, revision, media = false }) {
  const text = typeof item.text === 'string' ? item.text : typeof item.task === 'string' ? item.task : '';
  let kind = String(item.kind || (item.task ? 'task' : '')).toLowerCase();
  if (!CLAIM_KINDS.includes(kind) || !text.trim()) return null;
  const all = [...refs.values()];
  let cited = [...new Set((Array.isArray(item.evidence) ? item.evidence : []).map(ref => String(ref).trim().toUpperCase()))].map(ref => refs.get(ref)).filter(Boolean);
  // Smaller models sometimes forget the reference. The claim is kept only if
  // one line clearly says it; otherwise it has no source and is dropped.
  if (!cited.length) cited = findLine(text, all);
  if (!cited.length) return null;
  const near = [...new Set(cited.flatMap(line => { const at = all.indexOf(line); return [all[at - 1], line, all[at + 1]]; }).filter(Boolean))];
  const notes = [];
  const claim = { id: randomUUID().slice(0, 12), kind, text: clip(text, 900), status: CLAIM_STATUSES.includes(item.status) ? item.status : 'open', segmentIds: cited.map(line => line.id).slice(0, 12), sourceRevision: revision, at: Math.min(...cited.map(line => line.start)) };
  const sentence = closestSentence(claim.text, cited);
  const sameScript = script(claim.text) === script(cited.map(line => line.text).join(' '));
  const said = cited.map(line => line.text).join(' ');

  const numbers = new Set([...numbersIn(said), ...tokenize(said).map(token => SPOKEN[token.key]).filter(Boolean), ...cited.map(line => stampOf(line.start))]);
  const wrongNumber = numbersIn(claim.text).some(value => !numbers.has(value));
  const heardDays = new Set((said.match(DAY) || []).map(day => day.toLowerCase()));
  const wrongDay = sameScript && (claim.text.match(DAY) || []).some(day => !heardDays.has(day.toLowerCase()) && !(day === 'may' || day === 'march'));
  const wrongSense = sameScript && sentence.shared > 0 && NEGATION.test(claim.text) !== NEGATION.test(sentence.text) && (NEGATION.test(claim.text) ? !NEGATION.test(said) : true);
  const unrelated = sameScript && sentence.wanted >= 3 && sentence.shared === 0;
  if (unrelated) return null;
  if (wrongNumber || wrongDay || wrongSense) {
    claim.text = clip(sentence.text || said, 900);
    notes.push(wrongNumber ? 'number' : wrongDay ? 'date' : 'meaning');
  }

  // Conditions and suggestions are never promoted to decisions.
  if (sameScript || CONDITION.test(sentence.text)) {
    const conditional = CONDITION.exec(sentence.text);
    if (conditional && ['decision', 'proposal', 'task', 'dependency'].includes(kind)) {
      claim.status = 'conditional';
      const clause = /(?:^|[\s,;])((?:if|unless|provided|assuming|depending on|subject to|pending|as long as|only when|once|ਜੇ|ਜੇਕਰ|अगर|यदि|اگر)(?![\p{L}\p{M}])[^.,;!?।]*)/iu.exec(sentence.text);
      claim.condition = clip(clause ? clause[1] : item.condition || sentence.text, 300);
      if (kind === 'decision') { claim.kind = kind = 'proposal'; notes.push('condition'); }
    } else if (kind === 'decision' && TENTATIVE.test(sentence.text) && !FIRM.test(sentence.text)) {
      claim.kind = kind = 'proposal'; claim.status = 'tentative'; notes.push('tentative');
    }
  }
  if (claim.condition === undefined && typeof item.condition === 'string' && item.condition.trim()) {
    const asked = content(item.condition), heard = content(near.map(line => line.text).join(' '));
    if (asked.length && asked.filter(word => heard.some(other => related(word, other))).length >= asked.length / 2) claim.condition = clip(item.condition, 300);
  }
  if (kind === 'decision') claim.status = 'confirmed';
  if (kind === 'proposal' && !['conditional', 'tentative'].includes(claim.status)) claim.status = 'tentative';
  if (kind === 'completed') claim.status = 'done';
  if (kind === 'question') claim.status = 'open';
  if (kind === 'task' && claim.status !== 'conditional') claim.status = 'open';

  const owner = typeof item.owner === 'string' ? item.owner.trim() : '';
  if (owner && !UNKNOWN_SPEAKERS.has(owner.toLowerCase())) { if (!media && namedIn(owner, near, note)) claim.owner = clip(owner, 100); else notes.push('owner'); }
  const due = typeof item.due === 'string' ? item.due.trim() : '';
  if (due && !NO_DATE.test(due)) { if (saidDate(due, cited)) claim.due = clip(due, 100); else notes.push('due'); }

  // A talk or podcast has ideas and chapters. It does not give anyone homework.
  if (media) {
    delete claim.owner; delete claim.due;
    if (!['idea', 'chapter', 'question'].includes(kind)) { claim.kind = 'idea'; claim.status = 'open'; delete claim.condition; }
  }
  return { claim, notes };
}

const topicOf = text => new Set(content(text.replace(DAY, ' ')).filter(word => !/^\d/.test(word) && !/^(?:decided|agreed|settled|confirmed|group|team|everyone|will|happen|planned|plan|set|moved|move|date|day|week|go|do)$/.test(word)));
function alike(a, b) {
  const left = [...topicOf(a.text)], right = [...topicOf(b.text)];
  if (!left.length || !right.length) return 0;
  return left.filter(word => right.some(other => related(word, other))).length / Math.min(left.length, right.length);
}
const daysOf = text => (text.match(DAY) || []).map(day => day.toLowerCase()).sort().join();

// Joins the same claim found in two chunks, then puts decisions in the order
// they were made: a later decision on the same subject replaces the earlier
// one, which stays visible as superseded.
function mergeClaims(claims) {
  const merged = [];
  for (const claim of claims.slice().sort((a, b) => a.at - b.at)) {
    const twin = merged.find(old => old.kind === claim.kind && old.status === claim.status && daysOf(old.text) === daysOf(claim.text) && (old.owner || '') === (claim.owner || old.owner || '')
      && (old.segmentIds.some(id => claim.segmentIds.includes(id)) ? alike(old, claim) >= 0.5 : alike(old, claim) >= 0.8 && String(numbersIn(old.text)) === String(numbersIn(claim.text))));
    if (!twin) { merged.push({ ...claim, segmentIds: claim.segmentIds.slice() }); continue; }
    twin.segmentIds = [...new Set([...twin.segmentIds, ...claim.segmentIds])].slice(0, 20);
    for (const key of ['owner', 'due', 'condition']) if (!twin[key] && claim[key]) twin[key] = claim[key];
  }
  const decisions = merged.filter(claim => claim.kind === 'decision');
  decisions.forEach((earlier, index) => {
    const later = decisions.slice(index + 1).filter(claim => claim.at > earlier.at && (daysOf(claim.text) !== daysOf(earlier.text) || String(numbersIn(claim.text)) !== String(numbersIn(earlier.text))) && alike(earlier, claim) >= 0.6).at(-1);
    if (later) { earlier.status = 'superseded'; earlier.supersededBy = later.id; }
  });
  return merged;
}

const describeRange = range => `${stampOf(range.start)}–${stampOf(range.end)}`;
function coverageOf(chunks, failures) {
  const missing = failures.map(({ chunk, reason }) => ({ start: chunk.start, end: chunk.end, reason: String(reason || 'not processed').slice(0, 200) }));
  return { chunks: chunks.length, processed: chunks.length - failures.length, missing, complete: missing.length === 0 };
}

module.exports = { planChunks, writeChunk, parseClaims, verifyClaim, mergeClaims, coverageOf, describeRange, numbersIn, keyOf };
