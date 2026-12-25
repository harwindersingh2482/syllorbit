import { Fragment, useState } from 'react';
import Markdown from '../Markdown';
import { TRANSLATE_LANGUAGES, stampOf } from '../meeting-tools';

type Props = {
  note: MeetingNote;
  busy: boolean;
  providerName: string;
  summaryType: MeetingSummaryType;
  onSummaryType: (type: MeetingSummaryType) => void;
  onProcess: (steps: ('transcript' | 'recap' | 'tasks')[]) => void;
  onPatch: (patch: Partial<MeetingNote>) => void;
  onShowMoment: (segmentIds: string[], at?: number) => void;
  onFollowUp: () => void;
  onTranslate: (language: string) => void;
  onCopy: (text: string, label: string) => void;
};

export const SUMMARY_OPTIONS: { id: MeetingSummaryType; label: string }[] = [
  { id: 'enhanced', label: 'Smart notes (built on my notes)' },
  { id: 'concise', label: 'Quick summary' },
  { id: 'detailed', label: 'Detailed' },
  { id: 'action-items', label: 'Action items' },
  { id: 'decisions', label: 'Decisions' },
  { id: 'podcast', label: 'Podcast or lecture' },
];

const STAGE_NAMES: Record<MeetingStageName, string> = { transcript: 'Transcript', recap: 'Recap', tasks: 'Decisions and tasks', deletion: 'Audio' };
const STATE_TEXT: Record<MeetingStage['state'], string> = { idle: 'Not started', running: 'Working…', ready: 'Ready', partial: 'Partly done', failed: 'Did not finish', skipped: 'Skipped' };

/** Each step shows its own result, so one success never hides another's failure. */
export function StageList({ note, busy, onRetry }: { note: MeetingNote; busy: boolean; onRetry: (step: 'transcript' | 'recap' | 'tasks' | 'deletion') => void }) {
  const rows = (Object.keys(STAGE_NAMES) as MeetingStageName[]).map(name => ({ name, stage: note.stages?.[name] })).filter(row => row.stage && row.stage.state !== 'idle');
  if (!rows.some(row => row.stage!.state !== 'ready')) return null;
  // Nothing is running and nothing failed: one quiet line is enough.
  if (rows.every(row => ['ready', 'skipped'].includes(row.stage!.state))) {
    const skipped = rows.filter(row => row.stage!.state === 'skipped' && row.name !== 'deletion');
    return skipped.length ? <p className="meeting-muted meeting-stage-note">{skipped.map(row => STAGE_NAMES[row.name]).join(' and ')} skipped. {skipped[0].stage!.message}</p> : null;
  }
  return <ul className="meeting-stages" aria-label="Progress of this meeting">
    {rows.map(({ name, stage }) => <li key={name} className={`is-${stage!.state}`}>
      <strong>{STAGE_NAMES[name]}</strong>
      <span>{name === 'deletion' && stage!.state === 'ready' ? 'Deleted' : name === 'deletion' && stage!.state === 'skipped' ? 'Kept' : STATE_TEXT[stage!.state]}{stage!.message ? ` · ${stage!.message}` : ''}</span>
      {['partial', 'failed'].includes(stage!.state) && !busy && <button className="button button-quiet button-small" onClick={() => onRetry(name)}>Try again</button>}
    </li>)}
  </ul>;
}

function Moment({ claim, onShow }: { claim: { segmentIds?: string[]; at?: number }; onShow: Props['onShowMoment'] }) {
  if (!claim.segmentIds?.length) return null;
  const label = Number.isFinite(claim.at) ? stampOf(claim.at!) : 'Source';
  return <button className="moment-link" aria-label={`Show what was said at ${label}`} onClick={() => onShow(claim.segmentIds!, claim.at)}>{label}</button>;
}

const KIND_LABEL: Record<string, string> = { proposal: 'Suggested', question: 'Question', dependency: 'Depends on' };

