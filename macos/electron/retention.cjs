// Automatic deletion of old history and dictation recordings, for users who
// choose a retention period in Settings › Privacy and Security.
const path = require('node:path');

const AUDIO = new Set(['.webm', '.ogg', '.wav', '.mp3', '.m4a', '.flac', '.mp4', '.mov', '.mkv']);

// Deletes dictation audio older than the cut-off. Files listed in `keep`
// (meeting recordings that notes still point to) are never touched.
async function pruneRecordings({ dir, olderThan, keep = [], io }) {
  const cutoff = olderThan instanceof Date ? olderThan.getTime() : NaN;
  if (!Number.isFinite(cutoff)) throw new Error('Invalid retention date');
  const protectedPaths = new Set(keep.filter(item => typeof item === 'string' && item).map(item => path.resolve(item).toLowerCase()));
  let entries;
  try { entries = await io.readdir(dir, { withFileTypes: true }); } catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !AUDIO.has(path.extname(entry.name).toLowerCase())) continue;
    const file = path.join(dir, entry.name);
    if (protectedPaths.has(path.resolve(file).toLowerCase())) continue;
    try { if ((await io.stat(file)).mtimeMs < cutoff) { await io.unlink(file); removed += 1; } } catch { /* in use or already gone */ }
  }
  return removed;
}

async function applyRetention({ retentionDays, history, recordingsDir, keepRecordings = async () => [], io, now = Date.now }) {
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) return { history: 0, recordings: 0 };
  const olderThan = new Date(now() - retentionDays * 86400000);
  return { history: await history.pruneOlderThan(olderThan), recordings: await pruneRecordings({ dir: recordingsDir, olderThan, keep: await keepRecordings(), io }) };
}

module.exports = { pruneRecordings, applyRetention };
