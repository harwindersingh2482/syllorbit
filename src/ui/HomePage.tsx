import type { ReactNode } from 'react';
import type { RecordingState } from '../audio/recording-state';
import { formatDuration } from '../audio/recording';
import { Icon } from './icons';

/** Where the words of a recording go: another app, the practice field, or only a file. */
export type SessionKind = 'paste' | 'practice' | 'audio';
export type ContinueItem = { id: string; icon: string; title: string; detail: string; action: string; onOpen: () => void };

type Device = { deviceId: string; label: string };
type Props = {
  mark: string; animate: boolean;
  state: RecordingState; kind: SessionKind; command: boolean; seconds: number;
  shortcut: string; hold: boolean;
  microphoneId: string; devices: Device[]; onMicrophone: (id: string) => void; micSilent: boolean;
  speech: string;
  language: string; languages: { code: string; name: string }[]; onLanguage: (code: string) => void;
  practice: string | null; onPractice: (text: string | null) => void; onTry: () => void;
  onRecordMeeting: () => void; onStop: () => void; onCancel: () => void;
  draft: DictationDraft; pasteLastKey: string; onCopyDraft: () => void; onDiscardDraft: () => void;
  continueItems: ContinueItem[]; children?: ReactNode;
};

const HEADINGS: Partial<Record<RecordingState, string>> = { starting: 'Starting microphone…', recording: 'Listening', stopping: 'Finishing…', processing: 'Writing your words…' };

export default function HomePage(props: Props) {
  const { state, kind, hold, shortcut } = props;
  const busy = ['starting', 'recording', 'stopping', 'processing'].includes(state);
  const listening = state === 'recording' || state === 'starting';
  return <>
    {props.draft && <aside className="home-draft" role="status" aria-label="Draft waiting">
      <div><strong>{props.draft.title || 'Your draft is safe.'}</strong><p dir="auto">{props.draft.text}</p>
        <small>{props.pasteLastKey ? `Copy it, or click the right field and press ${props.pasteLastKey}.` : 'Copy it, then paste it where you want it.'} It is kept only until you close Syllorbit.</small></div>
      <div className="actions"><button className="button button-small" onClick={props.onCopyDraft}>Copy</button><button className="button button-quiet button-small" onClick={props.onDiscardDraft}>Discard</button></div>
    </aside>}

    <article className="dictate-card home-card" id="dictate" data-motion={props.animate ? 'running' : 'paused'}>
      <div className={`recording-symbol ${state === 'recording' ? 'is-recording' : ''}`} aria-hidden="true"><img src={props.mark} alt=""/></div>
      <div className="dictate-copy"><h2>{props.command && listening ? 'Listening to your request' : HEADINGS[state] || 'Dictate anywhere'}</h2>
        {busy ? <p>{kind === 'practice' ? 'Your words will appear below. Nothing is typed into other apps.' : kind === 'audio' ? 'This recording is saved as audio only.' : 'Speak naturally. Your words go to the field where you started.'}</p>
          : <p>Click a text field in any app. {hold ? <>Hold <kbd>{shortcut}</kbd>, speak, then let go.</> : <>Press <kbd>{shortcut}</kbd>, speak, then press it again.</>}</p>}
      </div>
      {busy ? <div className="home-actions"><span className="timer">{formatDuration(props.seconds)}</span>
          <button className="button button-stop" disabled={state !== 'recording'} onClick={props.onStop}>{kind === 'audio' ? 'Stop and save' : 'Stop'}</button>
          <button className="button button-quiet" disabled={!listening} onClick={props.onCancel}>Cancel</button></div>
        : <div className="home-actions"><button className="button button-primary" onClick={props.onTry}>Try dictation here</button><button className="button button-secondary" onClick={props.onRecordMeeting}>Record meeting</button></div>}
      {props.micSilent && listening && <div className="home-warning" role="alert"><strong>No sound from this microphone.</strong> Check its mute button, or switch to another one.
        <label>Switch microphone<select value="" onChange={event => { if (event.target.value) props.onMicrophone(event.target.value); }}><option value="">Choose…</option>{props.devices.filter(item => item.deviceId !== props.microphoneId).map(item => <option key={item.deviceId} value={item.deviceId}>{item.label}</option>)}</select></label></div>}
      {(props.practice !== null || (busy && kind === 'practice')) && <div className="home-practice">
        <label htmlFor="practice-field">Practice field</label>
        <textarea id="practice-field" dir="auto" value={props.practice || ''} placeholder={busy ? 'Listening…' : 'Your words appear here.'} onChange={event => props.onPractice(event.target.value)}/>
        <div><small>Only for trying things out. Nothing here is typed into other apps.</small><button className="button button-quiet button-small" disabled={busy} onClick={() => props.onPractice(null)}>Close</button></div>
      </div>}
      <div className="home-facts">
        <label><span>Microphone</span><select aria-label="Microphone" value={props.microphoneId} disabled={busy} onChange={event => props.onMicrophone(event.target.value)}><option value="">Default microphone</option>{props.devices.map(item => <option key={item.deviceId} value={item.deviceId}>{item.label}</option>)}</select></label>
        <label><span>Language for now</span><select aria-label="Language for now" value={props.language} disabled={busy} onChange={event => props.onLanguage(event.target.value)}><option value="">As in Settings</option>{props.languages.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}</select></label>
        <div><span>Speech is processed</span><strong>{props.speech}</strong></div>
      </div>
    </article>

    {props.continueItems.length > 0 && <section className="home-continue" aria-label="Continue"><h2>Continue</h2><ul>{props.continueItems.map(item => <li key={item.id}>
      <Icon name={item.icon} size={18}/><span><strong dir="auto">{item.title}</strong><small>{item.detail}</small></span><button className="button button-quiet button-small" aria-label={`${item.action}: ${item.title}`} onClick={item.onOpen}>{item.action}</button></li>)}</ul></section>}
    {props.children}
  </>;
}
