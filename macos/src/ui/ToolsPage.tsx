import { Icon } from './icons';

export type Tool = { id: string; label: string; icon: string; detail: string; group: 'Writing' | 'Audio' | 'Syllorbit' };
export const TOOLS: Tool[] = [
  { id: 'dictionary', label: 'Dictionary', icon: 'dictionary', detail: 'Names, terms and learned corrections.', group: 'Writing' },
  { id: 'snippets', label: 'Snippets', icon: 'snippets', detail: 'Say a short cue, get the full text.', group: 'Writing' },
  { id: 'style', label: 'Style', icon: 'style', detail: 'How your writing sounds in each kind of app.', group: 'Writing' },
  { id: 'transforms', label: 'Transforms', icon: 'transforms', detail: 'Rewrite selected text with one shortcut.', group: 'Writing' },
  { id: 'scratchpad', label: 'Scratchpad', icon: 'scratchpad', detail: 'Quick notes you can open from any app.', group: 'Writing' },
  { id: 'save-audio', label: 'Save audio only', icon: 'mic', detail: 'Record a file without writing it down.', group: 'Audio' },
  { id: 'readaloud', label: 'Read Aloud', icon: 'readaloud', detail: 'Hear selected text in a natural voice.', group: 'Audio' },
  { id: 'insights', label: 'Insights', icon: 'insights', detail: 'Words, speed and time saved.', group: 'Syllorbit' },
  { id: 'diagnostics', label: 'Diagnostics', icon: 'diagnostics', detail: 'Check local services and export a log.', group: 'Syllorbit' },
  { id: 'help', label: 'Help', icon: 'help', detail: 'A short guide to everything here.', group: 'Syllorbit' },
];
const GROUPS: Tool['group'][] = ['Writing', 'Audio', 'Syllorbit'];

export default function ToolsPage({ pinned, disabled, onOpen, onPin }: { pinned: string[]; disabled: string[]; onOpen: (id: string) => void; onPin: (ids: string[]) => void }) {
  return <div className="tools-page">{GROUPS.map(group => <section key={group} aria-label={group}><h2>{group}</h2><ul>{TOOLS.filter(tool => tool.group === group).map(tool => {
    const isPinned = pinned.includes(tool.id);
    return <li key={tool.id} className="tool-row"><button className="tool-open" disabled={disabled.includes(tool.id)} onClick={() => onOpen(tool.id)}><Icon name={tool.icon}/><span><strong>{tool.label}</strong><small>{tool.detail}</small></span></button>
      <button className="button button-quiet button-small" aria-pressed={isPinned} aria-label={`${isPinned ? 'Unpin' : 'Pin'} ${tool.label}`} onClick={() => onPin(isPinned ? pinned.filter(id => id !== tool.id) : [...pinned, tool.id])}>{isPinned ? 'Unpin' : 'Pin'}</button></li>;
  })}</ul></section>)}</div>;
}
