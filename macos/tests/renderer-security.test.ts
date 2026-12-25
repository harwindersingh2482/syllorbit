import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');

describe('Electron renderer content security policies', () => {
  it('restricts the main UI to same-origin scripts without eval', () => {
    const html = readFileSync(resolve(root, 'index.html'), 'utf8');
    expect(html).toMatch(/Content-Security-Policy[^>]+script-src 'self'/i);
    expect(html).not.toMatch(/script-src[^;]*unsafe-eval/i);
    expect(html).toMatch(/object-src 'none'/);
  });

  it('loads the recording indicator logic externally under a restricted policy', () => {
    const html = readFileSync(resolve(root, 'overlay.html'), 'utf8');
    expect(html).toMatch(/Content-Security-Policy[^>]+script-src 'self'/i);
    expect(html).toContain('<script type="module" src="./electron/recording-indicator-renderer.js"></script>');
    expect(html).not.toMatch(/<script>\s*const format/);
    expect(html).not.toMatch(/Listening|Speak naturally/);
    expect(html).toContain('id="wave"');
    expect(html).toContain('id="ask-ai"');
    expect(html).toContain('aria-label="Start dictation"');
    expect(html).toContain('aria-label="Ask AI with your voice"');
    expect(html).not.toMatch(/<img\b/i);
    expect(html).not.toContain('id="elapsed"');
    expect(html).not.toContain('Listening');
    expect(html).toMatch(/\.bar\s*\{[^}]*display:\s*flex/);
    expect(html).not.toMatch(/data-hovered="true"\]\s*\{\s*width:\s*112px/);
    expect(html).toMatch(/data-mode="resting"\]\[data-hovered="false"\]\s*\{[^}]*width:\s*46px[^}]*height:\s*14px/);
    // One quiet pill for "Finishing" and for the result, always inside its window.
    expect(html).toMatch(/\.bar\[data-mode="processing"\], \.bar\[data-mode="done"\]\s*\{[^}]*width:\s*100%[^}]*height:\s*26px/);
    expect(html).toMatch(/data-mode="resting"\]\[data-hovered="true"\]\s*\{[^}]*width:\s*176px/);
    expect(html).toMatch(/data-mode="recording"\]\[data-speaking="true"\] \.wave i\s*\{[^}]*animation:\s*voice-wave/);
    expect(html).not.toMatch(/idle-wave|process-wave/);
    expect(html).toContain("img-src 'self'");
    expect(html).not.toMatch(/\stitle=/i);
    expect(html).not.toContain('data-theme="light"');
  });
});
