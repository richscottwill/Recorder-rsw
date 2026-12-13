import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  Layers,
  Loader2,
  Mail,
  Mic,
  Pin,
  RefreshCw,
  Search,
  Send,
  Settings,
  Square,
  Tag,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type {
  DriveRecorderItem,
  MeetingCategory,
  MeetTranscriptItem,
  MemorySearchResult,
  RecordingSession,
  TriggeredAction,
} from '../types';
import { formatShortDuration } from '../lib/audioRecorder';
import type { DefaultDriveFolder, LocalVaultInfo } from '../lib/offlineVault';
import { GoogleSignInButton } from './GoogleSignInButton';
import { TranscriptView } from './TranscriptView';

interface SessionsHistoryViewProps {
  recordings: RecordingSession[];
  actions: TriggeredAction[];
  isSignedIn: boolean;
  hasWorkspaceToken: boolean;
  offlineOnly: boolean;
  localVault: LocalVaultInfo;
  onReconnectLocalVault: () => Promise<void>;
  onReloadLocalVault: () => Promise<void>;
  onOpenSettings: () => void;
  defaultDriveFolder: DefaultDriveFolder | null;
  defaultDriveFiles: DriveRecorderItem[];
  driveFolderSyncing: boolean;
  onReloadDefaultDriveFolder: () => Promise<void>;
  onSignIn: () => void;
  onGoToWidget: () => void;
  onSyncMeetTranscripts: () => Promise<MeetTranscriptItem[]>;
  onImportMeetTranscript: (item: MeetTranscriptItem) => Promise<void>;
  onListDriveRecorderFiles: (options?: {
    q?: string;
    filter?: 'all' | 'docs' | 'audio';
    folderId?: string;
  }) => Promise<DriveRecorderItem[]>;
  onImportDriveRecorderFile: (item: DriveRecorderItem) => Promise<void>;
  onOpenInStudio: (recording: RecordingSession) => void;
  onEmailSession: (recording: RecordingSession) => void;
  onRerunAction: (recording: RecordingSession, action: TriggeredAction) => Promise<void>;
  onArchiveRecording: (id: string) => Promise<void>;
  onDeleteRecording: (id: string) => Promise<void>;
  onDeleteMultipleRecordings: (ids: string[]) => Promise<void>;
  onClearTranscript: (id: string) => Promise<void>;
  // Cross-session memory
  pinnedMemoryIds: string[];
  onTogglePinMemory: (id: string) => void;
  onPinMultipleMemory: (ids: string[]) => void;
  onAskMemory: (query: string) => Promise<MemorySearchResult>;
  // Categories & speaker edits
  categories?: MeetingCategory[];
  availableSpeakers?: string[];
  onChangeRecordingCategory?: (recordingId: string, categoryId: string) => Promise<void>;
  onRenameSpeakerInRecording?: (recordingId: string, oldName: string, newName: string) => void;
  onChangeBlockSpeakerInRecording?: (
    recordingId: string,
    blockIndex: number,
    nextSpeaker: string | null
  ) => void;
}