export default function MeetingOverview(props: Props) {
  const { note } = props;
  const [task, setTask] = useState('');
  const [editing, setEditing] = useState('');
  const [language, setLanguage] = useState('Hindi');
  const claims = (note.claims || []).filter(item => !item.dismissed);
  const byId = new Map(claims.map(item => [item.id, item]));
  const decided = claims.filter(item => item.kind === 'decision' && item.status !== 'superseded');
  const replaced = (id: string) => claims.filter(item => item.supersededBy === id);
  const open = claims.filter(item => ['proposal', 'question', 'dependency'].includes(item.kind) && !(item.supersededBy && byId.has(item.supersededBy)));
  const finished = claims.filter(item => item.kind === 'completed');
  const ideas = claims.filter(item => ['idea', 'chapter'].includes(item.kind));
  const tasks = note.actions || [];
  const segmentAt = new Map((note.segments || []).map(line => [line.id, line.start]));
  const timeOf = (item: { segmentIds?: string[] }) => { const times = (item.segmentIds || []).map(id => segmentAt.get(id)).filter((value): value is number => value !== undefined); return times.length ? Math.min(...times) : undefined; };
  const canWrite = Boolean(props.providerName) && Boolean(note.transcript.trim() || note.thoughts.trim());

  const saveTask = (id: string, patch: Partial<MeetingAction>) => props.onPatch({ actions: tasks.map(item => (item.id === id ? { ...item, ...patch } : item)) });
  const dismiss = (id: string) => props.onPatch({ claims: (note.claims || []).map(item => (item.id === id ? { ...item, dismissed: true } : item)) });
  const row = (item: MeetingClaim, extra?: string) => <li key={item.id}>
    <span>{extra && <em>{extra}: </em>}{item.text}{item.condition && <small> Only {item.condition}</small>}</span>
    <Moment claim={{ segmentIds: item.segmentIds, at: item.at ?? timeOf(item) }} onShow={props.onShowMoment}/>
    <button className="button button-quiet button-small" aria-label={`Remove: ${item.text}`} onClick={() => dismiss(item.id)}>×</button>
  </li>;

  return <div className="meeting-overview">
    {(note.stale?.summary || note.stale?.claims) && <p className="meeting-stale" role="status">The transcript changed after this was written. <button className="button button-quiet button-small" disabled={props.busy || !canWrite} onClick={() => props.onProcess([...(note.stale!.summary ? ['recap' as const] : []), ...(note.stale!.claims ? ['tasks' as const] : [])])}>Update it</button></p>}

    {decided.length > 0 && <section aria-label="Decided"><h3>Decided</h3><ul className="meeting-points">{decided.map(item => <Fragment key={item.id}>{row(item)}{replaced(item.id).map(old => <li key={old.id} className="is-replaced"><span>Earlier: {old.text}</span><Moment claim={old} onShow={props.onShowMoment}/></li>)}</Fragment>)}</ul></section>}
    {open.length > 0 && <section aria-label="Open"><h3>Open</h3><ul className="meeting-points">{open.map(item => row(item, KIND_LABEL[item.kind]))}</ul></section>}
    {finished.length > 0 && <section aria-label="Already done"><h3>Already done</h3><ul className="meeting-points">{finished.map(item => row(item))}</ul></section>}
    {ideas.length > 0 && <section aria-label="Main ideas"><h3>Main ideas</h3><ul className="meeting-points">{ideas.map(item => row(item))}</ul></section>}

    <section aria-label="Next steps"><h3>Next steps</h3>
      {!tasks.length && <p className="meeting-muted">{note.stages?.tasks?.state === 'ready' ? 'No tasks were agreed in this meeting.' : 'Nothing here yet.'}</p>}
      <ul className="meeting-tasks">{tasks.map(item => <li key={item.id} className={item.done ? 'is-done' : ''}>
        {editing === item.id
          ? <form className="meeting-task-edit" onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); const text = String(data.get('text') || '').trim(); if (text) saveTask(item.id, { text, owner: String(data.get('owner') || '').trim(), due: String(data.get('due') || '').trim(), edited: true }); setEditing(''); }}>
            <input name="text" aria-label="Task" defaultValue={item.text} maxLength={500} autoFocus/><input name="owner" aria-label="Who" placeholder="Who" defaultValue={item.owner} maxLength={100}/><input name="due" aria-label="When" placeholder="When" defaultValue={item.due} maxLength={100}/><button className="button button-small">Save</button></form>
          : <><label><input type="checkbox" checked={item.done} onChange={event => saveTask(item.id, { done: event.target.checked })}/><span>{item.text}{item.condition ? ` (only ${item.condition})` : ''}</span></label>
            <small>{item.owner || 'Unassigned'} · {item.due || 'No date given'}</small>
            <span className="meeting-row-actions"><Moment claim={{ segmentIds: item.segmentIds, at: timeOf(item) }} onShow={props.onShowMoment}/><button className="button button-quiet button-small" onClick={() => setEditing(item.id)} aria-label={`Edit task: ${item.text}`}>Edit</button><button className="button button-quiet button-small" aria-label={`Remove task: ${item.text}`} onClick={() => props.onPatch({ actions: tasks.filter(other => other.id !== item.id) })}>×</button></span></>}
      </li>)}</ul>
      <form className="meeting-task-add" onSubmit={event => { event.preventDefault(); if (!task.trim()) return; props.onPatch({ actions: [...tasks, { id: crypto.randomUUID(), text: task.trim(), owner: '', due: '', done: false, manual: true }] }); setTask(''); }}>
        <input aria-label="New task" value={task} onChange={event => setTask(event.target.value)} placeholder="Add a task of your own" maxLength={500}/><button className="button button-quiet button-small" disabled={!task.trim()}>Add</button>
      </form>
    </section>

    <section aria-label="Recap"><div className="meeting-section-head"><h3>Recap</h3>
      <div><select aria-label="Summary style" value={props.summaryType} onChange={event => props.onSummaryType(event.target.value as MeetingSummaryType)}>{SUMMARY_OPTIONS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
        <button className="button button-small" disabled={props.busy || !canWrite} onClick={() => props.onProcess(['recap', 'tasks'])}>{note.summary ? 'Write again' : 'Write recap'}</button></div></div>
      {note.summary ? <Markdown source={note.summary} className="meeting-summary"/> : <p className="meeting-muted">{!props.providerName ? 'Choose an AI in Settings to get a recap. Your transcript and notes work without it.' : canWrite ? 'No recap yet.' : 'Record or import a meeting first.'}</p>}
      {props.providerName && canWrite && <small className="meeting-muted">Writing a recap sends this transcript and your notes to {props.providerName}.</small>}
    </section>

    {(note.summary || note.transcript) && <details className="meeting-more"><summary>Follow-up message and translation</summary>
      <div className="meeting-section-head"><strong>Follow-up message{note.stale?.followUp ? ' (written before the last change)' : ''}</strong><button className="button button-small" disabled={props.busy || !canWrite} onClick={props.onFollowUp}>{note.followUp ? 'Draft again' : 'Draft a follow-up'}</button></div>
      {note.followUp && <><textarea key={note.followUp} className="meeting-followup" aria-label="Follow-up draft" defaultValue={note.followUp} onBlur={event => { if (event.target.value !== note.followUp) props.onPatch({ followUp: event.target.value }); }}/><button className="button button-quiet button-small" onClick={() => props.onCopy(note.followUp || '', 'Follow-up copied. Nothing was sent.')}>Copy</button></>}
      <div className="meeting-translate"><label>Translate the recap<select value={language} onChange={event => setLanguage(event.target.value)}>{TRANSLATE_LANGUAGES.map(item => <option key={item}>{item}</option>)}</select></label><button className="button button-small" disabled={props.busy || !note.summary || !props.providerName} onClick={() => props.onTranslate(language)}>Translate</button></div>
      {note.translation?.text && <div className="meeting-translation"><strong>{note.translation.language}{note.stale?.translation ? ' (of an earlier recap)' : ''}</strong><Markdown source={note.translation.text}/></div>}
    </details>}
  </div>;
}
