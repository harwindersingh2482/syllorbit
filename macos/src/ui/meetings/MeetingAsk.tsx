import { useState } from 'react';
import Markdown from '../Markdown';
import { stampOf } from '../meeting-tools';

const SUGGESTED = ['What was this about?', 'What are the key takeaways?', 'What happened at the end?', 'List every action item.'];
const SUGGESTED_ALL = ['What are my open tasks this week?', 'What did we decide about pricing?', 'Which meetings mentioned the launch?'];

export type AskTurn = { question: string; answer: MeetingAnswer };
type Props = {
  scope: 'note' | 'all';
  turns: AskTurn[];
  providerName: string;
  busy: boolean;
  onAsk: (question: string, scope: { from?: string; to?: string }) => void;
  onOpen: (source: MeetingSource) => void;
};

/** Questions are answered from the user's own words, with each source shown. */
export default function MeetingAsk({ scope, turns, providerName, busy, onAsk, onOpen }: Props) {
  const [question, setQuestion] = useState('');
  const [range, setRange] = useState('');
  const from = range ? new Date(Date.now() - Number(range) * 86400000).toISOString() : undefined;
  const ask = () => { if (question.trim()) { onAsk(question.trim(), from ? { from } : {}); setQuestion(''); } };
  return <section className="meeting-ask" aria-label={scope === 'all' ? 'Ask all meetings' : 'Ask this meeting'}>
    <div className="meeting-chat" aria-live="polite">{turns.map((turn, index) => <article key={index} className="meeting-chat-turn">
      <p><strong>{turn.question}</strong></p>
      {turn.answer.noEvidence ? <p>{scope === 'all' ? 'None of your meetings' : 'Nothing in this meeting'} {scope === 'all' ? 'mention' : 'mentions'} {turn.answer.missing?.length ? `“${turn.answer.missing.join('”, “')}”` : 'that'}. Nothing was sent to the AI.</p> : <Markdown source={turn.answer.text}/>}
      {turn.answer.coverage?.complete === false && <small>Part of the meeting was not read for this answer.</small>}
      {(turn.answer.sources?.length || 0) > 0 && <ul className="meeting-source-list">{turn.answer.sources!.map((source, place) => <li key={`${source.noteId}-${place}`}><button className="moment-link" onClick={() => onOpen(source)}>{scope === 'all' ? `${source.title} · ` : ''}{Number.isFinite(source.start) ? stampOf(source.start!) : source.kind === 'thoughts' ? 'My notes' : 'Open'}</button>{source.quote && <q>{source.quote.slice(0, 220)}</q>}</li>)}</ul>}
    </article>)}</div>
    <div className="meeting-suggestions">{(scope === 'all' ? SUGGESTED_ALL : SUGGESTED).map(item => <button key={item} className="chip" onClick={() => setQuestion(item)}>{item}</button>)}</div>
    <label htmlFor="meeting-question">{scope === 'all' ? 'Ask all meetings' : 'Ask about this meeting'}</label>
    <textarea id="meeting-question" value={question} maxLength={2000} rows={2} onChange={event => setQuestion(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); ask(); } }}/>
    <div className="meeting-question-actions">
      {scope === 'all' ? <label className="meeting-range">From<select aria-label="Which meetings" value={range} onChange={event => setRange(event.target.value)}><option value="">All meetings</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></label> : <span/>}
      <small>{providerName ? `Only matching passages are sent to ${providerName}.` : scope === 'all' ? 'Lists of open tasks work without an AI. Other questions need one in Settings.' : 'Choose an AI in Settings to ask questions.'}</small>
      <button className="button" disabled={busy || !question.trim() || (!providerName && scope === 'note')} onClick={ask}>{busy ? 'Reading…' : 'Ask'}</button>
    </div>
  </section>;
}
