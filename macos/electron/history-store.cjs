const path = require('node:path');
const { randomUUID } = require('node:crypto');

function createHistoryStore(filePath, io) {
  let queue = Promise.resolve();

  async function read() {
    let raw;
    try { raw = await io.readFile(filePath, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    let rows;
    try { rows = JSON.parse(raw); }
    catch { throw new Error('Transcription history file is corrupt; it was left unchanged'); }
    if (!Array.isArray(rows)) throw new Error('Transcription history has an invalid format');
    return rows.filter(row => row && typeof row.id === 'string' && typeof row.text === 'string');
  }

  async function write(rows) {
    await io.mkdir(path.dirname(filePath), { recursive: true });
    const temp = `${filePath}.${process.pid}.tmp`;
    await io.writeFile(temp, JSON.stringify(rows), { encoding: 'utf8' });
    await io.rename(temp, filePath);
  }

  function mutate(action) {
    const result = queue.then(action);
    queue = result.catch(() => undefined);
    return result;
  }

  return Object.freeze({
    async list(query = '') {
      const needle = String(query).trim().toLocaleLowerCase();
      const rows = await read();
      return rows.slice().reverse().filter(row => !needle || `${row.text}\n${row.recordingName || ''}`.toLocaleLowerCase().includes(needle));
    },
    append(entry) {
      return mutate(async () => {
        if (!entry || typeof entry.text !== 'string' || !entry.text.trim()) throw new Error('Transcript is empty');
        if (entry.text.length > 100000) throw new Error('Transcript is too long');
        const rows = await read();
        const row = {
          id: randomUUID(),
          createdAt: new Date().toISOString(),
          text: entry.text.trim(),
          recordingName: typeof entry.recordingName === 'string' ? entry.recordingName.slice(0, 255) : '',
          model: typeof entry.model === 'string' ? entry.model.slice(0, 32) : '',
          language: typeof entry.language === 'string' ? entry.language.slice(0, 32) : '',
        };
        const review = entry.review;
        if (review && typeof review.raw === 'string' && typeof review.cleaned === 'string'
            && review.raw.length <= 100000 && review.cleaned.length <= 100000) {
          row.review = { raw: review.raw, cleaned: review.cleaned, engine: String(review.engine || '').slice(0,32),
            model: String(review.model || '').slice(0,128), editor: String(review.editor || '').slice(0,100) };
        }
        if (Number.isFinite(entry.durationSeconds) && entry.durationSeconds >= 0) row.durationSeconds = Math.min(86400, Math.round(entry.durationSeconds));
        if (Number.isInteger(entry.wordCount) && entry.wordCount >= 0) row.wordCount = entry.wordCount;
        if (typeof entry.appName === 'string' && entry.appName) row.appName = entry.appName.slice(0, 80);
        if (['dictation', 'command', 'transform'].includes(entry.purpose)) row.purpose = entry.purpose;
        if (typeof entry.originalText === 'string' && entry.originalText.trim() && entry.originalText.trim() !== row.text && entry.originalText.length <= 100000) row.originalText = entry.originalText.trim();
        if (Number.isInteger(entry.processingMs) && entry.processingMs >= 0) row.processingMs = Math.min(600000, entry.processingMs);
        const quality = entry.quality;
        if (quality && typeof quality === 'object') {
          // Numbers and short labels only: no words from the dictation.
          const safe = {};
          for (const key of ['editor', 'pauseSource']) if (typeof quality[key] === 'string' && /^[a-z+ -]{1,32}$/.test(quality[key])) safe[key] = quality[key];
          for (const key of ['pausesHeard', 'breaks', 'reverted', 'confidence', 'sttMs', 'editMs']) if (Number.isFinite(quality[key]) && quality[key] >= 0) safe[key] = Math.min(600000, Math.round(quality[key] * 100) / 100);
          if (Object.keys(safe).length) row.quality = safe;
        }
        // Entries leave only by the user's retention setting or by deleting them.
        await write([...rows, row]);
        return row;
      });
    },
    // Counts words the user fixed after insertion (feeds Insights).
    noteCorrections(id, count) {
      if (typeof id !== 'string' || id.length > 64 || !Number.isInteger(count) || count < 1) return Promise.resolve(false);
      return mutate(async () => {
        const rows = await read();
        const row = rows.find(item => item.id === id);
        if (!row) return false;
        row.corrections = Math.min(1000, (row.corrections || 0) + count);
        await write(rows);
        return true;
      });
    },
    remove(id) {
      if (typeof id !== 'string' || id.length > 64) return Promise.resolve(false);
      return mutate(async () => {
        const rows = await read();
        const filtered = rows.filter(row => row.id !== id);
        if (filtered.length === rows.length) return false;
        await write(filtered);
        return true;
      });
    },
    // Removes entries created before the given date (automatic deletion).
    pruneOlderThan(date) {
      const cutoff = date instanceof Date ? date.getTime() : NaN;
      if (!Number.isFinite(cutoff)) return Promise.reject(new Error('Invalid retention date'));
      return mutate(async () => {
        const rows = await read();
        const kept = rows.filter(row => { const at = Date.parse(row.createdAt); return !Number.isFinite(at) || at >= cutoff; });
        if (kept.length === rows.length) return 0;
        await write(kept);
        return rows.length - kept.length;
      });
    },
    clear() {
      return mutate(async () => {
        const rows = await read();
        if (!rows.length) return 0;
        await write([]);
        return rows.length;
      });
    },
  });
}

module.exports = { createHistoryStore };
