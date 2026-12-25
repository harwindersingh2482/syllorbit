const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('recordingIndicator', Object.freeze({
  start: () => ipcRenderer.send('recording:indicator-action', 'start'),
  askAI: () => ipcRenderer.send('recording:indicator-action', 'ask-ai'),
  notes: () => ipcRenderer.send('recording:indicator-action', 'notes'),
  textMenu: () => ipcRenderer.send('recording:indicator-action', 'text-menu'),
  stop: () => ipcRenderer.send('recording:indicator-action', 'stop'),
  cancel: () => ipcRenderer.send('recording:indicator-action', 'cancel'),
  language: () => ipcRenderer.send('recording:indicator-action', 'language'),
  snap: () => ipcRenderer.send('recording:indicator-action', 'snap'),
  menu: () => ipcRenderer.send('recording:indicator-action', 'menu'),
  promptAccept: () => ipcRenderer.send('recording:indicator-action', 'prompt-accept'),
  promptOther: () => ipcRenderer.send('recording:indicator-action', 'prompt-other'),
  promptDismiss: () => ipcRenderer.send('recording:indicator-action', 'prompt-dismiss'),
  onUpdate: callback => {
    if (typeof callback !== 'function') throw new Error('Invalid indicator callback');
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('recording:indicator-update', listener);
    return () => ipcRenderer.removeListener('recording:indicator-update', listener);
  },
  onVariant: callback => {
    if (typeof callback !== 'function') throw new Error('Invalid indicator callback');
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('recording:indicator-variant', listener);
    return () => ipcRenderer.removeListener('recording:indicator-variant', listener);
  },
}));
