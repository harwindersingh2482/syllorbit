import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createShortcutController } = require('../electron/shortcut-controller.cjs') as {
  createShortcutController: (options: Record<string, unknown>) => {
    start: (mode: string, behavior?: 'hold'|'toggle') => boolean;
    stop: () => void;
    status: () => { shortcut:string|null; mode:string|null; helperRunning:boolean; registered:boolean; held:boolean };
    setOutputMuted: (muted:boolean)=>boolean;
  };
};

// Newer Node versions return one write per read, older ones all of them.
const written = (stream: { read: () => unknown }) => { let text = ''; for (let part = stream.read(); part !== null; part = stream.read()) text += String(part); return text; };

describe('global shortcut controller', () => {
  let child: EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: ReturnType<typeof vi.fn>; exitCode?:number|null };
  let shortcuts: Map<string, () => void>;
  let events: unknown[];
  let unregister: ReturnType<typeof vi.fn>;
  let spawn: ReturnType<typeof vi.fn>;
  let intervals: Map<number, () => void>;
  let now: number;
  let setTimeoutFn: ReturnType<typeof vi.fn>;
  let clearTimeoutFn: ReturnType<typeof vi.fn>;
  let controller: ReturnType<typeof createShortcutController>;

  beforeEach(() => {
    child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
    shortcuts = new Map();
    events = [];
    unregister = vi.fn((accelerator: string) => shortcuts.delete(accelerator));
    spawn = vi.fn(() => child);
    intervals = new Map();
    now = 1000;
    const fallbackTimer = { unref: vi.fn() };
    setTimeoutFn = vi.fn(() => fallbackTimer);
    clearTimeoutFn = vi.fn();
    controller = createShortcutController({
      globalShortcut: {
        register: vi.fn((accelerator: string, callback: () => void) => {
          shortcuts.set(accelerator, callback);
          return true;
        }),
        unregister,
        isRegistered: vi.fn((accelerator: string) => shortcuts.has(accelerator)),
      },
      spawn,
      setInterval: vi.fn((callback: () => void) => { const id = intervals.size + 1; intervals.set(id, callback); return id; }),
      clearInterval: vi.fn((id: number) => intervals.delete(id)),
      now: () => now,
      setTimeoutFn,
      clearTimeoutFn,
      helperPath: 'hook.exe',
      emit: (event: unknown) => events.push(event),
    });
  });

  it('forwards only Caps Lock key down/up events from the isolated hook helper', () => {
    expect(controller.start('CapsLock')).toBe(true);
    expect(spawn).toHaveBeenCalledWith('hook.exe', [], expect.objectContaining({ windowsHide: true }));
    child.stdout.write('{"type":"down"}\n{"type":"other","key":"secret"}\n{"type":"up"}\n');
    expect(events).toEqual([{ type: 'down' }, { type: 'up', reason: 'physical-key-up' }]);
    controller.stop();
    expect(child.stdin.writableEnded).toBe(true);
  });

  it('forwards the dedicated Shift+Caps AI-command toggle event from the isolated hook helper', () => {
    expect(controller.start('CapsLock')).toBe(true);
    child.stdout.write('{"type":"command-toggle"}\n');
    expect(events).toEqual([{ type: 'command-toggle' }]);
    controller.stop();
  });

  it('registers the alternative global toggle shortcut and unregisters it on stop', () => {
    expect(controller.start('Control+Shift+Space')).toBe(true);
    shortcuts.get('Control+Shift+Space')?.();
    expect(events).toEqual([{ type: 'toggle' }]);
    controller.stop();
    expect(unregister).toHaveBeenCalledWith('Control+Shift+Space');
  });

  it('sends reversible system-audio mute commands through the Caps Lock helper', () => {
    expect(controller.start('CapsLock')).toBe(true);
    expect(controller.setOutputMuted(true)).toBe(true);
    expect(controller.setOutputMuted(false)).toBe(true);
    expect(written(child.stdin)).toContain('audio-mute\naudio-restore\n');
    controller.stop();
  });

  it('starts a separate audio helper for toggle shortcuts and restores on shutdown', () => {
    expect(controller.start('Control+Shift+Space')).toBe(true);
    expect(spawn).toHaveBeenCalledWith('hook.exe', ['--audio-only'], expect.objectContaining({ windowsHide: true }));
    expect(controller.setOutputMuted(true)).toBe(true);
    expect(controller.setOutputMuted(false)).toBe(true);
    expect(written(child.stdin)).toContain('audio-mute\naudio-restore\n');
    controller.stop();
    expect(child.stdin.writableEnded).toBe(true);
  });

  it('ignores rapid duplicate toggle callbacks from key repeat', () => {
    expect(controller.start('Alt+F12', 'toggle')).toBe(true);
    const callback = shortcuts.get('Alt+F12')!;
    callback();
    now += 80;
    callback();
    now += 500;
    callback();
    expect(events).toEqual([{ type: 'toggle' }, { type: 'toggle' }]);
  });

  it('reports helper, hold and global registration state for diagnostics', () => {
    expect(controller.start('CapsLock')).toBe(true);
    child.exitCode = null;
    child.stdout.write('{"type":"down"}\n');
    expect(controller.status()).toMatchObject({ shortcut: 'CapsLock', mode: 'hold', helperRunning: true, registered: true, held: true });
    controller.stop();
    expect(controller.status()).toMatchObject({ shortcut: null, mode: null, helperRunning: false, registered: false, held: false });
  });

  it('rejects unapproved shortcut values', () => {
    expect(() => controller.start('Alt+F12', 'hold')).toThrow(/unsupported shortcut/i);
  });

  it('ignores repeated key-downs, recovers a missed key-up using heartbeat timeout, then allows a new hold', () => {
    expect(controller.start('CapsLock')).toBe(true);
    child.stdout.write('{"type":"down","capsLockEnabled":true}\n{"type":"down"}\n');
    expect(events).toEqual([{ type: 'down', capsLockEnabled: true }]);
    now += 2000;
    intervals.values().next().value?.();
    expect(events).toEqual([{ type: 'down', capsLockEnabled: true }, { type: 'up', reason: 'key-up-not-observed' }]);
    child.stdout.write('{"type":"down"}\n{"type":"held"}\n{"type":"up"}\n');
    expect(events.slice(-2)).toEqual([{ type: 'down' }, { type: 'up', reason: 'physical-key-up' }]);
  });

  it('reports accelerator conflict and leaves no shortcut registered', () => {
    const conflict = createShortcutController({
      globalShortcut: { register: vi.fn(() => false), unregister: vi.fn(), isRegistered: vi.fn(() => true) },
      spawn, helperPath: 'hook.exe', emit: (event: unknown) => events.push(event),
    });
    expect(() => conflict.start('Alt+F12', 'toggle')).toThrow(/conflict|unsupported/i);
  });

  it('releases a held shortcut and watchdog on shutdown', () => {
    controller.start('CapsLock');
    child.stdout.write('{"type":"down"}\n');
    controller.stop();
    expect(events.at(-1)).toEqual({ type: 'up', reason: 'shortcut-stopped' });
    expect(child.stdin.writableEnded).toBe(true);
    expect(child.kill).not.toHaveBeenCalled();
    expect(setTimeoutFn).toHaveBeenCalledOnce();
    expect(intervals.size).toBe(0);
  });

  it('releases an active hold and stops its watchdog if the native helper errors', () => {
    controller.start('CapsLock');
    child.stdout.write('{"type":"down"}\n');
    child.emit('error', new Error('helper launch failed'));
    expect(events).toEqual([{ type: 'down' }, { type: 'up', reason: 'hook-error' }, { type: 'error', message: 'Caps Lock hook unavailable: helper launch failed' }]);
    expect(intervals.size).toBe(0);
    child.emit('close', 1);
    expect(events).toHaveLength(3);
  });

  it('starts the helper on a mouse button and holds to dictate', () => {
    expect(controller.start('MouseBack', 'hold')).toBe(true);
    expect(spawn).toHaveBeenCalledWith('hook.exe', ['--mouse', 'back'], expect.objectContaining({ windowsHide: true }));
    expect(shortcuts.size).toBe(0);
    child.stdout.write('{"type":"down"}\n{"type":"up"}\n{"type":"command-toggle"}\n');
    expect(events).toEqual([{ type: 'down' }, { type: 'up', reason: 'physical-key-up' }, { type: 'command-toggle' }]);
    expect(controller.status()).toMatchObject({ shortcut: 'MouseBack', mode: 'hold', registered: true });
    controller.stop();
  });

  it('turns a mouse button press into a toggle when the mode is toggle', () => {
    expect(controller.start('MouseMiddle', 'toggle')).toBe(true);
    expect(spawn).toHaveBeenCalledWith('hook.exe', ['--mouse', 'middle'], expect.objectContaining({ windowsHide: true }));
    child.stdout.write('{"type":"down"}\n{"type":"held"}\n{"type":"up"}\n');
    expect(events).toEqual([{ type: 'toggle' }]);
    expect(controller.status()).toMatchObject({ shortcut: 'MouseMiddle', mode: 'toggle', registered: true });
    controller.stop();
  });
});
