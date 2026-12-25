import { useEffect, useMemo, useRef, useState } from 'react';
import { formatMeetingTranscript, pickLiveModel, stampOf, TEMPLATE_OPTIONS } from './meeting-tools';
import { createMeetingCapture, type CaptureView, type MeetingCapture } from './meetings/capture';
import MeetingAsk, { type AskTurn } from './meetings/MeetingAsk';
import MeetingOverview, { StageList } from './meetings/MeetingOverview';
import MeetingPreflight, { LevelBar } from './meetings/MeetingPreflight';
import MeetingShare from './meetings/MeetingShare';
import MeetingTranscript from './meetings/MeetingTranscript';
import { usePlayer } from './meetings/usePlayer';
import { WHISPER_LANGUAGES } from './languages';
import { errorText } from './syllorbit-api';

export { PC_AUDIO_CONSTRAINTS } from './meetings/capture';

type Props = {
  hidden: boolean;
  providerId: string;
  providerName: string;
  model: string;
  language: string;
  vocabulary: string[];
  microphoneId: string;
  downloadedModels: string[];
  /** False until the list of speech models has been read for the first time. */
  modelsKnown?: boolean;
  onRecordingChange: (recording: boolean) => void;
  onMessage: (message: string) => void;
  devices?: { deviceId: string; label: string }[];
  onMicrophone?: (id: string) => void;
  /** 'cloud' sends meeting audio to the configured speech provider instead of local Whisper. */
  transcriptionEngine?: 'local' | 'cloud';
  speechProviderName?: string;
  /** Increments when the floating bar's Notes button asks for a new note to start recording. */
  quickStartToken?: number;
  /** Increments when Home asks for the check before a new recording. */
  recordToken?: number;
  /** A meeting that another screen asked to open. */
  openNote?: { id: string; at?: number; token: number } | null;
  /** Show a rough transcript while recording (local Whisper only). */
  liveTranscript?: boolean;
  /** 'ask' marks an earlier profile whose computer-sound choice was never confirmed. */
  computerSound?: 'on' | 'off' | 'ask';
  onComputerSound?: (value: 'on' | 'off') => void;
  audioRule?: 'keep' | 'after-transcript' | 'after-notes';
  audioDays?: number;
};

type Tab = 'overview' | 'transcript' | 'notes';
type Pane = 'note' | 'check' | 'ask-all' | 'ask' | 'share';
type Moment = { segmentIds: string[]; at?: number } | null;
const TABS: { id: Tab; label: string }[] = [{ id: 'overview', label: 'Overview' }, { id: 'transcript', label: 'Transcript' }, { id: 'notes', label: 'My notes' }];
const PAGE = 50;
const ACTIVE = ['starting', 'recording', 'stopping', 'unsaved'];
const IDLE_VIEW: CaptureView = { phase: 'idle', noteId: '', elapsed: 0, offset: 0, paused: false, mic: 0, pc: 0, computer: false, micSilent: false, pcSilent: false, savedSeconds: 0, saveProblem: '', lowSpace: false, live: [], liveBehind: false };

