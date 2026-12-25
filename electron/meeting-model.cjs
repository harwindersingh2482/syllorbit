// The shape of a meeting note and every pure change made to it.
//
// A note owns its recorded parts, timed segments, speaker names, marks and the
// user's own edits. Everything the AI produces (summary, claims, tasks,
// translation, follow-up) points back at the transcript revision it was made
// from, so the interface can say when it is out of date.
//
// All times are whole-meeting ("global") seconds. A part knows where it starts
// on that timeline, which is how 22:00 in a 20 + 5 minute meeting opens the
// second file at 02:00.

const { randomUUID } = require('node:crypto');

const SCHEMA_VERSION = 2;
const CONTINUATION_MARKER = '── Continued recording ──';
const LEGACY_LABELS = Object.freeze({ You: 'Microphone', Others: 'Computer' });
const SOURCE_LABELS = Object.freeze(['Microphone', 'Computer', 'Overlap', 'Unknown']);
const CLAIM_KINDS = Object.freeze(['decision', 'proposal', 'dependency', 'question', 'task', 'completed', 'idea', 'chapter']);
const CLAIM_STATUSES = Object.freeze(['confirmed', 'conditional', 'tentative', 'open', 'done', 'superseded']);
const PART_STATUSES = Object.freeze(['ready', 'recovered', 'missing', 'deleted']);
const STAGES = Object.freeze(['transcript', 'recap', 'tasks', 'deletion']);
const STAGE_STATES = Object.freeze(['idle', 'running', 'ready', 'partial', 'failed', 'skipped']);
const KEPT_REVISIONS = 3;

const STAMPED = /^\[((?:\d+:)?\d{1,2}:\d{2})\]\s*(.*)$/u;
const seconds = value => { const parts = value.split(':').map(Number); return parts.reduce((total, part) => total * 60 + part, 0); };

