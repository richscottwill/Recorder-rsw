import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { DesktopCaptureSource } from '../types';

export interface DesktopAutomationPrefs {
  startMinimized: boolean;
  autoRecordZoom: boolean;
  autoStopZoom: boolean;
}

export interface DesktopZoomEvent {
  event: 'started' | 'ended';
  active: boolean;
  meetingTitle: string | null;
  autoRecord: boolean;
  autoStop: boolean;
}

export interface RecorderDesktopApi {
  isElectron: boolean;
  platform: string;
  getState: () => Promise<{
    isElectron: boolean;
    platform: string;
    alwaysOnTop: boolean;
    prefs?: DesktopAutomationPrefs;
    zoomCallActive?: boolean;
    zoomMeetingTitle?: string | null;
    shortcuts: {
      toggleRecord: string;
      bookmark: string;
    };
  }>;
  getPrefs?: () => Promise<DesktopAutomationPrefs>;
  setPrefs?: (partial: Partial<DesktopAutomationPrefs>) => Promise<DesktopAutomationPrefs>;
  getZoomStatus?: () => Promise<{ active: boolean; meetingTitle: string | null }>;
  minimizeWindow?: () => Promise<boolean>;
  showWindow?: () => Promise<boolean>;
  setAlwaysOnTop: (enabled: boolean) => Promise<boolean>;
  notify: (payload: { title: string; body: string }) => Promise<boolean>;
  listCaptureSources?: () => Promise<DesktopCaptureSource[]>;
  captureWindowFrame?: (sourceId?: string) => Promise<{
    imageBase64: string;
    mimeType: string;
    sourceId: string;
    sourceName: string;
  } | null>;
  setPreferredCaptureSource?: (sourceId: string) => Promise<string>;
  getVaultFolder?: () => Promise<{ path: string; name: string } | null>;
  pickVaultFolder?: () => Promise<{ path: string; name: string } | null>;
  clearVaultFolder?: () => Promise<boolean>;
  openVaultFolder?: () => Promise<boolean>;
  vaultWriteSession?: (payload: { fileName: string; content: string }) => Promise<boolean>;
  vaultDeleteSession?: (payload: { idSuffix: string }) => Promise<boolean>;
  vaultReadSessions?: () => Promise<
    Array<{ name: string; subdir: string; content: string; modifiedMs: number }>
  >;
  vaultReadInbox?: () => Promise<Array<{ name: string; content: string; modifiedMs: number }>>;
  calendarFetchIcsUrl?: (url: string) => Promise<{ icsText: string; fetchedAtMs: number }>;
  calendarGetIcsFile?: () => Promise<{ path: string; name: string } | null>;
  calendarPickIcsFile?: () => Promise<{ path: string; name: string; icsText: string } | null>;
  calendarReadIcsFile?: () => Promise<{ path: string; name: string; icsText: string } | null>;
  calendarClearIcsFile?: () => Promise<boolean>;
  calendarReadWindowsOutlook?: () => Promise<{
    available: boolean;
    platform: string;
    reason: string | null;
    events: Array<{
      id: string;
      title: string;
      startMs: number;
      endMs: number;
      busyStatus: 'busy' | 'tentative' | 'oof';
    }>;
  }>;
  onCommand: (handler: (command: string) => void) => () => void;
  onZoomEvent?: (handler: (payload: DesktopZoomEvent) => void) => () => void;
  onPrefsChanged?: (handler: (prefs: DesktopAutomationPrefs) => void) => () => void;
}

declare global {
  interface Window {
    recorderDesktop?: RecorderDesktopApi;
  }
}

const NOTIFY_STORAGE_KEY = 'recorder_flow_desktop_notifications';
const DESKTOP_PREFS_STORAGE_KEY = 'recorder_flow_desktop_automation_prefs_v1';

const DEFAULT_PREFS: DesktopAutomationPrefs = {
  startMinimized: true,
  autoRecordZoom: true,
  autoStopZoom: true,
};

