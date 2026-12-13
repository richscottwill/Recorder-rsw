const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  session,
  shell,
  Tray,
} = require('electron');

const APP_URL = process.env.RECORDER_FLOW_URL || 'http://localhost:3000';
const SHORTCUT_TOGGLE_RECORD = 'CommandOrControl+Shift+R';
const SHORTCUT_BOOKMARK = 'CommandOrControl+Shift+B';

const DEFAULT_DESKTOP_PREFS = {
  startMinimized: true,
  autoRecordZoom: true,
  autoStopZoom: true,
};

let mainWindow = null;
let tray = null;
let isAlwaysOnTop = false;
let preferredCaptureSourceId = 'auto';
let desktopPrefs = { ...DEFAULT_DESKTOP_PREFS };

// Zoom call monitor state
let zoomMonitorTimer = null;
let zoomPollInFlight = false;
let zoomCallActive = false;
let zoomMeetingTitle = null;
let zoomConfirmCount = 0;
let zoomMissCount = 0;
let pendingZoomStartTitle = null;
let rendererReady = false;

function getVaultConfigPath() {
  return path.join(app.getPath('userData'), 'vault-config.json');
}

function getDesktopPrefsPath() {
  return path.join(app.getPath('userData'), 'desktop-prefs.json');
}

function getCalendarConfigPath() {
  return path.join(app.getPath('userData'), 'calendar-config.json');
}

function readSavedIcsFilePath() {
  try {
    const raw = fs.readFileSync(getCalendarConfigPath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.icsFilePath === 'string' &&
      parsed.icsFilePath.toLowerCase().endsWith('.ics') &&
      fs.existsSync(parsed.icsFilePath)
    ) {
      return parsed.icsFilePath;
    }
  } catch {
    // Not configured yet
  }
  return null;
}

function saveIcsFilePath(icsFilePath) {
  try {
    if (!icsFilePath) {
      if (fs.existsSync(getCalendarConfigPath())) fs.unlinkSync(getCalendarConfigPath());
      return;
    }
    fs.writeFileSync(getCalendarConfigPath(), JSON.stringify({ icsFilePath }, null, 2), 'utf8');
  } catch {
    // Ignore write failure
  }
}

// Strictly hardcoded, read-only PowerShell script (zero user input) for local Windows Outlook Classic calendar Free/Busy blocks
const WINDOWS_OUTLOOK_READONLY_SCRIPT = `
$ErrorActionPreference = 'Stop'
try {
  $outlook = $null
  try {
    $outlook = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application')
  } catch {
    $outlook = New-Object -ComObject Outlook.Application
  }
  $ns = $outlook.GetNamespace('MAPI')
  $cal = $ns.GetDefaultFolder(9)
  $items = $cal.Items
  $items.Sort('[Start]')
  $items.IncludeRecurrences = $true
  $now = Get-Date
  $startStr = $now.AddHours(-2).ToString('g')
  $endStr = $now.AddHours(24).ToString('g')
  $restricted = $items.Restrict("[Start] >= '$startStr' AND [Start] <= '$endStr'")
  $out = @()
  foreach ($item in $restricted) {
    try {
      if ($item.AllDayEvent -eq $true) { continue }
      $busyVal = [int]$item.BusyStatus
      if ($busyVal -eq 0) { continue }
      $sMs = [int64]([DateTimeOffset]$item.Start).ToUnixTimeMilliseconds()
      $eMs = [int64]([DateTimeOffset]$item.End).ToUnixTimeMilliseconds()
      if (($eMs - $sMs) -lt 300000 -or ($eMs - $sMs) -gt 21600000) { continue }
      $statusName = if ($busyVal -eq 1) { 'tentative' } elseif ($busyVal -eq 3) { 'oof' } else { 'busy' }
      $subj = [string]$item.Subject
      if ([string]::IsNullOrWhiteSpace($subj)) { $subj = 'Busy' }
      $out += [PSCustomObject]@{
        id = [string]$item.EntryID + '_' + $sMs
        title = $subj.Substring(0, [Math]::Min($subj.Length, 140))
        startMs = $sMs
        endMs = $eMs
        busyStatus = $statusName
      }
      if ($out.Count -ge 40) { break }
    } catch { continue }
  }
  if ($out.Count -eq 0) { Write-Output '[]' }
  elseif ($out.Count -eq 1) { Write-Output ('[' + ($out[0] | ConvertTo-Json -Compress) + ']') }
  else { Write-Output ($out | ConvertTo-Json -Compress) }
} catch {
  Write-Output '__UNAVAILABLE__'
}
`.trim();