function stampOf(value) {
  const total = Math.max(0, Math.floor(Number(value) || 0));
  const hours = Math.floor(total / 3600);
  const tail = `${String(Math.floor((total % 3600) / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  return hours ? `${hours}:${tail}` : tail;
}

const round = value => Math.round(value * 100) / 100;
const list = value => (Array.isArray(value) ? value : []);
const displaySpeaker = (note, label) => (label ? (note?.speakers && note.speakers[label]) || label : '');

function splitLong(text, max = 1500) {
  if (text.length <= max) return [text];
  const out = [];
  let current = '';
  for (const piece of text.split(/(?<=[.!?।])\s+/u).flatMap(sentence => (sentence.length <= max ? [sentence] : sentence.match(new RegExp(`[\\s\\S]{1,${max}}(?=\\s|$)|[\\s\\S]{1,${max}}`, 'g')).map(part => part.trim())))) {
    if (current && current.length + piece.length + 1 > max) { out.push(current); current = ''; }
    current += `${current ? ' ' : ''}${piece}`;
  }
  if (current) out.push(current);
  return out;
}

// Reads a plain transcript ("[mm:ss] You: text") back into timed segments.
// Lines without a time belong to the line before them on the timeline.
function segmentsFromText(text, { idPrefix = 't', partFor = () => '' } = {}) {
  const segments = [];
  let block = 0;
  let last = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.trim() === CONTINUATION_MARKER) { block += 1; continue; }
    const match = STAMPED.exec(line.trim());
    let body = match ? match[2] : line.trim();
    let speaker = '';
    const label = /^(You|Others|Microphone|Computer|Overlap|Unknown):\s*(.*)$/u.exec(body);
    if (match && label) { speaker = LEGACY_LABELS[label[1]] || label[1]; body = label[2]; }
    if (!body.trim()) continue;
    const start = match ? seconds(match[1]) : last;
    last = Math.max(last, start);
    // One very long line (an import without times) is stored as sentences.
    for (const text of splitLong(body.trim())) segments.push({ id: `${idPrefix}${segments.length + 1}`, partId: partFor(block), start, end: start, text, ...(speaker ? { speaker } : {}), ...(match ? {} : { untimed: true }) });
  }
  // A line lasts until the next one begins; the exact end was never stored.
  for (let index = 0; index < segments.length; index += 1) segments[index].end = Math.max(segments[index].start, segments[index + 1]?.start ?? segments[index].start + 5);
  return segments;
}

// Joins fine segments into readable turns: one speaker, one part, at most
// about thirty seconds, breaking at the end of a sentence when it gets long.
function groupTurns(segments) {
  const turns = [];
  let current = null;
  for (const segment of list(segments)) {
    if (!segment || !String(segment.text || '').trim()) continue;
    const long = current && (segment.start - current.start >= 30 || (/[.!?।]$/u.test(current.text) && current.text.length > 220));
    if (current && !long && !segment.untimed && !current.untimed && current.partId === segment.partId && (current.speaker || '') === (segment.speaker || '')) {
      current.text = `${current.text} ${segment.text.trim()}`;
      current.end = segment.end;
      current.segments.push(segment);
    } else {
      current = { id: segment.id, partId: segment.partId || '', start: segment.start, end: segment.end, speaker: segment.speaker || '', text: segment.text.trim(), segments: [segment], ...(segment.untimed ? { untimed: true } : {}) };
      turns.push(current);
    }
  }
  return turns;
}

// The plain transcript is always derived from the segments, so what is shown,
// searched, summarised and exported comes from the same revision.
function textFromSegments(note) {
  const lines = [];
  let part = null;
  for (const turn of groupTurns(note.segments)) {
    if (part !== null && turn.partId !== part) lines.push('', CONTINUATION_MARKER, '');
    part = turn.partId;
    const name = displaySpeaker(note, turn.speaker);
    lines.push(turn.untimed ? turn.text : `[${stampOf(turn.start)}] ${name ? `${name}: ` : ''}${turn.text}`);
  }
  return lines.join('\n');
}

// Which input was heard when, as [second, code] steps: M microphone,
// C computer, O both at once, - neither. Loudness shows where sound came from;
// it never shows who was speaking.
const SOURCE_CODES = Object.freeze({ M: 'Microphone', C: 'Computer', O: 'Overlap', '-': 'Unknown' });
const HEARD = 0.02, DOMINANT = 1.4;
function sourceSteps(levels) {
  const steps = [];
  for (const [at, mic, pc] of list(levels)) {
    if (![at, mic, pc].every(Number.isFinite)) continue;
    const code = mic > HEARD && mic > pc * DOMINANT ? 'M' : pc > HEARD && pc > mic * DOMINANT ? 'C' : mic > HEARD && pc > HEARD ? 'O' : '-';
    if (steps.at(-1)?.[1] !== code) steps.push([round(at), code]);
  }
  return steps;
}
function sourceOf(steps, start, end) {
  const share = { M: 0, C: 0, O: 0 };
  const until = Math.max(end, start + 0.4);
  for (let index = 0; index < steps.length; index += 1) {
    const from = steps[index][0], to = steps[index + 1]?.[0] ?? Infinity;
    if (from >= until) break;
    if (steps[index][1] in share) share[steps[index][1]] += Math.max(0, Math.min(to, until) - Math.max(from, start));
  }
  const total = share.M + share.C + share.O;
  if (!total) return SOURCE_CODES['-'];
  if (share.M / total >= 0.7) return SOURCE_CODES.M;
  if (share.C / total >= 0.7) return SOURCE_CODES.C;
  return SOURCE_CODES.O;
}

const partsOf = note => list(note?.parts);
const timelineEnd = note => partsOf(note).reduce((end, part) => Math.max(end, part.end), 0);

// Where a moment of the meeting lives: which file, and how far into it.
function locate(note, at) {
  const parts = partsOf(note);
  if (!parts.length || !Number.isFinite(at)) return null;
  const inside = parts.find(part => at >= part.start && at < part.end)
    || (at >= timelineEnd(note) ? parts.reduce((a, b) => (b.end >= a.end ? b : a)) : parts.filter(part => part.start <= at).at(-1) || parts[0]);
  return { part: inside, local: round(Math.min(Math.max(0, at - inside.start), Math.max(0, inside.end - inside.start))) };
}

// Turns recogniser output for one part into stored segments on the meeting's
// own timeline. The wording heard before corrections is kept beside it.
function buildSegments(result, part, revision) {
  const usable = list(result?.segments).filter(item => item && typeof item.text === 'string' && item.text.trim() && Number.isFinite(item.start));
  const prefix = `${part.id}-r${revision}-`;
  // With only a microphone there is nothing to tell apart.
  const steps = list(part.sources).some(([, code]) => code === 'C' || code === 'O') ? part.sources : null;
  if (!usable.length) {
    const text = String(result?.text || '').trim();
    return text ? [{ id: `${prefix}1`, partId: part.id, start: part.start, end: Math.max(part.start, part.end), text }] : [];
  }
  return usable.map((item, index) => {
    const start = round(part.start + Math.max(0, item.start));
    const end = round(part.start + Math.max(item.start, Number.isFinite(item.end) ? item.end : item.start));
    const raw = typeof item.rawText === 'string' && item.rawText.trim() && item.rawText.trim() !== item.text.trim() ? item.rawText.trim().slice(0, 4000) : '';
    return {
      id: `${prefix}${index + 1}`, partId: part.id, start, end, text: item.text.trim().slice(0, 4000),
      ...(raw ? { rawText: raw } : {}),
      ...(typeof item.speaker === 'string' && item.speaker ? { speaker: item.speaker.slice(0, 60) } : steps ? { speaker: sourceOf(steps, start - part.start, end - part.start) } : {}),
      ...(Number.isFinite(item.confidence) ? { confidence: Math.round(item.confidence * 100) / 100 } : {}),
    };
  });
}

const overlap = (a, b) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

// A fresh transcription replaces one part and nothing else. Lines the user
// corrected by hand stay as they wrote them; the new wording only fills the
// time around them.
function mergePart(existing, fresh, partId) {
  const kept = existing.filter(segment => segment.partId === partId && segment.edited);
  const others = existing.filter(segment => segment.partId !== partId);
  const added = fresh.filter(segment => !kept.some(edit => {
    const shared = overlap(edit, segment);
    return shared > 0 && shared >= Math.min(segment.end - segment.start, edit.end - edit.start) / 2;
  }));
  return [...others, ...kept, ...added].sort((a, b) => a.start - b.start || a.end - b.end);
}

// Notes written by 1.3.0 and earlier: one audio path, plain text, no parts.
// Only the newest recording of a continued meeting was ever linked, so the
// earlier parts are shown as unavailable rather than pointed at the wrong file.
function upgradeNote(row) {
  if (row.schema === SCHEMA_VERSION) return row;
  const transcript = typeof row.transcript === 'string' ? row.transcript : '';
  const blocks = transcript.split(CONTINUATION_MARKER);
  const total = Number.isFinite(row.durationSeconds) ? row.durationSeconds : 0;
  const recorded = Boolean(row.recordingPath) || row.audioDeleted === true;
  const parts = [];
  if (recorded || blocks.length > 1) {
    const starts = blocks.map((block, index) => { if (!index) return 0; const stamp = /\[((?:\d+:)?\d{1,2}:\d{2})\]/.exec(block); return stamp ? seconds(stamp[1]) : 0; });
    blocks.forEach((_, index) => {
      const last = index === blocks.length - 1;
      const start = index ? Math.max(starts[index], parts[index - 1].start) : 0;
      const end = last ? Math.max(start, total) : Math.max(start, starts[index + 1] || start);
      const status = row.audioDeleted === true ? 'deleted' : last && row.recordingPath ? 'ready' : 'missing';
      parts.push({ id: `p${index + 1}`, sequence: index + 1, source: 'legacy', start, end, path: status === 'ready' ? row.recordingPath : '', status, bytes: 0, checksum: '', gaps: [], ...(index ? { approximate: true } : {}) });
    });
  }
  const segments = segmentsFromText(transcript, { idPrefix: 'l', partFor: block => parts[block]?.id || '' });
  const revision = segments.length ? 1 : 0;
  const { schema: _schema, ...rest } = row;
  return {
    template: 'general', highlights: [], actions: [], followUp: '', translation: null, audioDeleted: false, chat: [], thoughts: '', summary: '', recordingPath: '', durationSeconds: 0,
    ...rest, transcript,
    schema: SCHEMA_VERSION, parts, segments, revision, speakers: {}, claims: [], history: [], stages: {},
    ...(row.summary ? { summaryRevision: revision } : {}), ...(row.followUp ? { followUpRevision: revision } : {}),
  };
}

// Which derived pieces were made from an older transcript.
function staleParts(note) {
  const revision = note?.revision || 0;
  const behind = value => Number.isInteger(value) && value < revision;
  return {
    summary: Boolean(note?.summary) && behind(note.summaryRevision),
    claims: (list(note?.claims).length > 0 || list(note?.actions).some(item => !item.manual && item.segmentIds?.length)) && behind(note.claimsRevision),
    followUp: Boolean(note?.followUp) && behind(note.followUpRevision),
    translation: Boolean(note?.translation?.text) && Boolean(note.translation.ofSummary) && note.translation.ofSummary !== note.summaryUpdatedAt,
  };
}

// Keeps the outgoing transcript so a retry can always be undone.
function archiveRevision(note, reason) {
  if (!note.revision || !list(note.segments).length) return list(note.history);
  return [{ revision: note.revision, savedAt: new Date().toISOString(), reason, segments: note.segments }, ...list(note.history)].slice(0, KEPT_REVISIONS);
}

function withTranscript(note, segments, { reason, archive = true } = {}) {
  const next = { ...note, history: archive ? archiveRevision(note, reason) : list(note.history), segments, revision: (note.revision || 0) + 1 };
  next.transcript = textFromSegments(next);
  return next;
}

const editable = (note, id) => {
  const index = list(note.segments).findIndex(segment => segment.id === id);
  if (index < 0) throw new Error('That line is no longer in the transcript');
  return index;
};

function editSegment(note, id, text) {
  const value = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  if (!value || value.length > 4000) throw new Error('Enter the corrected line');
  const index = editable(note, id);
  const segments = note.segments.slice();
  const before = segments[index];
  if (before.text === value) return note;
  segments[index] = { ...before, text: value, rawText: before.rawText || before.text, edited: true };
  return withTranscript(note, segments, { archive: false });
}

const cleanName = value => {
  const name = typeof value === 'string' ? value.replace(/[\r\n:[\]]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  if (!name || name.length > 60) throw new Error('Speaker names must be 1–60 characters');
  return name;
};

// Renames a label everywhere in this meeting. An empty name restores it.
function renameSpeaker(note, label, name) {
  if (typeof label !== 'string' || !list(note.segments).some(segment => (segment.speaker || 'Unknown') === label)) throw new Error('That speaker is not in this meeting');
  const speakers = { ...(note.speakers || {}) };
  if (!String(name || '').trim()) delete speakers[label]; else speakers[label] = cleanName(name);
  const next = { ...note, speakers };
  next.transcript = textFromSegments(next);
  return next;
}

// Gives the chosen lines to one speaker.
function assignSpeaker(note, ids, name) {
  const wanted = new Set(list(ids));
  if (!wanted.size) throw new Error('Choose at least one line');
  for (const id of wanted) editable(note, id);
  const known = Object.entries(note.speakers || {}).find(([, shown]) => shown === name);
  const label = known ? known[0] : cleanName(name);
  const next = { ...note, segments: note.segments.map(segment => (wanted.has(segment.id) ? { ...segment, speaker: label, speakerEdited: true } : segment)) };
  next.transcript = textFromSegments(next);
  return next;
}

// Splits one line where a second person started talking. The time of the new
// line is estimated from how much was said before it.
function splitSegment(note, id, offset) {
  const index = editable(note, id);
  const segment = note.segments[index];
  const left = segment.text.slice(0, offset).trim(), right = segment.text.slice(offset).trim();
  if (!Number.isInteger(offset) || !left || !right) throw new Error('Choose a place inside the line to split it');
  const at = round(segment.start + (segment.end - segment.start) * (left.length / (left.length + right.length)));
  const segments = note.segments.slice();
  segments.splice(index, 1, { ...segment, text: left, end: at, edited: true, rawText: segment.rawText || segment.text }, { ...segment, id: `${segment.id}-${randomUUID().slice(0, 6)}`, text: right, start: at, edited: true, rawText: undefined });
  return withTranscript(note, segments, { archive: false });
}

// Joins a line with the one after it.
function mergeSegment(note, id) {
  const index = editable(note, id);
  const first = note.segments[index], second = note.segments[index + 1];
  if (!second || second.partId !== first.partId) throw new Error('There is no following line to join in this recording');
  const segments = note.segments.slice();
  segments.splice(index, 2, { ...first, text: `${first.text} ${second.text}`, end: Math.max(first.end, second.end), edited: true, mergedIds: [...list(first.mergedIds), second.id, ...list(second.mergedIds)] });
  return withTranscript(note, segments, { archive: false });
}

// Restores the transcript that a retry replaced. The current one is archived
// first, so this can be undone as well.
function restoreRevision(note, revision) {
  const saved = list(note.history).find(item => item.revision === revision);
  if (!saved) throw new Error('That earlier transcript is no longer available');
  const next = withTranscript({ ...note, history: note.history.filter(item => item !== saved) }, saved.segments, { reason: 'Before restoring an earlier transcript' });
  return next;
}

const findSegment = (note, id) => list(note?.segments).find(segment => segment.id === id || list(segment.mergedIds).includes(id)) || null;

module.exports = {
  SCHEMA_VERSION, CONTINUATION_MARKER, SOURCE_LABELS, CLAIM_KINDS, CLAIM_STATUSES, PART_STATUSES, STAGES, STAGE_STATES,
  stampOf, segmentsFromText, groupTurns, textFromSegments, timelineEnd, locate, buildSegments, sourceSteps, sourceOf, mergePart, upgradeNote, staleParts,
  withTranscript, editSegment, renameSpeaker, assignSpeaker, splitSegment, mergeSegment, restoreRevision, findSegment, displaySpeaker,
};