export const SessionsHistoryView: React.FC<SessionsHistoryViewProps> = ({
  recordings,
  actions,
  isSignedIn,
  hasWorkspaceToken,
  offlineOnly,
  localVault,
  onReconnectLocalVault,
  onReloadLocalVault,
  onOpenSettings,
  defaultDriveFolder,
  defaultDriveFiles,
  driveFolderSyncing,
  onReloadDefaultDriveFolder,
  onSignIn,
  onGoToWidget,
  onSyncMeetTranscripts,
  onImportMeetTranscript,
  onListDriveRecorderFiles,
  onImportDriveRecorderFile,
  onOpenInStudio,
  onEmailSession,
  onRerunAction,
  onArchiveRecording,
  onDeleteRecording,
  onDeleteMultipleRecordings,
  onClearTranscript,
  pinnedMemoryIds,
  onTogglePinMemory,
  onPinMultipleMemory,
  onAskMemory,
  categories = [],
  availableSpeakers = [],
  onChangeRecordingCategory,
  onRenameSpeakerInRecording,
  onChangeBlockSpeakerInRecording,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'google_recorder' | 'google_meet'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(recordings[0]?.id ?? null);
  const [detailTab, setDetailTab] = useState<'output' | 'notes' | 'transcript'>('output');
  const [rerunActionId, setRerunActionId] = useState<string>(actions[0]?.id ?? '');
  const [runningId, setRunningId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Quick & bulk delete states
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmRowDeleteId, setConfirmRowDeleteId] = useState<string | null>(null);
  const [confirmDetailDelete, setConfirmDetailDelete] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [confirmClearTranscript, setConfirmClearTranscript] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [clearingTranscript, setClearingTranscript] = useState(false);

  // Google Meet sync state
  const [meetItems, setMeetItems] = useState<MeetTranscriptItem[]>([]);
  const [meetPanelOpen, setMeetPanelOpen] = useState(false);
  const [syncingMeet, setSyncingMeet] = useState(false);
  const [importingMeetId, setImportingMeetId] = useState<string | null>(null);
  const [meetError, setMeetError] = useState<string | null>(null);

  // Google Drive (Recorder Docs & Audio) sync state
  const [driveItems, setDriveItems] = useState<DriveRecorderItem[]>(defaultDriveFiles);
  const [drivePanelOpen, setDrivePanelOpen] = useState(false);
  const [syncingDrive, setSyncingDrive] = useState(false);
  const [importingDriveId, setImportingDriveId] = useState<string | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveQuery, setDriveQuery] = useState('');
  const [driveFilter, setDriveFilter] = useState<'all' | 'docs' | 'audio'>('all');
  const [driveScope, setDriveScope] = useState<'default_folder' | 'all_drive'>(
    defaultDriveFolder ? 'default_folder' : 'all_drive'
  );

  useEffect(() => {
    setDriveScope(defaultDriveFolder ? 'default_folder' : 'all_drive');
  }, [defaultDriveFolder?.id]);

  useEffect(() => {
    if (driveScope === 'default_folder' && !driveQuery.trim() && driveFilter === 'all') {
      setDriveItems(defaultDriveFiles);
    }
  }, [defaultDriveFiles, driveFilter, driveQuery, driveScope]);

  useEffect(() => {
    if (offlineOnly) {
      setDrivePanelOpen(false);
      setMeetPanelOpen(false);
    }
  }, [offlineOnly]);

  // Cross-Session Memory Query state
  const [memoryPanelOpen, setMemoryPanelOpen] = useState(false);
  const [memoryPrompt, setMemoryPrompt] = useState('');
  const [queryingMemory, setQueryingMemory] = useState(false);
  const [memoryResult, setMemoryResult] = useState<MemorySearchResult | null>(null);
  const [memoryError, setMemoryError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recordings.filter((rec) => {
      if (sourceFilter !== 'all' && rec.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        rec.title.toLowerCase().includes(q) ||
        rec.transcript.toLowerCase().includes(q) ||
        rec.summary.toLowerCase().includes(q) ||
        rec.triggeredActionName.toLowerCase().includes(q)
      );
    });
  }, [recordings, searchQuery, sourceFilter]);

  const activeRecording = filtered.find((r) => r.id === selectedId) || filtered[0] || null;
  const chosenAction = actions.find((a) => a.id === rerunActionId) || actions[0] || null;

  const handleSyncMeet = async () => {
    setMeetPanelOpen(true);
    setMeetError(null);
    setSyncingMeet(true);
    try {
      const items = await onSyncMeetTranscripts();
      setMeetItems(items);
    } catch (err) {
      setMeetError(err instanceof Error ? err.message : 'Unable to sync Google Meet transcripts.');
    } finally {
      setSyncingMeet(false);
    }
  };

  const handleImportMeet = async (item: MeetTranscriptItem) => {
    setImportingMeetId(item.id);
    setMeetError(null);
    try {
      await onImportMeetTranscript(item);
      setMeetPanelOpen(false);
    } catch (err) {
      setMeetError(err instanceof Error ? err.message : 'Unable to import Google Meet transcript.');
    } finally {
      setImportingMeetId(null);
    }
  };

  const handleLoadDriveFiles = async (opts?: {
    q?: string;
    filter?: 'all' | 'docs' | 'audio';
    scope?: 'default_folder' | 'all_drive';
  }) => {
    const nextQ = opts?.q !== undefined ? opts.q : driveQuery;
    const nextFilter = opts?.filter !== undefined ? opts.filter : driveFilter;
    const nextScope = opts?.scope !== undefined ? opts.scope : driveScope;
    const folderId = nextScope === 'default_folder' ? defaultDriveFolder?.id : undefined;
    setDrivePanelOpen(true);
    setDriveError(null);
    setSyncingDrive(true);
    try {
      const items = await onListDriveRecorderFiles({
        q: nextQ,
        filter: nextFilter,
        folderId,
      });
      setDriveItems(items);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Unable to load Google Drive files.');
    } finally {
      setSyncingDrive(false);
    }
  };

  const handleImportDrive = async (item: DriveRecorderItem) => {
    setImportingDriveId(item.id);
    setDriveError(null);
    try {
      await onImportDriveRecorderFile(item);
      setDrivePanelOpen(false);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Unable to import file from Google Drive.');
    } finally {
      setImportingDriveId(null);
    }
  };

  const handleRerun = async () => {
    if (!activeRecording || !chosenAction || activeRecording.status === 'archived') return;
    setRunningId(activeRecording.id);
    try {
      await onRerunAction(activeRecording, chosenAction);
      setDetailTab('output');
    } finally {
      setRunningId(null);
    }
  };

  const handleCopy = async (text: string) => {
    if (!text) return;
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setConfirmBulkDelete(false);
  };

  const handleConfirmDeleteSingle = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteRecording(id);
      setConfirmRowDeleteId((prev) => (prev === id ? null : prev));
      setConfirmDetailDelete(false);
      setSelectedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleConfirmBulkDelete = async () => {
    const ids = Array.from(selectedIds).filter((id) => filtered.some((r) => r.id === id));
    if (ids.length === 0) return;
    setDeletingBulk(true);
    try {
      await onDeleteMultipleRecordings(ids);
      setSelectedIds(new Set());
      setConfirmBulkDelete(false);
      setSelectMode(false);
    } finally {
      setDeletingBulk(false);
    }
  };

  const handleConfirmClearTranscript = async (id: string) => {
    setClearingTranscript(true);
    try {
      await onClearTranscript(id);
      setConfirmClearTranscript(false);
    } finally {
      setClearingTranscript(false);
    }
  };

  const selectedVisibleCount = useMemo(
    () => filtered.filter((r) => selectedIds.has(r.id)).length,
    [filtered, selectedIds]
  );

  const runMemoryQuestion = async (question: string) => {
    const clean = question.trim();
    if (!clean || queryingMemory) return;
    setMemoryPrompt(clean);
    setQueryingMemory(true);
    setMemoryError(null);
    try {
      const res = await onAskMemory(clean);
      setMemoryResult(res);
    } catch (err) {
      setMemoryError(err instanceof Error ? err.message : 'Unable to query session memory.');
    } finally {
      setQueryingMemory(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h1 className="font-display text-xl font-semibold tracking-tight text-[#1F1F1F] dark:text-[#E3E3E3]">
          Sessions
        </h1>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {recordings.length > 0 && (
            <button
              type="button"
              onClick={() => setMemoryPanelOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                memoryPanelOpen
                  ? 'border-[#0B57D0] dark:border-[#A8C7FA] bg-[#D3E3FD] dark:bg-[#004A77] text-[#041E49] dark:text-[#C2E7FF]'
                  : 'border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Ask History</span>
            </button>
          )}

          {offlineOnly ? (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <FolderOpen className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
              <span>Local Folder</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void handleLoadDriveFiles()}
                disabled={syncingDrive}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {syncingDrive ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0B57D0] dark:text-[#A8C7FA]" />
                ) : (
                  <HardDrive className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
                )}
                <span>Drive</span>
              </button>

              <button
                type="button"
                onClick={() => void handleSyncMeet()}
                disabled={syncingMeet}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {syncingMeet ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0B57D0] dark:text-[#A8C7FA]" />
                ) : (
                  <Video className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
                )}
                <span>Meet</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onGoToWidget}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#D93025] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#B3261E] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Mic className="h-3.5 w-3.5" />
            <span>Record</span>
          </button>
        </div>
      </div>

      {localVault.connected && localVault.needsPermission && (
        <div className="flex flex-col gap-2 rounded-[20px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 min-w-0 text-xs text-[#444746] dark:text-[#C4C7C5]">
            <Folder className="h-3.5 w-3.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
            <span className="truncate">
              Reconnect local folder <strong className="font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">{localVault.name}</strong> to load saved transcripts.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void onReconnectLocalVault()}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Reconnect</span>
          </button>
        </div>
      )}

      {(localVault.connected || (!offlineOnly && defaultDriveFolder)) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#444746] dark:text-[#9AA0A6]">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {localVault.connected && !localVault.needsPermission && (
              <span className="inline-flex items-center gap-1.5 truncate">
                <Folder className="h-3.5 w-3.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                <span className="truncate">Local: {localVault.name}</span>
              </span>
            )}
            {localVault.connected && !localVault.needsPermission && !offlineOnly && defaultDriveFolder && (
              <span aria-hidden="true">·</span>
            )}
            {!offlineOnly && defaultDriveFolder && (
              <span className="inline-flex items-center gap-1.5 truncate">
                <HardDrive className="h-3.5 w-3.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                <span className="truncate">Drive: {defaultDriveFolder.name}</span>
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={driveFolderSyncing}
              onClick={() => {
                if (localVault.connected && !localVault.needsPermission) {
                  void onReloadLocalVault();
                }
                if (!offlineOnly && defaultDriveFolder) {
                  void onReloadDefaultDriveFolder();
                }
              }}
              className="inline-flex items-center gap-1 font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:underline disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`h-3 w-3 ${driveFolderSyncing ? 'animate-spin' : ''}`} />
              <span>Reload</span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 font-medium text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3] hover:underline cursor-pointer whitespace-nowrap"
            >
              <Settings className="h-3 w-3" />
              <span>Settings</span>
            </button>
          </div>
        </div>
      )}

      {!isSignedIn && !offlineOnly && (
        <div className="flex flex-col gap-2.5 rounded-[20px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-[#444746] dark:text-[#C4C7C5]">
            Sign in with Google to sync sessions, Drive, and Meet.
          </p>
          <GoogleSignInButton onClick={onSignIn} compact />
        </div>
      )}

      {/* Collapsible Google Drive Browser Drawer */}
      {drivePanelOpen && (
        <section
          aria-label="Google Drive"
          className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              Google Drive
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleLoadDriveFiles()}
                disabled={syncingDrive}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${syncingDrive ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => setDrivePanelOpen(false)}
                className="rounded-full px-3 py-1 text-xs font-medium text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>

          {hasWorkspaceToken && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleLoadDriveFiles({ q: driveQuery, filter: driveFilter });
                }}
                className="flex flex-1 items-center gap-2"
              >
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#747775] dark:text-[#9AA0A6]" />
                  <input
                    type="text"
                    value={driveQuery}
                    onChange={(e) => setDriveQuery(e.target.value)}
                    placeholder="Search Drive..."
                    className="w-full rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] py-1.5 pl-9 pr-3.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={syncingDrive}
                  className="rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  Search
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-1.5 self-start sm:self-auto">
                {defaultDriveFolder && (
                  <div className="inline-flex items-center gap-0.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setDriveScope('default_folder');
                        void handleLoadDriveFiles({
                          q: driveQuery,
                          filter: driveFilter,
                          scope: 'default_folder',
                        });
                      }}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer max-w-[140px] truncate ${
                        driveScope === 'default_folder'
                          ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                          : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                      }`}
                    >
                      {defaultDriveFolder.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDriveScope('all_drive');
                        void handleLoadDriveFiles({
                          q: driveQuery,
                          filter: driveFilter,
                          scope: 'all_drive',
                        });
                      }}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        driveScope === 'all_drive'
                          ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                          : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                      }`}
                    >
                      All Drive
                    </button>
                  </div>
                )}

                <div className="inline-flex items-center gap-0.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] p-0.5">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'docs', label: 'Docs & Text' },
                      { id: 'audio', label: 'Audio' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setDriveFilter(opt.id);
                        void handleLoadDriveFiles({ q: driveQuery, filter: opt.id });
                      }}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        driveFilter === opt.id
                          ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                          : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {!hasWorkspaceToken ? (
            <div className="flex flex-col gap-2.5 rounded-2xl bg-[#F0F4F9] dark:bg-[#131314] p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-[#444746] dark:text-[#C4C7C5]">
                Connect Google Drive to import docs and audio.
              </p>
              <GoogleSignInButton onClick={onSignIn} label="Connect Drive" compact />
            </div>
          ) : driveError ? (
            <div className="flex flex-col gap-2 rounded-2xl border border-red-200 dark:border-red-900/50 bg-red-50/70 dark:bg-red-950/30 p-3 sm:flex-row sm:items-center sm:justify-between">
              <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-300">
                {driveError}
              </p>
              <GoogleSignInButton onClick={onSignIn} label="Reconnect" compact />
            </div>
          ) : syncingDrive ? (
            <div className="flex items-center gap-2 py-3 text-xs text-[#444746] dark:text-[#C4C7C5]">
              <Loader2 className="h-4 w-4 animate-spin text-[#0B57D0] dark:text-[#A8C7FA]" />
              <span>Loading Drive files…</span>
            </div>
          ) : driveItems.length === 0 ? (
            <p className="py-3 text-xs text-[#444746] dark:text-[#9AA0A6]">
              No matching files found in Drive.
            </p>
          ) : (
            <ul className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C] max-h-64 overflow-y-auto">
              {driveItems.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    {item.kind === 'audio' ? (
                      <FileAudio className="mt-0.5 h-4 w-4 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                    ) : (
                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] truncate">
                        {item.name}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                        <span>
                          {item.kind === 'google_doc'
                            ? 'Doc'
                            : item.kind === 'audio'
                              ? 'Audio'
                              : 'Text'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {new Date(item.modifiedTime).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        {item.webViewLink && (
                          <>
                            <span aria-hidden="true">·</span>
                            <a
                              href={item.webViewLink}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[#0B57D0] dark:text-[#A8C7FA] hover:underline"
                            >
                              <span>Open</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={importingDriveId === item.id}
                    onClick={() => void handleImportDrive(item)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
                  >
                    {importingDriveId === item.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {importingDriveId === item.id
                        ? item.kind === 'audio'
                          ? 'Transcribing…'
                          : 'Importing…'
                        : 'Import'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Collapsible Google Meet Transcripts Import Drawer */}
      {meetPanelOpen && (
        <section
          aria-label="Google Meet Transcripts"
          className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              Google Meet
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleSyncMeet()}
                disabled={syncingMeet}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${syncingMeet ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => setMeetPanelOpen(false)}
                className="rounded-full px-3 py-1 text-xs font-medium text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>

          {!hasWorkspaceToken ? (
            <div className="flex flex-col gap-2.5 rounded-2xl bg-[#F0F4F9] dark:bg-[#131314] p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-[#444746] dark:text-[#C4C7C5]">
                Connect Google Meet to import meeting transcripts.
              </p>
              <GoogleSignInButton onClick={onSignIn} label="Connect Meet" compact />
            </div>
          ) : meetError ? (
            <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
              {meetError}
            </p>
          ) : syncingMeet ? (
            <div className="flex items-center gap-2 py-3 text-xs text-[#444746] dark:text-[#C4C7C5]">
              <Loader2 className="h-4 w-4 animate-spin text-[#0B57D0] dark:text-[#A8C7FA]" />
              <span>Loading Meet transcripts…</span>
            </div>
          ) : meetItems.length === 0 ? (
            <p className="py-3 text-xs text-[#444746] dark:text-[#9AA0A6]">
              No Meet transcripts found.
            </p>
          ) : (
            <ul className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C] max-h-56 overflow-y-auto">
              {meetItems.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] truncate">
                      {item.title}
                    </p>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                      <span>Meet</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {new Date(item.createdTime).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {item.webViewLink && (
                        <>
                          <span aria-hidden="true">·</span>
                          <a
                            href={item.webViewLink}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[#0B57D0] dark:text-[#A8C7FA] hover:underline"
                          >
                            <span>Open</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={importingMeetId === item.id}
                    onClick={() => void handleImportMeet(item)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
                  >
                    {importingMeetId === item.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>{importingMeetId === item.id ? 'Importing...' : 'Import'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Collapsible Cross-Session Ask History Drawer */}
      {recordings.length > 0 && memoryPanelOpen && (
        <section
          aria-label="Ask across all sessions"
          className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-4 space-y-2.5"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runMemoryQuestion(memoryPrompt);
            }}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <input
              type="text"
              value={memoryPrompt}
              onChange={(e) => setMemoryPrompt(e.target.value)}
              placeholder="Ask across your sessions..."
              className="flex-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-4 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
            />
            <button
              type="submit"
              disabled={queryingMemory || !memoryPrompt.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
            >
              {queryingMemory ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              <span>{queryingMemory ? 'Searching…' : 'Ask'}</span>
            </button>
          </form>

          {memoryError && (
            <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
              {memoryError}
            </p>
          )}

          {memoryResult && (
            <div className="rounded-2xl border border-[#E0E3E7] dark:border-[#333537] bg-[#F8FAFD] dark:bg-[#131314] p-3.5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs leading-relaxed text-[#1F1F1F] dark:text-[#E3E3E3] whitespace-pre-wrap">
                  {memoryResult.answer}
                </p>
                <button
                  type="button"
                  onClick={() => setMemoryResult(null)}
                  aria-label="Clear memory result"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#747775] dark:text-[#9AA0A6] hover:bg-[#E0E3E7] dark:hover:bg-[#282A2C] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {memoryResult.openCommitments.length > 0 && (
                <div className="border-t border-[#E0E3E7] dark:border-[#282A2C] pt-2.5">
                  <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                    Open Items
                  </h3>
                  <ul className="mt-1 space-y-1 text-xs text-[#444746] dark:text-[#C4C7C5]">
                    {memoryResult.openCommitments.map((item, idx) => (
                      <li key={idx}>• {item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {memoryResult.citations.length > 0 && (
                <div className="border-t border-[#E0E3E7] dark:border-[#282A2C] pt-2.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                      Sources
                    </h3>
                    {memoryResult.suggestedSessionIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          onPinMultipleMemory(memoryResult.suggestedSessionIds);
                          onGoToWidget();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3 py-1 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer"
                      >
                        <Pin className="h-3 w-3" />
                        <span>Pin to Studio</span>
                      </button>
                    )}
                  </div>
                  <ul className="space-y-1">
                    {memoryResult.citations.map((cit) => (
                      <li
                        key={cit.sessionId}
                        className="flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedId(cit.sessionId)}
                          className="text-left hover:underline cursor-pointer"
                        >
                          <span className="font-medium text-[#0B57D0] dark:text-[#A8C7FA]">
                            {cit.title}
                          </span>
                          <span className="text-[#444746] dark:text-[#9AA0A6]">
                            {' '}
                            — {cit.relevance}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Search & Source Filter Toolbar */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#747775] dark:text-[#9AA0A6]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search sessions..."
            className="w-full rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] py-1.5 pl-9 pr-4 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <div className="inline-flex items-center gap-0.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] p-0.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'google_recorder', label: 'Recorder' },
                { id: 'google_meet', label: 'Meet' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setSourceFilter(f.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceFilter === f.id
                    ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                    : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filtered.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectMode((prev) => {
                  const next = !prev;
                  if (!next) {
                    setSelectedIds(new Set());
                    setConfirmBulkDelete(false);
                  }
                  return next;
                });
                setConfirmRowDeleteId(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectMode
                  ? 'border-[#0B57D0] dark:border-[#A8C7FA] bg-[#D3E3FD] dark:bg-[#004A77] text-[#041E49] dark:text-[#C2E7FF]'
                  : 'border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              <span>{selectMode ? 'Done' : 'Select'}</span>
            </button>
          )}
        </div>
      </div>

      {selectMode && filtered.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] px-4 py-2.5">
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => {
                if (selectedVisibleCount === filtered.length) {
                  setSelectedIds(new Set());
                } else {
                  setSelectedIds(new Set(filtered.map((r) => r.id)));
                }
                setConfirmBulkDelete(false);
              }}
              className="font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:underline cursor-pointer whitespace-nowrap"
            >
              {selectedVisibleCount === filtered.length ? 'Deselect all' : 'Select all'}
            </button>
            <span className="text-[#444746] dark:text-[#9AA0A6] tabular-nums">
              {selectedVisibleCount} of {filtered.length} selected
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {confirmBulkDelete ? (
              <>
                <button
                  type="button"
                  disabled={deletingBulk || selectedVisibleCount === 0}
                  onClick={() => void handleConfirmBulkDelete()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#B3261E] px-3.5 py-1 text-xs font-medium text-white hover:bg-[#8C1D18] disabled:opacity-50 cursor-pointer whitespace-nowrap tabular-nums"
                >
                  {deletingBulk ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  <span>Confirm Delete ({selectedVisibleCount})</span>
                </button>
                <button
                  type="button"
                  disabled={deletingBulk}
                  onClick={() => setConfirmBulkDelete(false)}
                  className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={selectedVisibleCount === 0}
                onClick={() => setConfirmBulkDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-red-300 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 px-3.5 py-1 text-xs font-medium text-[#B3261E] dark:text-[#F2B8B5] hover:bg-red-100 dark:hover:bg-red-950/60 disabled:opacity-40 cursor-pointer whitespace-nowrap tabular-nums"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete ({selectedVisibleCount})</span>
              </button>
            )}
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] px-6 py-12 text-center">
          <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
            {recordings.length === 0 ? 'No sessions yet.' : 'No matching sessions.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
          {/* Left: Unified Compact Sessions List */}
          <div className="lg:col-span-5 rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] overflow-hidden">
            <ul className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C] max-h-[540px] overflow-y-auto">
              {filtered.map((rec) => {
                const isSelected = activeRecording?.id === rec.id;
                const isChecked = selectedIds.has(rec.id);
                const isConfirmingRow = confirmRowDeleteId === rec.id;
                const isDeletingRow = deletingId === rec.id;
                return (
                  <li
                    key={rec.id}
                    className={`group relative flex items-start gap-2 transition-colors ${
                      isSelected && !selectMode
                        ? 'bg-[#F0F4F9] dark:bg-[#282A2C]'
                        : isChecked && selectMode
                          ? 'bg-[#F0F4F9] dark:bg-[#282A2C]'
                          : 'hover:bg-[#F8FAFD] dark:hover:bg-[#282A2C]/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (selectMode) {
                          toggleSelectId(rec.id);
                        } else {
                          setSelectedId(rec.id);
                          setConfirmDetailDelete(false);
                          setConfirmClearTranscript(false);
                        }
                      }}
                      className="flex min-w-0 flex-1 items-start gap-2.5 px-4 py-3 text-left cursor-pointer"
                    >
                      {selectMode && (
                        <span className="mt-0.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]">
                          {isChecked ? (
                            <CheckSquare className="h-4 w-4" />
                          ) : (
                            <Square className="h-4 w-4 text-[#747775] dark:text-[#8E918F]" />
                          )}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] truncate">
                          {rec.title}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                          <span className="font-medium text-[#1F1F1F] dark:text-[#C4C7C5]">
                            {rec.source === 'google_meet' ? 'Meet' : 'Recorder'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {new Date(rec.createdAtMs).toLocaleDateString([], {
                              month: 'short',
                              day: 'numeric',
                            })}
                          </span>
                          {rec.durationSec > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{formatShortDuration(rec.durationSec)}</span>
                            </>
                          )}
                          {rec.categoryName && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#0B57D0] dark:text-[#A8C7FA]">
                                {rec.categoryName}
                              </span>
                            </>
                          )}
                          {rec.status === 'archived' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Archived</span>
                            </>
                          )}
                        </div>
                        {rec.summary && (
                          <p className="mt-1 text-xs text-[#444746] dark:text-[#9AA0A6] line-clamp-2">
                            {rec.summary}
                          </p>
                        )}
                      </div>
                    </button>

                    {!selectMode && (
                      <div className="flex shrink-0 items-center gap-1 pr-3 pt-2.5">
                        {isConfirmingRow ? (
                          <>
                            <button
                              type="button"
                              disabled={isDeletingRow}
                              onClick={() => void handleConfirmDeleteSingle(rec.id)}
                              className="inline-flex items-center gap-1 rounded-full bg-[#B3261E] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#8C1D18] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              {isDeletingRow ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <span>Delete</span>
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={isDeletingRow}
                              onClick={() => setConfirmRowDeleteId(null)}
                              aria-label="Cancel delete"
                              className="flex h-6 w-6 items-center justify-center rounded-full text-[#444746] dark:text-[#9AA0A6] hover:bg-[#E0E3E7] dark:hover:bg-[#333537] cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRowDeleteId(rec.id)}
                            aria-label={`Delete ${rec.title}`}
                            title="Delete session"
                            className="flex h-7 w-7 items-center justify-center rounded-full text-[#747775] dark:text-[#9AA0A6] opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-[#B3261E] dark:hover:text-[#F2B8B5] transition-opacity cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Right: Compact Session Detail Inspector */}
          {activeRecording && (
            <div className="lg:col-span-7 rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-4 space-y-3.5">
              <div className="flex flex-col gap-2.5 border-b border-[#E0E3E7] dark:border-[#333537] pb-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <h2 className="font-display text-base font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                    {activeRecording.title}
                  </h2>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                    <span className="font-medium text-[#1F1F1F] dark:text-[#C4C7C5]">
                      {activeRecording.source === 'google_meet' ? 'Meet' : 'Recorder'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {new Date(activeRecording.createdAtMs).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {activeRecording.triggeredActionName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{activeRecording.triggeredActionName}</span>
                      </>
                    )}
                    {onChangeRecordingCategory && (
                      <>
                        <span aria-hidden="true">·</span>
                        <label className="inline-flex items-center gap-1">
                          <Tag className="h-3 w-3 text-[#0B57D0] dark:text-[#A8C7FA]" />
                          <select
                            aria-label="Session category"
                            value={activeRecording.categoryId || ''}
                            onChange={(e) =>
                              void onChangeRecordingCategory(activeRecording.id, e.target.value)
                            }
                            className="bg-transparent font-medium text-[#1F1F1F] dark:text-[#E3E3E3] focus:outline-none cursor-pointer"
                          >
                            <option value="" className="bg-white dark:bg-[#1E1F20]">
                              Uncategorized
                            </option>
                            {categories.map((cat) => (
                              <option
                                key={cat.id}
                                value={cat.id}
                                className="bg-white dark:bg-[#1E1F20]"
                              >
                                {cat.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onTogglePinMemory(activeRecording.id)}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      pinnedMemoryIds.includes(activeRecording.id)
                        ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                        : 'border border-[#C4C7C5] dark:border-[#444746] text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
                    }`}
                  >
                    <Pin className="h-3 w-3" />
                    <span>{pinnedMemoryIds.includes(activeRecording.id) ? 'Pinned' : 'Pin'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onEmailSession(activeRecording)}
                    className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                  >
                    <Mail className="h-3 w-3 text-[#0B57D0] dark:text-[#A8C7FA]" />
                    <span>Email</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenInStudio(activeRecording)}
                    className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                  >
                    <span>Open</span>
                  </button>
                  {activeRecording.status !== 'archived' && (
                    <button
                      type="button"
                      onClick={() => void onArchiveRecording(activeRecording.id)}
                      title="Archive"
                      className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                    >
                      <Archive className="h-3 w-3" />
                      <span>Archive</span>
                    </button>
                  )}
                  {confirmDetailDelete ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={deletingId === activeRecording.id}
                        onClick={() => void handleConfirmDeleteSingle(activeRecording.id)}
                        className="inline-flex items-center gap-1 rounded-full bg-[#B3261E] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#8C1D18] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        {deletingId === activeRecording.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash2 className="h-3 w-3" />
                        )}
                        <span>Confirm</span>
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === activeRecording.id}
                        onClick={() => setConfirmDetailDelete(false)}
                        className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2 py-1 text-xs font-medium text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDetailDelete(true)}
                      aria-label="Delete session"
                      className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1 text-xs font-medium text-[#B3261E] dark:text-[#F2B8B5] hover:border-red-300 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Detail Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-0.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F0F4F9] dark:bg-[#131314] p-0.5">
                  {(
                    [
                      { id: 'output', label: 'Output' },
                      { id: 'notes', label: 'Notes' },
                      { id: 'transcript', label: 'Transcript' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setDetailTab(t.id);
                        setConfirmClearTranscript(false);
                      }}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        detailTab === t.id
                          ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                          : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  {detailTab === 'transcript' &&
                    activeRecording.transcript.trim().length > 0 &&
                    activeRecording.status !== 'archived' && (
                      confirmClearTranscript ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={clearingTranscript}
                            onClick={() => void handleConfirmClearTranscript(activeRecording.id)}
                            className="inline-flex items-center gap-1 rounded-full bg-[#B3261E] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#8C1D18] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            {clearingTranscript ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Trash2 className="h-3 w-3" />
                            )}
                            <span>Clear transcript</span>
                          </button>
                          <button
                            type="button"
                            disabled={clearingTranscript}
                            onClick={() => setConfirmClearTranscript(false)}
                            className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2 py-1 text-xs font-medium text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClearTranscript(true)}
                          className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#B3261E] dark:text-[#F2B8B5] hover:border-red-300 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>Clear</span>
                        </button>
                      )
                    )}

                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        detailTab === 'output'
                          ? activeRecording.actionOutput
                          : detailTab === 'transcript'
                            ? activeRecording.transcript
                            : `${activeRecording.summary}\n\n${activeRecording.keyPoints
                                .map((p) => `- ${p}`)
                                .join('\n')}`
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                  >
                    {copied ? (
                      <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              {detailTab === 'output' && (
                <div className="space-y-3">
                  {activeRecording.status !== 'archived' && (
                    <div className="flex items-center gap-2">
                      <select
                        aria-label="Run Gemini or Antigravity triggered action"
                        value={chosenAction?.id || ''}
                        onChange={(e) => setRerunActionId(e.target.value)}
                        className="flex-1 rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                      >
                        {actions.map((act) => (
                          <option key={act.id} value={act.id} className="bg-white dark:bg-[#1E1F20]">
                            {act.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={runningId === activeRecording.id || !chosenAction}
                        onClick={() => void handleRerun()}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {runningId === activeRecording.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        <span>Run</span>
                      </button>
                    </div>
                  )}

                  {activeRecording.actionOutput ? (
                    <div className="rounded-2xl bg-[#F8FAFD] dark:bg-[#131314] border border-[#E0E3E7] dark:border-[#282A2C] p-4 text-sm leading-relaxed text-[#1F1F1F] dark:text-[#E3E3E3] whitespace-pre-wrap max-h-[340px] overflow-y-auto">
                      {activeRecording.actionOutput}
                    </div>
                  ) : (
                    <p className="py-8 text-center text-xs text-[#444746] dark:text-[#9AA0A6]">
                      No output yet.
                    </p>
                  )}
                </div>
              )}

              {detailTab === 'notes' && (
                <div className="space-y-3 text-xs text-[#444746] dark:text-[#C4C7C5]">
                  <p className="text-sm leading-relaxed text-[#1F1F1F] dark:text-[#E3E3E3]">
                    {activeRecording.summary || 'No summary saved.'}
                  </p>
                  {activeRecording.keyPoints.length > 0 && (
                    <div className="border-t border-[#E0E3E7] dark:border-[#333537] pt-3">
                      <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                        Key Points
                      </h3>
                      <ul className="mt-1.5 space-y-1">
                        {activeRecording.keyPoints.map((pt, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#747775] dark:bg-[#8E918F]" />
                            <span>{pt}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {activeRecording.actionItems.length > 0 && (
                    <div className="border-t border-[#E0E3E7] dark:border-[#333537] pt-3">
                      <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                        Action Items
                      </h3>
                      <ul className="mt-1.5 space-y-1">
                        {activeRecording.actionItems.map((it, i) => (
                          <li key={i}>• {it}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {detailTab === 'transcript' && (
                <TranscriptView
                  transcript={activeRecording.transcript}
                  emptyText="Empty transcript."
                  editable={
                    activeRecording.status !== 'archived' &&
                    Boolean(onRenameSpeakerInRecording || onChangeBlockSpeakerInRecording)
                  }
                  availableSpeakers={availableSpeakers}
                  onRenameSpeaker={
                    onRenameSpeakerInRecording
                      ? (oldName, newName) =>
                          onRenameSpeakerInRecording(activeRecording.id, oldName, newName)
                      : undefined
                  }
                  onChangeBlockSpeaker={
                    onChangeBlockSpeakerInRecording
                      ? (blockIdx, nextSpeaker) =>
                          onChangeBlockSpeakerInRecording(
                            activeRecording.id,
                            blockIdx,
                            nextSpeaker
                          )
                      : undefined
                  }
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
