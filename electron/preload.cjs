const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('recorderDesktop', {
  isElectron: true,
  platform: process.platform,
  getState: () => ipcRenderer.invoke('desktop:get-state'),
  getPrefs: () => ipcRenderer.invoke('desktop:get-prefs'),
  setPrefs: (partial) => ipcRenderer.invoke('desktop:set-prefs', partial),
  getZoomStatus: () => ipcRenderer.invoke('desktop:get-zoom-status'),
  minimizeWindow: () => ipcRenderer.invoke('desktop:minimize-window'),
  showWindow: () => ipcRenderer.invoke('desktop:show-window'),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('desktop:set-always-on-top', Boolean(enabled)),
  notify: (payload) => ipcRenderer.invoke('desktop:notify', payload),
  listCaptureSources: () => ipcRenderer.invoke('desktop:list-capture-sources'),
  captureWindowFrame: (sourceId) => ipcRenderer.invoke('desktop:capture-frame', sourceId),
  setPreferredCaptureSource: (sourceId) =>
    ipcRenderer.invoke('desktop:set-preferred-capture-source', sourceId),
  getVaultFolder: () => ipcRenderer.invoke('desktop:get-vault-folder'),
  pickVaultFolder: () => ipcRenderer.invoke('desktop:pick-vault-folder'),
  clearVaultFolder: () => ipcRenderer.invoke('desktop:clear-vault-folder'),
  openVaultFolder: () => ipcRenderer.invoke('desktop:open-vault-folder'),
  vaultWriteSession: (payload) => ipcRenderer.invoke('desktop:vault-write-session', payload),
  vaultDeleteSession: (payload) => ipcRenderer.invoke('desktop:vault-delete-session', payload),
  vaultReadSessions: () => ipcRenderer.invoke('desktop:vault-read-sessions'),
  vaultReadInbox: () => ipcRenderer.invoke('desktop:vault-read-inbox'),
  calendarFetchIcsUrl: (url) => ipcRenderer.invoke('desktop:calendar-fetch-ics-url', url),
  calendarGetIcsFile: () => ipcRenderer.invoke('desktop:calendar-get-ics-file'),
  calendarPickIcsFile: () => ipcRenderer.invoke('desktop:calendar-pick-ics-file'),
  calendarReadIcsFile: () => ipcRenderer.invoke('desktop:calendar-read-ics-file'),
  calendarClearIcsFile: () => ipcRenderer.invoke('desktop:calendar-clear-ics-file'),
  calendarReadWindowsOutlook: () => ipcRenderer.invoke('desktop:calendar-read-windows-outlook'),
  onCommand: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, command) => {
      if (typeof command === 'string') {
        handler(command);
      }
    };
    ipcRenderer.on('desktop:command', listener);
    return () => {
      ipcRenderer.removeListener('desktop:command', listener);
    };
  },
  onZoomEvent: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, payload) => {
      if (payload && typeof payload === 'object') {
        handler(payload);
      }
    };
    ipcRenderer.on('desktop:zoom-event', listener);
    return () => {
      ipcRenderer.removeListener('desktop:zoom-event', listener);
    };
  },
  onPrefsChanged: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, prefs) => {
      if (prefs && typeof prefs === 'object') {
        handler(prefs);
      }
    };
    ipcRenderer.on('desktop:prefs-changed', listener);
    return () => {
      ipcRenderer.removeListener('desktop:prefs-changed', listener);
    };
  },
});