function readWindowsOutlookCalendar() {
  if (process.platform !== 'win32') {
    return Promise.resolve({
      available: false,
      platform: process.platform,
      reason: 'Local Outlook Desktop reading is only available on Windows.',
      events: [],
    });
  }
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_OUTLOOK_READONLY_SCRIPT],
      { timeout: 6500, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve({
            available: false,
            platform: process.platform,
            reason:
              'Outlook Classic desktop was not detected or denied COM access. Use a Free/Busy ICS URL or local .ics file instead.',
            events: [],
          });
          return;
        }
        const text = String(stdout || '').trim();
        if (!text || text.includes('__UNAVAILABLE__')) {
          resolve({
            available: false,
            platform: process.platform,
            reason:
              'Outlook Classic desktop is not running or unavailable (New Outlook for Windows uses ICS Feed URL instead).',
            events: [],
          });
          return;
        }
        try {
          const parsed = JSON.parse(text);
          const list = Array.isArray(parsed) ? parsed : [];
          resolve({
            available: true,
            platform: process.platform,
            reason: null,
            events: list
              .filter(
                (ev) =>
                  ev &&
                  typeof ev.startMs === 'number' &&
                  typeof ev.endMs === 'number' &&
                  ev.endMs > ev.startMs
              )
              .slice(0, 40),
          });
        } catch {
          resolve({
            available: false,
            platform: process.platform,
            reason: 'Could not parse Windows Outlook calendar response.',
            events: [],
          });
        }
      }
    );
  });
}

function loadDesktopPrefs() {
  try {
    const raw = fs.readFileSync(getDesktopPrefsPath(), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      startMinimized:
        typeof parsed?.startMinimized === 'boolean'
          ? parsed.startMinimized
          : DEFAULT_DESKTOP_PREFS.startMinimized,
      autoRecordZoom:
        typeof parsed?.autoRecordZoom === 'boolean'
          ? parsed.autoRecordZoom
          : DEFAULT_DESKTOP_PREFS.autoRecordZoom,
      autoStopZoom:
        typeof parsed?.autoStopZoom === 'boolean'
          ? parsed.autoStopZoom
          : DEFAULT_DESKTOP_PREFS.autoStopZoom,
    };
  } catch {
    return { ...DEFAULT_DESKTOP_PREFS };
  }
}

function saveDesktopPrefs(nextPartial) {
  desktopPrefs = {
    startMinimized:
      typeof nextPartial?.startMinimized === 'boolean'
        ? nextPartial.startMinimized
        : desktopPrefs.startMinimized,
    autoRecordZoom:
      typeof nextPartial?.autoRecordZoom === 'boolean'
        ? nextPartial.autoRecordZoom
        : desktopPrefs.autoRecordZoom,
    autoStopZoom:
      typeof nextPartial?.autoStopZoom === 'boolean'
        ? nextPartial.autoStopZoom
        : desktopPrefs.autoStopZoom,
  };
  try {
    fs.writeFileSync(getDesktopPrefsPath(), JSON.stringify(desktopPrefs, null, 2), 'utf8');
  } catch {
    // Ignore write failure
  }
  refreshTrayMenu();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('desktop:prefs-changed', desktopPrefs);
  }
  return desktopPrefs;
}

