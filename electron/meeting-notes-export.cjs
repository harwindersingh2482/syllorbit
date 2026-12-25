// Turns one meeting note into text to keep or to share. The two are separate:
//  - the full archive holds everything, for the user's own records;
//  - a shared summary starts with the recap and next steps, and leaves out
//    private parts unless the user switches them on in the preview.
const { displaySpeaker, staleParts, stampOf, textFromSegments } = require('./meeting-model.cjs');

function formatDuration(seconds) {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${secs}s` : `${secs}s`;
}

const stamp = stampOf;
const KIND_TITLES = Object.freeze({ decision: 'Decided', proposal: 'Suggested or conditional', dependency: 'Depends on', question: 'Open questions', completed: 'Done', idea: 'Ideas', chapter: 'Chapters' });

function safeFileName(title, extension = 'md') {
  const base = String(title || 'Meeting note').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${base || 'Meeting note'}.${extension}`;
}

const timeOf = (note, item) => { const line = (note.segments || []).find(segment => item.segmentIds?.includes(segment.id)); return line && !line.untimed ? ` [${stamp(line.start)}]` : ''; };

function claimLines(note, { times = true } = {}) {
  const lines = [];
  for (const [kind, title] of Object.entries(KIND_TITLES)) {
    const items = (note.claims || []).filter(item => item.kind === kind && !item.dismissed);
    if (!items.length) continue;
    lines.push(`### ${title}`, '', ...items.map(item => `- ${item.status === 'superseded' ? 'Changed later: ' : ''}${item.text}${item.condition && !item.text.toLowerCase().includes(item.condition.toLowerCase()) ? ` (${item.condition})` : ''}${times ? timeOf(note, item) : ''}`), '');
  }
  return lines;
}
const taskLine = (note, item, times = true) => `- [${item.done ? 'x' : ' '}] ${item.text} (${[item.owner ? `owner: ${item.owner}` : 'unassigned', item.due ? `due: ${item.due}` : 'no date given', item.condition].filter(Boolean).join(', ')})${times ? timeOf(note, item) : ''}`;

function buildMeetingMarkdown(note) {
  if (!note || typeof note.title !== 'string') throw new Error('Meeting note is unavailable');
  const lines = [`# ${note.title.trim() || 'Meeting note'}`, ''];
  const created = Date.parse(note.createdAt);
  const meta = [];
  if (Number.isFinite(created)) meta.push(`Date: ${new Date(created).toLocaleString()}`);
  if (note.durationSeconds) meta.push(`Duration: ${formatDuration(note.durationSeconds)}`);
  if (note.language) meta.push(`Language: ${note.language}`);
  if (meta.length) lines.push(meta.map(item => `- ${item}`).join('\n'), '');
  const stale = staleParts(note);
  if (typeof note.summary === 'string' && note.summary.trim()) lines.push('## Summary', '', ...(stale.summary ? ['_Written from an earlier version of the transcript._', ''] : []), note.summary.trim(), '');
  const claims = claimLines(note);
  if (claims.length) lines.push('## Decisions and open points', '', ...claims);
  if (typeof note.thoughts === 'string' && note.thoughts.trim()) lines.push('## My notes', '', note.thoughts.trim(), '');
  if (note.translation && typeof note.translation.text === 'string' && note.translation.text.trim()) lines.push(`## Summary (${note.translation.language})`, '', note.translation.text.trim(), '');
  if (Array.isArray(note.actions) && note.actions.length) {
    lines.push('## Action items', '');
    for (const item of note.actions) {
      if (!item || typeof item.text !== 'string') continue;
      lines.push(taskLine(note, item));
    }
    lines.push('');
  }
  if (Array.isArray(note.highlights) && note.highlights.length) {
    lines.push('## Marked moments', '', ...note.highlights.map(item => `- [${stamp(item.at)}] ${item.label || 'Marked moment'}`), '');
  }
  if (typeof note.followUp === 'string' && note.followUp.trim()) lines.push('## Follow-up email draft', '', note.followUp.trim(), '');
  if (Array.isArray(note.chat) && note.chat.length) {
    lines.push('## Questions and answers', '');
    for (const entry of note.chat) {
      if (!entry || typeof entry.question !== 'string' || typeof entry.answer !== 'string') continue;
      lines.push(`**Q:** ${entry.question.trim()}`, '', entry.answer.trim(), '');
    }
  }
  if (typeof note.transcript === 'string' && note.transcript.trim()) lines.push('## Transcript', '', note.transcript.trim(), '');
  return `${lines.join('\n').trim()}\n`;
}

// Private by default: everything except the recap, decisions and next steps.
const SHARE_SECTIONS = Object.freeze([
  { id: 'summary', label: 'Summary', on: true },
  { id: 'decisions', label: 'Decisions and open points', on: true },
  { id: 'tasks', label: 'Next steps', on: true },
  { id: 'date', label: 'Date and length', on: true },
  { id: 'times', label: 'Times in the recording', on: false },
  { id: 'links', label: 'Links and file paths', on: false, private: true },
  { id: 'thoughts', label: 'My notes', on: false, private: true },
  { id: 'chat', label: 'My questions and answers', on: false, private: true },
  { id: 'marks', label: 'Marked moments', on: false, private: true },
  { id: 'transcript', label: 'Full transcript', on: false, private: true },
]);

