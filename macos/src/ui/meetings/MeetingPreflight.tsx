import { WHISPER_LANGUAGES } from '../languages';
import type { CaptureView } from './capture';

type Props = {
  view: CaptureView;
  devices: { deviceId: string; label: string }[];
  microphoneId: string;
  onMicrophone: (id: string) => void;
  computer: boolean;
  confirmComputer: boolean;
  onComputer: (on: boolean) => void;
  language: string;
  onLanguage: (language: string) => void;
  speechPlace: string;
  notesPlace: string;
  audioRule: string;
  problem: string;
  continuing: boolean;
  onStart: () => void;
  onCancel: () => void;
};

export function LevelBar({ label, level, className = '' }: { label: string; level: number; className?: string }) {
  const percent = Math.round(Math.min(1, level) * 100);
  return <span className={`meeting-level ${className}`}><b>{label}</b><span className="meeting-level-track" role="meter" aria-label={`${label} level`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }}/></span></span>;
}

/** What will be recorded, where it goes and how long it stays, before it starts. */
export default function MeetingPreflight(props: Props) {
  const heard = props.view.mic > 0.02;
  return <section className="meeting-preflight" aria-label="Check before recording">
    <h2>{props.continuing ? 'Continue this meeting' : 'Record a meeting'}</h2>
    <div className="meeting-preflight-inputs">
      <div><label className="control-label">Microphone<select value={props.microphoneId} onChange={event => props.onMicrophone(event.target.value)}><option value="">Default microphone</option>{props.devices.filter(item => item.deviceId && item.deviceId !== 'default').map(item => <option key={item.deviceId} value={item.deviceId}>{item.label || 'Microphone'}</option>)}</select></label>
        <LevelBar label="Microphone" level={props.view.mic}/><small role="status">{props.problem ? '' : heard ? 'Your microphone works.' : 'Say something to test it.'}</small></div>
      <div><label className="meeting-switch"><input type="checkbox" checked={props.computer} onChange={event => props.onComputer(event.target.checked)}/>Also record computer sound</label>
        <LevelBar label="Computer" level={props.view.pc} className="is-pc"/><small>{props.confirmComputer ? 'Your earlier version always recorded computer sound. Leave this on to keep doing that; your choice is remembered.' : props.computer ? 'Everything playing on this computer is recorded, including other apps and notifications.' : 'Turn this on to record the other people in an online call.'}</small></div>
    </div>
    <label className="control-label">Language<select aria-label="Recording language" value={props.language} onChange={event => props.onLanguage(event.target.value)}><option value="auto">Detect automatically</option>{WHISPER_LANGUAGES.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}</select></label>
    <ul className="meeting-preflight-facts"><li><strong>Speech</strong> {props.speechPlace}</li><li><strong>Recap</strong> {props.notesPlace}</li><li><strong>Audio</strong> {props.audioRule}</li></ul>
    <p className="meeting-consent">Tell everyone that you are recording. Some places require their agreement.</p>
    {props.problem && <p className="meeting-note-error" role="alert">{props.problem}</p>}
    <div className="meeting-share-actions"><button className="button" autoFocus disabled={props.view.phase === 'starting'} onClick={props.onStart}>{props.view.phase === 'starting' ? 'Starting…' : 'Start recording'}</button><button className="button button-quiet" onClick={props.onCancel}>Cancel</button></div>
  </section>;
}
