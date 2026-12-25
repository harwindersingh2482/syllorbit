import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The files in tests/fixtures/profile-1.3.0 hold made-up data and were written
// by the released 1.3.0 code, not by hand.
const require = createRequire(import.meta.url);
const { createMeetingNotesStore } = require('../electron/meeting-notes-store.cjs');
const { createHistoryStore } = require('../electron/history-store.cjs');
const { createSettingsStore } = require('../electron/settings-store.cjs');
const { createPassageIndex } = require('../electron/passage-index.cjs');
const source = path.resolve(__dirname, 'fixtures/profile-1.3.0');
type Old = { id: string; title: string; thoughts: string; transcript: string; summary: string; recordingPath?: string; actions?: { id: string; done: boolean }[]; chat?: unknown[]; highlights?: { at: number }[]; followUp?: string; translation?: unknown };
let dir: string;
const file = (name: string) => path.join(dir, name);
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-upgrade-')); fs.cpSync(source, dir, { recursive: true }); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('a profile from 1.3.0', () => {
  it('keeps every note, id, task, mark, question, draft and translation', async () => {
    const raw = fs.readFileSync(file('meeting-notes.json'), 'utf8'), old = JSON.parse(raw) as Old[];
    const store = createMeetingNotesStore(file('meeting-notes.json'), fs.promises);
    const result = await store.migrate();
    expect(result).toMatchObject({ migrated: true, count: old.length, unreadable: 0 });
    // The untouched original stays beside the new file: this is the way back to 1.3.0.
    expect(fs.readFileSync(result.backup, 'utf8')).toBe(raw);
    const again = createMeetingNotesStore(file('meeting-notes.json'), fs.promises);
    expect(await again.migrate()).toMatchObject({ migrated: false });
    for (const before of old) {
      const after = await again.get(before.id);
      expect(after).toMatchObject({ id: before.id, title: before.title, thoughts: before.thoughts, transcript: before.transcript, summary: before.summary });
      expect(after.chat || []).toEqual(before.chat || []);
      expect((after.actions || []).map((item: { id: string; done: boolean }) => [item.id, item.done])).toEqual((before.actions || []).map(item => [item.id, item.done]));
      expect((after.highlights || []).map((item: { at: number }) => item.at)).toEqual((before.highlights || []).map(item => item.at));
      expect(after.followUp || '').toBe(before.followUp || '');
      expect(after.translation ?? null).toEqual(before.translation ?? null);
    }
    const launch = (await again.all()).find((note: Old) => note.title === 'Launch planning');
    expect(launch.parts).toHaveLength(1);
    expect(launch.parts[0].path).toBe(old.find(note => note.title === 'Launch planning')!.recordingPath);
    const index = createPassageIndex(); await index.sync(await again.all());
    expect(index.search('ਸ਼ੁੱਕਰਵਾਰ').hits).toHaveLength(1);
  });

  it('keeps dictation history and settings, and turns nothing new on', async () => {
    const before = JSON.parse(fs.readFileSync(file('settings.json'), 'utf8'));
    const settings = await createSettingsStore(file('settings.json'), fs.promises).get();
    for (const key of Object.keys(before)) expect(settings[key], key).toEqual(before[key]);
    expect(settings).toMatchObject({ meetingAutoStart: false, keepEverythingLocal: false, meetingAudioRule: 'keep' });
    // Computer sound used to be recorded without asking, so the next recording asks once.
    expect(settings.meetingComputerSound).toBe('ask');
    expect((await createHistoryStore(file('history.json'), fs.promises).list()).map((row: { text: string }) => row.text).sort()).toEqual(['Do not send ₹15,000. Make that ₹1,500.', 'Open src/ui/App.tsx.']);
  });
});