function loadLocalDesktopPrefs(): DesktopAutomationPrefs {
  try {
    const raw = localStorage.getItem(DESKTOP_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<DesktopAutomationPrefs>;
    return {
      startMinimized:
        typeof parsed.startMinimized === 'boolean'
          ? parsed.startMinimized
          : DEFAULT_PREFS.startMinimized,
      autoRecordZoom:
        typeof parsed.autoRecordZoom === 'boolean'
          ? parsed.autoRecordZoom
          : DEFAULT_PREFS.autoRecordZoom,
      autoStopZoom:
        typeof parsed.autoStopZoom === 'boolean' ? parsed.autoStopZoom : DEFAULT_PREFS.autoStopZoom,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function saveLocalDesktopPrefs(prefs: DesktopAutomationPrefs): void {
  try {
    localStorage.setItem(DESKTOP_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage error
  }
}

export function useDesktopBridge(handlers: {
  onToggleRecording: () => void;
  onAddBookmark: () => void;
  onZoomCallStarted?: (meetingTitle: string) => void;
  onZoomCallEnded?: (meetingTitle: string | null) => void;
}) {
  const desktopApi = typeof window !== 'undefined' ? window.recorderDesktop : undefined;
  const isElectron = Boolean(desktopApi?.isElectron);
  const platform = desktopApi?.platform || (typeof navigator !== 'undefined' && /win/i.test(navigator.platform || navigator.userAgent) ? 'win32' : 'web');

  const [alwaysOnTop, setAlwaysOnTopState] = useState(false);
  const [desktopPrefs, setDesktopPrefs] = useState<DesktopAutomationPrefs>(() =>
    loadLocalDesktopPrefs()
  );
  const [zoomCallActive, setZoomCallActive] = useState(false);
  const [zoomMeetingTitle, setZoomMeetingTitle] = useState<string | null>(null);
  const [globalShortcuts, setGlobalShortcuts] = useState<{
    toggleRecord: string;
    bookmark: string;
  }>({
    toggleRecord: 'Alt+R',
    bookmark: 'Alt+B',
  });

  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(() => {
    if (isElectron) return true;
    try {
      const saved = localStorage.getItem(NOTIFY_STORAGE_KEY);
      if (saved === 'true') {
        return typeof Notification !== 'undefined' && Notification.permission === 'granted';
      }
      return false;
    } catch {
      return false;
    }
  });

  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => {
    if (isElectron) return 'granted';
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
  });

  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    if (!desktopApi?.isElectron) return;
    let mounted = true;
    void desktopApi
      .getState()
      .then((st) => {
        if (!mounted) return;
        setAlwaysOnTopState(Boolean(st.alwaysOnTop));
        if (st.shortcuts) {
          setGlobalShortcuts(st.shortcuts);
        }
        if (st.prefs) {
          setDesktopPrefs(st.prefs);
          saveLocalDesktopPrefs(st.prefs);
        }
        if (typeof st.zoomCallActive === 'boolean') {
          setZoomCallActive(st.zoomCallActive);
          setZoomMeetingTitle(st.zoomMeetingTitle ?? null);
        }
      })
      .catch(() => undefined);

    const unsubCmd = desktopApi.onCommand((cmd) => {
      if (cmd === 'toggle-recording') {
        handlersRef.current.onToggleRecording();
      } else if (cmd === 'add-bookmark') {
        handlersRef.current.onAddBookmark();
      } else if (cmd === 'always-on-top:on') {
        setAlwaysOnTopState(true);
      } else if (cmd === 'always-on-top:off') {
        setAlwaysOnTopState(false);
      }
    });

    const unsubZoom = desktopApi.onZoomEvent
      ? desktopApi.onZoomEvent((payload) => {
          setZoomCallActive(Boolean(payload.active));
          setZoomMeetingTitle(payload.meetingTitle ?? null);
          if (payload.event === 'started' && payload.autoRecord) {
            handlersRef.current.onZoomCallStarted?.(payload.meetingTitle || 'Zoom Meeting');
          } else if (payload.event === 'ended' && payload.autoStop) {
            handlersRef.current.onZoomCallEnded?.(payload.meetingTitle ?? null);
          }
        })
      : () => {};

    const unsubPrefs = desktopApi.onPrefsChanged
      ? desktopApi.onPrefsChanged((nextPrefs) => {
          setDesktopPrefs(nextPrefs);
          saveLocalDesktopPrefs(nextPrefs);
        })
      : () => {};

    return () => {
      mounted = false;
      unsubCmd();
      unsubZoom();
      unsubPrefs();
    };
  }, [desktopApi]);

  const updateDesktopPrefs = useCallback(
    async (partial: Partial<DesktopAutomationPrefs>) => {
      const merged: DesktopAutomationPrefs = { ...desktopPrefs, ...partial };
      setDesktopPrefs(merged);
      saveLocalDesktopPrefs(merged);
      if (desktopApi?.isElectron && desktopApi.setPrefs) {
        try {
          const saved = await desktopApi.setPrefs(partial);
          setDesktopPrefs(saved);
          saveLocalDesktopPrefs(saved);
        } catch {
          // Keep optimistic local state
        }
      }
    },
    [desktopApi, desktopPrefs]
  );

  const toggleAlwaysOnTop = useCallback(async () => {
    if (!desktopApi?.isElectron) return;
    const next = await desktopApi.setAlwaysOnTop(!alwaysOnTop);
    setAlwaysOnTopState(Boolean(next));
  }, [alwaysOnTop, desktopApi]);

  const toggleNotifications = useCallback(async () => {
    if (isElectron) {
      setNotificationsEnabled((prev) => !prev);
      return;
    }
    if (typeof Notification === 'undefined') {
      setNotificationPermission('unsupported');
      return;
    }
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      try {
        localStorage.setItem(NOTIFY_STORAGE_KEY, 'false');
      } catch {
        // Ignore storage error
      }
      return;
    }
    let perm = Notification.permission;
    if (perm === 'default') {
      perm = await Notification.requestPermission();
    }
    setNotificationPermission(perm);
    const enabled = perm === 'granted';
    setNotificationsEnabled(enabled);
    try {
      localStorage.setItem(NOTIFY_STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      // Ignore storage error
    }
  }, [isElectron, notificationsEnabled]);

  const sendDesktopNotification = useCallback(
    (title: string, body: string) => {
      if (!notificationsEnabled) return;
      if (desktopApi?.isElectron) {
        void desktopApi.notify({ title, body }).catch(() => undefined);
        return;
      }
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          const note = new Notification(title, {
            body: body.slice(0, 220),
            icon: '/icon-192.png',
          });
          note.onclick = () => {
            window.focus();
            note.close();
          };
        } catch {
          // Ignore notification failure in restricted iframes
        }
      }
    },
    [desktopApi, notificationsEnabled]
  );

  const listCaptureSources = useCallback(async (): Promise<DesktopCaptureSource[]> => {
    if (!desktopApi?.listCaptureSources) return [];
    try {
      return await desktopApi.listCaptureSources();
    } catch {
      return [];
    }
  }, [desktopApi]);

  const captureWindowFrame = useCallback(
    async (sourceId?: string) => {
      if (!desktopApi?.captureWindowFrame) return null;
      try {
        return await desktopApi.captureWindowFrame(sourceId);
      } catch {
        return null;
      }
    },
    [desktopApi]
  );

  const setPreferredCaptureSource = useCallback(
    async (sourceId: string) => {
      if (!desktopApi?.setPreferredCaptureSource) return;
      try {
        await desktopApi.setPreferredCaptureSource(sourceId);
      } catch {
        // Ignore IPC error
      }
    },
    [desktopApi]
  );

  const calendarFetchIcsUrl = useCallback(
    async (url: string) => {
      if (!desktopApi?.calendarFetchIcsUrl) return null;
      return desktopApi.calendarFetchIcsUrl(url);
    },
    [desktopApi]
  );

  const calendarPickIcsFile = useCallback(async () => {
    if (!desktopApi?.calendarPickIcsFile) return null;
    return desktopApi.calendarPickIcsFile();
  }, [desktopApi]);

  const calendarReadIcsFile = useCallback(async () => {
    if (!desktopApi?.calendarReadIcsFile) return null;
    return desktopApi.calendarReadIcsFile();
  }, [desktopApi]);

  const calendarClearIcsFile = useCallback(async () => {
    if (!desktopApi?.calendarClearIcsFile) return false;
    return desktopApi.calendarClearIcsFile();
  }, [desktopApi]);

  const calendarReadWindowsOutlook = useCallback(async () => {
    if (!desktopApi?.calendarReadWindowsOutlook) {
      return {
        available: false,
        platform,
        reason: 'Install and run the Windows desktop app to read local Outlook Classic directly.',
        events: [],
      };
    }
    return desktopApi.calendarReadWindowsOutlook();
  }, [desktopApi, platform]);

  return useMemo(
    () => ({
      isElectron,
      platform,
      alwaysOnTop,
      desktopPrefs,
      updateDesktopPrefs,
      zoomCallActive,
      zoomMeetingTitle,
      globalShortcuts,
      notificationsEnabled,
      notificationPermission,
      toggleAlwaysOnTop,
      toggleNotifications,
      sendDesktopNotification,
      listCaptureSources,
      captureWindowFrame,
      setPreferredCaptureSource,
      calendarFetchIcsUrl,
      calendarPickIcsFile,
      calendarReadIcsFile,
      calendarClearIcsFile,
      calendarReadWindowsOutlook,
    }),
    [
      isElectron,
      platform,
      alwaysOnTop,
      desktopPrefs,
      updateDesktopPrefs,
      zoomCallActive,
      zoomMeetingTitle,
      globalShortcuts,
      notificationsEnabled,
      notificationPermission,
      toggleAlwaysOnTop,
      toggleNotifications,
      sendDesktopNotification,
      listCaptureSources,
      captureWindowFrame,
      setPreferredCaptureSource,
      calendarFetchIcsUrl,
      calendarPickIcsFile,
      calendarReadIcsFile,
      calendarClearIcsFile,
      calendarReadWindowsOutlook,
    ]
  );
}
