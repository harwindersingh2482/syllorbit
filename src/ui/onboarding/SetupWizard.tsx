// First-time setup. One task per screen; every choice is saved as it is made,
// so closing the app mid-way resumes on the same step. Nothing here is
// simulated: the microphone meter, model download, shortcut test and trial
// dictation all use the same engine as the rest of the app.
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { Icon } from '../icons';
import { WHISPER_LANGUAGES } from '../languages';
import { getSupportedAudioMimeType } from '../../audio/recording';
import { acceleratorFromKeyboardEvent } from '../../shortcuts/shortcut-capture';
import { describeShortcut, errorText, syllorbit, type ImportPreview, type ImportSource, type OnboardingAnswers, type OnboardingState, type OnboardingStep, type SystemProfile } from '../syllorbit-api';
import symbolDark from '../assets/syllorbit-symbol-dark.svg';
import symbolLight from '../assets/syllorbit-symbol-light.svg';
import harvionyxInk from '../assets/harvionyx-logo-ink.png';
import harvionyxWhite from '../assets/harvionyx-logo-white.png';

type Device = { deviceId: string; label: string };
type Settings = Record<string, unknown> & { shortcut: string; shortcutMode: 'hold' | 'toggle'; language: string; theme: string; saveRecordings: boolean; launchAtLogin: boolean; showFloatingBarAtRest: boolean; formatting: string; transcriptionEngine?: string; saveHistory?: boolean; retentionDays?: number; dictationShortcutKey?: string };

export type SetupWizardProps = {
  state: OnboardingState;
  theme: 'light' | 'dark';
  settings: Settings;
  devices: Device[];
  microphoneId: string;
  onMicrophone: (id: string) => void;
  refreshDevices: () => Promise<void> | void;
  applySettings: (patch: Record<string, unknown>) => Promise<boolean>;
  onModel: (id: string) => void;
  refreshModels: () => Promise<void> | void;
  refreshProviders: () => Promise<void> | void;
  shortcutProbe: MutableRefObject<((type: string) => void) | null>;
  onState: (state: OnboardingState) => void;
};

// Short on purpose: everything else has a safe default and lives in Settings.
// 'data' joins in only for someone who brings data along.
const ORDER: OnboardingStep[] = ['welcome', 'data', 'microphone', 'model', 'try', 'done'];
const TITLES: Record<OnboardingStep, string> = { welcome: 'Welcome', data: 'Your data', microphone: 'Microphone and shortcut', model: 'Speech model', try: 'First dictation', done: 'Ready' };
// Read aloud in the trial. It has a name, a number and a sentence end to check.
const SAMPLE = 'Hello Priya, please bring 15 copies on Monday.';
function Choice({ selected, onSelect, icon, title, detail, badge, disabled, children }: { selected: boolean; onSelect: () => void; icon?: string; title: string; detail?: string; badge?: string; disabled?: boolean; children?: ReactNode }) {
  return <button type="button" role="radio" aria-checked={selected} disabled={disabled} className={`sw-choice${selected ? ' is-selected' : ''}`} onClick={onSelect}>
    {icon && <span className="sw-choice-icon"><Icon name={icon} size={20} /></span>}
    <span className="sw-choice-text"><strong>{title}{badge && <em>{badge}</em>}</strong>{detail && <small>{detail}</small>}{children}</span>
    <span className="sw-choice-mark" aria-hidden="true"><Icon name="check" size={14} /></span>
  </button>;
}

// Opens the chosen microphone and reports its level; shared by the microphone
// test and the trial dictation.
function useMicrophone(deviceId: string) {
  const [level, setLevel] = useState(0), [error, setError] = useState(''), [active, setActive] = useState(false);
  const stream = useRef<MediaStream | null>(null), context = useRef<AudioContext | null>(null), timer = useRef<number | null>(null);
  const close = useCallback(() => {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    void context.current?.close().catch(() => undefined);
    context.current = null;
    setLevel(0); setActive(false);
  }, []);
  const open = useCallback(async () => {
    close(); setError('');
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), channelCount: 1, echoCancellation: true } });
      stream.current = media;
      const audio = new AudioContext(), analyser = audio.createAnalyser();
      analyser.fftSize = 512; audio.createMediaStreamSource(media).connect(analyser); context.current = audio;
      if (audio.state === 'suspended') await audio.resume();
      const samples = new Float32Array(analyser.fftSize);
      timer.current = window.setInterval(() => { analyser.getFloatTimeDomainData(samples); let sum = 0; for (const sample of samples) sum += sample * sample; setLevel(Math.min(1, Math.sqrt(sum / samples.length) * 7)); }, 70);
      setActive(true);
      return media;
    } catch (failure) {
      const name = failure instanceof DOMException ? failure.name : '';
      setError(name === 'NotAllowedError' ? 'Syllorbit is not allowed to use the microphone. Allow microphone access for desktop apps in your system privacy settings, then try again.'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'That microphone is not available. Check that it is plugged in, then refresh the list.'
        : name === 'NotReadableError' ? 'Another application is using this microphone. Close it and try again.'
        : 'The microphone could not be opened.');
      return null;
    }
  }, [close, deviceId]);
  useEffect(() => close, [close]);
  return { level, error, active, open, close, stream };
}

