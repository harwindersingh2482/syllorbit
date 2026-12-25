export type SettingsTarget = { tab: 'general' | 'dictation' | 'audio' | 'shortcuts' | 'providers' | 'privacy' | 'data' | 'advanced' | 'about'; name: string; control?: string; words: string };

// `control` is the accessible name of the setting, so a result can take the
// person straight to it. `words` holds the everyday words people look for.
export const SETTINGS_INDEX: SettingsTarget[] = [
  { tab: 'general', name: 'Appearance', control: 'Appearance', words: 'theme dark light colour color look' },
  { tab: 'general', name: 'Keep everything local', control: 'Keep everything local', words: 'offline private privacy cloud internet no upload' },
  { tab: 'general', name: 'Start at sign-in', control: 'Start Syllorbit when I sign in', words: 'startup boot launch windows login' },
  { tab: 'general', name: 'Keep running when closed', control: 'Close to notification area', words: 'tray background quit exit close' },
  { tab: 'general', name: 'Offer to take meeting notes', control: 'Offer to take notes in meetings', words: 'zoom teams meet webex call detect' },
  { tab: 'general', name: 'Start meeting notes automatically', control: 'Start notes automatically', words: 'auto record call' },
  { tab: 'general', name: 'Live meeting transcript', control: 'Live transcript while recording', words: 'captions live draft' },
  { tab: 'general', name: 'Record computer sound', control: 'Computer sound in meetings', words: 'system audio speakers other people pc loopback' },
  { tab: 'general', name: 'When meeting audio is deleted', control: 'Delete meeting audio', words: 'retention storage remove recording keep' },
  { tab: 'general', name: 'Delete meeting audio after', control: 'Delete meeting audio after', words: 'retention days deadline storage' },
  { tab: 'dictation', name: 'Dictation language', control: 'Transcription language', words: 'hindi punjabi urdu english speak translate' },
  { tab: 'dictation', name: 'Speech engine', control: 'Speech recognition engine', words: 'whisper cloud local offline accuracy' },
  { tab: 'dictation', name: 'Speech model', control: 'Whisper model', words: 'download size accuracy speed small base large' },
  { tab: 'dictation', name: 'Clean up with AI', control: 'Automatic AI editing', words: 'polish literal raw clean grammar format punctuation' },
  { tab: 'dictation', name: 'Remove filler words', control: 'Remove filler words', words: 'um uh like' },
  { tab: 'dictation', name: 'Spoken corrections', control: 'Backtrack corrections', words: 'actually no wait make that scratch' },
  { tab: 'dictation', name: 'Voice commands', control: 'Voice commands', words: 'new line paragraph' },
  { tab: 'dictation', name: 'Names on screen', control: 'Use names on screen', words: 'context spelling window' },
  { tab: 'dictation', name: 'Learn from my corrections', control: 'Learn from my corrections', words: 'dictionary spelling teach' },
  { tab: 'dictation', name: 'Paste last dictation shortcut', control: 'Paste last transcript shortcut', words: 'paste again insert alt shift z' },
  { tab: 'dictation', name: 'Esc cancels', control: 'Esc cancels dictation', words: 'escape stop undo' },
  { tab: 'dictation', name: 'Code editors', control: 'Developer mode', words: 'programming file names variables' },
  { tab: 'audio', name: 'Microphone', control: 'Microphone', words: 'mic input headset device sound' },
  { tab: 'audio', name: 'Noise suppression', control: 'Microphone noise suppression', words: 'mic background noisy fan' },
  { tab: 'audio', name: 'Mute other sound while dictating', control: 'Mute other audio while recording', words: 'music video volume silence' },
  { tab: 'shortcuts', name: 'Dictation shortcut', control: 'Recording mode', words: 'key hotkey keyboard caps lock mouse hold toggle hands-free' },
  { tab: 'shortcuts', name: 'AI command shortcut', control: 'Enable AI command mode', words: 'key hotkey ask assistant' },
  { tab: 'providers', name: 'AI service and key', control: 'Provider type', words: 'api key groq nvidia ollama openai provider model' },
  { tab: 'privacy', name: 'Keep dictation history', control: 'Keep dictation history', words: 'save text past transcripts' },
  { tab: 'privacy', name: 'Keep audio recordings', control: 'Keep audio recordings', words: 'save sound files storage' },
  { tab: 'privacy', name: 'Delete old history and audio', control: 'Automatic deletion', words: 'retention days storage clean' },
  { tab: 'data', name: 'Back up or restore', words: 'export import backup move computer undo' },
  { tab: 'advanced', name: 'Updates, graphics card, browser extension', words: 'gpu speed nvidia cuda chrome version download log diagnostics' },
  { tab: 'about', name: 'Version, licences and setup', words: 'about version licence license run setup again' },
];

export function searchSettings(query: string): SettingsTarget[] {
  const wanted = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!wanted.length) return [];
  const rank = (item: SettingsTarget) => (wanted.every(word => item.name.toLocaleLowerCase().split(/\s+/).some(part => part.startsWith(word))) ? 0 : 1);
  return SETTINGS_INDEX.filter(item => { const text = `${item.name} ${item.control || ''} ${item.words}`.toLocaleLowerCase(); return wanted.every(word => text.split(/[^\p{L}\p{N}]+/u).some(part => part.startsWith(word))); })
    .sort((a, b) => rank(a) - rank(b));
}

// The same rule the main process enforces: only this computer counts as local.
export function isLocalAddress(address: string | undefined) {
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(address || '').hostname); } catch { return false; }
}
