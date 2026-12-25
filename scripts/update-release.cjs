'use strict';
// Release signing for Syllorbit updates.
//
//   node scripts/update-release.cjs init            make the release key once (kept outside the repository)
//   node scripts/update-release.cjs check           confirm both apps pin the same public key and version
//   node scripts/update-release.cjs sign [folder]   sign the packages in the folder and write SHA256SUMS.txt
//   node scripts/update-release.cjs verify [folder] confirm all three packages match their signed records
//   node scripts/update-release.cjs published       download the public release the way the app does and verify it
//
// The private key never leaves the release owner's computer. It is read from
// SYLLORBIT_SIGNING_KEY, or from .syllorbit-signing/release-private.pem in the
// user's home folder. Only the public half is committed, inside both apps.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { filename, proof, validate, digest, createService } = require('../electron/updater.cjs');

const root = path.resolve(__dirname, '..');
const version = require('../package.json').version;
const secret = process.env.SYLLORBIT_SIGNING_KEY || path.join(os.homedir(), '.syllorbit-signing', 'release-private.pem');
const pins = ['electron', 'macos/electron'].map(folder => path.join(root, folder, 'update-public.pem'));
const TARGETS = [['win32', 'x64'], ['darwin', 'arm64'], ['darwin', 'x64']];
const pem = key => key.export({ type: 'spki', format: 'pem' }).toString().trim();
const sha256 = async file => (await digest(file)).digest('hex');

function pinnedKey() {
  const keys = pins.map(file => crypto.createPublicKey(fs.readFileSync(file)));
  if (keys[0].asymmetricKeyType !== 'ed25519' || pem(keys[0]) !== pem(keys[1])) throw new Error('The two apps pin different release keys.');
  return keys[0];
}

function check() {
  pinnedKey();
  const versions = ['package.json', 'package-lock.json', 'macos/package.json', 'macos/package-lock.json'].map(file => require(path.join(root, file)).version);
  if (versions.some(value => value !== version)) throw new Error(`Version numbers differ: ${versions.join(', ')}`);
  if (path.resolve(secret).startsWith(root + path.sep)) throw new Error('The private key must be kept outside the repository.');
  // A private key must never be committed. The marker is assembled here so this file does not match itself.
  const marker = ['-----BEGIN', '.*PRIVATE KEY-----'].join(' ');
  let leaked = '';
  try { leaked = execFileSync('git', ['grep', '-l', '--untracked', '-e', marker], { cwd: root, encoding: 'utf8' }).trim(); } catch { /* git grep exits 1 when nothing matches. */ }
  if (leaked) throw new Error(`Private key material found in the repository: ${leaked.split('\n').join(', ')}`);
}