function Meter({ level, active }: { level: number; active: boolean }) {
  return <div className={`sw-meter${active ? ' is-live' : ''}`} role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
    {Array.from({ length: 28 }, (_, index) => <i key={index} className={level * 28 > index ? 'on' : ''} />)}
  </div>;
}

/** The one word that was changed, when everything else was left as it was. */
export function correctedWord(before: string, after: string): { from: string; to: string } | null {
  const split = (text: string) => text.trim().split(/\s+/).map(word => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''));
  const a = split(before), b = split(after);
  if (a.length !== b.length) return null;
  const changed = a.map((word, index) => index).filter(index => a[index] !== b[index]);
  if (changed.length !== 1) return null;
  const from = a[changed[0]], to = b[changed[0]];
  return from && to && from.length <= 80 && to.length <= 80 && /\p{L}/u.test(to) ? { from, to } : null;
}

export function SetupWizard(props: SetupWizardProps) {
  const { state, settings, devices, microphoneId, theme } = props;
  const api = syllorbit();
  const [step, setStep] = useState<OnboardingStep>(ORDER.includes(state.step) && state.step !== 'done' ? state.step : 'welcome');
  const [answers, setAnswers] = useState<OnboardingAnswers>(state.answers || {});
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false);
  const cloud = settings.transcriptionEngine === 'cloud';
  const [bringData, setBringData] = useState(state.step === 'data' || Boolean(answers.dataChoice && answers.dataChoice !== 'fresh'));
  const steps = useMemo(() => ORDER.filter(id => id !== 'data' || bringData), [bringData]);
  const index = Math.max(0, steps.indexOf(step));
  const heading = useRef<HTMLHeadingElement | null>(null);

  const save = useCallback((next: OnboardingStep, more: OnboardingAnswers = {}) => {
    setAnswers(current => ({ ...current, ...more }));
    void api.updateOnboarding?.({ step: next, ...(Object.keys(more).length ? { answers: more } : {}) }).catch(() => undefined);
  }, [api]);
  const remember = useCallback((more: OnboardingAnswers) => save(step, more), [save, step]);
  const go = useCallback((next: OnboardingStep) => { setNote(''); setStep(next); save(next); }, [save]);
  const next = () => go(steps[Math.min(steps.length - 1, index + 1)]);
  const back = () => go(steps[Math.max(0, index - 1)]);
  useEffect(() => { heading.current?.focus(); }, [step]);

  async function finish(skipped: boolean) {
    setBusy(true);
    // Adding an AI later must not start sending dictations to it by surprise:
    // that has its own switch in Settings.
    if (!state.rerun && !state.existingUser) await props.applySettings({ formatting: 'raw' });
    try { const done = await api.completeOnboarding?.({ skipped }); if (done) props.onState(done); }
    catch (failure) { setNote(errorText(failure, 'Setup could not be saved. Please try again.')); }
    finally { setBusy(false); }
  }

  // ---- Data ----
  const [sources, setSources] = useState<ImportSource[]>([]), [legacyFound, setLegacyFound] = useState(false);
  const [dataChoice, setDataChoice] = useState(answers.dataChoice || 'fresh');
  const [preview, setPreview] = useState<ImportPreview | null>(null), [picked, setPicked] = useState<string[]>([]), [imported, setImported] = useState(answers.importSummary || '');
  const [canUndo, setCanUndo] = useState(false);
  useEffect(() => { void api.getImportSources?.().then(value => { setSources(value.sources); setLegacyFound(value.legacyFolderFound); }).catch(() => undefined); void api.canUndoImport?.().then(setCanUndo).catch(() => undefined); }, [api]);
  async function chooseFile() {
    setNote(''); setBusy(true);
    try { const found = await api.chooseImport?.(dataChoice); if (found) { setPreview(found); setPicked(found.categories.filter(item => item.added > 0).map(item => item.id)); } }
    catch (failure) { setPreview(null); setNote(errorText(failure, 'That file could not be read.')); }
    finally { setBusy(false); }
  }
  async function runImport() {
    if (!preview || !picked.length) return;
    setBusy(true); setNote('');
    try {
      const result = await api.applyImport?.(preview.token, picked);
      const total = Object.values(result?.added || {}).reduce((sum, count) => sum + (Number(count) || 0), 0);
      const summary = `Imported ${total} item${total === 1 ? '' : 's'} from ${preview.source}`;
      setImported(summary); setPreview(null); setCanUndo(true); remember({ importSummary: summary });
      await props.applySettings({});
    } catch (failure) { setNote(`${errorText(failure, 'The import failed.')} Nothing was changed.`); }
    finally { setBusy(false); }
  }
  async function undoImport() {
    setBusy(true);
    try { if (await api.undoImport?.()) { setImported(''); setCanUndo(false); remember({ importSummary: '' }); await props.applySettings({}); setNote('The import was undone. Your data is as it was before.'); } }
    catch (failure) { setNote(errorText(failure, 'The import could not be undone.')); }
    finally { setBusy(false); }
  }

  // ---- Microphone ----
  const microphone = useMicrophone(microphoneId);
  const [sample, setSample] = useState(''), [sampling, setSampling] = useState(false);
  const sampleRecorder = useRef<MediaRecorder | null>(null);
  useEffect(() => { if (step === 'microphone') { void Promise.resolve(props.refreshDevices()).then(() => microphone.open()); } else if (step !== 'try') microphone.close(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [step, microphoneId]);
  useEffect(() => () => { if (sample) URL.revokeObjectURL(sample); }, [sample]);
  async function recordSample() {
    const media = microphone.stream.current || await microphone.open();
    const type = getSupportedAudioMimeType();
    if (!media || !type) return;
    const parts: Blob[] = [], recorder = new MediaRecorder(media, { mimeType: type });
    sampleRecorder.current = recorder; setSampling(true);
    recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
    recorder.onstop = () => { setSampling(false); setSample(URL.createObjectURL(new Blob(parts, { type }))); };
    recorder.start();
    window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, 4000);
  }

  // ---- Speech model ----
  const [profile, setProfile] = useState<SystemProfile | null>(null), [chosenModel, setChosenModel] = useState(answers.model || '');
  const [download, setDownload] = useState<{ id: string; model: string; percent: number | null; text: string; state: 'running' | 'failed' | 'cancelled' | 'done' } | null>(null);
  const downloadId = useRef('');
  const loadProfile = useCallback(async () => {
    try {
      const listed = await window.flow.listModels();
      const value = await api.getSystemProfile?.(listed.models.filter(item => item.downloaded).map(item => item.id));
      if (value) { setProfile(value); setChosenModel(current => current || value.recommended); }
    } catch (failure) { setNote(errorText(failure, 'This computer could not be inspected.')); }
  }, [api]);
  useEffect(() => { if (step === 'model' || step === 'try' || step === 'done') void loadProfile(); }, [step, loadProfile]);
  useEffect(() => window.flow.onTranscriptionProgress(event => { if (event.id !== downloadId.current) return; setDownload(current => current && current.id === event.id ? { ...current, percent: typeof event.percent === 'number' ? event.percent : current.percent, text: event.message || current.text } : current); }), []);
  const chosenGuide = profile?.models.find(item => item.id === chosenModel);
  async function downloadModel() {
    if (!chosenModel) return;
    const id = crypto.randomUUID(); downloadId.current = id; setNote('');
    setDownload({ id, model: chosenModel, percent: null, text: 'Preparing download…', state: 'running' });
    try {
      await window.flow.downloadModel(id, chosenModel);
      setDownload(current => current?.id === id ? { ...current, percent: 100, text: 'Downloaded and checked', state: 'done' } : current);
      props.onModel(chosenModel); remember({ model: chosenModel }); await props.refreshModels(); await loadProfile();
    } catch (failure) {
      const cancelled = /cancel/i.test(errorText(failure, ''));
      setDownload(current => current?.id === id ? { ...current, text: cancelled ? 'Download cancelled' : errorText(failure, 'The download failed. Check your connection and try again.'), state: cancelled ? 'cancelled' : 'failed' } : current);
    } finally { if (downloadId.current === id) downloadId.current = ''; }
  }
  function cancelDownload() { if (downloadId.current) void window.flow.cancelTranscription(downloadId.current).catch(() => undefined); }
  function selectModel(id: string) { setChosenModel(id); const guide = profile?.models.find(item => item.id === id); if (guide?.downloaded) { props.onModel(id); remember({ model: id }); } }

  // ---- Shortcut ----
  const [capturing, setCapturing] = useState(false), [shortcutError, setShortcutError] = useState(''), [tested, setTested] = useState<'idle' | 'waiting' | 'ok'>('idle');
  const currentKey = String(settings.dictationShortcutKey || settings.shortcut || 'CapsLock');
  const style = currentKey === 'CapsLock' && settings.shortcutMode === 'hold' ? 'hold' : 'toggle';
  async function setShortcut(key: string, shortcutMode: 'hold' | 'toggle') {
    setShortcutError(''); setTested('idle');
    const ok = await props.applySettings({ shortcutMode, shortcut: key, dictationShortcutKey: key });
    if (ok) remember({ shortcut: key, shortcutMode });
    else setShortcutError(`${describeShortcut(key)} is already used by another application or by the system. Your previous shortcut is still active. Try a different combination.`);
  }
  useEffect(() => {
    if (!capturing) return;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault(); event.stopPropagation();
      if (event.key === 'Escape') { setCapturing(false); return; }
      const key = acceleratorFromKeyboardEvent(event, true);
      if (!key) return;
      setCapturing(false);
      void setShortcut(key, key === 'CapsLock' ? 'hold' : 'toggle');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capturing]);
  useEffect(() => {
    if (step !== 'microphone' || tested !== 'waiting') { props.shortcutProbe.current = null; return; }
    props.shortcutProbe.current = () => setTested('ok');
    return () => { props.shortcutProbe.current = null; };
  }, [step, tested, props.shortcutProbe]);

  // ---- Trial dictation ----
  const [trial, setTrial] = useState<'idle' | 'recording' | 'working' | 'done' | 'failed'>('idle'), [trialText, setTrialText] = useState(''), [trialNote, setTrialNote] = useState('');
  const trialRecorder = useRef<MediaRecorder | null>(null), trialStart = useRef(0);
  const readyModel = profile?.models.find(item => item.id === (answers.model || chosenModel) && item.downloaded) || profile?.models.find(item => item.downloaded);
  const canTry = cloud || Boolean(readyModel);
  async function startTrial() {
    setTrialNote('');
    const media = await microphone.open(); const type = getSupportedAudioMimeType();
    if (!media || !type) { setTrial('failed'); return; }
    const parts: Blob[] = [], recorder = new MediaRecorder(media, { mimeType: type, audioBitsPerSecond: 64000 });
    trialRecorder.current = recorder; trialStart.current = Date.now();
    recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
    recorder.onstop = () => void transcribeTrial(new Blob(parts, { type }), (Date.now() - trialStart.current) / 1000);
    recorder.start(500); setTrial('recording');
  }
  function stopTrial() { if (trialRecorder.current?.state === 'recording') { setTrial('working'); trialRecorder.current.stop(); } }
  async function transcribeTrial(blob: Blob, seconds: number) {
    microphone.close();
    try {
      if (!blob.size || seconds < 0.4) throw new Error('That was too short to hear. Speak for a second or two.');
      const saved = await window.flow.saveRecording(await blob.arrayBuffer(), blob.type);
      const result = await window.flow.transcribe(crypto.randomUUID(), saved.path, cloud && !readyModel ? '' : (readyModel?.id || ''), String(settings.language || 'auto'), [], { purpose: 'dictation', durationSeconds: Math.min(86400, seconds) });
      const text = String(result.text || '').trim();
      if (!text) throw new Error('No speech was recognised. Move closer to the microphone and try again.');
      setTrialText(text); setHeard(text); setTaught(''); setTrial('done'); remember({ testPassed: true });
    } catch (failure) { setTrial('failed'); setTrialNote(errorText(failure, 'The dictation could not be transcribed.')); }
  }
  function clearTrial() { setTrialText(''); setHeard(''); setTaught(''); setTrial('idle'); setTrialNote(''); }
  // A name fixed in the box can be remembered, the same way as anywhere else.
  const [heard, setHeard] = useState(''), [taught, setTaught] = useState('');
  const fixed = trial === 'done' ? correctedWord(heard, trialText) : null;
  async function teach() {
    if (!fixed) return;
    const replacements = (Array.isArray(settings.replacements) ? settings.replacements : []) as { from: string; to: string }[];
    const vocabulary = (Array.isArray(settings.vocabulary) ? settings.vocabulary : []) as string[];
    const ok = await props.applySettings({ replacements: [...replacements.filter(item => item.from.toLocaleLowerCase() !== fixed.from.toLocaleLowerCase()), fixed].slice(-200), vocabulary: vocabulary.includes(fixed.to) || vocabulary.length >= 200 ? vocabulary : [...vocabulary, fixed.to] });
    if (ok) { setTaught(`Syllorbit will write “${fixed.to}” from now on.`); setHeard(trialText); } else setTrialNote('That word could not be saved.');
  }

  const micLabel = devices.find(item => item.deviceId === microphoneId)?.label || 'System default microphone';
  const stepNumber = index + 1;

  const body: Record<OnboardingStep, ReactNode> = {
    welcome: <div className="sw-welcome">
      <div className="sw-orbit" aria-hidden="true"><span /><span /><img src={theme === 'dark' ? symbolDark : symbolLight} alt="" /></div>
      <h1 ref={heading} tabIndex={-1}>Syllorbit</h1>
      <p className="sw-by">by Harvionyx</p>
      <img className="sw-maker" src={theme === 'dark' ? harvionyxWhite : harvionyxInk} alt="" />
      <p className="sw-tagline">Your voice, in motion.</p>
      <p className="sw-lead">Dictate, write and control your computer with your voice.</p>
      <ul className="sw-benefits"><li><Icon name="gift" />Free to use</li><li><Icon name="cpu" />Local speech recognition</li><li><Icon name="user" />No account required</li></ul>
      <p className="sw-terms">Syllorbit contains parts made by others, which keep their own terms. By using Syllorbit you accept them. <button type="button" className="sw-link" onClick={() => void syllorbit().openThirdPartyNotices?.().catch(() => undefined)}>Read the terms</button></p>
    </div>,

    data: <>
      <h1 ref={heading} tabIndex={-1}>Would you like to bring your existing data?</h1>
      <p className="sw-lead">Bring your dictionary, snippets and preferences with you, or start with a clean slate. You can also do this later in Settings.</p>
      <div className="sw-choices" role="radiogroup" aria-label="Existing data">
        <Choice selected={dataChoice === 'fresh'} onSelect={() => { setDataChoice('fresh'); setPreview(null); remember({ dataChoice: 'fresh' }); }} icon="spark" title="Start fresh" detail="Begin with an empty dictionary and default preferences." />
        {sources.map(source => <Choice key={source.id} selected={dataChoice === source.id} disabled={!source.supported} onSelect={() => { setDataChoice(source.id); setPreview(null); remember({ dataChoice: source.id }); }}
          icon={source.id === 'syllorbit-backup' ? 'database' : source.id === 'files' ? 'folder' : 'upload'} title={source.label} badge={!source.supported ? 'Not supported' : source.id === 'harvionyx-flow' && legacyFound ? 'Found on this computer' : undefined} detail={source.detail} />)}
      </div>
      {dataChoice !== 'fresh' && !preview && !imported && <button type="button" className="sw-button sw-secondary" disabled={busy} onClick={() => void chooseFile()}><Icon name="folder" />{dataChoice === 'harvionyx-flow' ? 'Choose folder…' : 'Choose file…'}</button>}
      {preview && <div className="sw-card" aria-live="polite">
        <h2>Found in {preview.source}</h2>
        <ul className="sw-import">{preview.categories.map(item => <li key={item.id}><label><input type="checkbox" checked={picked.includes(item.id)} disabled={!item.added} onChange={event => setPicked(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))} /><span><strong>{item.label}</strong><small>{item.added} new{item.duplicates ? ` · ${item.duplicates} already here` : ''}{item.overLimit ? ` · ${item.overLimit} over the limit` : ''}</small></span></label></li>)}</ul>
        {preview.skipped > 0 && <p className="sw-hint">{preview.skipped} unreadable or unsafe entr{preview.skipped === 1 ? 'y was' : 'ies were'} left out.</p>}
        <p className="sw-hint">{preview.notes.join(' ')}</p>
        <div className="sw-row"><button type="button" className="sw-button sw-primary" disabled={busy || !picked.length} onClick={() => void runImport()}>{busy ? 'Importing…' : 'Import selected'}</button><button type="button" className="sw-button sw-ghost" disabled={busy} onClick={() => setPreview(null)}>Cancel</button></div>
      </div>}
      {imported && <div className="sw-status is-ok" role="status"><Icon name="check" /><span>{imported}.</span>{canUndo && <button type="button" className="sw-link" disabled={busy} onClick={() => void undoImport()}>Undo import</button>}</div>}
    </>,

    microphone: <>
      <h1 ref={heading} tabIndex={-1}>Your microphone and shortcut</h1>
      <p className="sw-lead">Say a few words to check that the bars move, then choose how you want to start dictating.</p>
      <div className="sw-card">
        <label className="sw-field"><span>Microphone</span><div className="sw-row"><select aria-label="Microphone" value={microphoneId} onChange={event => { props.onMicrophone(event.target.value); remember({ microphoneId: event.target.value, microphoneLabel: (devices.find(item => item.deviceId === event.target.value)?.label || 'System default').slice(0, 120) }); }}><option value="">System default</option>{devices.map(item => <option key={item.deviceId} value={item.deviceId}>{item.label}</option>)}</select><button type="button" className="sw-button sw-ghost" aria-label="Refresh microphones" onClick={() => void Promise.resolve(props.refreshDevices()).then(() => microphone.open())}><Icon name="refresh" />Refresh</button></div></label>
        <div className="sw-field"><span>Input level</span><Meter level={microphone.level} active={microphone.active} /><small className="sw-hint">{microphone.error ? '' : microphone.active ? (microphone.level > 0.08 ? 'We can hear you.' : 'Say something. The bars should move as you speak.') : 'Opening microphone…'}</small></div>
        {microphone.error && <div className="sw-status is-error" role="alert"><Icon name="info" /><span>{microphone.error}</span><button type="button" className="sw-link" onClick={() => void microphone.open()}>Try again</button></div>}
        {!devices.length && !microphone.error && <div className="sw-status is-error" role="alert"><Icon name="info" /><span>No microphone was found. Connect one, then choose Refresh.</span></div>}
        <div className="sw-row"><button type="button" className="sw-button sw-secondary" disabled={sampling || Boolean(microphone.error)} onClick={() => void recordSample()}><Icon name="mic" />{sampling ? 'Recording 4 seconds…' : 'Record a test'}</button>{sample && !sampling && <audio className="sw-audio" controls src={sample} aria-label="Play back your test recording" />}</div>
        <p className="sw-hint">The test recording stays in memory and is discarded when you leave this step.</p>
      </div>
      <h2 className="sw-subhead">Start dictating with</h2>
      <div className="sw-choices" role="radiogroup" aria-label="Dictation shortcut">
        <Choice selected={style === 'hold'} onSelect={() => void setShortcut('CapsLock', 'hold')} icon="keyboard" title="Hold to talk" badge="Recommended" detail="Hold Caps Lock while you speak and release to finish. Caps Lock itself is left as it was." />
        <Choice selected={style === 'toggle' && currentKey === 'Control+Shift+Space'} onSelect={() => void setShortcut('Control+Shift+Space', 'toggle')} icon="mic" title="Press to start and stop" detail="Press Ctrl + Shift + Space once to start and again to finish. Good for longer dictation." />
        <Choice selected={style === 'toggle' && currentKey !== 'Control+Shift+Space'} onSelect={() => setCapturing(true)} icon="sliders" title="Custom shortcut" detail={capturing ? 'Press the keys you want to use. Press Esc to cancel.' : style === 'toggle' && currentKey !== 'Control+Shift+Space' ? `Using ${describeShortcut(currentKey)}. Select again to change it.` : 'Record your own key combination.'} />
      </div>
      {shortcutError && <div className="sw-status is-error" role="alert"><Icon name="info" /><span>{shortcutError}</span></div>}
      <div className="sw-card sw-shortcut-test">
        <div><span className="sw-hint">Current shortcut</span><p className="sw-keys">{describeShortcut(currentKey).split(' + ').map(key => <kbd key={key}>{key}</kbd>)}<small>{settings.shortcutMode === 'hold' ? 'hold to talk' : 'press to start and stop'}</small></p></div>
        {tested === 'ok' ? <div className="sw-status is-ok" role="status"><Icon name="check" /><span>Shortcut detected. It works.</span></div>
          : tested === 'waiting' ? <div className="sw-status" role="status"><span className="sw-pulse" aria-hidden="true" /><span>Press {describeShortcut(currentKey)} now…</span><button type="button" className="sw-link" onClick={() => setTested('idle')}>Stop</button></div>
          : <button type="button" className="sw-button sw-secondary" onClick={() => setTested('waiting')}>Test shortcut</button>}
      </div>
    </>,

    model: <>
      <h1 ref={heading} tabIndex={-1}>Choose a speech model</h1>
      <p className="sw-lead">{profile ? `This computer has ${profile.memoryGb} GB of memory and ${profile.cpuCount} processor threads${profile.gpuReady ? ', with graphics acceleration' : ''}. ${profile.reason}` : 'Checking this computer…'}</p>
      <div className="sw-models" role="radiogroup" aria-label="Speech model">
        {(profile?.models || []).map(item => <button key={item.id} type="button" role="radio" aria-checked={chosenModel === item.id} className={`sw-model${chosenModel === item.id ? ' is-selected' : ''}`} onClick={() => selectModel(item.id)}>
          <span className="sw-model-name"><strong>{item.name}</strong>{item.recommended && <em>Recommended</em>}{item.downloaded && <em className="is-quiet">Downloaded</em>}</span>
          <span className="sw-model-facts"><span>{item.sizeGb < 1 ? `${Math.round(item.sizeGb * 1000)} MB` : `${item.sizeGb} GB`}</span><span>{item.speed}</span><span>{item.accuracy}</span><span>{item.languages}</span></span>
          <small>{item.needs}{!item.fitsMemory ? ' · Needs more memory than this computer has' : !item.fitsDisk ? ' · Not enough free disk space' : ''}</small>
        </button>)}
      </div>
      <div className="sw-card sw-download">
        {chosenGuide?.downloaded && download?.state !== 'running' ? <div className="sw-status is-ok" role="status"><Icon name="check" /><span><strong>{chosenGuide.name}</strong> is installed and ready.</span></div>
          : download && download.model === chosenModel && download.state === 'running' ? <><div className="sw-progress" role="progressbar" aria-label="Model download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={download.percent ?? undefined}><i style={{ width: `${download.percent ?? 4}%` }} className={download.percent === null ? 'is-unknown' : ''} /></div><div className="sw-row"><span className="sw-hint" aria-live="polite">{download.text}{download.percent !== null ? ` · ${Math.round(download.percent)}%` : ''}</span><button type="button" className="sw-button sw-ghost" onClick={cancelDownload}>Cancel</button></div></>
          : <><div className="sw-row"><button type="button" className="sw-button sw-secondary" disabled={!chosenGuide || !chosenGuide.fitsDisk} onClick={() => void downloadModel()}><Icon name="download" />{download?.model === chosenModel && (download.state === 'failed' || download.state === 'cancelled') ? 'Retry download' : `Download ${chosenGuide?.name || 'model'}`}</button><span className="sw-hint">{chosenGuide ? `One download of ${chosenGuide.sizeGb < 1 ? `${Math.round(chosenGuide.sizeGb * 1000)} MB` : `${chosenGuide.sizeGb} GB`}, about ${Math.max(1, Math.round(chosenGuide.sizeGb * 8000 / 50 / 60))} min at 50 Mbit/s. It is kept in Syllorbit’s folder on this computer and works without the internet.` : ''}</span></div>
            {download?.model === chosenModel && (download.state === 'failed' || download.state === 'cancelled') && <div className="sw-status is-error" role="alert"><Icon name="info" /><span>{download.text}</span></div>}</>}
      </div>
      <label className="sw-field sw-inline"><span>Language you speak</span><select aria-label="Language" value={String(settings.language || 'auto')} onChange={event => { remember({ language: event.target.value }); void props.applySettings({ language: event.target.value }); }}><option value="auto">Detect automatically</option>{WHISPER_LANGUAGES.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}</select></label>
    </>,

    try: <>
      <h1 ref={heading} tabIndex={-1}>Let’s try your first dictation</h1>
      <p className="sw-lead">Press the button and read this aloud, or say anything you like. {cloud ? 'Your speech provider writes it down.' : 'It is written down on this computer.'}</p>
      <blockquote className="sw-sample">{SAMPLE}</blockquote>
      {!canTry ? <div className="sw-status is-error" role="alert"><Icon name="info" /><span>No speech model is installed yet, so there is nothing to test with.</span><button type="button" className="sw-link" onClick={() => go('model')}>Download a model</button></div>
        : <div className="sw-card sw-trial">
          <div className="sw-row sw-trial-controls">
            {trial === 'recording' ? <button type="button" className="sw-button sw-danger" onClick={stopTrial}><Icon name="stop" />Stop</button>
              : <button type="button" className="sw-button sw-primary" disabled={trial === 'working'} onClick={() => void startTrial()}><Icon name="mic" />{trial === 'working' ? 'Transcribing…' : trial === 'done' || trial === 'failed' ? 'Try again' : 'Start dictating'}</button>}
            <Meter level={microphone.level} active={trial === 'recording'} />
          </div>
          <label className="sw-field"><span>What Syllorbit heard</span><textarea aria-label="Transcription" rows={4} value={trialText} onChange={event => setTrialText(event.target.value)} placeholder={trial === 'recording' ? 'Listening…' : trial === 'working' ? 'Transcribing…' : 'Your words will appear here. You can edit them.'} /></label>
          {(trialNote || microphone.error) && <div className="sw-status is-error" role="alert"><Icon name="info" /><span>{trialNote || microphone.error}</span></div>}
          {trial === 'done' && <div className="sw-status is-ok" role="status"><Icon name="check" /><span>{taught || (fixed ? `Write “${fixed.to}” instead of “${fixed.from}” from now on?` : 'That worked. If a name is wrong, correct it above and Syllorbit can learn it.')}</span>{fixed && !taught ? <button type="button" className="sw-link" onClick={() => void teach()}>Learn it</button> : <button type="button" className="sw-link" onClick={clearTrial}>Clear</button>}</div>}
        </div>}
      <p className="sw-hint">Elsewhere, click into any text field and {settings.shortcutMode === 'hold' ? 'hold' : 'press'} <kbd>{describeShortcut(currentKey)}</kbd>.</p>
    </>,

    done: <>
      <div className="sw-done-mark" aria-hidden="true"><Icon name="check" size={28} /></div>
      <h1 ref={heading} tabIndex={-1}>You’re ready to go.</h1>
      <p className="sw-lead">Here is how Syllorbit is set up. You can change it in Settings, where you can also add an AI service, start Syllorbit when you sign in, or choose what is kept.</p>
      <dl className="sw-summary">
        <div><dt>Microphone</dt><dd>{micLabel}</dd></div>
        <div><dt>Speech is processed</dt><dd>{cloud ? 'By your speech provider' : 'On this computer'}</dd></div>
        <div><dt>Speech model</dt><dd>{readyModel ? readyModel.name : cloud ? 'Speech provider' : 'Not installed yet'}</dd></div>
        <div><dt>Shortcut</dt><dd>{describeShortcut(currentKey)} · {settings.shortcutMode === 'hold' ? 'hold to talk' : 'press to start and stop'}</dd></div>
        <div><dt>History</dt><dd>{settings.saveHistory !== false ? 'Kept on this computer' : 'Not kept'}</dd></div>
        <div><dt>Audio recordings</dt><dd>{settings.saveRecordings ? 'Kept on this computer' : 'Deleted after transcription'}</dd></div>
        <div><dt>First dictation</dt><dd>{answers.testPassed ? 'Passed' : 'Not tested'}</dd></div>
      </dl>
      {!readyModel && !cloud && <div className="sw-status is-error" role="alert"><Icon name="info" /><span>Dictation will not work until a speech model is installed.</span><button type="button" className="sw-link" onClick={() => go('model')}>Download one now</button></div>}
    </>,
  };

  const last = step === 'done', first = step === 'welcome';
  const nextLabel = first ? 'Get started' : last ? 'Open Syllorbit' : step === 'try' && !answers.testPassed ? 'Skip test' : 'Continue';
  return <div className="setup-wizard" data-theme={theme} role="dialog" aria-modal="true" aria-label="Syllorbit setup">
    <header className="sw-top">
      <div className="sw-brand"><img src={theme === 'dark' ? symbolDark : symbolLight} alt="" /><span>Syllorbit</span></div>
      {!first && <div className="sw-steps" aria-label={`Step ${stepNumber} of ${steps.length}: ${TITLES[step]}`}><ol>{steps.map((id, position) => <li key={id} className={position < index ? 'is-done' : position === index ? 'is-current' : ''} aria-current={position === index ? 'step' : undefined}><span>{TITLES[id]}</span></li>)}</ol><p>Step {stepNumber} of {steps.length}</p></div>}
      {!last && (state.rerun || !first) ? <button type="button" className="sw-link sw-exit" disabled={busy} onClick={() => void finish(true)}>{state.rerun ? 'Close setup' : 'Skip setup'}</button> : <span />}
    </header>
    <main className={`sw-body sw-step-${step}`} key={step}>{body[step]}{note && <div className="sw-status is-error" role="alert"><Icon name="info" /><span>{note}</span></div>}</main>
    <footer className="sw-foot">
      {first ? <button type="button" className="sw-button sw-ghost" onClick={() => { setDataChoice('syllorbit-backup'); setBringData(true); go('data'); }}>Restore or import existing data</button> : <button type="button" className="sw-button sw-ghost" onClick={back}><Icon name="arrowLeft" />Back</button>}
      <button type="button" className="sw-button sw-primary sw-next" disabled={busy || (step === 'data' && Boolean(preview))} onClick={() => last ? void finish(false) : next()}>{nextLabel}{!last && <Icon name="arrowRight" />}</button>
    </footer>
  </div>;
}
