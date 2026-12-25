import { useEffect, useState } from 'react';
import { syllorbit, type SettingsProblem } from './syllorbit-api';

const KEPT = 'Your notes, history and recordings were not touched.';
const TEXT: Record<SettingsProblem['kind'], { title: string; body: string }> = {
  values: { title: 'Some settings could not be read.', body: `Syllorbit uses its standard choice for those and kept all the others. ${KEPT} Please look through Settings.` },
  damaged: { title: 'Your settings file is damaged.', body: `Syllorbit started with standard settings, so your dictionary and other choices need to be set again. Online services, update checks and meeting detection stay off until you turn them on. ${KEPT}` },
  unreadable: { title: 'Your settings file could not be opened.', body: `Another program may be using it. Syllorbit uses standard settings for now. ${KEPT} Restart Syllorbit before you change a setting.` },
};

// Shown when the app had to start without all of the saved settings.
export function SettingsRecoveryNotice() {
  const [problem, setProblem] = useState<SettingsProblem | null>(null);
  useEffect(() => { void syllorbit().getAppInfo?.().then(info => setProblem(info?.settingsProblem ?? null)).catch(() => undefined); }, []);
  const text = problem && TEXT[problem.kind];
  if (!problem || !text) return null;
  const accept = () => {
    // Saves what is in use now, so the message does not come back. A file that
    // could not be opened may be fine, so that one is left alone.
    if (problem.kind !== 'unreadable') void window.flow.updateSettings({}).catch(() => undefined);
    setProblem(null);
  };
  return <div className="announce-banner settings-recovery" role="alert">
    <span><strong>{text.title}</strong> {text.body}{problem.copy && <> The old file is kept here: <code>{problem.copy}</code></>}</span>
    <button className="button button-secondary button-small" onClick={accept}>Got it</button>
  </div>;
}