function init() {
  if (!fs.existsSync(secret)) {
    if (pins.some(file => fs.existsSync(file))) throw new Error('The apps already pin a release key. Restore its private half from your backup; a new key could not sign updates for existing installs.');
    fs.mkdirSync(path.dirname(secret), { recursive: true, mode: 0o700 });
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    fs.writeFileSync(secret, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
  }
  const publicKey = crypto.createPublicKey(crypto.createPrivateKey(fs.readFileSync(secret)));
  for (const file of pins) if (!fs.existsSync(file)) fs.writeFileSync(file, `${pem(publicKey)}\n`, { flag: 'wx' });
  if (pem(pinnedKey()) !== pem(publicKey)) throw new Error('The private key does not match the key the apps pin.');
  console.log(`Release key ready. Private half (back it up, never share it): ${secret}`);
  console.log('Commit electron/update-public.pem and macos/electron/update-public.pem before building.');
}

// The GPL and LGPL parts in the apps may only be offered together with their source.
const sourcePackage = `Syllorbit-${version}-source-of-bundled-parts.zip`;
const releaseFiles = () => [`Syllorbit-${version}-Setup.exe`, sourcePackage, ...TARGETS.flatMap(([platform, arch]) => { const name = filename(version, platform, arch); return [name, `${name}.json`]; })];

async function writeChecksums(folder) {
  const lines = [];
  for (const name of releaseFiles()) if (fs.existsSync(path.join(folder, name))) lines.push(`${await sha256(path.join(folder, name))}  ${name}`);
  fs.writeFileSync(path.join(folder, 'SHA256SUMS.txt'), `${lines.join('\n')}\n`);
  console.log(`Wrote SHA256SUMS.txt (${lines.length} files)`);
}

async function sign(folder) {
  check();
  if (!fs.existsSync(path.join(folder, sourcePackage))) throw new Error(`Make ${sourcePackage} first: python scripts/source/make-source-package.py <cache folder> ${folder}`);
  const privateKey = crypto.createPrivateKey(fs.readFileSync(secret));
  const publicKey = pinnedKey();
  if (pem(crypto.createPublicKey(privateKey)) !== pem(publicKey)) throw new Error('The private key does not match the key the apps pin.');
  let signed = 0;
  for (const [platform, arch] of TARGETS) {
    const name = filename(version, platform, arch);
    const file = path.join(folder, name);
    if (!fs.existsSync(file)) { console.log(`Not present, skipped: ${name}`); continue; }
    const record = proof(name, fs.statSync(file).size, await sha256(file), privateKey);
    validate(record, name, publicKey);
    fs.writeFileSync(`${file}.json`, `${JSON.stringify(record)}\n`);
    signed++;
    console.log(`Signed ${name}`);
  }
  if (!signed) throw new Error(`No ${version} packages found in ${folder}`);
  await writeChecksums(folder);
}

async function verify(folder) {
  check();
  const publicKey = pinnedKey();
  for (const [platform, arch] of TARGETS) {
    const name = filename(version, platform, arch);
    const file = path.join(folder, name);
    const record = validate(JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')), name, publicKey);
    if (fs.statSync(file).size !== record.size || await sha256(file) !== record.sha256) throw new Error(`${name} does not match its signed record.`);
    console.log(`Verified ${name}  ${record.size} bytes  ${record.sha256}`);
  }
  const sums = fs.readFileSync(path.join(folder, 'SHA256SUMS.txt'), 'utf8').trim().split('\n').map(line => line.split('  '));
  const expected = releaseFiles();
  if (sums.length !== expected.length || sums.some(([, name]) => !expected.includes(name))) throw new Error('SHA256SUMS.txt does not list exactly the release files.');
  for (const [hash, name] of sums) if (await sha256(path.join(folder, name)) !== hash) throw new Error(`Checksum mismatch: ${name}`);
  console.log(`Verified SHA256SUMS.txt (${sums.length} files)`);
}

/** Runs the app's own updater against the public release, as a 1.0.0 install on each platform would. */
async function published() {
  const publicKey = pinnedKey();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-published-'));
  try {
    for (const [platform, arch] of TARGETS) {
      const service = createService({ folder: path.join(folder, `${platform}-${arch}`), current: '1.0.0', platform, arch, key: publicKey, enabled: true, busy: () => false, settings: () => ({}) });
      const state = await service.check(true);
      if (!state.ready || state.latest !== version) throw new Error(`${platform} ${arch}: ${state.stage} ${state.error || ''} (latest ${state.latest})`);
      const item = await service.prepare();
      console.log(`Published and verified: ${path.basename(item.file)}  ${item.record.size} bytes  ${item.record.sha256}`);
    }
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

async function main() {
  const [command, folder] = process.argv.slice(2);
  const target = path.resolve(folder || path.join(root, 'release'));
  if (command === 'init') return init();
  if (command === 'check') return check();
  if (command === 'sign') return sign(target);
  if (command === 'verify') return verify(target);
  if (command === 'published') return published();
  throw new Error('Use init, check, sign, verify or published.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
