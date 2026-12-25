import { useEffect, useMemo, useRef, useState } from 'react';
import { stampOf } from '../meeting-tools';

const SOURCES = ['Microphone', 'Computer', 'Overlap', 'Unknown'];

type Props = {
  note: MeetingNote;
  busy: boolean;
  playingAt: number | null;
  focusId: string;
  onPlay: (at: number) => void;
  onEdit: (edit: MeetingTranscriptEdit) => Promise<boolean>;
  onRetry: (partIds?: string[]) => void;
  onAddMark: (at: number) => void;
};

/** The words of the meeting on one timeline, across every recording. */
export default function MeetingTranscript({ note, busy, playingAt, focusId, onPlay, onEdit, onRetry, onAddMark }: Props) {
  const [open, setOpen] = useState('');
  const [text, setText] = useState('');
  const [find, setFind] = useState('');
  const focused = useRef<HTMLDivElement | null>(null);
  const segments = note.segments || [];
  const parts = note.parts || [];
  const partOf = useMemo(() => new Map(parts.map(part => [part.id, part])), [parts]);
  const speakerName = (label = '') => note.speakers?.[label] || label;
  useEffect(() => { focused.current?.scrollIntoView?.({ block: 'center' }); }, [focusId]);

  const waiting = parts.filter(part => part.path && !segments.some(line => line.partId === part.id));
  const wanted = find.trim().toLocaleLowerCase();
  const shown = wanted ? segments.filter(line => `${speakerName(line.speaker)} ${line.text}`.toLocaleLowerCase().includes(wanted)) : segments;
  const current = playingAt === null ? '' : segments.find(line => playingAt >= line.start && playingAt < Math.max(line.end, line.start + 0.5))?.id || '';

  async function save(line: MeetingSegment) { if (text.trim() && text.trim() !== line.text) { if (!(await onEdit({ type: 'text', segmentId: line.id, text }))) return; } setOpen(''); }

  return <div className="meeting-transcript-view">
    {parts.length > 0 && <ul className="meeting-parts" aria-label="Recordings">{parts.map(part => <li key={part.id}>
      <strong>{part.name || `Recording ${part.sequence}`}</strong>
      <span>{part.end > part.start ? `${stampOf(part.start)} to ${stampOf(part.end)}` : 'Length not known yet'}{part.approximate ? ' (approximate)' : ''}{part.status === 'recovered' ? ' · recovered after an interruption' : ''}{part.path ? '' : part.status === 'deleted' ? ' · audio deleted, so it cannot be played' : ' · audio not available'}</span>
      {part.path && <><button className="button button-quiet button-small" onClick={() => onPlay(part.start)} aria-label={`Play recording ${part.sequence}`}>Play</button><button className="button button-quiet button-small" disabled={busy} onClick={() => onRetry([part.id])}>Transcribe again</button></>}
      {part.gaps.length > 0 && <small>{part.gaps.map(gap => `${stampOf(part.start + gap.at)}: ${gap.reason}${gap.seconds ? ` (${stampOf(gap.seconds)} missing)` : ''}`).join(' · ')}</small>}
    </li>)}</ul>}
    {waiting.length > 0 && !busy && <p className="meeting-stale" role="status">{waiting.length === 1 ? 'One recording has' : `${waiting.length} recordings have`} no transcript yet. <button className="button button-small" onClick={() => onRetry()}>Transcribe</button></p>}
    {segments.length > 0 && <input type="search" className="search-input" aria-label="Find in this transcript" placeholder="Find in this transcript" value={find} onChange={event => setFind(event.target.value)}/>}
    {!segments.length && !waiting.length && <p className="meeting-muted">{note.transcript ? '' : 'No transcript yet.'}</p>}
    {wanted && !shown.length && <p className="meeting-muted">Nothing in this transcript matches “{find.trim()}”.</p>}
    <div className="meeting-transcript" tabIndex={segments.length ? 0 : undefined} role="region" aria-label="Transcript">
      {shown.map((line, index) => {
        const before = shown[index - 1];
        const newPart = before && before.partId !== line.partId;
        const newSpeaker = !before || newPart || before.speaker !== line.speaker;
        const editing = open === line.id;
        const playable = Boolean(partOf.get(line.partId)?.path) && !line.untimed;
        return <div key={line.id} ref={line.id === focusId ? focused : undefined}>
          {newPart && <p className="transcript-marker">Recording {partOf.get(line.partId)?.sequence || ''} starts here</p>}
          {newSpeaker && line.speaker && <SpeakerName label={line.speaker} name={speakerName(line.speaker)} onRename={name => void onEdit({ type: 'rename', label: line.speaker!, name })}/>}
          <div className={`transcript-line${line.id === current ? ' is-playing' : ''}${line.id === focusId ? ' is-focus' : ''}`}>
            {!line.untimed && <button className="transcript-stamp" disabled={!playable} title={playable ? 'Play from here' : 'The audio is not available'} onClick={() => onPlay(line.start)}>{stampOf(line.start)}</button>}
            {editing ? <div className="transcript-editor">
              <textarea aria-label="Correct this line" value={text} onChange={event => setText(event.target.value)} autoFocus rows={Math.min(8, Math.ceil(text.length / 70) + 1)}/>
              {line.rawText && <small>First heard as: {line.rawText}</small>}
              <div className="transcript-editor-actions">
                <button className="button button-small" disabled={!text.trim()} onClick={() => void save(line)}>Save</button><button className="button button-quiet button-small" onClick={() => setOpen('')}>Cancel</button>
                <label>Speaker<input list={`speakers-${note.id}`} defaultValue={speakerName(line.speaker)} maxLength={60} onBlur={event => { const name = event.target.value.trim(); if (name && name !== speakerName(line.speaker)) void onEdit({ type: 'assign', segmentIds: [line.id], name }); }}/></label>
                {!line.untimed && <button className="button button-quiet button-small" onClick={() => onAddMark(Math.floor(line.start))}>Mark</button>}
                <button className="button button-quiet button-small" onClick={event => { const box = event.currentTarget.closest('.transcript-editor')?.querySelector('textarea'); const offset = box?.selectionStart || 0; if (offset > 0 && offset < line.text.length) { void onEdit({ type: 'split', segmentId: line.id, offset }); setOpen(''); } }}>Split at cursor</button>
                {index > 0 && before.partId === line.partId && !wanted && <button className="button button-quiet button-small" onClick={() => { void onEdit({ type: 'merge', segmentId: line.id }); setOpen(''); }}>Join with line above</button>}
              </div></div>
              : <><span dir="auto">{line.text}</span><button className="transcript-edit" aria-label={`Edit the line at ${stampOf(line.start)}`} onClick={() => { setOpen(line.id); setText(line.text); }}>Edit</button></>}
          </div>
        </div>;
      })}
    </div>
    <datalist id={`speakers-${note.id}`}>{[...new Set([...SOURCES, ...Object.values(note.speakers || {})])].map(name => <option key={name} value={name}/>)}</datalist>
    {segments.some(line => SOURCES.includes(line.speaker || '')) && <small className="meeting-muted">Microphone and Computer show where the sound came from, not who was speaking. One microphone can pick up several people. Select a name to change it.</small>}
    {(note.history?.length || 0) > 0 && <details className="meeting-more"><summary>Earlier versions of this transcript</summary><ul className="meeting-points">{note.history!.map(item => <li key={item.revision}><span>{new Date(item.savedAt).toLocaleString()} · {item.lines} lines</span><button className="button button-quiet button-small" disabled={busy} onClick={() => void onEdit({ type: 'restore', revision: item.revision })}>Bring back</button></li>)}</ul></details>}
  </div>;
}

function SpeakerName({ label, name, onRename }: { label: string; name: string; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (!editing) return <button className="transcript-speaker" onClick={() => setEditing(true)} title="Rename everywhere in this meeting">{name}</button>;
  const save = (value: string) => { setEditing(false); if (value.trim() && value.trim() !== name) onRename(value.trim()); };
  return <input className="transcript-speaker-input" aria-label={`New name for ${label}`} defaultValue={name} maxLength={60} autoFocus onBlur={event => save(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') save(event.currentTarget.value); if (event.key === 'Escape') setEditing(false); }}/>;
}
