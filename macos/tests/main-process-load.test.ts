import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const electronDir = path.resolve(__dirname, '..', 'electron');

// Loads main.cjs the way Electron does, with a stand-in for the Electron API.
// Catches a name used before it is defined, which a syntax check cannot see.
const loader = `
const Module = require('node:module'); const original = Module._load;
const anything = () => new Proxy(function () {}, { get: (_t, key) => key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : anything(), apply: () => anything(), construct: () => anything(), set: () => true });
const app = new Proxy({ isPackaged: false, setName() {}, setPath() {}, getPath: () => process.env.HARVIONYX_TEST_USER_DATA, getVersion: () => '0.0.0', requestSingleInstanceLock: () => true, whenReady: () => new Promise(() => {}), on() { return app; }, once() { return app; } }, { get: (target, key) => key in target ? target[key] : anything() });
const handled = []; const ipcMain = { handle: name => handled.push(name), on: name => handled.push(name), removeHandler() {} };
const electron = new Proxy({ app, ipcMain }, { get: (target, key) => key in target ? target[key] : anything() });
Module._load = function (name, ...rest) { return name === 'electron' ? electron : original.call(this, name, ...rest); };
require(process.argv[1]);
setTimeout(() => { process.stdout.write(JSON.stringify(handled), () => process.exit(0)); }, 50);
`;

describe('the main process file', () => {
  it('loads from top to bottom', () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-load-'));
    try {
      const out = execFileSync(process.execPath, ['-e', loader, path.join(electronDir, 'main.cjs')], { encoding: 'utf8', env: { ...process.env, HARVIONYX_TEST_USER_DATA: profile }, timeout: 20000 });
      expect(JSON.parse(out)).toContain('text:insert');
    } finally { fs.rmSync(profile, { recursive: true, force: true }); }
  }, 25000);

  it('answers every request the window can send', () => {
    const sources = fs.readdirSync(electronDir).filter(name => name.endsWith('.cjs') && !name.includes('preload')).map(name => fs.readFileSync(path.join(electronDir, name), 'utf8')).join('\n');
    const preload = fs.readFileSync(path.join(electronDir, 'preload.cjs'), 'utf8');
    const asked = [...new Set([...preload.matchAll(/ipcRenderer\.(?:invoke|send)\(\s*'([^']+)'/g)].map(match => match[1]))];
    expect(asked.length).toBeGreaterThan(80);
    // Update requests are registered in a loop as `updates:${name}`.
    expect(asked.filter(channel => !sources.includes(`'${channel}'`) && !channel.startsWith('updates:'))).toEqual([]);
  });
});
