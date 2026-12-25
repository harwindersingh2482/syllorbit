// Small, pure helpers for the meeting notes page, kept apart so they can be tested.

export type Segment = { start: number; end: number; text: string; speaker?: string };

type TranscriptionLike = { text: string; segments?: Segment[] };

/** Turns segment timings into readable "[mm:ss] text" lines, grouping short segments. */
export function formatMeetingTranscript(result: TranscriptionLike, offsetSeconds = 0): string {
  const segments = Array.isArray(result.segments) ? result.segments.filter(item => item && typeof item.text === 'string' && item.text.trim() && Number.isFinite(item.start)) : [];
  if (!segments.length) return result.text.trim();
  const lines: string[] = [];
  let current: { start: number; text: string } | null = null;
  const flush = (item: { start: number; text: string }) => lines.push(`[${stampOf(item.start + offsetSeconds)}] ${item.text}`);
  for (const segment of segments) {
    if (!current) { current = { start: segment.start, text: segment.text.trim() }; continue; }
    const sentenceEnded = /[.!?]$/.test(current.text);
    if (segment.start - current.start >= 30 || (sentenceEnded && current.text.length > 220)) { flush(current); current = { start: segment.start, text: segment.text.trim() }; }
    else current.text = `${current.text} ${segment.text.trim()}`;
  }
  if (current) flush(current);
  return lines.join('\n');
}

/** The live preview favours a small, fast model; the final pass uses the chosen one. */
export function pickLiveModel(downloaded: string[], chosen: string): string {
  for (const id of ['base', 'tiny', 'small']) if (downloaded.includes(id)) return id;
  return downloaded.includes(chosen) ? chosen : '';
}

export function stampOf(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60).toString().padStart(2, '0');
  const secs = (total % 60).toString().padStart(2, '0');
  return hours ? `${hours}:${minutes}:${secs}` : `${minutes}:${secs}`;
}

export function audioMimeFor(path: string) {
  const ext = path.toLowerCase().split('.').pop() || '';
  return ({ webm: 'audio/webm', ogg: 'audio/ogg', wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', flac: 'audio/flac', mp4: 'video/mp4', mov: 'video/quicktime', mkv: 'video/webm' } as Record<string, string>)[ext] || 'audio/webm';
}

export const TEMPLATE_OPTIONS: { id: MeetingTemplate; label: string }[] = [
  { id: 'general', label: 'General meeting' },
  { id: 'one-on-one', label: '1-on-1' },
  { id: 'standup', label: 'Standup' },
  { id: 'sales', label: 'Sales / customer call' },
  { id: 'interview', label: 'Interview' },
  { id: 'lecture', label: 'Lecture / class' },
];

export const TRANSLATE_LANGUAGES = ['English', 'Hindi', 'Punjabi', 'Urdu', 'Spanish', 'French', 'German', 'Portuguese', 'Arabic', 'Chinese', 'Japanese', 'Korean', 'Italian', 'Russian', 'Bengali', 'Tamil', 'Telugu', 'Marathi', 'Gujarati'];
