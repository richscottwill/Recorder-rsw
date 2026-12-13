import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  Link2,
  Loader2,
  Monitor,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Video,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { DriveFolderItem } from '../lib/api';
import type { DesktopAutomationPrefs } from '../hooks/useDesktopBridge';
import {
  formatCalendarDisplayLabel,
  formatTimeRange,
  type CalendarCueEvaluation,
  type CalendarCueMode,
  type CalendarCueSettings,
  type CalendarSourceType,
} from '../lib/calendarCue';
import {
  supportsBrowserDirectoryPicker,
  type DefaultDriveFolder,
  type LocalVaultInfo,
} from '../lib/offlineVault';
import { GoogleSignInButton } from './GoogleSignInButton';

interface SettingsViewProps {
  offlineOnly: boolean;
  onToggleOfflineOnly: (enabled: boolean) => void;
  isElectron: boolean;
  desktopPrefs: DesktopAutomationPrefs;
  onUpdateDesktopPrefs: (partial: Partial<DesktopAutomationPrefs>) => Promise<void>;
  zoomCallActive: boolean;
  zoomMeetingTitle: string | null;
  localVault: LocalVaultInfo;
  localVaultSyncing: boolean;
  localVaultStatus: string | null;
  onPickLocalVault: () => Promise<void>;
  onReconnectLocalVault: () => Promise<void>;
  onReloadLocalVault: () => Promise<void>;
  onExportAllToLocalVault: () => Promise<void>;
  onOpenLocalVault: () => Promise<void>;
  onClearLocalVault: () => Promise<void>;
  // Default Google Drive Folder
  isSignedIn: boolean;
  hasWorkspaceToken: boolean;
  onSignIn: () => void;
  defaultDriveFolder: DefaultDriveFolder | null;
  driveFolderSyncing: boolean;
  driveFolderStatus: string | null;
  onListDriveFolders: (q?: string) => Promise<DriveFolderItem[]>;
  onSelectDefaultDriveFolder: (folder: DefaultDriveFolder | null) => Promise<void>;
  onReloadDefaultDriveFolder: () => Promise<void>;
  // Zero-OAuth Enterprise Calendar Cue
  platform: string;
  calendarSettings: CalendarCueSettings;
  calendarEventsCount: number;
  calendarEvaluation: CalendarCueEvaluation;
  calendarSyncing: boolean;
  calendarStatus: string | null;
  calendarError: string | null;
  onUpdateCalendarSettings: (partial: Partial<CalendarCueSettings>) => void;
  onSyncCalendarNow: (override?: Partial<CalendarCueSettings>) => Promise<void>;
  onPickCalendarIcsFile: (browserFile?: File) => Promise<void>;
  onClearCalendarSource: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  offlineOnly,
  onToggleOfflineOnly,
  isElectron,
  desktopPrefs,
  onUpdateDesktopPrefs,
  zoomCallActive,
  zoomMeetingTitle,
  localVault,
  localVaultSyncing,
  localVaultStatus,
  onPickLocalVault,
  onReconnectLocalVault,
  onReloadLocalVault,
  onExportAllToLocalVault,
  onOpenLocalVault,
  onClearLocalVault,
  isSignedIn,
  hasWorkspaceToken,
  onSignIn,
  defaultDriveFolder,
  driveFolderSyncing,
  driveFolderStatus,
  onListDriveFolders,
  onSelectDefaultDriveFolder,
  onReloadDefaultDriveFolder,
  platform,
  calendarSettings,
  calendarEventsCount,
  calendarEvaluation,
  calendarSyncing,
  calendarStatus,
  calendarError,
  onUpdateCalendarSettings,
  onSyncCalendarNow,
  onPickCalendarIcsFile,
  onClearCalendarSource,
}) => {
  const [driveSearch, setDriveSearch] = useState('');
  const [driveFolders, setDriveFolders] = useState<DriveFolderItem[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [folderBrowserOpen, setFolderBrowserOpen] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [icsUrlDraft, setIcsUrlDraft] = useState(calendarSettings.icsUrl);
  const icsFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setIcsUrlDraft(calendarSettings.icsUrl);
  }, [calendarSettings.icsUrl]);

  const canPickLocalFolder = isElectron || supportsBrowserDirectoryPicker();
  const isWindowsDesktop = isElectron && platform === 'win32';

  const loadFolders = async (q?: string) => {
    setFolderBrowserOpen(true);
    setLoadingFolders(true);
    setDriveError(null);
    try {
      const list = await onListDriveFolders(q);
      setDriveFolders(list);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Unable to load Drive folders.');
    } finally {
      setLoadingFolders(false);
    }
  };

  useEffect(() => {
    if (offlineOnly) {
      setFolderBrowserOpen(false);
    }
  }, [offlineOnly]);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-display text-xl font-semibold tracking-tight text-[#1F1F1F] dark:text-[#E3E3E3]">
          Settings
        </h1>
      </div>

      {/* 1. Offline-Only Mode */}
      <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              Storage &amp; Network Mode
            </h2>
            <p className="mt-0.5 text-xs text-[#444746] dark:text-[#9AA0A6]">
              {offlineOnly
                ? 'Offline Only: recordings, transcripts, and notes stay strictly on this device with zero cloud sync.'
                : 'Cloud + Local: syncs with your Google account, Drive, and optional local folder.'}
            </p>
          </div>

          <div className="inline-flex items-center gap-0.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F0F4F9] dark:bg-[#131314] p-0.5 self-start sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => onToggleOfflineOnly(false)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                !offlineOnly
                  ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                  : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
              }`}
            >
              <Wifi className="h-3.5 w-3.5" />
              <span>Cloud + Local</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleOfflineOnly(true)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                offlineOnly
                  ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                  : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
              }`}
            >
              <WifiOff className="h-3.5 w-3.5" />
              <span>Offline Only</span>
            </button>
          </div>
        </div>
      </section>

      {/* 2. Default Local Transcripts Folder */}
      <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              Default Local Transcripts Folder
            </h2>
            <p className="mt-0.5 text-xs text-[#444746] dark:text-[#9AA0A6]">
              Auto-loads Markdown &amp; text transcripts on startup and saves new recordings into{' '}
              <code className="font-mono text-[11px]">sessions/</code> (with{' '}
              <code className="font-mono text-[11px]">inbox/</code> for external files).
            </p>
          </div>

          {canPickLocalFolder && (
            <button
              type="button"
              onClick={() => void onPickLocalVault()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer whitespace-nowrap shrink-0 self-start"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>{localVault.connected ? 'Change Folder' : 'Choose Folder'}</span>
            </button>
          )}
        </div>

        {!canPickLocalFolder ? (
          <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
            Direct folder linking requires the installed desktop app or a Chromium desktop browser
            (Chrome, Edge, Brave). Your transcripts still save offline in local browser storage.
          </p>
        ) : localVault.connected ? (
          <div className="border-t border-[#E0E3E7] dark:border-[#282A2C] pt-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Folder className="h-4 w-4 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] truncate">
                    {localVault.name}
                  </p>
                  {localVault.path && (
                    <p className="font-mono text-[11px] text-[#747775] dark:text-[#9AA0A6] truncate">
                      {localVault.path}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {localVault.needsPermission ? (
                  <button
                    type="button"
                    onClick={() => void onReconnectLocalVault()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3 py-1 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer whitespace-nowrap"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>Reconnect Folder</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={localVaultSyncing}
                      onClick={() => void onReloadLocalVault()}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className={`h-3 w-3 ${localVaultSyncing ? 'animate-spin' : ''}`} />
                      <span>Load Now</span>
                    </button>
                    <button
                      type="button"
                      disabled={localVaultSyncing}
                      onClick={() => void onExportAllToLocalVault()}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <Upload className="h-3 w-3" />
                      <span>Export All</span>
                    </button>
                    {isElectron && (
                      <button
                        type="button"
                        onClick={() => void onOpenLocalVault()}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>Open</span>
                      </button>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onClick={() => void onClearLocalVault()}
                  aria-label="Clear default local folder"
                  className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1 text-xs font-medium text-[#B3261E] dark:text-[#F2B8B5] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            {localVaultStatus && (
              <p className="text-xs text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                {localVaultStatus}
              </p>
            )}
          </div>
        ) : (
          <p className="border-t border-[#E0E3E7] dark:border-[#282A2C] pt-3 text-xs text-[#747775] dark:text-[#9AA0A6]">
            No default local folder set yet.
          </p>
        )}
      </section>

      {/* 3. Default Google Drive Folder */}
      <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              Default Google Drive Folder
            </h2>
            <p className="mt-0.5 text-xs text-[#444746] dark:text-[#9AA0A6]">
              Auto-loads transcripts &amp; recordings from this Drive folder whenever you are online.
            </p>
          </div>

          {!offlineOnly && hasWorkspaceToken && (
            <button
              type="button"
              disabled={loadingFolders}
              onClick={() => void loadFolders(driveSearch)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 self-start"
            >
              {loadingFolders ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <HardDrive className="h-3.5 w-3.5" />
              )}
              <span>{defaultDriveFolder ? 'Change Folder' : 'Choose Drive Folder'}</span>
            </button>
          )}
        </div>

        {offlineOnly ? (
          <p className="border-t border-[#E0E3E7] dark:border-[#282A2C] pt-3 text-xs text-[#747775] dark:text-[#9AA0A6]">
            Paused while Offline Only is active.
            {defaultDriveFolder ? ` Saved folder: ${defaultDriveFolder.name}.` : ''}
          </p>
        ) : !isSignedIn || !hasWorkspaceToken ? (
          <div className="flex flex-col gap-2.5 border-t border-[#E0E3E7] dark:border-[#282A2C] pt-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
              Connect Google Drive to choose a default transcripts folder.
            </p>
            <GoogleSignInButton onClick={onSignIn} label="Connect Drive" compact />
          </div>
        ) : (
          <div className="border-t border-[#E0E3E7] dark:border-[#282A2C] pt-3.5 space-y-3">
            {defaultDriveFolder ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <HardDrive className="h-4 w-4 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                  <span className="text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] truncate">
                    {defaultDriveFolder.name}
                  </span>
                  {defaultDriveFolder.webViewLink && (
                    <a
                      href={defaultDriveFolder.webViewLink}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-[#0B57D0] dark:text-[#A8C7FA] hover:underline shrink-0"
                    >
                      <span>Open</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={driveFolderSyncing}
                    onClick={() => void onReloadDefaultDriveFolder()}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className={`h-3 w-3 ${driveFolderSyncing ? 'animate-spin' : ''}`} />
                    <span>Load Now</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onSelectDefaultDriveFolder(null)}
                    className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1 text-xs font-medium text-[#B3261E] dark:text-[#F2B8B5] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Clear</span>
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#747775] dark:text-[#9AA0A6]">
                No default Drive folder set yet.
              </p>
            )}

            {driveFolderStatus && (
              <p className="text-xs text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                {driveFolderStatus}
              </p>
            )}

            {folderBrowserOpen && (
              <div className="space-y-2.5 border-t border-[#E0E3E7] dark:border-[#282A2C] pt-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadFolders(driveSearch);
                  }}
                  className="flex items-center gap-2"
                >
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#747775] dark:text-[#9AA0A6]" />
                    <input
                      type="text"
                      value={driveSearch}
                      onChange={(e) => setDriveSearch(e.target.value)}
                      placeholder="Filter Drive folders..."
                      className="w-full rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] py-1.5 pl-9 pr-3.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loadingFolders}
                    className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                  >
                    Search
                  </button>
                </form>

                {driveError ? (
                  <p role="alert" className="text-xs text-[#B3261E] dark:text-[#F2B8B5]">
                    {driveError}
                  </p>
                ) : loadingFolders ? (
                  <div className="flex items-center gap-2 py-2 text-xs text-[#444746] dark:text-[#9AA0A6]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0B57D0] dark:text-[#A8C7FA]" />
                    <span>Loading Drive folders…</span>
                  </div>
                ) : driveFolders.length === 0 ? (
                  <p className="py-2 text-xs text-[#747775] dark:text-[#9AA0A6]">
                    No folders found.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C] max-h-56 overflow-y-auto">
                    {driveFolders.map((f) => {
                      const active = defaultDriveFolder?.id === f.id;
                      return (
                        <li
                          key={f.id}
                          className="flex items-center justify-between gap-2 py-2"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Folder className="h-3.5 w-3.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                            <span className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] truncate">
                              {f.name}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await onSelectDefaultDriveFolder({
                                id: f.id,
                                name: f.name,
                                webViewLink: f.webViewLink,
                              });
                              setFolderBrowserOpen(false);
                            }}
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                              active
                                ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                                : 'border border-[#C4C7C5] dark:border-[#444746] text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
                            }`}
                          >
                            {active && <Check className="h-3 w-3" />}
                            <span>{active ? 'Default' : 'Set Default'}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 4. Desktop App & Zoom Call Automation */}
      <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              Desktop App &amp; Zoom Automation
            </h2>
            <p className="mt-0.5 text-xs text-[#444746] dark:text-[#9AA0A6]">
              {isElectron
                ? zoomCallActive
                  ? `Zoom call active: ${zoomMeetingTitle || 'Zoom Meeting'}`
                  : 'Watching in the background for Zoom calls using your system default mic and speakers.'
                : 'Runs automatically in the installed Electron desktop app (run via npm run desktop).'}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs text-[#444746] dark:text-[#9AA0A6] shrink-0">
            {isElectron ? (
              <Video className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
            ) : (
              <Monitor className="h-3.5 w-3.5 text-[#747775] dark:text-[#8E918F]" />
            )}
            <span>{isElectron ? 'Desktop Active' : 'Desktop Only'}</span>
          </span>
        </div>

        <div className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C] border-t border-[#E0E3E7] dark:border-[#282A2C]">
          {(
            [
              {
                key: 'autoRecordZoom' as const,
                title: 'Auto-start recording on Zoom call',
                desc: 'Captures your system default microphone and system default speakers automatically when a Zoom meeting opens.',
                checked: desktopPrefs.autoRecordZoom,
              },
              {
                key: 'autoStopZoom' as const,
                title: 'Auto-stop recording when Zoom call ends',
                desc: 'Stops recording and saves your transcript & notes ~9 seconds after the Zoom meeting closes.',
                checked: desktopPrefs.autoStopZoom,
              },
              {
                key: 'startMinimized' as const,
                title: 'Start desktop app minimized',
                desc: 'Launches quietly in the background / system tray so it stays out of your way until needed.',
                checked: desktopPrefs.startMinimized,
              },
            ] as const
          ).map((item) => (
            <div key={item.key} className="flex items-center justify-between gap-4 py-3 first:pt-3.5 last:pb-0">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
                  {item.title}
                </p>
                <p className="mt-0.5 text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                  {item.desc}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={item.checked}
                aria-label={item.title}
                onClick={() => void onUpdateDesktopPrefs({ [item.key]: !item.checked })}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  item.checked
                    ? 'bg-[#0B57D0] dark:bg-[#A8C7FA]'
                    : 'bg-[#C4C7C5] dark:bg-[#444746]'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white dark:bg-[#131314] transition-transform ${
                    item.checked ? 'translate-x-4.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* 5. Calendar Cue (Zero-OAuth / Enterprise-Safe for Windows) */}
      <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              Calendar Cue (Zero-OAuth / Enterprise-Safe)
            </h2>
            <p className="mt-0.5 text-xs text-[#444746] dark:text-[#9AA0A6]">
              Uses Free/Busy (&ldquo;Busy&rdquo;) blocks as a meeting cue without enterprise OAuth login. Works with Outlook / Microsoft 365 on Windows.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={calendarSettings.enabled}
            aria-label="Enable Calendar Cue"
            onClick={() => {
              const nextEnabled = !calendarSettings.enabled;
              onUpdateCalendarSettings({ enabled: nextEnabled });
              if (nextEnabled) {
                void onSyncCalendarNow({ enabled: true });
              }
            }}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer mt-0.5 ${
              calendarSettings.enabled
                ? 'bg-[#0B57D0] dark:bg-[#A8C7FA]'
                : 'bg-[#C4C7C5] dark:bg-[#444746]'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white dark:bg-[#131314] transition-transform ${
                calendarSettings.enabled ? 'translate-x-4.5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        {/* Source selector */}
        <div className="space-y-3 border-t border-[#E0E3E7] dark:border-[#282A2C] pt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
              Calendar Source
            </span>
            <div className="inline-flex items-center gap-0.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F0F4F9] dark:bg-[#131314] p-0.5">
              {(
                [
                  { id: 'ics_url', label: 'ICS Feed URL', Icon: Link2 },
                  { id: 'ics_file', label: 'Local .ics File', Icon: FileText },
                  { id: 'windows_outlook', label: 'Windows Outlook', Icon: Calendar },
                ] as Array<{ id: CalendarSourceType; label: string; Icon: React.FC<{ className?: string }> }>
              ).map(({ id, label, Icon }) => {
                const active = calendarSettings.sourceType === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onUpdateCalendarSettings({ sourceType: id })}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                        : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {calendarSettings.sourceType === 'ics_url' && (
            <div className="space-y-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = icsUrlDraft.trim();
                  onUpdateCalendarSettings({ icsUrl: trimmed, enabled: true });
                  void onSyncCalendarNow({ icsUrl: trimmed, sourceType: 'ics_url', enabled: true });
                }}
                className="flex flex-col gap-2 sm:flex-row sm:items-center"
              >
                <input
                  type="url"
                  value={icsUrlDraft}
                  onChange={(e) => setIcsUrlDraft(e.target.value)}
                  placeholder="https://outlook.office365.com/owa/calendar/.../calendar.ics"
                  className="flex-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-3.5 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="submit"
                    disabled={calendarSyncing || !icsUrlDraft.trim()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {calendarSyncing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    <span>Sync Feed</span>
                  </button>
                  {calendarSettings.icsUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setIcsUrlDraft('');
                        void onClearCalendarSource();
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1.5 text-xs font-medium text-[#B3261E] dark:text-[#F2B8B5] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Clear</span>
                    </button>
                  )}
                </div>
              </form>
              <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                In Outlook / Microsoft 365: Settings &rarr; Calendar &rarr; Shared calendars &rarr; Publish a calendar (&ldquo;Can view when I&apos;m busy&rdquo;) and paste the ICS link.
                {offlineOnly
                  ? ' Network refresh is paused in Offline Only mode; cached Busy blocks stay active.'
                  : isElectron
                    ? ' Fetched directly from your PC (supports corporate VPN).'
                    : ''}
              </p>
            </div>
          )}

          {calendarSettings.sourceType === 'ics_file' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] truncate">
                  {calendarSettings.icsFileName || 'No local .ics file loaded'}
                </p>
                <p className="mt-0.5 text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                  100% offline. Export an <code className="font-mono">.ics</code> calendar file from Outlook or Windows Calendar and load it locally.
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <input
                  ref={icsFileInputRef}
                  type="file"
                  accept=".ics,text/calendar"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void onPickCalendarIcsFile(file);
                  }}
                />
                <button
                  type="button"
                  disabled={calendarSyncing}
                  onClick={() => {
                    if (isElectron) {
                      void onPickCalendarIcsFile();
                    } else {
                      icsFileInputRef.current?.click();
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>{calendarSettings.icsFileName ? 'Replace .ics' : 'Choose .ics File'}</span>
                </button>
                {calendarSettings.icsFileName && (
                  <>
                    <button
                      type="button"
                      disabled={calendarSyncing}
                      onClick={() => void onSyncCalendarNow({ sourceType: 'ics_file' })}
                      className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className={`h-3 w-3 ${calendarSyncing ? 'animate-spin' : ''}`} />
                      <span>Reload</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onClearCalendarSource()}
                      className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1.5 text-xs font-medium text-[#B3261E] dark:text-[#F2B8B5] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Clear</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {calendarSettings.sourceType === 'windows_outlook' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
                  Local Windows Outlook Classic (Read-Only)
                </p>
                <p className="mt-0.5 text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                  {isWindowsDesktop
                    ? 'Reads today’s Busy blocks directly from your local Windows Outlook desktop app with zero OAuth and zero cloud access.'
                    : 'Available inside the Windows desktop app (Outlook Classic). Using New Outlook for Windows or browser? Switch to ICS Feed URL above.'}
                </p>
              </div>
              <button
                type="button"
                disabled={calendarSyncing || !isWindowsDesktop}
                onClick={() => {
                  onUpdateCalendarSettings({ enabled: true, sourceType: 'windows_outlook' });
                  void onSyncCalendarNow({ enabled: true, sourceType: 'windows_outlook' });
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                {calendarSyncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>Sync Outlook</span>
              </button>
            </div>
          )}
        </div>

        {/* Cue Mode Selector */}
        <div className="space-y-2.5 border-t border-[#E0E3E7] dark:border-[#282A2C] pt-3.5">
          <p className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
            When a Busy block starts
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {(
              [
                {
                  id: 'notify',
                  title: 'Cue & Notify Only',
                  desc: 'Show a quiet banner & notification with 1-click Record.',
                },
                {
                  id: 'auto_with_call',
                  title: 'Auto-Record + Zoom',
                  desc: 'Auto-start when a Busy block overlaps a Zoom call.',
                },
                {
                  id: 'auto_all_busy',
                  title: 'Auto-Record All Busy',
                  desc: 'Auto-start on every timed Busy block (default mic & speakers).',
                },
              ] as Array<{ id: CalendarCueMode; title: string; desc: string }>
            ).map((opt) => {
              const selected = calendarSettings.cueMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateCalendarSettings({ cueMode: opt.id })}
                  className={`rounded-2xl border p-3 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-[#0B57D0] dark:border-[#A8C7FA] bg-[#D3E3FD]/45 dark:bg-[#004A77]/35'
                      : 'border-[#E0E3E7] dark:border-[#333537] hover:bg-[#F8FAFD] dark:hover:bg-[#282A2C]'
                  }`}
                >
                  <p className="text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                    {opt.title}
                  </p>
                  <p className="mt-1 text-[11px] leading-snug text-[#444746] dark:text-[#9AA0A6]">
                    {opt.desc}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-4 pt-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
                Auto-stop recording when Busy block ends
              </p>
              <p className="mt-0.5 text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                Automatically stops recordings that were auto-started by a calendar Busy block when the time window ends.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={calendarSettings.autoStopOnBlockEnd}
              aria-label="Auto-stop recording when Busy block ends"
              onClick={() =>
                onUpdateCalendarSettings({ autoStopOnBlockEnd: !calendarSettings.autoStopOnBlockEnd })
              }
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                calendarSettings.autoStopOnBlockEnd
                  ? 'bg-[#0B57D0] dark:bg-[#A8C7FA]'
                  : 'bg-[#C4C7C5] dark:bg-[#444746]'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white dark:bg-[#131314] transition-transform ${
                  calendarSettings.autoStopOnBlockEnd ? 'translate-x-4.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Live Status & Enterprise Privacy Note */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E0E3E7] dark:border-[#282A2C] pt-3 text-xs">
          <div className="min-w-0 space-y-0.5">
            {calendarError ? (
              <p role="alert" className="text-[#B3261E] dark:text-[#F2B8B5]">
                {calendarError}
              </p>
            ) : calendarEvaluation.activeEvent ? (
              <p className="font-medium text-[#0B57D0] dark:text-[#A8C7FA] tabular-nums">
                Active now: {formatCalendarDisplayLabel(calendarEvaluation.activeEvent)} ·{' '}
                {formatTimeRange(
                  calendarEvaluation.activeEvent.startMs,
                  calendarEvaluation.activeEvent.endMs
                )}
              </p>
            ) : calendarEvaluation.upcomingEvent ? (
              <p className="text-[#1F1F1F] dark:text-[#E3E3E3] tabular-nums">
                Next cue: {formatCalendarDisplayLabel(calendarEvaluation.upcomingEvent)} ·{' '}
                {formatTimeRange(
                  calendarEvaluation.upcomingEvent.startMs,
                  calendarEvaluation.upcomingEvent.endMs
                )}
                {calendarEvaluation.minutesUntilNext !== null
                  ? ` (in ${calendarEvaluation.minutesUntilNext}m)`
                  : ''}
              </p>
            ) : (
              <p className="text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                {calendarStatus ||
                  (calendarEventsCount > 0
                    ? `${calendarEventsCount} upcoming timed blocks loaded.`
                    : 'No upcoming Busy blocks loaded yet.')}
              </p>
            )}
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[#444746] dark:text-[#9AA0A6] shrink-0">
            <ShieldCheck className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
            <span>Zero OAuth · Free/Busy safe</span>
          </span>
        </div>
      </section>
    </div>
  );
};
