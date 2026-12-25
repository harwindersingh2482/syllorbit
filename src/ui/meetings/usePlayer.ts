import { useEffect, useRef, useState } from 'react';
import { audioMimeFor } from '../meeting-tools';
import { errorText } from '../syllorbit-api';

export type PlayerState = { url: string; partId: string; sequence: number; start: number; end: number } | null;

/**
 * Plays a meeting that may be made of several recordings. Times are always
 * meeting times; the right file and the place inside it are worked out here.
 */
export function usePlayer(noteId: string, onProblem: (message: string) => void) {
  const [source, setSource] = useState<PlayerState>(null);
  const [at, setAt] = useState<number | null>(null);
  const element = useRef<HTMLAudioElement | null>(null);
  const seek = useRef<number | null>(null);
  const request = useRef(0);
  const measuring = useRef<ReturnType<typeof setTimeout> | null>(null);

  function stop() { request.current += 1; measured(); seek.current = null; element.current?.pause?.(); setSource(old => { if (old) URL.revokeObjectURL(old.url); return null; }); setAt(null); }
  useEffect(() => stop, [noteId]);

  function apply(audio: HTMLAudioElement, local: number) { seek.current = null; audio.currentTime = local; void audio.play()?.catch?.(() => undefined); }
  const measured = () => { if (measuring.current) clearTimeout(measuring.current); measuring.current = null; };
  // A recording written piece by piece does not say how long it is, which leaves
  // the seek bar without an end. Jumping past the end makes the player find out.
  function ready() {
    const audio = element.current;
    if (!audio || measuring.current) return;
    if (audio.duration !== Infinity) { if (seek.current !== null) apply(audio, seek.current); return; }
    measuring.current = setTimeout(begun, 2000);
    audio.currentTime = 1e7;
  }
  function begun() { if (!measuring.current || !element.current) return; measured(); apply(element.current, seek.current ?? 0); }
  // Before the file's header is read a jump would be ignored, so it waits.
  function begin(local: number) { const audio = element.current; if (audio && audio.readyState >= 1 && !measuring.current) apply(audio, local); else seek.current = local; }

  async function play(position: number) {
    if (!noteId) return;
    if (source && position >= source.start && position < source.end) { begin(position - source.start); return; }
    const mine = ++request.current;
    try {
      const reply = await window.flow.meetingAudio({ id: noteId, at: position });
      if (mine !== request.current) return;
      if (!reply.available) { onProblem(reply.reason); return; }
      const url = URL.createObjectURL(new Blob([reply.bytes as unknown as BlobPart], { type: audioMimeFor(`a.${reply.extension}`) }));
      seek.current = reply.local;
      setSource(old => { if (old) URL.revokeObjectURL(old.url); return { url, partId: reply.partId, sequence: reply.sequence, start: reply.start, end: reply.end }; });
    } catch (error) { if (mine === request.current) onProblem(errorText(error, 'Could not play this recording')); }
  }

  return {
    source, at, play, stop,
    audioProps: {
      ref: (node: HTMLAudioElement | null) => { element.current = node; },
      src: source?.url,
      onLoadedMetadata: ready,
      onDurationChange: () => { if (Number.isFinite(element.current?.duration)) begun(); },
      onTimeUpdate: () => { if (source && element.current && !measuring.current) setAt(source.start + element.current.currentTime); },
      // A meeting that was continued plays on into its next recording.
      onEnded: () => { if (source && Number.isFinite(source.end)) setAt(null); },
    },
  };
}