function readSavedVaultPath() {
  try {
    const raw = fs.readFileSync(getVaultConfigPath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (typeof parsed?.vaultPath === 'string' && parsed.vaultPath && fs.existsSync(parsed.vaultPath)) {
      return parsed.vaultPath;
    }
  } catch {
    // Not configured yet
  }
  return null;
}

function saveVaultPath(vaultPath) {
  try {
    if (!vaultPath) {
      if (fs.existsSync(getVaultConfigPath())) fs.unlinkSync(getVaultConfigPath());
      return;
    }
    fs.writeFileSync(getVaultConfigPath(), JSON.stringify({ vaultPath }, null, 2), 'utf8');
  } catch {
    // Ignore write failure
  }
}

function sanitizeVaultFileName(rawName) {
  const base = path.basename(String(rawName || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || base === '.' || base === '..') return 'session.md';
  return base.endsWith('.md') ? base.slice(0, 140) : `${base.slice(0, 136)}.md`;
}

function isMeetingWindowName(name) {
  return /\b(zoom|zoom meeting|zoom workplace|google meet|meet -|microsoft teams|teams|slack|huddle|webex|discord)\b/i.test(
    String(name || '')
  );
}

/**
 * Distinguishes an active Zoom call/meeting window from the idle Zoom lobby/settings window.
 */
function isActiveZoomCallWindowName(rawName) {
  const name = String(rawName || '').trim();
  if (!name) return false;
  // Explicit idle/lobby Zoom windows to ignore
  if (
    /^(zoom|zoom workplace|zoom workplace -|zoom cloud meetings|zoom settings|settings|zoom chat|zoom mail|zoom calendar|zoom clips|zoom sign in|sign in)$/i.test(
      name
    )
  ) {
    return false;
  }
  return /\b(zoom meeting|zoom webinar|zoom call|zoom - meeting|zoom meeting controls|zoom share|zoom participant)\b/i.test(
    name
  );
}

function checkMacZoomCallProcess() {
  if (process.platform !== 'darwin') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('pgrep', ['-x', 'CptHost'], { timeout: 1500 }, (err, stdout) => {
      if (err) {
        resolve(false);
        return;
      }
      resolve(Boolean(String(stdout || '').trim()));
    });
  });
}

async function detectActiveZoomCall() {
  let matchedTitle = null;
  try {
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 1, height: 1 },
    });
    const zoomCallWin = sources.find(
      (s) => s.id.startsWith('window:') && isActiveZoomCallWindowName(s.name)
    );
    if (zoomCallWin) {
      matchedTitle = zoomCallWin.name.trim();
    }
  } catch {
    // desktopCapturer may require Screen Recording permission on macOS; fall back to process check
  }

  if (matchedTitle) {
    return { active: true, title: matchedTitle };
  }

  const macProcessActive = await checkMacZoomCallProcess();
  if (macProcessActive) {
    return { active: true, title: 'Zoom Meeting' };
  }

  return { active: false, title: null };
}

function emitZoomEvent(payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('desktop:zoom-event', payload);
}

function notifyNative(title, body) {
  if (!Notification.isSupported()) return;
  try {
    const note = new Notification({
      title: String(title || 'Recorder Flow').slice(0, 120),
      body: String(body || '').slice(0, 260),
      silent: false,
    });
    note.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });
    note.show();
  } catch {
    // Ignore notification failure
  }
}

