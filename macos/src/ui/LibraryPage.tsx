import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { stampOf } from './meeting-tools';
import { Icon } from './icons';
import { errorText } from './syllorbit-api';

export type LibraryFilter = 'all' | 'dictations' | 'audio' | 'drafts' | 'meetings';
type Kind = Exclude<LibraryFilter, 'all'>;
type Row = { id: string; kind: Kind; at: number; title: string; detail: string; warning?: boolean; open: () => void; action: string };
type Entry = { id: string; createdAt: string; text: string; appName?: string; purpose?: string };
type Recording = { name: string; path: string; savedAt?: string };

const FILTERS: { id: LibraryFilter; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'dictations', label: 'Dictations' }, { id: 'meetings', label: 'Meetings' }, { id: 'audio', label: 'Audio' }, { id: 'drafts', label: 'Drafts' }];
const ICONS: Record<Kind, string> = { dictations: 'history', audio: 'recordings', drafts: 'scratchpad', meetings: 'meetings' };
const NAMES: Record<Kind, string> = { dictations: 'Dictation', audio: 'Audio', drafts: 'Draft', meetings: 'Meeting' };
const PAGE = 50;

type Props = {
  filter: LibraryFilter; onFilter: (filter: LibraryFilter) => void;
  history: Entry[]; recordings: Recording[]; draft: DictationDraft;
  onCopy: (text: string) => void; onOpenMeeting: (id: string) => void; onOpenMeetings: () => void; onOpenScratchpad: () => void; onShowDraft: () => void; onMessage: (text: string) => void;
  dictations: ReactNode; audio: ReactNode;
};

/** Everything Syllorbit has kept, newest first, whatever made it. */
export default function LibraryPage(props: Props) {
  const { filter } = props;
  const [meetings, setMeetings] = useState<MeetingRow[]>([]), [more, setMore] = useState(0), [notes, setNotes] = useState<{ id: string; text: string; updatedAt?: string; createdAt?: string }[]>([]);
  const [pending, setPending] = useState<MeetingPending[]>([]), [shown, setShown] = useState(PAGE);
  async function loadMeetings(offset = 0) {
    try { const page = await window.flow.listMeetings({ offset, limit: 100 }); setMeetings(old => offset ? [...old, ...page.notes] : page.notes); setMore(Math.max(0, page.total - offset - page.notes.length)); }
    catch (error) { props.onMessage(errorText(error, 'Meetings could not be listed')); }
  }
  useEffect(() => {
    void loadMeetings();
    void window.flow.pendingMeetings?.().then(setPending).catch(() => undefined);
    void window.flow.scratchpadList?.().then(list => setNotes(list as typeof notes)).catch(() => undefined);
  }, []);
  useEffect(() => setShown(PAGE), [filter]);

  const rows = useMemo(() => {
    const time = (value?: string) => { const at = Date.parse(value || ''); return Number.isFinite(at) ? at : 0; };
    const list: Row[] = [
      ...(props.draft ? [{ id: 'draft', kind: 'drafts' as const, at: time(props.draft.createdAt) || Date.now(), title: props.draft.text, detail: 'Not pasted yet. Kept until you close Syllorbit.', warning: true, open: props.onShowDraft, action: 'Show' }] : []),
      ...pending.map(item => ({ id: item.id, kind: 'meetings' as const, at: time(item.createdAt), title: item.title, detail: item.damaged ? 'Interrupted recording, could not be read' : `Interrupted recording, ${stampOf(item.seconds)} is safe`, warning: true, open: props.onOpenMeetings, action: 'Recover' })),
      ...props.history.map(entry => ({ id: entry.id, kind: 'dictations' as const, at: time(entry.createdAt), title: entry.text, detail: entry.appName ? `in ${entry.appName}` : '', open: () => props.onCopy(entry.text), action: 'Copy' })),
      ...meetings.map(row => ({ id: row.id, kind: 'meetings' as const, at: time(row.createdAt), title: row.title, detail: [row.durationSeconds ? stampOf(row.durationSeconds) : '', row.status === 'error' ? 'needs attention' : '', row.openTasks ? `${row.openTasks} open task${row.openTasks === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · '), warning: row.status === 'error', open: () => props.onOpenMeeting(row.id), action: 'Open' })),
      ...props.recordings.map(item => ({ id: item.path, kind: 'audio' as const, at: time(item.savedAt), title: item.name, detail: '', open: () => props.onFilter('audio'), action: 'Show' })),
      ...notes.map(note => ({ id: note.id, kind: 'drafts' as const, at: time(note.updatedAt || note.createdAt), title: note.text || 'Empty note', detail: 'Scratchpad', open: props.onOpenScratchpad, action: 'Open' })),
    ];
    return list.filter(row => filter === 'all' || row.kind === filter).sort((a, b) => b.at - a.at);
  }, [props.draft, props.history, props.recordings, pending, meetings, notes, filter]);

  return <div className="library-page">
    <div className="library-filters" role="group" aria-label="Show">{FILTERS.map(item => <button key={item.id} className={filter === item.id ? 'is-active' : ''} aria-pressed={filter === item.id} onClick={() => props.onFilter(item.id)}>{item.label}</button>)}</div>
    {filter === 'dictations' ? props.dictations : filter === 'audio' ? props.audio : <section className="panel library-list" aria-label={FILTERS.find(item => item.id === filter)!.label}>
      {!rows.length && <p className="empty-state">Nothing here yet.</p>}
      <ul>{rows.slice(0, shown).map(row => <li key={`${row.kind}-${row.id}`} className={row.warning ? 'is-warning' : undefined}>
        <Icon name={ICONS[row.kind]} size={18}/>
        <span><strong dir="auto">{row.title.slice(0, 240)}</strong><small>{[NAMES[row.kind], row.at ? new Date(row.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '', row.detail].filter(Boolean).join(' · ')}</small></span>
        <button className="button button-quiet button-small" aria-label={`${row.action}: ${row.title.slice(0, 60)}`} onClick={row.open}>{row.action}</button></li>)}</ul>
      {(rows.length > shown || (more > 0 && filter !== 'drafts')) && <button className="button button-quiet button-small" onClick={() => { setShown(value => value + PAGE); if (more > 0 && shown + PAGE > meetings.length) void loadMeetings(meetings.length); }}>Show more</button>}
    </section>}
  </div>;
}
