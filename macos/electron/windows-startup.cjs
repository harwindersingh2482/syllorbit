function configureWindowsLogin({ app, settings, platform = process.platform, testing = Boolean(process.env.HARVIONYX_TEST_USER_DATA) }) {
  if (typeof app?.setLoginItemSettings !== 'function') return false;
  // A build started with a test profile must not change the installed app's entry.
  if (testing) return false;
  if (platform === 'darwin') {
    const open = Boolean(settings.launchAtLogin) && app.isPackaged !== false;
    app.setLoginItemSettings({ openAtLogin: open, openAsHidden: open });
    return true;
  }
  if (platform !== 'win32') return false;
  // Only the installed app signs in with Windows. A development or test run
  // shares its entry name, so writing anything here, even "off", would change
  // or remove the installed app's own sign-in entry.
  if (app.isPackaged === false) return false;
  const enabled = Boolean(settings.launchAtLogin);
  app.setLoginItemSettings({ openAtLogin: enabled, args: enabled ? ['--hidden'] : [] });
  return true;
}

function isHiddenStartup({ app, argv = process.argv, platform = process.platform }) {
  if (platform === 'darwin') { try { return Boolean(app.getLoginItemSettings().wasOpenedAsHidden); } catch { return false; } }
  if (platform !== 'win32') return false;
  // Electron exposes wasOpenedAtLogin only on macOS. On Windows we set this
  // explicit argument in the per-user Run entry and detect it in argv.
  return Array.isArray(argv) && argv.includes('--hidden');
}

// A second launch normally means the user opened the app again, so the window
// is shown. A second launch from the Windows sign-in entry must stay hidden.
function shouldShowOnSecondInstance(argv) {
  return !(Array.isArray(argv) && argv.includes('--hidden'));
}

module.exports = { shouldShowOnSecondInstance, configureWindowsLogin, isHiddenStartup };