async function pollZoomCallStatus() {
  if (zoomPollInFlight) return;
  zoomPollInFlight = true;
  try {
    const detected = await detectActiveZoomCall();

    if (detected.active) {
      zoomMissCount = 0;
      zoomConfirmCount += 1;
      const cleanTitle = detected.title || 'Zoom Meeting';

      // Require 2 consecutive detections (~3-6s) before triggering start so transient popups don't misfire
      if (!zoomCallActive && zoomConfirmCount >= 2) {
        zoomCallActive = true;
        zoomMeetingTitle = cleanTitle;
        if (tray) {
          tray.setToolTip(`Recorder Flow — Zoom call active (${cleanTitle})`);
        }

        if (rendererReady) {
          emitZoomEvent({
            event: 'started',
            active: true,
            meetingTitle: cleanTitle,
            autoRecord: desktopPrefs.autoRecordZoom,
            autoStop: desktopPrefs.autoStopZoom,
          });
          if (desktopPrefs.autoRecordZoom) {
            notifyNative(
              'Zoom call detected',
              'Auto-recording started using system default mic and speakers.'
            );
          }
        } else {
          pendingZoomStartTitle = cleanTitle;
        }
      } else if (zoomCallActive && cleanTitle !== zoomMeetingTitle) {
        zoomMeetingTitle = cleanTitle;
      }
    } else {
      zoomConfirmCount = 0;
      if (zoomCallActive) {
        zoomMissCount += 1;
        // Require 3 consecutive misses (~9s) before ending so breakout rooms / share switches don't cut off early
        if (zoomMissCount >= 3) {
          const endedTitle = zoomMeetingTitle;
          zoomCallActive = false;
          zoomMeetingTitle = null;
          zoomMissCount = 0;
          pendingZoomStartTitle = null;
          if (tray) {
            tray.setToolTip('Recorder Flow — Desktop AI Recorder');
          }
          emitZoomEvent({
            event: 'ended',
            active: false,
            meetingTitle: endedTitle,
            autoRecord: desktopPrefs.autoRecordZoom,
            autoStop: desktopPrefs.autoStopZoom,
          });
          if (desktopPrefs.autoStopZoom) {
            notifyNative('Zoom call ended', 'Stopping recording and saving your transcript.');
          }
        }
      }
    }
  } finally {
    zoomPollInFlight = false;
  }
}

function startZoomCallMonitor() {
  if (zoomMonitorTimer) return;
  zoomMonitorTimer = setInterval(() => {
    void pollZoomCallStatus();
  }, 3000);
  // Run an initial check shortly after startup
  setTimeout(() => {
    void pollZoomCallStatus();
  }, 2000);
}

