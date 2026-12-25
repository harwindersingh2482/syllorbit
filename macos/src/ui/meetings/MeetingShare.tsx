import { useEffect, useState } from 'react';
import { errorText } from '../syllorbit-api';

/** Shows exactly what will be shared before anything leaves the app. */
export default function MeetingShare({ note, onClose, onMessage }: { note: MeetingNote; onClose: () => void; onMessage: (message: string) => void }) {
  const [include, setInclude] = useState<MeetingShareInclude>({});
  const [preview, setPreview] = useState<MeetingSharePreview | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => { let alive = true; window.flow.previewMeetingShare(note.id, include).then(result => { if (alive) { setPreview(result); setProblem(''); } }).catch(error => { if (alive) setProblem(errorText(error, 'Could not prepare the preview')); }); return () => { alive = false; }; }, [note.id, note.updatedAt, include]);

  async function save(format: 'share' | 'archive' | 'text' | 'vtt') {
    try { const result = await window.flow.exportMeetingNote(note.id, format, format === 'share' ? include : {}); if (result.exported) onMessage(`Saved ${result.name}.`); }
    catch (error) { setProblem(errorText(error, 'Could not save the file')); }
  }
  const privateOn = preview?.sections.some(section => section.private && section.included);
  return <section className="meeting-share" aria-label="Share this meeting">
    <div className="meeting-section-head"><h3>Share a summary</h3><button className="button button-quiet button-small" onClick={onClose}>Close</button></div>
    <p className="meeting-muted">Nothing is sent. Copy the text or save a file, then share it yourself.</p>
    <div className="meeting-share-options">{preview?.sections.filter(section => section.available).map(section => <label key={section.id}><input type="checkbox" checked={section.included} onChange={event => setInclude({ ...include, [section.id]: event.target.checked })}/>{section.label}{section.private && <small> private</small>}</label>)}</div>
    {privateOn && <p className="meeting-capture-hint" role="status">Private material is included. Check the preview before you share it.</p>}
    {preview?.warnings.map(warning => <p key={warning} className="meeting-capture-hint">{warning}</p>)}
    {problem && <p className="meeting-note-error" role="alert">{problem}</p>}
    <pre className="meeting-share-preview" tabIndex={0} aria-label="Preview">{preview ? (preview.empty ? 'There is no summary, decision or task to share yet.' : preview.text) : 'Preparing…'}</pre>
    <div className="meeting-share-actions"><button className="button" disabled={!preview || preview.empty} onClick={() => void window.flow.copyText(preview!.text).then(() => onMessage('Summary copied.')).catch(error => setProblem(errorText(error, 'Could not copy')))}>Copy summary</button><button className="button button-quiet" disabled={!preview || preview.empty} onClick={() => void save('share')}>Save summary</button></div>
    <div className="meeting-section-head"><h3>Keep a full copy</h3></div>
    <p className="meeting-muted">A full archive contains everything, including your notes, questions and the transcript. It has no audio.</p>
    <div className="meeting-share-actions"><button className="button button-quiet button-small" onClick={() => void save('archive')}>Full archive</button><button className="button button-quiet button-small" disabled={!note.transcript} onClick={() => void save('text')}>Transcript with times</button><button className="button button-quiet button-small" disabled={!note.segments?.some(line => !line.untimed)} onClick={() => void save('vtt')}>Captions (VTT)</button></div>
  </section>;
}
