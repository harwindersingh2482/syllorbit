// Typed view of the Syllorbit additions to the preload bridge. Every method is
// optional so older preload builds and test doubles keep working.
export type OnboardingStep = 'welcome' | 'data' | 'microphone' | 'model' | 'try' | 'done';
export type OnboardingAnswers = Partial<{ dataChoice: string; microphoneId: string; microphoneLabel: string; processingMode: string; providerId: string; model: string; language: string; shortcut: string; shortcutMode: string; testPassed: boolean; importSummary: string }>;
export type OnboardingState = { status: 'pending' | 'in-progress' | 'complete'; step: OnboardingStep; answers: OnboardingAnswers; required: boolean; showAnnouncement: boolean; existingUser: boolean; rerun: boolean; skipped: boolean };
// What was wrong with the settings file at the start, and where the old one is kept.
export type SettingsProblem = { kind: 'values' | 'damaged' | 'unreadable'; copy: string };
export type AppInfo = { name: string; attribution: string; publisher: string; website: string; tagline: string; version: string; platform: string; settingsProblem?: SettingsProblem | null; migration: { status: string; from: string; keptOriginalAt: string } };
export type ModelGuide = { id: string; name: string; sizeGb: number; minMemoryGb: number; speed: string; accuracy: string; needs: string; languages: string; recommended: boolean; downloaded: boolean; fitsDisk: boolean; fitsMemory: boolean };
export type SystemProfile = { recommended: string; reason: string; memoryGb: number; cpuCount: number; cpuName: string; gpuReady: boolean; gpuPackInstalled: boolean; freeDiskGb: number | null; models: ModelGuide[] };
export type ImportSource = { id: string; supported: boolean; label: string; detail: string };
export type ImportCategory = { id: string; label: string; total: number; added: number; duplicates: number; overLimit: number };
export type ImportPreview = { token: string; source: string; categories: ImportCategory[]; skipped: number; notes: string[] };
export type ImportResult = { added: Record<string, number> };

export type SyllorbitApi = Partial<{
  getOnboarding: () => Promise<OnboardingState>;
  updateOnboarding: (patch: { step?: OnboardingStep; answers?: OnboardingAnswers }) => Promise<OnboardingState>;
  completeOnboarding: (options?: { skipped?: boolean }) => Promise<OnboardingState>;
  restartOnboarding: () => Promise<OnboardingState>;
  dismissAnnouncement: () => Promise<OnboardingState>;
  getAppInfo: () => Promise<AppInfo>;
  openLink: (id: string) => Promise<boolean>;
  openThirdPartyNotices: () => Promise<boolean>;
  getSystemProfile: (downloaded: string[]) => Promise<SystemProfile>;
  getImportSources: () => Promise<{ sources: ImportSource[]; legacyFolderFound: boolean }>;
  chooseImport: (sourceId: string) => Promise<ImportPreview | null>;
  applyImport: (token: string, categories: string[]) => Promise<ImportResult>;
  undoImport: () => Promise<boolean>;
  canUndoImport: () => Promise<boolean>;
  exportBackup: () => Promise<{ name: string; counts: Record<string, number> } | null>;
}>;

export const syllorbit = (): SyllorbitApi => (window.flow || {}) as unknown as SyllorbitApi;

export const errorText = (error: unknown, fallback: string) => {
  const raw = error instanceof Error ? error.message : '';
  // Electron prefixes messages from the main process; show only the useful part.
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || fallback;
};

export function describeShortcut(key: string) {
  const mouse: Record<string, string> = { MouseMiddle: 'Middle mouse button', MouseBack: 'Back side button', MouseForward: 'Forward side button' };
  if (mouse[key]) return mouse[key];
  return String(key || 'CapsLock').replace('CapsLock', 'Caps Lock').replace(/Control/g, 'Ctrl').split('+').join(' + ');
}