function buildTrayIcon() {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <circle cx="16" cy="16" r="14" fill="#181A1F"/>
      <circle cx="16" cy="16" r="7" fill="#EA4335"/>
    </svg>
  `.trim();
  return nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  );
}

function sendDesktopCommand(command) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('desktop:command', command);
}

function setAlwaysOnTopState(enabled) {
  isAlwaysOnTop = Boolean(enabled);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(isAlwaysOnTop, 'floating');
  }
  refreshTrayMenu();
  return isAlwaysOnTop;
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function refreshTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    {
      label: 'Show Recorder Flow',
      click: () => showMainWindow(),
    },
    { type: 'separator' },
    {
      label: `Start / Stop Recording (${SHORTCUT_TOGGLE_RECORD})`,
      click: () => sendDesktopCommand('toggle-recording'),
    },
    {
      label: `Bookmark Moment (${SHORTCUT_BOOKMARK})`,
      click: () => sendDesktopCommand('add-bookmark'),
    },
    { type: 'separator' },
    {
      label: 'Auto-Record Zoom Calls',
      type: 'checkbox',
      checked: desktopPrefs.autoRecordZoom,
      click: (item) => {
        saveDesktopPrefs({ autoRecordZoom: item.checked });
      },
    },
    {
      label: 'Auto-Stop When Zoom Ends',
      type: 'checkbox',
      checked: desktopPrefs.autoStopZoom,
      click: (item) => {
        saveDesktopPrefs({ autoStopZoom: item.checked });
      },
    },
    {
      label: 'Start Minimized',
      type: 'checkbox',
      checked: desktopPrefs.startMinimized,
      click: (item) => {
        saveDesktopPrefs({ startMinimized: item.checked });
      },
    },
    {
      label: 'Always on Top (Floating Widget)',
      type: 'checkbox',
      checked: isAlwaysOnTop,
      click: (item) => {
        setAlwaysOnTopState(item.checked);
        sendDesktopCommand(item.checked ? 'always-on-top:on' : 'always-on-top:off');
      },
    },
    { type: 'separator' },
    {
      label: 'Quit Recorder Flow',
      click: () => app.quit(),
    },
  ]);
  tray.setContextMenu(menu);
}

function createMainWindow() {
  const launchHidden =
    desktopPrefs.startMinimized ||
    process.argv.includes('--minimized') ||
    process.argv.includes('--hidden');

  mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 420,
    minHeight: 560,
    show: !launchHidden,
    title: 'Recorder Flow',
    backgroundColor: '#131314',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Keep AudioContext, MediaRecorder, and Zoom auto-recording running smoothly while minimized
      backgroundThrottling: false,
    },
  });

  if (launchHidden) {
    // Keep window minimized in the taskbar / system tray without stealing focus
    mainWindow.once('ready-to-show', () => {
      if (mainWindow && !mainWindow.isDestroyed() && process.platform !== 'darwin') {
        mainWindow.minimize();
      }
    });
  }

  mainWindow.webContents.on('did-finish-load', () => {
    rendererReady = true;
    if (pendingZoomStartTitle && zoomCallActive) {
      const titleToSend = pendingZoomStartTitle;
      pendingZoomStartTitle = null;
      emitZoomEvent({
        event: 'started',
        active: true,
        meetingTitle: titleToSend,
        autoRecord: desktopPrefs.autoRecordZoom,
        autoStop: desktopPrefs.autoStopZoom,
      });
    }
  });

  // Allow Firebase & Google Workspace OAuth popups; open other external links in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      const allowedPopupHosts = [
        'accounts.google.com',
        'apis.google.com',
        'gen-lang-client-0566102720.firebaseapp.com',
      ];
      if (allowedPopupHosts.some((h) => parsed.hostname === h || parsed.hostname.endsWith(`.${h}`))) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 520,
            height: 660,
            autoHideMenuBar: true,
          },
        };
      }
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(url);
      }
    } catch {
      // Ignore malformed URLs
    }
    return { action: 'deny' };
  });

  void mainWindow.loadURL(APP_URL);
}

app.whenReady().then(() => {
  desktopPrefs = loadDesktopPrefs();

  // Automatically grant system audio loopback & preferred window/screen capture for getDisplayMedia
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['window', 'screen'] });
      if (sources.length > 0) {
        let chosen = null;
        if (preferredCaptureSourceId && preferredCaptureSourceId !== 'auto') {
          chosen = sources.find((s) => s.id === preferredCaptureSourceId) || null;
        }
        if (!chosen) {
          chosen =
            sources.find((s) => s.id.startsWith('window:') && isActiveZoomCallWindowName(s.name)) ||
            sources.find((s) => s.id.startsWith('window:') && isMeetingWindowName(s.name)) ||
            sources.find((s) => s.id.startsWith('screen:')) ||
            sources[0];
        }
        callback({ video: chosen, audio: 'loopback' });
        return;
      }
    } catch {
      // Fall through to empty callback
    }
    callback({});
  });

  // Grant microphone and desktop notification permissions for the app origin
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = new Set(['media', 'audioCapture', 'notifications', 'display-capture']);
    callback(allowed.has(permission));
  });

  createMainWindow();

  // System Tray
  tray = new Tray(buildTrayIcon());
  tray.setToolTip('Recorder Flow — Desktop AI Recorder');
  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
      mainWindow.focus();
    } else {
      showMainWindow();
    }
  });
  refreshTrayMenu();

  // Start background Zoom call start/end detector
  startZoomCallMonitor();

  // OS-wide Global Keyboard Shortcuts
  globalShortcut.register(SHORTCUT_TOGGLE_RECORD, () => {
    sendDesktopCommand('toggle-recording');
  });
  globalShortcut.register(SHORTCUT_BOOKMARK, () => {
    sendDesktopCommand('add-bookmark');
  });

  // Typed IPC Handlers
  ipcMain.handle('desktop:get-state', () => ({
    isElectron: true,
    platform: process.platform,
    alwaysOnTop: isAlwaysOnTop,
    prefs: desktopPrefs,
    zoomCallActive,
    zoomMeetingTitle,
    shortcuts: {
      toggleRecord: SHORTCUT_TOGGLE_RECORD,
      bookmark: SHORTCUT_BOOKMARK,
    },
  }));

  ipcMain.handle('desktop:get-prefs', () => desktopPrefs);

  ipcMain.handle('desktop:set-prefs', (_event, partial) => {
    return saveDesktopPrefs(partial || {});
  });

  ipcMain.handle('desktop:get-zoom-status', () => ({
    active: zoomCallActive,
    meetingTitle: zoomMeetingTitle,
  }));

  ipcMain.handle('desktop:minimize-window', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.minimize();
    }
    return true;
  });

  ipcMain.handle('desktop:show-window', () => {
    showMainWindow();
    return true;
  });

  ipcMain.handle('desktop:set-always-on-top', (_event, enabled) => {
    return setAlwaysOnTopState(Boolean(enabled));
  });

  ipcMain.handle('desktop:set-preferred-capture-source', (_event, sourceId) => {
    preferredCaptureSourceId =
      typeof sourceId === 'string' && sourceId.trim() ? sourceId.trim() : 'auto';
    return preferredCaptureSourceId;
  });

  ipcMain.handle('desktop:list-capture-sources', async () => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['window', 'screen'],
        thumbnailSize: { width: 1, height: 1 },
      });
      return sources
        .filter((s) => s.name && s.name !== 'Recorder Flow')
        .map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.id.startsWith('screen:') ? 'screen' : 'window',
          isMeetingApp: isMeetingWindowName(s.name),
        }))
        .sort((a, b) => {
          if (a.isMeetingApp !== b.isMeetingApp) return a.isMeetingApp ? -1 : 1;
          if (a.kind !== b.kind) return a.kind === 'window' ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
    } catch {
      return [];
    }
  });

  ipcMain.handle('desktop:capture-frame', async (_event, sourceId) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['window', 'screen'],
        thumbnailSize: { width: 1280, height: 720 },
      });
      if (sources.length === 0) return null;

      const requestedId =
        typeof sourceId === 'string' && sourceId.trim() ? sourceId.trim() : preferredCaptureSourceId;

      let target = null;
      if (requestedId && requestedId !== 'auto') {
        target = sources.find((s) => s.id === requestedId) || null;
      }
      if (!target) {
        // Prioritize Zoom or other active video call windows automatically
        target =
          sources.find((s) => s.id.startsWith('window:') && /\bzoom\b/i.test(s.name)) ||
          sources.find((s) => s.id.startsWith('window:') && isMeetingWindowName(s.name)) ||
          sources.find((s) => s.id.startsWith('screen:')) ||
          sources[0];
      }

      if (!target || target.thumbnail.isEmpty()) return null;
      const jpegBuf = target.thumbnail.toJPEG(72);
      return {
        imageBase64: jpegBuf.toString('base64'),
        mimeType: 'image/jpeg',
        sourceId: target.id,
        sourceName: target.name,
      };
    } catch {
      return null;
    }
  });

  ipcMain.handle('desktop:notify', (_event, payload) => {
    if (!Notification.isSupported()) return false;
    const title = typeof payload?.title === 'string' ? payload.title.slice(0, 120) : 'Recorder Flow';
    const body = typeof payload?.body === 'string' ? payload.body.slice(0, 260) : '';
    const note = new Notification({ title, body, silent: false });
    note.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });
    note.show();
    return true;
  });

  // Local Offline Vault Folder IPC Handlers (Two-Way sessions/ & inbox/)
  ipcMain.handle('desktop:get-vault-folder', () => {
    const vaultPath = readSavedVaultPath();
    if (!vaultPath) return null;
    return { path: vaultPath, name: path.basename(vaultPath) };
  });

  ipcMain.handle('desktop:pick-vault-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Choose Local Recorder Flow Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return null;
    }
    const chosen = result.filePaths[0];
    fs.mkdirSync(path.join(chosen, 'sessions'), { recursive: true });
    fs.mkdirSync(path.join(chosen, 'inbox'), { recursive: true });
    saveVaultPath(chosen);
    return { path: chosen, name: path.basename(chosen) };
  });

  ipcMain.handle('desktop:clear-vault-folder', () => {
    saveVaultPath(null);
    return true;
  });

  ipcMain.handle('desktop:open-vault-folder', async () => {
    const vaultPath = readSavedVaultPath();
    if (!vaultPath) return false;
    const err = await shell.openPath(vaultPath);
    return !err;
  });

  ipcMain.handle('desktop:vault-write-session', (_event, payload) => {
    const vaultPath = readSavedVaultPath();
    if (!vaultPath) return false;
    const sessionsDir = path.join(vaultPath, 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const safeName = sanitizeVaultFileName(payload?.fileName);
    const fullPath = path.resolve(sessionsDir, safeName);
    if (!fullPath.startsWith(path.resolve(sessionsDir) + path.sep)) {
      return false;
    }
    const content = typeof payload?.content === 'string' ? payload.content.slice(0, 200000) : '';
    fs.writeFileSync(fullPath, content, 'utf8');
    return true;
  });

  ipcMain.handle('desktop:vault-delete-session', (_event, payload) => {
    const vaultPath = readSavedVaultPath();
    if (!vaultPath) return false;
    const idSuffix = String(payload?.idSuffix || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(-14);
    if (!idSuffix) return false;
    const sessionsDir = path.join(vaultPath, 'sessions');
    if (!fs.existsSync(sessionsDir)) return true;
    const suffixMatch = `_${idSuffix}.md`;
    for (const entry of fs.readdirSync(sessionsDir)) {
      if (entry.endsWith(suffixMatch)) {
        const target = path.resolve(sessionsDir, entry);
        if (target.startsWith(path.resolve(sessionsDir) + path.sep)) {
          try {
            fs.unlinkSync(target);
          } catch {
            // Ignore unlink error
          }
        }
      }
    }
    return true;
  });

  ipcMain.handle('desktop:vault-read-sessions', () => {
    const vaultPath = readSavedVaultPath();
    if (!vaultPath) return [];
    const results = [];
    const readDir = (dirPath, subdir) => {
      if (!fs.existsSync(dirPath)) return;
      for (const entry of fs.readdirSync(dirPath).slice(0, 60)) {
        if (!/\.(md|markdown|txt)$/i.test(entry)) continue;
        const fullPath = path.resolve(dirPath, entry);
        if (!fullPath.startsWith(path.resolve(dirPath) + path.sep)) continue;
        try {
          const stat = fs.statSync(fullPath);
          if (!stat.isFile() || stat.size === 0 || stat.size > 512 * 1024) continue;
          const content = fs.readFileSync(fullPath, 'utf8').slice(0, 60000);
          results.push({
            name: entry,
            subdir,
            content,
            modifiedMs: Math.round(stat.mtimeMs),
          });
        } catch {
          // Skip unreadable file
        }
      }
    };
    readDir(path.join(vaultPath, 'sessions'), 'sessions');
    readDir(vaultPath, 'root');
    return results.slice(0, 60);
  });

  ipcMain.handle('desktop:vault-read-inbox', () => {
    const vaultPath = readSavedVaultPath();
    if (!vaultPath) return [];
    const inboxDir = path.join(vaultPath, 'inbox');
    fs.mkdirSync(inboxDir, { recursive: true });
    const files = [];
    for (const entry of fs.readdirSync(inboxDir).slice(0, 25)) {
      if (!/\.(md|markdown|txt)$/i.test(entry)) continue;
      const fullPath = path.resolve(inboxDir, entry);
      if (!fullPath.startsWith(path.resolve(inboxDir) + path.sep)) continue;
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile() || stat.size === 0 || stat.size > 512 * 1024) continue;
        const content = fs.readFileSync(fullPath, 'utf8').slice(0, 50000);
        files.push({
          name: entry,
          content,
          modifiedMs: Math.round(stat.mtimeMs),
        });
      } catch {
        // Skip unreadable file
      }
    }
    return files;
  });

  // Zero-OAuth Enterprise Calendar Cue IPC Handlers (Windows Outlook COM, Local .ics File, Direct ICS URL)
  ipcMain.handle('desktop:calendar-fetch-ics-url', async (_event, rawUrl) => {
    const parseHttpsUrl = (candidate) => {
      const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
      if (!trimmed || trimmed.length > 2048) {
        throw new Error('Please enter a valid HTTPS or webcal:// calendar ICS URL.');
      }
      const normalized = trimmed.replace(/^webcal:\/\//i, 'https://');
      let parsed;
      try {
        parsed = new URL(normalized);
      } catch {
        throw new Error('Invalid calendar ICS URL format.');
      }
      if (parsed.protocol !== 'https:') {
        throw new Error('Only secure https:// (or webcal://) calendar URLs are supported.');
      }
      if (parsed.username || parsed.password) {
        throw new Error('Calendar URLs cannot include embedded credentials.');
      }
      return parsed;
    };

    let currentUrl = parseHttpsUrl(rawUrl);
    let resp = null;
    for (let hop = 0; hop < 4; hop++) {
      resp = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
        headers: {
          Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1',
          'User-Agent': 'RecorderFlow-Desktop/1.0',
        },
      });
      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        if (!loc || hop === 3) {
          throw new Error('Calendar feed returned too many redirects.');
        }
        currentUrl = parseHttpsUrl(new URL(loc, currentUrl).toString());
        continue;
      }
      break;
    }

    if (!resp || !resp.ok) {
      throw new Error(`Calendar feed returned HTTP ${resp?.status || 502}.`);
    }
    const MAX_BYTES = 2 * 1024 * 1024;
    const contentLen = Number(resp.headers.get('content-length') || '0');
    if (Number.isFinite(contentLen) && contentLen > MAX_BYTES) {
      throw new Error('Calendar feed exceeds the 2 MB size limit.');
    }
    const text = (await resp.text()).slice(0, MAX_BYTES);
    if (!text.includes('BEGIN:VCALENDAR')) {
      throw new Error('URL did not return a valid iCalendar (.ics) feed.');
    }
    return { icsText: text, fetchedAtMs: Date.now() };
  });

  ipcMain.handle('desktop:calendar-get-ics-file', () => {
    const filePath = readSavedIcsFilePath();
    if (!filePath) return null;
    return { path: filePath, name: path.basename(filePath) };
  });

  ipcMain.handle('desktop:calendar-pick-ics-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Choose Local Calendar (.ics) File',
      properties: ['openFile'],
      filters: [{ name: 'iCalendar Files', extensions: ['ics'] }],
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return null;
    }
    const chosen = result.filePaths[0];
    if (!chosen.toLowerCase().endsWith('.ics')) return null;
    const stat = fs.statSync(chosen);
    if (!stat.isFile() || stat.size > 5 * 1024 * 1024) {
      throw new Error('Calendar .ics file must be under 5 MB.');
    }
    const icsText = fs.readFileSync(chosen, 'utf8').slice(0, 2 * 1024 * 1024);
    if (!icsText.includes('BEGIN:VCALENDAR')) {
      throw new Error('Selected file is not a valid .ics calendar file.');
    }
    saveIcsFilePath(chosen);
    return { path: chosen, name: path.basename(chosen), icsText };
  });

  ipcMain.handle('desktop:calendar-read-ics-file', () => {
    const filePath = readSavedIcsFilePath();
    if (!filePath) return null;
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size > 5 * 1024 * 1024) return null;
      const icsText = fs.readFileSync(filePath, 'utf8').slice(0, 2 * 1024 * 1024);
      if (!icsText.includes('BEGIN:VCALENDAR')) return null;
      return { path: filePath, name: path.basename(filePath), icsText };
    } catch {
      return null;
    }
  });

  ipcMain.handle('desktop:calendar-clear-ics-file', () => {
    saveIcsFilePath(null);
    return true;
  });

  ipcMain.handle('desktop:calendar-read-windows-outlook', () => {
    return readWindowsOutlookCalendar();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('will-quit', () => {
  if (zoomMonitorTimer) {
    clearInterval(zoomMonitorTimer);
    zoomMonitorTimer = null;
  }
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