const PATHS = /(?:\b[A-Za-z]:\\|\\\\)[^\s"'<>|]+(?: [^\s"'<>|]*\\[^\s"'<>|]+)*|(?<![\w/])\/(?:Users|home|private|var|tmp|Volumes)\/[^\s"'<>|]+/g;
const LINKS = /\b(?:https?:\/\/|www\.)[^\s<>)\]]+/gi;
const TIMES = /\s?\[(?:\d+:)?\d{1,2}:\d{2}(?:\s?[–-]\s?(?:\d+:)?\d{1,2}:\d{2})?\]/g;

function buildShareSummary(note, include = {}) {
  if (!note || typeof note.title !== 'string') throw new Error('Meeting note is unavailable');
  const on = Object.fromEntries(SHARE_SECTIONS.map(section => [section.id, typeof include[section.id] === 'boolean' ? include[section.id] : section.on]));
  const tasks = (note.actions || []).filter(item => item && typeof item.text === 'string');
  const claims = (note.claims || []).filter(item => !item.dismissed && item.status !== 'superseded');
  const has = {
    summary: Boolean(note.summary?.trim()), decisions: claims.length > 0, tasks: tasks.length > 0, date: Number.isFinite(Date.parse(note.createdAt)), times: true,
    links: false, thoughts: Boolean(note.thoughts?.trim()), chat: Boolean(note.chat?.length), marks: Boolean(note.highlights?.length), transcript: Boolean(note.transcript?.trim()),
  };
  const lines = [`# ${note.title.trim() || 'Meeting note'}`, ''];
  if (on.date && has.date) lines.push(`${new Date(note.createdAt).toLocaleDateString(undefined, { dateStyle: 'long' })}${note.durationSeconds ? ` · ${formatDuration(note.durationSeconds)}` : ''}`, '');
  if (on.summary && has.summary) lines.push('## Summary', '', note.summary.trim(), '');
  if (on.decisions && has.decisions) lines.push('## Decisions and open points', '', ...claimLines({ ...note, claims }, { times: on.times }));
  if (on.tasks && has.tasks) lines.push('## Next steps', '', ...tasks.map(item => taskLine(note, item, on.times)), '');
  if (on.marks && has.marks) lines.push('## Marked moments', '', ...note.highlights.map(item => `- ${item.label || 'Marked moment'} [${stamp(item.at)}]`), '');
  if (on.thoughts && has.thoughts) lines.push('## Notes', '', note.thoughts.trim(), '');
  if (on.chat && has.chat) for (const entry of note.chat) lines.push(`**Q:** ${entry.question}`, '', entry.answer, '');
  if (on.transcript && has.transcript) lines.push('## Transcript', '', note.transcript.trim(), '');
  let text = lines.join('\n').trim();
  if (!on.times && !on.transcript) text = text.replace(TIMES, '');
  const found = (text.match(LINKS) || []).length + (text.match(PATHS) || []).length;
  has.links = found > 0;
  if (!on.links) text = text.replace(PATHS, '[file path removed]').replace(LINKS, '[link removed]');
  const stale = staleParts(note);
  return {
    text: `${text}\n`, empty: !['summary', 'decisions', 'tasks'].some(id => has[id]),
    sections: SHARE_SECTIONS.map(section => ({ id: section.id, label: section.label, included: on[section.id] && has[section.id], available: has[section.id], private: section.private === true })),
    warnings: [...(stale.summary && on.summary ? ['The summary was written before the transcript last changed.'] : []), ...(note.summaryCoverage && !note.summaryCoverage.complete && on.summary ? ['Part of the recording could not be read when the summary was written.'] : [])],
  };
}

function buildTranscriptText(note) {
  if (!note?.transcript?.trim()) throw new Error('This note has no transcript yet');
  return `${note.title}\n\n${note.segments?.length ? textFromSegments(note) : note.transcript.trim()}\n`;
}

const cueTime = value => { const ms = Math.max(0, Math.round(value * 1000)); const pad = (number, size = 2) => String(number).padStart(size, '0'); return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`; };
// WebVTT captions on the whole meeting's timeline, or on one recording's own.
function buildVtt(note, partId = '') {
  const part = partId ? (note.parts || []).find(item => item.id === partId) : null;
  if (partId && !part) throw new Error('That recording is no longer part of this note');
  const lines = (note.segments || []).filter(segment => !segment.untimed && (!part || segment.partId === partId));
  if (!lines.length) throw new Error('This transcript has no times, so captions cannot be made');
  const from = part ? part.start : 0;
  const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\s+/g, ' ').trim();
  const cues = lines.map((segment, index) => {
    const start = segment.start - from, next = lines[index + 1] ? lines[index + 1].start - from : Infinity;
    const end = Math.max(start + 0.5, Math.min(Math.max(segment.end - from, start + 0.5), Math.max(next, start + 0.5)));
    const name = displaySpeaker(note, segment.speaker);
    return `${index + 1}\n${cueTime(start)} --> ${cueTime(end)}\n${name ? `<v ${escape(name)}>` : ''}${escape(segment.text)}`;
  });
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}

module.exports = { SHARE_SECTIONS, buildMeetingMarkdown, buildShareSummary, buildTranscriptText, buildVtt, safeFileName, formatDuration };
