import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSettingsStore } = require('../electron/settings-store.cjs') as {
  createSettingsStore: (filePath: string, io: Record<string, unknown>) => {
    get: () => Promise<Record<string, unknown>>;
    update: (patch: Record<string, unknown>) => Promise<Record<string, unknown>>;
    problem: () => Promise<{ kind: string; copy: string } | null>;
  };
};

describe('application settings store', () => {
  let files: Map<string, string>;
  let store: ReturnType<typeof createSettingsStore>;
  let held: boolean;

  beforeEach(() => {
    files = new Map();
    held = false;
    const io = {
      mkdir: vi.fn(async () => undefined),
      readFile: vi.fn(async (name: string) => {
        if (held) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        if (!files.has(name)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        return files.get(name)!;
      }),
      writeFile: vi.fn(async (name: string, value: string, options?: { flag?: string }) => {
        if (options?.flag === 'wx' && files.has(name)) throw Object.assign(new Error('exists'), { code: 'EEXIST' });
        files.set(name, value);
      }),
      rename: vi.fn(async (from: string, to: string) => { files.set(to, files.get(from)!); files.delete(from); }),
    };
    store = createSettingsStore('settings.json', io);
  });

  it('recovers malformed settings without replacing the original until a validated update', async () => {
    const damaged = '{"broken":';
    files.set('settings.json', damaged);
    expect(await store.get()).toMatchObject({ shortcut: 'CapsLock', saveRecordings: false, retentionDays: 0, keepEverythingLocal: true });
    expect(files.get('settings.json')).toBe(damaged);
    await expect(store.update({ theme: 'neon' })).rejects.toThrow(/theme/i);
    expect(files.size).toBe(1);
    await store.update({ theme: 'light' });
    expect(await store.get()).toMatchObject({ theme: 'light', keepEverythingLocal: true });
    const backups = [...files].filter(([key]) => key.startsWith('settings.json.recovery-'));
    expect(backups.map(([, value]) => value)).toEqual([damaged]);
  });

  it('recovers unsupported values while preserving valid independent preferences', async () => {
    const saved = { theme: 'future-theme', vocabulary: ['Harvionyx'], shortcut: 'F8', shortcutMode: 'toggle', language: 'en', retentionDays: 13 };
    files.set('settings.json', JSON.stringify(saved));
    expect(await store.get()).toMatchObject({ theme: 'system', vocabulary: ['Harvionyx'], shortcut: 'F8', shortcutMode: 'toggle', language: 'en', retentionDays: 0 });
    expect(files.get('settings.json')).toBe(JSON.stringify(saved));
  });

  it('recovers non-object JSON without enabling destructive retention', async () => {
    files.set('settings.json', '[]');
    expect(await store.get()).toMatchObject({ retentionDays: 0, meetingAudioRule: 'keep', meetingDeleteAudio: false });
    expect(files.get('settings.json')).toBe('[]');
  });

  it('opens with safe defaults on a read failure and refuses to overwrite unreadable settings', async () => {
    const writeFile = vi.fn();
    const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
    const unreadable = createSettingsStore('settings.json', { readFile: async () => { throw denied; }, writeFile, mkdir: vi.fn(), rename: vi.fn() });
    expect(await unreadable.get()).toMatchObject({ saveRecordings: false, keepEverythingLocal: true, retentionDays: 0 });
    await expect(unreadable.update({ theme: 'light' })).rejects.toThrow(/denied/);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('keeps the original exact bytes if a recovery backup cannot be created', async () => {
    const bytes = Buffer.from([0xff, 0xfe, 0x7b]);
    const writeFile = vi.fn(async () => { throw new Error('backup denied'); });
    const rename = vi.fn();
    const damaged = createSettingsStore('settings.json', { readFile: async () => bytes, writeFile, mkdir: vi.fn(), rename });
    expect(await damaged.get()).toMatchObject({ keepEverythingLocal: true, retentionDays: 0 });
    await expect(damaged.update({ theme: 'light' })).rejects.toThrow(/backup denied/);
    expect(writeFile).toHaveBeenCalledWith(expect.stringMatching(/^settings.json.recovery-/), bytes, { flag: 'wx', flush: true });
    expect(rename).not.toHaveBeenCalled();
  });

  it('never resets a valid choice because a different one is damaged', async () => {
    const saved = { theme: 'future-theme', saveHistory: true, saveRecordings: true, retentionDays: 30, meetingAudioRule: 'after-notes', transcriptionEngine: 'cloud', transcriptionProviderId: 'own-speech', aiProviderId: 'own-ai', checkForUpdates: true, launchAtLogin: true, keepEverythingLocal: false, addedInALaterVersion: 5 };
    files.set('settings.json', JSON.stringify(saved));
    expect(await store.get()).toMatchObject({ ...saved, theme: 'system' });
    expect(await store.problem()).toMatchObject({ kind: 'values' });
  });

  it('uses the careful value for a damaged switch, never an online or automatic one', async () => {
    files.set('settings.json', JSON.stringify({ keepEverythingLocal: 'no', contextToAI: 'yes', launchAtLogin: 1, autoDownload: 'true', meetingAutoStart: 'on', transcriptionEngine: 'online', aiProviderId: { id: 'x' }, retentionDays: -5, meetingAudioRule: 'delete' }));
    expect(await store.get()).toMatchObject({ keepEverythingLocal: true, contextToAI: false, launchAtLogin: false, autoDownload: false, meetingAutoStart: false, transcriptionEngine: 'local', aiProviderId: '', retentionDays: 0, meetingAudioRule: 'keep' });
  });

  it('drops only the damaged entries of a list and the damaged part of a style', async () => {
    files.set('settings.json', JSON.stringify({ vocabulary: ['Harvionyx', 7, 'x'.repeat(81), 'n8n'], snippets: [{ trigger: 'sig', expansion: 'Kind regards' }, { trigger: '' }], replacements: 'none', appStyles: { work: 'casual', email: 'shouting' } }));
    expect(await store.get()).toMatchObject({ vocabulary: ['Harvionyx', 'n8n'], snippets: [{ trigger: 'sig', expansion: 'Kind regards' }], replacements: [], appStyles: { work: 'casual', email: 'formal' } });
  });

  it.each([['empty', ''], ['zeros left by a power cut', '\0\0\0\0'], ['null', 'null'], ['text', '"settings"'], ['cut off', '{"theme":"dark","vocab']])('starts from a file that is %s, keeps history and stays offline', async (_name, content) => {
    files.set('settings.json', content);
    expect(await store.get()).toMatchObject({ saveHistory: true, retentionDays: 0, meetingAudioRule: 'keep', keepEverythingLocal: true, transcriptionEngine: 'local', launchAtLogin: false, checkForUpdates: false });
    expect((await store.problem())!.kind).toBe('damaged');
    expect(files.get('settings.json')).toBe(content);
  });

  it('reads a file saved by an editor that adds a byte order mark', async () => {
    files.set('settings.json', '\uFEFF{"theme":"light"}');
    expect(await store.get()).toMatchObject({ theme: 'light' });
    expect(await store.problem()).toBeNull();
  });

  it('makes one copy however often it is tried, and says where it is', async () => {
    files.set('settings.json', '{"broken":');
    const first = (await store.problem())!;
    expect(await store.problem()).toEqual(first);
    expect(files.get(first.copy)).toBe('{"broken":');
    await store.update({});
    expect([...files.keys()].filter(name => name.includes('.recovery-'))).toEqual([first.copy]);
    expect(await store.problem()).toBeNull();
  });

  it('does not take a half-written copy for a full one', async () => {
    files.set('settings.json', '{"broken":');
    const { copy } = (await store.problem())!;
    files.set(copy, '{"br');
    await store.update({ theme: 'light' });
    expect(files.get(copy)).toBe('{"br');
    expect(files.get(copy.replace(/\.json$/, '-1.json'))).toBe('{"broken":');
  });

  it('keeps using the real settings while another program holds the file', async () => {
    await store.update({ vocabulary: ['Harvionyx'], theme: 'light' });
    held = true;
    expect(await store.get()).toMatchObject({ vocabulary: ['Harvionyx'], theme: 'light', keepEverythingLocal: false });
    await expect(store.update({ theme: 'dark' })).rejects.toThrow(/busy/);
    held = false;
    expect(await store.get()).toMatchObject({ vocabulary: ['Harvionyx'], theme: 'light' });
  });

  it('copies a good file before a list built on stand-in values replaces it', async () => {
    const good = JSON.stringify({ vocabulary: ['Harvionyx', 'n8n'] });
    files.set('settings.json', good);
    held = true;
    expect(await store.get()).toMatchObject({ vocabulary: [], keepEverythingLocal: true });
    expect(await store.problem()).toEqual({ kind: 'unreadable', copy: '' });
    held = false;
    await store.update({ vocabulary: ['new word'] });
    expect([...files].filter(([name]) => name.includes('.recovery-')).map(([, value]) => value)).toEqual([good]);
  });

  it('persists language, formatting, theme, and custom vocabulary through validated updates', async () => {
    await store.update({ language: 'en', formatting: 'clean', theme: 'light', vocabulary: ['Whisper', 'Harvionyx'] });
    const loaded = await store.get();
    expect(loaded).toMatchObject({ language: 'en', formatting: 'clean', theme: 'light', vocabulary: ['Whisper', 'Harvionyx'], shortcut: 'CapsLock' });
  });

  it('rejects unknown settings and bounds user supplied vocabulary', async () => {
    await expect(store.update({ apiKey: 'secret' })).rejects.toThrow(/unsupported settings/i);
    await expect(store.update({ vocabulary: ['x'.repeat(81)] })).rejects.toThrow(/vocabulary/i);
    await expect(store.update({ language: 'unknown-language' })).rejects.toThrow(/language/i);
  });

  it('persists hold or toggle mode with a custom accelerator', async () => {
    await store.update({ shortcut: 'Alt+F12', shortcutMode: 'toggle' });
    expect(await store.get()).toMatchObject({ shortcut: 'Alt+F12', shortcutMode: 'toggle' });
    await expect(store.update({ shortcut: 'CapsLock', shortcutMode: 'toggle' })).rejects.toThrow(/shortcut/i);
  });

  it('persists Windows startup, tray, and idle floating bar preferences', async () => {
    const result = await store.update({ launchAtLogin: true, closeToTray: false, showFloatingBarAtRest: true });
    expect(result).toMatchObject({ launchAtLogin: true, closeToTray: false, showFloatingBarAtRest: true });
    expect(await store.get()).toMatchObject({ launchAtLogin: true, closeToTray: false, showFloatingBarAtRest: true });
    await expect(store.update({ showFloatingBarAtRest: 'yes' })).rejects.toThrow(/background behavior/i);
  });

  it('defaults system audio mute on during recording and preserves the reversible user choice', async () => {
    expect(await store.get()).toMatchObject({ muteSystemAudioWhileRecording: true });
    await store.update({ muteSystemAudioWhileRecording: false });
    expect(await store.get()).toMatchObject({ muteSystemAudioWhileRecording: false });
    await expect(store.update({ muteSystemAudioWhileRecording: 'yes' })).rejects.toThrow(/background behavior/i);
  });

  it('keeps spoken AI command mode opt-in and persists the user choice', async () => {
    expect(await store.get()).toMatchObject({ aiCommandShortcutEnabled: false });
    await store.update({ aiCommandShortcutEnabled: true });
    expect(await store.get()).toMatchObject({ aiCommandShortcutEnabled: true });
    await expect(store.update({ aiCommandShortcutEnabled: 'yes' })).rejects.toThrow(/AI command shortcut/i);
  });

  it('defaults emoji conversion on and validates the command silence timeout', async () => {
    expect(await store.get()).toMatchObject({ spokenEmojisEnabled: true, aiCommandSilenceSeconds: 3 });
    await store.update({ spokenEmojisEnabled: false, aiCommandSilenceSeconds: 5 });
    expect(await store.get()).toMatchObject({ spokenEmojisEnabled: false, aiCommandSilenceSeconds: 5 });
    await expect(store.update({ aiCommandSilenceSeconds: 4 })).rejects.toThrow(/silence/i);
  });

  it('migrates previously saved toggle accelerators without resetting them', async () => {
    files.set('settings.json', JSON.stringify({ shortcut: 'Control+Shift+Space' }));
    expect(await store.get()).toMatchObject({ shortcut: 'Control+Shift+Space', shortcutMode: 'toggle' });
  });

  it('persists floating bar position and custom shortcut key preferences', async () => {
    const updated = await store.update({
      floatingBarPosition: { x: 350, y: 120 },
      dictationShortcutKey: 'F8',
      aiCommandShortcutKey: 'Alt+F8',
    });
    expect(updated).toMatchObject({
      floatingBarPosition: { x: 350, y: 120 },
      dictationShortcutKey: 'F8',
      aiCommandShortcutKey: 'Alt+F8',
    });
    await expect(store.update({ floatingBarPosition: 'invalid' })).rejects.toThrow(/floating bar position/i);
    await expect(store.update({ dictationShortcutKey: 'x'.repeat(81) })).rejects.toThrow(/dictation shortcut key/i);
    await expect(store.update({ aiCommandShortcutKey: 'x'.repeat(81) })).rejects.toThrow(/AI command shortcut key/i);
  });
});

describe('Syllorbit privacy defaults and upgrade behaviour', () => {
  function memoryStore(initial?: Record<string, unknown>) {
    const files = new Map<string, string>();
    if (initial) files.set('settings.json', JSON.stringify(initial));
    const io = {
      mkdir: async () => undefined,
      readFile: async (name: string) => { if (!files.has(name)) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return files.get(name)!; },
      writeFile: async (name: string, value: string) => { files.set(name, value); },
      rename: async (from: string, to: string) => { files.set(to, files.get(from)!); files.delete(from); },
    };
    return { store: createSettingsStore('settings.json', io), files };
  }

  it('a fresh install keeps no audio, follows the system theme and stays fully local', async () => {
    const settings = await memoryStore().store.get();
    expect(settings).toMatchObject({ saveRecordings: false, saveHistory: true, retentionDays: 0, theme: 'system', transcriptionEngine: 'local', aiProviderId: '', transcriptionProviderId: '', launchAtLogin: false });
  });

  it('an existing Harvionyx Flow user keeps the behaviour they had before the upgrade', async () => {
    const settings = await memoryStore({ shortcut: 'CapsLock', vocabulary: ['Harvionyx'] }).store.get();
    expect(settings).toMatchObject({ saveRecordings: true, theme: 'dark', saveHistory: true, retentionDays: 0 });
    const explicit = await memoryStore({ saveRecordings: false, theme: 'light' }).store.get();
    expect(explicit).toMatchObject({ saveRecordings: false, theme: 'light' });
  });

  it('keeps the legacy behaviour after an existing user changes an unrelated setting', async () => {
    const { store } = memoryStore({ shortcut: 'CapsLock' });
    await store.update({ language: 'en' });
    expect(await store.get()).toMatchObject({ saveRecordings: true, theme: 'dark' });
  });

  it('validates the new privacy and appearance settings', async () => {
    const { store } = memoryStore();
    await expect(store.update({ theme: 'system', saveHistory: false, retentionDays: 30 })).resolves.toMatchObject({ theme: 'system', saveHistory: false, retentionDays: 30 });
    await expect(store.update({ retentionDays: 13 })).rejects.toThrow(/retention/i);
    await expect(store.update({ saveHistory: 'no' })).rejects.toThrow(/history/i);
    await expect(store.update({ theme: 'neon' })).rejects.toThrow(/theme/i);
  });
});