const languageName = (code: string) => WHISPER_LANGUAGES.find(item => item.code === code)?.name || '';
const rowFrom = (note: MeetingNote): MeetingRow => ({
  id: note.id, title: note.title, createdAt: note.createdAt, updatedAt: note.updatedAt, status: note.status, durationSeconds: note.durationSeconds, language: note.language, template: note.template || 'general',
  openTasks: (note.actions || []).filter(item => !item.done).length, taskCount: note.actions?.length || 0, hasTranscript: Boolean(note.transcript), hasAudio: Boolean(note.parts?.some(part => part.path)), audioDeleted: note.audioDeleted === true, preview: (note.summary || note.thoughts || note.transcript).slice(0, 160),
});
const statusLine = (row: MeetingRow) => [new Date(row.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }), row.durationSeconds ? stampOf(row.durationSeconds) : '', row.status === 'recording' ? 'Recording' : row.status === 'processing' ? 'Working…' : row.status === 'error' ? 'Needs attention' : row.openTasks ? `${row.openTasks} open task${row.openTasks === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');

export default function MeetingNotesPage(props: Props) {
  const [rows, setRows] = useState<MeetingRow[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<MeetingHit[] | null>(null);
  const [note, setNote] = useState<MeetingNote | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [pane, setPane] = useState<Pane>('note');
  const [problem, setProblem] = useState('');
  const [checkProblem, setCheckProblem] = useState('');
  const [progress, setProgress] = useState<Record<string, string>>({});
  const [working, setWorking] = useState<Record<string, boolean>>({});
  const [thoughts, setThoughts] = useState('');
  const [capture, setCapture] = useState<CaptureView>(IDLE_VIEW);
  const [computer, setComputer] = useState(false);
  const [language, setLanguage] = useState(props.language || 'auto');
  const [summaryType, setSummaryType] = useState<MeetingSummaryType>('concise');
  const [pending, setPending] = useState<MeetingPending[]>([]);
  const [moment, setMoment] = useState<Moment>(null);
  const [focusId, setFocusId] = useState('');
  const [asking, setAsking] = useState(false);
  const [allTurns, setAllTurns] = useState<AskTurn[]>([]);
  const [noteTurn, setNoteTurn] = useState<AskTurn | null>(null);
  const [checkFor, setCheckFor] = useState('');
  const engine = useRef<MeetingCapture | null>(null);
  const noteRef = useRef<MeetingNote | null>(null);
  const propsRef = useRef(props);
  const draft = useRef<{ id: string; text: string } | null>(null);
  const draftTimer = useRef(0);
  const handlers = useRef({ stop: () => undefined as void, mark: () => undefined as void });
  propsRef.current = props;
  noteRef.current = note;

  const usesCloud = props.transcriptionEngine === 'cloud';
  const canTranscribe = usesCloud || props.modelsKnown === false || props.downloadedModels.includes(props.model);
  const liveModel = pickLiveModel(props.downloadedModels, props.model);
  const recording = ACTIVE.includes(capture.phase);
  const busy = Boolean(note && working[note.id]);
  const recordingHere = recording && note?.id === capture.noteId;
  const player = usePlayer(note?.id || '', setProblem);

  // ---- Keeping the screen and the stored notes together --------------------------
  function show(next: MeetingNote) {
    setRows(current => (current.some(row => row.id === next.id) ? current.map(row => (row.id === next.id ? rowFrom(next) : row)) : [rowFrom(next), ...current]));
    if (noteRef.current?.id === next.id) { noteRef.current = next; setNote(next); }
    return next;
  }

  async function list(more = false) {
    try {
      const result = await window.flow.listMeetings({ offset: more ? rows.length : 0, limit: PAGE });
      setRows(current => (more ? [...current, ...result.notes.filter(row => !current.some(old => old.id === row.id))] : result.notes));
      setTotal(result.total);
    } catch (error) { setProblem(errorText(error, 'Could not load your meetings')); }
  }

  // Typed notes are saved after a short pause, and at once whenever the
  // note, the page or the window is about to change.
  async function saveDraft(): Promise<boolean> {
    window.clearTimeout(draftTimer.current);
    const waiting = draft.current;
    if (!waiting) return true;
    try {
      const saved = await window.flow.updateMeetingNote(waiting.id, { thoughts: waiting.text });
      if (draft.current === waiting) draft.current = null;
      show(saved);
      return true;
    } catch (error) {
      setProblem(`Your notes are not saved yet: ${errorText(error, 'the file could not be written')} Trying again.`);
      draftTimer.current = window.setTimeout(() => void saveDraft(), 3000);
      return false;
    }
  }
  function typeNotes(text: string) {
    if (!note) return;
    setThoughts(text);
    draft.current = { id: note.id, text };
    window.clearTimeout(draftTimer.current);
    draftTimer.current = window.setTimeout(() => void saveDraft(), 450);
  }

  async function select(id: string, options: { tab?: Tab; focus?: string; at?: number } = {}) {
    void saveDraft();
    setProblem(''); setMoment(null); setNoteTurn(null); setFocusId(options.focus || '');
    leaveCheck();
    try {
      const next = await window.flow.getMeetingNote(id);
      if (!next) { setProblem('This meeting was deleted.'); await list(); return; }
      open(next, options.tab);
      if (options.at !== undefined && options.focus) setMoment({ segmentIds: [options.focus], at: options.at });
    } catch (error) { setProblem(errorText(error, 'Could not open this meeting')); }
  }
  function open(next: MeetingNote, where?: Tab) {
    noteRef.current = next; setNote(next); setPane('note');
    setThoughts(draft.current?.id === next.id ? draft.current.text : next.thoughts);
    setSummaryType(next.summaryType || 'concise');
    setTab(where || (next.summary || next.claims?.length || next.actions?.length ? 'overview' : next.transcript ? 'transcript' : 'notes'));
  }

  // ---- Recording -------------------------------------------------------------------
  if (!engine.current) engine.current = createMeetingCapture({
    onChange: setCapture,
    onNotice: (message, kind) => { propsRef.current.onMessage(message); if (kind === 'problem') setProblem(message); },
    onNote: next => { show(next); },
    onLimit: () => handlers.current.stop(),
  });
  const active = engine.current;
  const options = (withComputer: boolean, microphoneId = props.microphoneId) => ({ microphoneId, computer: withComputer });

  async function liveClip(clip: Blob, startedAt: number): Promise<string[]> {
    const saved = await window.flow.saveRecording(await clip.arrayBuffer(), clip.type, 'live');
    try {
      const result = await window.flow.transcribe(crypto.randomUUID(), saved.path, liveModel, language, props.vocabulary, { purpose: 'meeting' });
      return formatMeetingTranscript(result, startedAt).split('\n').filter(line => line.trim());
    } finally { void window.flow.deleteRecording(saved.path).catch(() => undefined); }
  }

  async function runCheck(withComputer: boolean, microphoneId = props.microphoneId) {
    setCheckProblem('');
    try { await active.check(options(withComputer, microphoneId)); }
    catch (error) { setCheckProblem(permissionText(error)); }
  }
  async function openCheck(id = '') {
    if (recording) return;
    void saveDraft(); setProblem(''); setMoment(null); setCheckFor(id); setPane('check'); player.stop();
    const on = (props.computerSound || 'off') !== 'off';
    setComputer(on);
    await runCheck(on);
  }
  function leaveCheck() { active.stopCheck(); setCheckProblem(''); }

  async function begin(withComputer: boolean, id = '') {
    setProblem(''); setCheckProblem('');
    await saveDraft();
    try {
      const started = await active.start({ noteId: id, options: options(withComputer), live: props.liveTranscript !== false && !usesCloud && liveModel ? liveClip : null });
      if (!started) return;
      open(started, 'notes');
      props.onMessage(active.view().computer ? 'Recording your microphone and the sound of this computer.' : 'Recording your microphone.');
    } catch (error) {
      const message = permissionText(error);
      setCheckProblem(message); setProblem(message);
      props.onMessage('Recording did not start.');
    }
  }
  function startFromCheck() {
    if (props.computerSound !== (computer ? 'on' : 'off')) props.onComputerSound?.(computer ? 'on' : 'off');
    void begin(computer, checkFor);
  }

  async function stop(finish: () => Promise<{ note: MeetingNote } | null> = active.stop) {
    if (!['recording', 'unsaved'].includes(active.view().phase)) return;
    await saveDraft();
    try { const done = await finish(); if (done) await process(done.note.id, {}); }
    catch (error) { setProblem(errorText(error, 'The recording could not be finished')); }
  }
  async function mark() {
    const { phase, noteId } = active.view();
    if (phase !== 'recording') return;
    const at = active.position();
    try { show(await window.flow.markMeeting(noteId, at)); props.onMessage(`Marked ${stampOf(at)}.`); }
    catch (error) { setProblem(errorText(error, 'Could not mark this moment')); }
  }
  handlers.current = { stop: () => void stop(), mark: () => void mark() };

  // ---- Transcript, recap, tasks ------------------------------------------------------
  async function process(id: string, request: Partial<MeetingProcessRequest>) {
    const wantsTranscript = !request.steps || request.steps.includes('transcript');
    if (wantsTranscript && !canTranscribe) { setProblem(`Your audio is saved. Download the ${props.model} speech model in Settings, then choose Transcribe.`); return; }
    setProblem(''); setWorking(current => ({ ...current, [id]: true }));
    try {
      const result = await window.flow.processMeeting({ id, providerId: props.providerId, language, ...request });
      show(result.note);
      if (noteRef.current?.id === id && !request.partIds) setTab(result.note.summary || result.note.actions?.length ? 'overview' : 'transcript');
      props.onMessage(result.message);
      if (!result.ok) setProblem(result.message);
    } catch (error) { setProblem(errorText(error, 'This step did not finish. Your recording and notes are saved.')); }
    finally { setWorking(current => ({ ...current, [id]: false })); }
  }

  /** Runs one change to the open note and shows a failure instead of hiding it. */
  async function change(action: () => Promise<MeetingNote>, fallback: string): Promise<boolean> {
    try { show(await action()); setProblem(''); return true; } catch (error) { setProblem(errorText(error, fallback)); return false; }
  }
  const patch = (value: Partial<MeetingNote>) => { if (note) void change(() => window.flow.updateMeetingNote(note.id, value), 'Could not save the change'); };
  async function slow(action: () => Promise<MeetingNote>, fallback: string) { if (!note) return; const id = note.id; setWorking(current => ({ ...current, [id]: true })); await change(action, fallback); setWorking(current => ({ ...current, [id]: false })); }

  async function importFile() {
    setProblem('');
    try {
      const picked = await window.flow.importMeetingFile();
      if (!picked.imported || !picked.note) return;
      show(picked.note); open(picked.note, 'transcript');
      await process(picked.note.id, {});
    } catch (error) { setProblem(errorText(error, 'Could not import that file')); }
  }
  async function writeNotes() {
    await saveDraft(); leaveCheck();
    try { const next = await window.flow.createMeetingNote(`Notes · ${new Date().toLocaleDateString()}`); show(next); open(next, 'notes'); } catch (error) { setProblem(errorText(error, 'Could not create a note')); }
  }
  async function remove(target: MeetingNote) {
    if (!window.confirm(`Delete “${target.title}”, its transcript and its audio? This cannot be undone.`)) return;
    draft.current = null; player.stop();
    try { await window.flow.deleteMeetingNote(target.id); setRows(current => current.filter(row => row.id !== target.id)); setNote(null); setTotal(count => Math.max(0, count - 1)); props.onMessage('Meeting deleted.'); }
    catch (error) { setProblem(errorText(error, 'Could not delete this meeting')); }
  }
  async function removeAudio(target: MeetingNote) {
    if (!window.confirm('Delete the audio of this meeting? The transcript and notes stay, but you can no longer play or transcribe it again.')) return;
    player.stop();
    await change(() => window.flow.deleteMeetingAudio(target.id), 'Could not delete the audio');
  }
  async function ask(question: string, scope: { from?: string; to?: string }) {
    setAsking(true); setProblem('');
    try {
      if (pane === 'ask-all') { const answer = await window.flow.askAllMeetings(props.providerId, question, scope); setAllTurns(turns => [...turns, { question, answer }].slice(-20)); }
      else if (note) { const id = note.id; const answer = await window.flow.askMeetingNote(id, props.providerId, question); if (answer.noEvidence) setNoteTurn({ question, answer }); else { setNoteTurn(null); const next = await window.flow.getMeetingNote(id); if (next) show(next); } }
    } catch (error) { setProblem(errorText(error, 'The question could not be answered')); }
    finally { setAsking(false); }
  }

  async function settle(item: MeetingPending, action: 'recover' | 'export' | 'discard') {
    try {
      if (action === 'discard') { if (!window.confirm(`Discard the unfinished recording of “${item.title}” (${stampOf(item.seconds)})? This cannot be undone.`)) return; await window.flow.discardPendingMeeting(item.id); }
      if (action === 'export') { const result = await window.flow.exportPendingMeeting(item.id); if (result.exported) props.onMessage('The recovered audio was saved. You can still recover or discard it here.'); return; }
      if (action === 'recover') { const { note: next } = await window.flow.recoverMeeting(item.id); show(next); open(next, 'transcript'); setPending(current => current.filter(other => other.id !== item.id)); props.onMessage('Recording recovered.'); await process(next.id, {}); return; }
      setPending(current => current.filter(other => other.id !== item.id));
    } catch (error) { setProblem(errorText(error, 'That recording could not be handled')); }
  }

  // ---- Effects -------------------------------------------------------------------------
  useEffect(() => {
    void list();
    window.flow.pendingMeetings?.(true).then(setPending).catch(() => undefined);
    const offs = [
      window.flow.onMeetingEvent?.(event => {
        if (event.type === 'note') show(event.note);
        else if (event.type === 'removed') setRows(current => current.filter(row => row.id !== event.id));
        else setProgress(current => ({ ...current, [event.id]: event.message }));
      }),
      window.flow.onMeetingMark?.(() => handlers.current.mark()),
      window.flow.onMeetingCommand?.(() => handlers.current.stop()),
    ];
    const leave = () => { void saveDraft(); };
    window.addEventListener('pagehide', leave); window.addEventListener('blur', leave);
    return () => { offs.forEach(off => off?.()); window.removeEventListener('pagehide', leave); window.removeEventListener('blur', leave); void saveDraft(); active.dispose(); };
  }, []);
  useEffect(() => { setLanguage(props.language || 'auto'); }, [props.language]);
  useEffect(() => { props.onRecordingChange(recording); }, [recording]);
  useEffect(() => { if (props.hidden) { void saveDraft(); if (active.view().phase === 'checking') { leaveCheck(); setPane('note'); } } }, [props.hidden]);
  // The floating bar's Notes button and meeting detection start at once.
  useEffect(() => { if (props.quickStartToken && !recording) void begin((props.computerSound || 'off') !== 'off'); }, [props.quickStartToken]);
  useEffect(() => { if (props.recordToken) void openCheck(); }, [props.recordToken]);
  useEffect(() => { if (props.openNote) void select(props.openNote.id); }, [props.openNote?.token]);
  useEffect(() => {
    if (!query.trim()) { setFound(null); return; }
    let alive = true;
    const timer = window.setTimeout(() => { window.flow.searchMeetings({ query }).then(result => { if (alive) setFound(result.hits); }).catch(error => { if (alive) setProblem(errorText(error, 'Search did not work')); }); }, 200);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [query]);

  // ---- Words for where things go -----------------------------------------------------------
  const speechPlace = usesCloud ? `Audio is sent to ${props.speechProviderName || 'your speech provider'} to be written down.` : 'Written down on this computer.';
  const notesPlace = props.providerName ? `The transcript and your notes are sent to ${props.providerName}.` : 'None. Choose an AI in Settings if you want one.';
  const rule = `${props.audioRule === 'after-transcript' ? 'Deleted once the transcript is complete.' : props.audioRule === 'after-notes' ? 'Deleted once the transcript, recap and tasks are complete.' : 'Kept on this computer until you delete it.'}${props.audioDays ? ` Deleted after ${props.audioDays} days in any case.` : ''}`;
  const lines = useMemo(() => (moment ? (note?.segments || []).filter(line => moment.segmentIds.includes(line.id)) : []), [moment, note]);
  const showMoment = (segmentIds: string[], at?: number) => { setMoment({ segmentIds, at }); };
  const chat: AskTurn[] = [...(note?.chat || []).map(turn => ({ question: turn.question, answer: { text: turn.answer, sources: (turn.segmentIds || []).flatMap(id => { const line = note!.segments?.find(item => item.id === id); return line ? [{ noteId: note!.id, title: note!.title, createdAt: note!.createdAt, start: line.start, quote: line.text, segmentId: line.id }] : []; }) } })), ...(noteTurn ? [noteTurn] : [])];

  // ---- Screen ------------------------------------------------------------------------------
  return <section className="meeting-notes-page" aria-label="Meeting notes" hidden={props.hidden}>
    {pending.map(item => <div key={item.id} className="meeting-recovery" role="status">
      <div><strong>{item.damaged ? 'A recording could not be read' : 'A recording was interrupted'}</strong><span>{item.title} · {new Date(item.createdAt).toLocaleString()}{item.damaged ? '' : ` · ${stampOf(item.seconds)} is safe`}{item.missingSeconds ? `, about ${stampOf(item.missingSeconds)} is missing` : ''}</span></div>
      {!item.damaged && <><button className="button button-small" disabled={recording} onClick={() => void settle(item, 'recover')}>Recover</button><button className="button button-quiet button-small" onClick={() => void settle(item, 'export')}>Save audio elsewhere</button></>}
      <button className="button button-quiet button-small" onClick={() => void settle(item, 'discard')}>Discard</button>
    </div>)}
    {recording && <CaptureBar view={capture} title={rows.find(row => row.id === capture.noteId)?.title || 'New meeting'} here={recordingHere && pane === 'note'} onShow={() => void select(capture.noteId, { tab: 'notes' })} onPause={active.togglePause} onMark={() => void mark()} onStop={() => void stop()} onCancelStart={active.cancelStart} onRetrySave={() => void stop(active.finishSaving)} onKeepSaved={() => void stop(active.keepSaved)} onSwitchMic={props.devices?.length ? id => void active.switchMicrophone(id).then(ok => { if (ok) { props.onMicrophone?.(id); props.onMessage('Microphone changed.'); } else setProblem('That microphone could not be opened.'); }) : undefined} devices={props.devices || []}/>}
    <div className="meeting-notes-layout">
      <aside className="panel meeting-notes-list" aria-label="Your meetings">
        <div className="meeting-new"><button className="button button-primary" disabled={recording} onClick={() => void openCheck()}>Record meeting</button><button className="button button-quiet" disabled={recording} onClick={() => void importFile()}>Import file</button><button className="meeting-write" onClick={() => void writeNotes()}>Write notes</button></div>
        <div className="meeting-find"><input type="search" className="search-input" aria-label="Search all meetings" placeholder="Search all meetings" value={query} onChange={event => setQuery(event.target.value)}/><button className="button button-quiet button-small" onClick={() => { void saveDraft(); leaveCheck(); setPane('ask-all'); }}>Ask</button></div>
        <div className="meeting-note-items">
          {found ? <>{found.map((hit, index) => <button key={`${hit.noteId}-${hit.segmentId || hit.kind}-${index}`} className="meeting-note-item meeting-hit" onClick={() => void select(hit.noteId, { tab: hit.kind === 'transcript' ? 'transcript' : hit.kind === 'thoughts' ? 'notes' : 'overview', focus: hit.segmentId, at: hit.start })}><strong>{hit.title}</strong><q dir="auto">{hit.quote}</q><small>{new Date(hit.createdAt).toLocaleDateString()}{Number.isFinite(hit.start) && !hit.untimed ? ` · ${stampOf(hit.start!)}` : ''}{hit.kind === 'thoughts' ? ' · My notes' : ''}</small></button>)}{!found.length && <p className="meeting-muted">No meeting contains “{query.trim()}”.</p>}</>
            : <>{rows.map(row => <button key={row.id} className={`meeting-note-item${note?.id === row.id ? ' is-selected' : ''}`} aria-current={note?.id === row.id ? 'true' : undefined} onClick={() => void select(row.id)}><strong>{row.title}</strong><small>{statusLine(row)}</small></button>)}
              {rows.length < total && <button className="button button-quiet button-small" onClick={() => void list(true)}>Show more ({total - rows.length} left)</button>}
              {!rows.length && <p className="meeting-muted">Your meetings will be listed here.</p>}</>}
        </div>
      </aside>

      <div className="panel meeting-note-detail">
        {problem && pane !== 'check' && <p className="meeting-note-error" role="alert">{problem}</p>}
        {pane === 'check' ? <MeetingPreflight view={capture} devices={props.devices || []} microphoneId={props.microphoneId} onMicrophone={id => { props.onMicrophone?.(id); void runCheck(computer, id); }} computer={computer} confirmComputer={props.computerSound === 'ask'} onComputer={on => { setComputer(on); void runCheck(on); }} language={language} onLanguage={setLanguage} speechPlace={speechPlace} notesPlace={notesPlace} audioRule={rule} problem={checkProblem} continuing={Boolean(checkFor)} onStart={startFromCheck} onCancel={() => { leaveCheck(); setPane('note'); }}/>
          : pane === 'ask-all' ? <><div className="meeting-section-head"><h2>Ask all meetings</h2><button className="button button-quiet button-small" onClick={() => setPane('note')}>Close</button></div><MeetingAsk scope="all" turns={allTurns} providerName={props.providerName} busy={asking} onAsk={(question, scope) => void ask(question, scope)} onOpen={source => void select(source.noteId, { tab: source.segmentId ? 'transcript' : 'overview', focus: source.segmentId, at: source.start })}/></>
          : !note ? <div className="meeting-notes-empty"><h2>Record it once. Find it again.</h2><p>Record a meeting or a call, import a recording, or write notes. Every decision and task links back to the moment it was said.</p><button className="button button-primary" disabled={recording} onClick={() => void openCheck()}>Record meeting</button></div>
          : <>
            <div className="meeting-note-titlebar">
              <div><input key={note.id + note.title} aria-label="Meeting title" defaultValue={note.title} maxLength={200} onBlur={event => { const title = event.target.value.trim(); if (title && title !== note.title) patch({ title }); }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}/><small>{statusLine(rowFrom(note))}{note.transcript && languageName(note.language) ? ` · Transcript language: ${languageName(note.language)}` : ''}</small></div>
              <div className="meeting-note-title-actions">
                {!recording && <button className="button button-quiet button-small" disabled={busy} onClick={() => void openCheck(note.id)}>{note.parts?.length ? 'Record more' : 'Record'}</button>}
                <button className="button button-quiet button-small" aria-pressed={pane === 'ask'} onClick={() => setPane(pane === 'ask' ? 'note' : 'ask')}>Ask</button>
                <button className="button button-quiet button-small" aria-pressed={pane === 'share'} onClick={() => { void saveDraft(); setPane(pane === 'share' ? 'note' : 'share'); }}>Share</button>
                <details className="meeting-menu"><summary aria-label="More actions">More</summary><div>
                  <label>Type<select aria-label="Meeting type" value={note.template || 'general'} onChange={event => patch({ template: event.target.value as MeetingTemplate })}>{TEMPLATE_OPTIONS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
                  <button className="button button-quiet button-small" disabled={busy || recordingHere || !note.parts?.some(part => part.path)} onClick={() => void removeAudio(note)}>Delete audio</button>
                  <button className="button button-quiet button-small is-danger" disabled={busy || recordingHere} onClick={() => void remove(note)}>Delete meeting</button></div></details>
              </div>
            </div>
            {pane === 'share' ? <MeetingShare note={note} onClose={() => setPane('note')} onMessage={props.onMessage}/> : pane === 'ask' ? <MeetingAsk scope="note" turns={chat} providerName={props.providerName} busy={asking} onAsk={question => void ask(question, {})} onOpen={source => { setPane('note'); if (source.segmentId) { setTab('transcript'); setFocusId(source.segmentId); showMoment([source.segmentId], source.start); } }}/> : <>
              <div className="meeting-note-tabs" role="tablist" aria-label="Meeting views">{TABS.map(item => <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'is-active' : ''} onClick={() => { void saveDraft(); setTab(item.id); }}>{item.label}</button>)}</div>
              {busy && <p className="meeting-progress" role="status">{progress[note.id] || (note.stages?.transcript?.state === 'running' ? 'Writing down what was said…' : 'Working on your notes…')} You can keep reading and typing.</p>}
              <StageList note={note} busy={busy || recordingHere} onRetry={step => { if (step === 'deletion') void change(() => window.flow.deleteMeetingAudio(note.id), 'Could not delete the audio'); else void process(note.id, { steps: step === 'transcript' ? undefined : [step] }); }}/>
              {moment && <aside className="meeting-moment" aria-label="What was said"><div>{lines.map(line => <p key={line.id}><small>{line.untimed ? '' : stampOf(line.start)}{line.speaker ? ` · ${note.speakers?.[line.speaker] || line.speaker}` : ''}</small><q dir="auto">{line.text}</q></p>)}{!lines.length && <p>That line is no longer in the transcript.</p>}</div>
                <div className="meeting-share-actions">{lines[0] && !lines[0].untimed && <button className="button button-small" onClick={() => void player.play(lines[0].start)}>Play</button>}{lines[0] && tab !== 'transcript' && <button className="button button-quiet button-small" onClick={() => { setTab('transcript'); setFocusId(lines[0].id); }}>Show in transcript</button>}<button className="button button-quiet button-small" onClick={() => setMoment(null)}>Close</button></div></aside>}
              {tab === 'overview' && <MeetingOverview note={note} busy={busy || recordingHere} providerName={props.providerName} summaryType={summaryType} onSummaryType={setSummaryType} onProcess={steps => void process(note.id, { steps, summaryType })} onPatch={patch} onShowMoment={showMoment} onFollowUp={() => void slow(() => window.flow.meetingFollowUp(note.id, props.providerId), 'The follow-up could not be written')} onTranslate={to => void slow(() => window.flow.translateMeetingSummary(note.id, props.providerId, to), 'The translation did not finish')} onCopy={(text, message) => void window.flow.copyText(text).then(() => props.onMessage(message)).catch(error => setProblem(errorText(error, 'Could not copy')))}/>}
              {tab === 'transcript' && (recordingHere ? <LiveDraft view={capture}/> : <MeetingTranscript note={note} busy={busy} playingAt={player.at} focusId={focusId} onPlay={at => void player.play(at)} onEdit={edit => change(() => window.flow.editMeetingTranscript(note.id, edit), 'Could not change the transcript')} onRetry={partIds => void process(note.id, { steps: partIds ? ['transcript'] : undefined, partIds })} onAddMark={at => void change(() => window.flow.markMeeting(note.id, at), 'Could not mark this moment')}/>)}
              {tab === 'notes' && <div className="meeting-notes-side"><div className="meeting-note-editor"><label htmlFor="meeting-thoughts">My notes</label><textarea id="meeting-thoughts" value={thoughts} onChange={event => typeNotes(event.target.value)} onBlur={() => void saveDraft()} placeholder="Type what matters to you. Smart notes are built around it."/><small role="status">{draft.current?.id === note.id ? 'Saving…' : 'Saved on this computer.'}</small></div>{recordingHere && <LiveDraft view={capture}/>}<Marks note={note} onPatch={patch} onPlay={at => void player.play(at)}/></div>}
              {player.source && <div className="meeting-note-audio"><small>Recording {player.source.sequence}</small><audio className="meeting-player" controls {...player.audioProps}/><button className="button button-quiet button-small" onClick={player.stop}>Close player</button></div>}
            </>}
          </>}
      </div>
    </div>
  </section>;
}

function permissionText(error: unknown) {
  const message = errorText(error, 'Could not start recording');
  return /permission|notallowed/i.test(message) ? 'Allow microphone and screen/audio capture, then try again. Your notes are saved.' : `Recording cannot start: ${message}`;
}

function CaptureBar({ view, title, here, devices, onShow, onPause, onMark, onStop, onCancelStart, onRetrySave, onKeepSaved, onSwitchMic }: {
  view: CaptureView; title: string; here: boolean; devices: { deviceId: string; label: string }[];
  onShow: () => void; onPause: () => void; onMark: () => void; onStop: () => void; onCancelStart: () => void; onRetrySave: () => void; onKeepSaved: () => void; onSwitchMic?: (id: string) => void;
}) {
  const saved = view.savedSeconds > 0 ? `Saved through ${stampOf(view.offset + view.savedSeconds)}` : 'Waiting for the first sound to be saved';
  return <div className={`meeting-capture-bar panel${view.paused ? ' is-paused' : ''}`} role="region" aria-label="Recording now">
    <span className="meeting-capture-dot" aria-hidden="true"/>
    <strong className="meeting-capture-time">{view.phase === 'starting' ? 'Starting…' : view.phase === 'stopping' ? 'Saving…' : view.phase === 'unsaved' ? 'Not fully saved' : `${view.paused ? 'Paused' : 'Recording'} ${stampOf(view.offset + view.elapsed)}`}</strong>
    {!here && <button className="button button-quiet button-small" onClick={onShow}>{title}</button>}
    {view.phase === 'recording' && <div className="meeting-levels" aria-label="Live audio levels"><LevelBar label="Mic" level={view.paused ? 0 : view.mic}/>{view.computer && <LevelBar label="PC" level={view.paused ? 0 : view.pc} className="is-pc"/>}</div>}
    <small className="meeting-saved">{view.phase === 'recording' ? (view.liveBehind && view.savedSeconds > 0 ? `Live text delayed, audio saved through ${stampOf(view.offset + view.savedSeconds)}` : saved) : ''}</small>
    <div className="meeting-capture-actions">
      {view.phase === 'starting' && <button className="button button-quiet button-small" onClick={onCancelStart}>Cancel</button>}
      {view.phase === 'recording' && <><button className="button button-quiet button-small" onClick={onPause}>{view.paused ? 'Resume' : 'Pause'}</button><button className="button button-quiet button-small" onClick={onMark} title="Alt+Shift+M">Mark</button><button className="button button-small" onClick={onStop}>Stop</button></>}
      {view.phase === 'unsaved' && <><button className="button button-small" onClick={onRetrySave}>Try saving again</button><button className="button button-quiet button-small" disabled={!view.savedSeconds} onClick={onKeepSaved}>Keep the first {stampOf(view.savedSeconds)}</button></>}
    </div>
    {view.saveProblem && <p className="meeting-note-error" role="alert">{view.saveProblem}</p>}
    {view.lowSpace && !view.saveProblem && <p className="meeting-capture-hint" role="status">This disk is almost full. Free some space so the recording can continue.</p>}
    {view.micSilent && <p className="meeting-capture-hint" role="alert">No sound is coming from your microphone. Check its mute button{onSwitchMic ? ', or switch: ' : '.'}{onSwitchMic && <select aria-label="Switch microphone" value="" onChange={event => onSwitchMic(event.target.value)}><option value="" disabled>Switch microphone</option>{devices.map(item => <option key={item.deviceId} value={item.deviceId}>{item.label || 'Microphone'}</option>)}</select>}</p>}
    {view.pcSilent && <p className="meeting-capture-hint" role="status">No computer sound yet. If the call is silent for you too, check its volume.</p>}
  </div>;
}

function LiveDraft({ view }: { view: CaptureView }) {
  return <section className="meeting-live" aria-label="Live draft"><strong>Live draft</strong><small>A rough preview from a small model. The full transcript is written when you stop.</small>
    <div className="meeting-transcript">{view.live.length ? view.live.map((line, index) => <p key={index} dir="auto">{line}</p>) : <p className="meeting-muted">The first lines appear after about 20 seconds.</p>}</div></section>;
}

function Marks({ note, onPatch, onPlay }: { note: MeetingNote; onPatch: (patch: Partial<MeetingNote>) => void; onPlay: (at: number) => void }) {
  const marks = note.highlights || [];
  if (!marks.length) return null;
  return <section className="meeting-highlights" aria-label="Marked moments"><strong>Marked moments</strong>{marks.map((mark, index) => <div key={`${mark.at}-${index}`} className="meeting-highlight"><button className="moment-link" onClick={() => onPlay(mark.at)}>{stampOf(mark.at)}</button><input aria-label={`Label for ${stampOf(mark.at)}`} defaultValue={mark.label} placeholder="What happened here?" maxLength={200} onBlur={event => { if (event.target.value !== mark.label) onPatch({ highlights: marks.map((item, place) => (place === index ? { ...item, label: event.target.value } : item)) }); }}/><button className="button button-quiet button-small" aria-label={`Remove the mark at ${stampOf(mark.at)}`} onClick={() => onPatch({ highlights: marks.filter((_, place) => place !== index) })}>×</button></div>)}</section>;
}
