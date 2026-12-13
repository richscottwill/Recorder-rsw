import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Calendar,
  FolderClock,
  FolderKanban,
  LogOut,
  Mic,
  Moon,
  Settings,
  Sun,
  Users,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import {
  auth,
  getWorkspaceAccessToken,
  signInWithGoogleWorkspace,
  signOutGoogleWorkspace,
} from './lib/firebase';
import {
  archiveRecordingSession,
  clearRecordingTranscript,
  createContextFile,
  createMeetingCategory,
  createRecordingSession,
  createSpeakerProfile,
  createTriggeredAction,
  deleteContextFile,
  deleteMeetingCategory,
  deleteRecordingSession,
  deleteRecordingSessionsBatch,
  deleteSpeakerProfile,
  deleteTriggeredAction,
  ensureUserProfile,
  incrementActionRunCount,
  saveDefaultRecipientEmail,
  savePinnedMemoryIds,
  saveRoutingPreferences,
  setDefaultTriggeredAction,
  subscribeCategories,
  subscribeContextFiles,
  subscribeRecordings,
  subscribeRoutingRules,
  subscribeSpeakers,
  subscribeTriggeredActions,
  syncRoutingRulesToCloud,
  updateMeetingCategory,
  updateRecordingActionDispatch,
  updateRecordingCategory,
  updateRecordingTranscript,
  updateSpeakerProfile,
  updateTriggeredAction,
} from './lib/firestoreService';
import { STARTER_TRIGGERED_ACTIONS } from './lib/starterActions';
import {
  composeRoutedEmailPayload,
  loadRoutingDeliveryMode,
  loadRoutingRules,
  loadSmartRoutingEnabled,
  saveRoutingDeliveryMode,
  saveRoutingRules,
  saveSmartRoutingEnabled,
} from './lib/routingRules';
import {
  classifyRoutingDestination,
  detectSpeakerFromScreen,
  extractAiNotes,
  extractContextFileText,
  fetchCalendarIcsViaProxy,
  fetchSourceStatus,
  generateCategoryBriefingApi,
  generateSourceToken,
  importDriveRecorderFile,
  importGoogleMeetTranscript,
  listDriveFolders,
  listDriveRecorderFiles,
  listGoogleMeetTranscripts,
  querySessionMemory,
  revokeSourceToken,
  runAntigravityActionStream,
  runTriggeredActionApi,
  sendTranscriptEmail,
  syncSourceIndex,
  testMcpConnection,
  transcribeAudioBlob,
  type DriveFolderItem,
  type IngestedSourceSession,
  type SourceBridgeStatus,
} from './lib/api';
import {
  blobToBase64,
  downsampleFloat32,
  float32ToBase64Pcm16,
  formatShortDuration,
} from './lib/audioRecorder';
import {
  findRelatedSessions,
  parseDesktopFiles,
  toMemorySessionContext,
} from './lib/contextUtils';
import {
  addDismissedAutoLoadIds,
  deleteSessionFromLocalVault,
  disconnectLocalVaultFolder,
  extractNotesLocally,
  getInitialLocalVaultInfo,
  loadCategoryBriefingCache,
  loadDefaultDriveFolder,
  loadDismissedAutoLoadIds,
  loadLocalActions,
  loadLocalCategories,
  loadLocalContextFiles,
  loadLocalRecordings,
  loadLocalSpeakers,
  loadOfflineOnlyMode,
  openLocalVaultFolderInOs,
  parseMarkdownFileToSession,
  pickLocalVaultFolder,
  queryMemoryLocally,
  readAllSessionsFromLocalVault,
  readNewInboxFilesFromLocalVault,
  reconnectLocalVaultPermission,
  runActionLocally,
  saveCategoryBriefingCache,
  saveDefaultDriveFolder,
  saveLocalActions,
  saveLocalCategories,
  saveLocalContextFiles,
  saveLocalRecordings,
  saveLocalSpeakers,
  saveOfflineOnlyMode,
  syncAllSessionsToLocalVault,
  writeSessionToLocalVault,
  type DefaultDriveFolder,
  type LocalVaultInfo,
} from './lib/offlineVault';
import {
  autoIdentifyTranscriptSpeakers,
  buildLocalCategoryBriefing,
  inferCategoryForSession,
  labelUnlabeledBlocks,
  renameSpeakerInTranscript,
  resolveDeterministicSpeakerName,
  sanitizeSpeakerName,
  setBlockSpeakerInTranscript,
} from './lib/speakerUtils';
import { useAudioDevices } from './hooks/useAudioDevices';
import { useDesktopBridge } from './hooks/useDesktopBridge';
import {
  evaluateCalendarCue,
  formatCalendarDisplayLabel,
  formatTimeRange,
  isGenericBusyTitle,
  loadCachedCalendarEvents,
  loadCalendarCueSettings,
  loadLocalIcsContent,
  parseIcsCalendar,
  saveCachedCalendarEvents,
  saveCalendarCueSettings,
  saveLocalIcsContent,
  type CalendarCueEvaluation,
  type CalendarCueSettings,
  type CalendarEventItem,
} from './lib/calendarCue';
import type {
  ActionEngine,
  ActionExecutionResult,
  ActionOutputFormat,
  AgentWorkStep,
  CategoryBriefing,
  ContextAttachment,
  DesktopCaptureSource,
  DriveRecorderItem,
  ExtractedNotes,
  MeetingAppKind,
  MeetingCategory,
  MeetTranscriptItem,
  MemorySearchResult,
  MemorySessionContext,
  PipelineStage,
  RecordingSession,
  RoutingDeliveryMode,
  SmartRoutingDecision,
  SmartRoutingRule,
  SpeakerProfile,
  TranscriptSource,
  TriggeredAction,
  TriggerMode,
  WidgetSize,
} from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RecorderWidget } from './components/RecorderWidget';
import type { WaveformMarker } from './components/WaveformCanvas';
import type { RoutingEmailStatus } from './components/SmartRoutingPanel';
import {
  LiveStudioPanel,
  type ResolvedMemoryItem,
  type StudioTab,
} from './components/LiveStudioPanel';
import { TriggeredActionsView } from './components/TriggeredActionsView';
import { SessionsHistoryView } from './components/SessionsHistoryView';
import { SettingsView } from './components/SettingsView';
import { CategoriesView } from './components/CategoriesView';
import { SpeakersView } from './components/SpeakersView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { SendEmailModal } from './components/SendEmailModal';

type AppView = 'widget' | 'categories' | 'speakers' | 'sessions' | 'actions' | 'settings';

interface EmailDraftContext {
  title: string;
  source: TranscriptSource;
  transcript: string;
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  actionName: string;
  actionOutput: string;
}

function RecorderFlowApp() {
  // Auth & Workspace token state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [workspaceToken, setWorkspaceToken] = useState<string | null>(() =>
    getWorkspaceAccessToken()
  );
  const [defaultRecipientEmail, setDefaultRecipientEmail] = useState<string>(() => {
    try {
      return localStorage.getItem('recorder_flow_recipient_email') || '';
    } catch {
      return '';
    }
  });

  // Navigation, Theme (dark default), & Compact Layout (default) UI state
  const [activeView, setActiveView] = useState<AppView>('widget');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('recorder_flow_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [widgetSize, setWidgetSize] = useState<WidgetSize>(() => {
    try {
      return localStorage.getItem('recorder_flow_widget_size') === 'expanded'
        ? 'expanded'
        : 'compact';
    } catch {
      return 'compact';
    }
  });
  const [studioTab, setStudioTab] = useState<StudioTab>('notes');

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#131314' : '#F0F4F9');
    }
    try {
      localStorage.setItem('recorder_flow_theme', theme);
    } catch {
      // Ignore storage error
    }
  }, [theme]);

  const handleSetWidgetSize = useCallback((nextSize: WidgetSize) => {
    setWidgetSize(nextSize);
    try {
      localStorage.setItem('recorder_flow_widget_size', nextSize);
    } catch {
      // Ignore storage error
    }
  }, []);

  // Offline-Only mode & Default Folders state
  const [offlineOnly, setOfflineOnly] = useState<boolean>(() => loadOfflineOnlyMode());
  const offlineOnlyRef = useRef<boolean>(offlineOnly);
  useEffect(() => {
    offlineOnlyRef.current = offlineOnly;
  }, [offlineOnly]);

  const handleToggleOfflineOnly = useCallback((enabled: boolean) => {
    setOfflineOnly(enabled);
    offlineOnlyRef.current = enabled;
    saveOfflineOnlyMode(enabled);
    setErrorMessage(null);
  }, []);

  const [localVault, setLocalVault] = useState<LocalVaultInfo>({
    connected: false,
    name: '',
    path: null,
    mode: 'none',
  });
  const localVaultRef = useRef<LocalVaultInfo>(localVault);
  useEffect(() => {
    localVaultRef.current = localVault;
  }, [localVault]);
  const [localVaultSyncing, setLocalVaultSyncing] = useState(false);
  const [localVaultStatus, setLocalVaultStatus] = useState<string | null>(null);
  const [localVaultRecordings, setLocalVaultRecordings] = useState<RecordingSession[]>([]);

  const [defaultDriveFolder, setDefaultDriveFolder] = useState<DefaultDriveFolder | null>(() =>
    loadDefaultDriveFolder()
  );
  const [defaultDriveFiles, setDefaultDriveFiles] = useState<DriveRecorderItem[]>([]);
  const [driveFolderSyncing, setDriveFolderSyncing] = useState(false);
  const [driveFolderStatus, setDriveFolderStatus] = useState<string | null>(null);
  const [driveAutoLoadedRecordings, setDriveAutoLoadedRecordings] = useState<RecordingSession[]>(
    []
  );

  // Zoom-style Audio Devices hook
  const audioDevices = useAudioDevices();
  const {
    selectedMicId: selectedAudioMicId,
    stopMicTest: stopAudioMicTest,
    refreshDevices: refreshAudioDevices,
  } = audioDevices;

  // Persisted / local collections
  const [firestoreActions, setFirestoreActions] = useState<TriggeredAction[]>([]);
  const [localActions, setLocalActions] = useState<TriggeredAction[]>(() => loadLocalActions());
  const [firestoreRecordings, setFirestoreRecordings] = useState<RecordingSession[]>([]);
  const [localRecordings, setLocalRecordings] = useState<RecordingSession[]>(() =>
    loadLocalRecordings()
  );
  const [firestoreCategories, setFirestoreCategories] = useState<MeetingCategory[]>([]);
  const [localCategories, setLocalCategories] = useState<MeetingCategory[]>(() =>
    loadLocalCategories()
  );
  const [firestoreSpeakers, setFirestoreSpeakers] = useState<SpeakerProfile[]>([]);
  const [localSpeakers, setLocalSpeakers] = useState<SpeakerProfile[]>(() => loadLocalSpeakers());
  const [categoryBriefings, setCategoryBriefings] = useState<Record<string, CategoryBriefing>>(
    () => loadCategoryBriefingCache()
  );
  const [loadingBriefingCategoryId, setLoadingBriefingCategoryId] = useState<string | null>(null);
  const [briefingError, setBriefingError] = useState<string | null>(null);
  const [activeCategoryId, setActiveCategoryId] = useState<string>('');
  const activeCategoryIdRef = useRef<string>('');
  const [manualSpeakers, setManualSpeakers] = useState<string[]>([]);
  const [focusedCategoryId, setFocusedCategoryId] = useState<string | null>(null);
  const [focusedSpeakerName, setFocusedSpeakerName] = useState<string | null>(null);
  const [selectedActionId, setSelectedActionId] = useState<string>(STARTER_TRIGGERED_ACTIONS[0].id);

  useEffect(() => {
    saveLocalActions(localActions);
  }, [localActions]);

  useEffect(() => {
    saveLocalRecordings(localRecordings);
  }, [localRecordings]);

  useEffect(() => {
    saveLocalCategories(localCategories);
  }, [localCategories]);

  useEffect(() => {
    saveLocalSpeakers(localSpeakers);
  }, [localSpeakers]);

  useEffect(() => {
    saveCategoryBriefingCache(categoryBriefings);
  }, [categoryBriefings]);

  useEffect(() => {
    activeCategoryIdRef.current = activeCategoryId;
  }, [activeCategoryId]);

  // Active recording / studio session state
  const [stage, setStage] = useState<PipelineStage>('idle');
  const [activeSource, setActiveSource] = useState<TranscriptSource>('google_recorder');
  const [durationSec, setDurationSec] = useState<number>(0);
  const [waveformLevels, setWaveformLevels] = useState<number[]>([]);
  const [waveformTotalSamples, setWaveformTotalSamples] = useState<number>(0);
  const [waveformMarkers, setWaveformMarkers] = useState<WaveformMarker[]>([]);
  const waveformTotalSamplesRef = useRef<number>(0);
  const importingIngestedRef = useRef<Set<string>>(new Set());
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [sessionTitle, setSessionTitle] = useState<string>('');
  const [transcript, setTranscript] = useState<string>('');
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [notes, setNotes] = useState<ExtractedNotes | null>(null);
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const [actionResult, setActionResult] = useState<ActionExecutionResult | null>(null);
  const [liveAgentSteps, setLiveAgentSteps] = useState<AgentWorkStep[]>([]);
  const [liveStreamedOutput, setLiveStreamedOutput] = useState<string>('');
  const [lastActionName, setLastActionName] = useState<string>('');
  const [activeSavedRecordingId, setActiveSavedRecordingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isRefreshingNotes, setIsRefreshingNotes] = useState(false);
  const [isRunningAction, setIsRunningAction] = useState(false);

  // Email modal context
  const [emailModalContext, setEmailModalContext] = useState<EmailDraftContext | null>(null);

  // One-Touch Smart Routing state (Gemini Decisions API)
  const [smartRoutingEnabled, setSmartRoutingEnabled] = useState<boolean>(() =>
    loadSmartRoutingEnabled()
  );
  const [routingDeliveryMode, setRoutingDeliveryMode] = useState<RoutingDeliveryMode>(() =>
    loadRoutingDeliveryMode()
  );
  const [routingRules, setRoutingRules] = useState<SmartRoutingRule[]>(() => loadRoutingRules());
  const [routingDecision, setRoutingDecision] = useState<SmartRoutingDecision | null>(null);
  const [routingEmailStatus, setRoutingEmailStatus] = useState<RoutingEmailStatus>('idle');
  const [routingError, setRoutingError] = useState<string | null>(null);

  const cloudRoutingRuleIdsRef = useRef<Set<string>>(new Set());
  const routingSyncTimerRef = useRef<number | null>(null);
  const hasPendingRoutingWriteRef = useRef<boolean>(false);

  const useCloud = Boolean(user && !offlineOnly);

  const scheduleCloudRoutingSync = useCallback(
    (nextRules: SmartRoutingRule[], immediate = false) => {
      if (!user || offlineOnlyRef.current) return;
      const targetUid = user.uid;
      hasPendingRoutingWriteRef.current = true;
      if (routingSyncTimerRef.current !== null) {
        window.clearTimeout(routingSyncTimerRef.current);
        routingSyncTimerRef.current = null;
      }

      const flush = () => {
        routingSyncTimerRef.current = null;
        void syncRoutingRulesToCloud(targetUid, nextRules, cloudRoutingRuleIdsRef.current)
          .then((synced) => {
            cloudRoutingRuleIdsRef.current = new Set(synced.map((r) => r.id));
          })
          .catch((err) => {
            console.error(err);
          })
          .finally(() => {
            hasPendingRoutingWriteRef.current = false;
          });
      };

      if (immediate) {
        flush();
      } else {
        routingSyncTimerRef.current = window.setTimeout(flush, 1200);
      }
    },
    [user]
  );

  useEffect(() => {
    return () => {
      if (routingSyncTimerRef.current !== null) {
        window.clearTimeout(routingSyncTimerRef.current);
      }
    };
  }, []);

  const handleToggleSmartRouting = useCallback(
    (next: boolean) => {
      setSmartRoutingEnabled(next);
      saveSmartRoutingEnabled(next);
      if (user && !offlineOnlyRef.current) {
        void saveRoutingPreferences(user.uid, { smartRoutingEnabled: next }).catch((err) =>
          console.error(err)
        );
      }
    },
    [user]
  );

  const handleChangeRoutingDeliveryMode = useCallback(
    (next: RoutingDeliveryMode) => {
      setRoutingDeliveryMode(next);
      saveRoutingDeliveryMode(next);
      if (user && !offlineOnlyRef.current) {
        void saveRoutingPreferences(user.uid, { routingDeliveryMode: next }).catch((err) =>
          console.error(err)
        );
      }
    },
    [user]
  );

  const handleChangeRoutingRules = useCallback(
    (next: SmartRoutingRule[]) => {
      setRoutingRules(next);
      saveRoutingRules(next);
      scheduleCloudRoutingSync(next, false);
    },
    [scheduleCloudRoutingSync]
  );

  // Cross-session memory & cloud-synced Context files
  const [firestoreContextFiles, setFirestoreContextFiles] = useState<ContextAttachment[]>([]);
  const [localAttachments, setLocalAttachments] = useState<ContextAttachment[]>(() =>
    loadLocalContextFiles()
  );
  useEffect(() => {
    saveLocalContextFiles(localAttachments);
  }, [localAttachments]);
  const localBinaryOverlayRef = useRef<
    Record<string, { base64Data?: string; previewUrl?: string }>
  >({});
  const [attachmentWarning, setAttachmentWarning] = useState<string | null>(null);
  const [autoIncludeMemory, setAutoIncludeMemory] = useState<boolean>(true);
  const [pinnedMemoryIds, setPinnedMemoryIds] = useState<string[]>([]);

  // External Gemini & Antigravity Source Bridge (MCP + REST)
  const [sourceStatus, setSourceStatus] = useState<SourceBridgeStatus | null>(null);
  const [loadingSourceStatus, setLoadingSourceStatus] = useState<boolean>(false);
  const [freshSourceToken, setFreshSourceToken] = useState<string | null>(null);
  const sourceSyncTimerRef = useRef<number | null>(null);

  // System / tab audio capture mode
  const [captureSystemAudio, setCaptureSystemAudio] = useState<boolean>(() => {
    try {
      return localStorage.getItem('recorder_flow_capture_system_audio') === 'true';
    } catch {
      return false;
    }
  });
  const [systemAudioActive, setSystemAudioActive] = useState<boolean>(false);
  const [systemAudioHint, setSystemAudioHint] = useState<string | null>(null);

  // Screen & Zoom Speaker Vision state
  const [screenSpeakerIdEnabled, setScreenSpeakerIdEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('recorder_flow_screen_speaker_id') === 'true';
    } catch {
      return false;
    }
  });
  const [selectedCaptureSourceId, setSelectedCaptureSourceId] = useState<string>('auto');
  const [captureSources, setCaptureSources] = useState<DesktopCaptureSource[]>([]);
  const [screenVisionActive, setScreenVisionActive] = useState<boolean>(false);
  const [activeSpeaker, setActiveSpeaker] = useState<string | null>(null);
  const [detectedMeetingApp, setDetectedMeetingApp] = useState<MeetingAppKind>('none');
  const [detectedParticipants, setDetectedParticipants] = useState<string[]>([]);
  const [watchingSourceName, setWatchingSourceName] = useState<string | null>(null);
  const [screenVisionHint, setScreenVisionHint] = useState<string | null>(null);

  // Refs for real-time audio / WebSocket / speaker vision
  const streamRef = useRef<MediaStream | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const visionStreamRef = useRef<MediaStream | null>(null);
  const visionVideoRef = useRef<HTMLVideoElement | null>(null);
  const visionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const visionIntervalRef = useRef<number | null>(null);
  const visionInitTimerRef = useRef<number | null>(null);
  const visionInFlightRef = useRef<boolean>(false);
  const screenSpeakerIdEnabledRef = useRef<boolean>(screenSpeakerIdEnabled);
  const selectedCaptureSourceIdRef = useRef<string>(selectedCaptureSourceId);
  const activeSpeakerRef = useRef<string | null>(null);
  const lastAttributedSpeakerRef = useRef<string | null>(null);
  const detectedParticipantsRef = useRef<string[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const speechRecognitionRef = useRef<{
    stop: () => void;
    abort?: () => void;
    start: () => void;
  } | null>(null);
  const autoStartedByZoomRef = useRef<boolean>(false);
  const autoStartedByCalendarEventIdRef = useRef<string | null>(null);
  const notifiedCalendarEventIdsRef = useRef<Set<string>>(new Set());
  const isPausedRef = useRef<boolean>(false);
  const isRecordingRef = useRef<boolean>(false);
  const transcriptRef = useRef<string>('');
  const interimRef = useRef<string>('');
  const bookmarksRef = useRef<string[]>([]);
  const durationRef = useRef<number>(0);
  const lastNotesLengthRef = useRef<number>(0);
  const timerIntervalRef = useRef<number | null>(null);
  const waveformRafRef = useRef<number | null>(null);
  const liveNotesIntervalRef = useRef<number | null>(null);
  const attachmentsRef = useRef<ContextAttachment[]>([]);
  const memoryContextsRef = useRef<MemorySessionContext[]>([]);
  const notifyRef = useRef<(title: string, body: string) => void>(() => undefined);
  const desktopVisionRef = useRef<{
    isElectron: boolean;
    captureWindowFrame: (
      sourceId?: string
    ) => Promise<{
      imageBase64: string;
      mimeType: string;
      sourceId: string;
      sourceName: string;
    } | null>;
    listCaptureSources: () => Promise<DesktopCaptureSource[]>;
    setPreferredCaptureSource: (sourceId: string) => Promise<void>;
  }>({
    isElectron: false,
    captureWindowFrame: async () => null,
    listCaptureSources: async () => [],
    setPreferredCaptureSource: async () => undefined,
  });

  const actions = useMemo(() => {
    if (useCloud && firestoreActions.length > 0) return firestoreActions;
    if (useCloud && firestoreActions.length === 0) return STARTER_TRIGGERED_ACTIONS;
    return localActions;
  }, [useCloud, firestoreActions, localActions]);

  const recordings = useMemo(() => {
    const base = useCloud ? firestoreRecordings : localRecordings;
    const byId = new Map<string, RecordingSession>();
    for (const r of base) {
      byId.set(r.id, r);
    }
    for (const r of localVaultRecordings) {
      if (!byId.has(r.id)) {
        byId.set(r.id, r);
      }
    }
    if (!offlineOnly) {
      for (const r of driveAutoLoadedRecordings) {
        if (!byId.has(r.id)) {
          byId.set(r.id, r);
        }
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [
    useCloud,
    firestoreRecordings,
    localRecordings,
    localVaultRecordings,
    driveAutoLoadedRecordings,
    offlineOnly,
  ]);

  const categories = useMemo<MeetingCategory[]>(() => {
    if (useCloud && firestoreCategories.length > 0) return firestoreCategories;
    return localCategories;
  }, [firestoreCategories, localCategories, useCloud]);

  const categoriesRef = useRef<MeetingCategory[]>(categories);
  useEffect(() => {
    categoriesRef.current = categories;
  }, [categories]);

  const speakerProfiles = useMemo<SpeakerProfile[]>(() => {
    if (useCloud && firestoreSpeakers.length > 0) return firestoreSpeakers;
    return localSpeakers;
  }, [firestoreSpeakers, localSpeakers, useCloud]);

  const speakerProfilesRef = useRef<SpeakerProfile[]>(speakerProfiles);
  useEffect(() => {
    speakerProfilesRef.current = speakerProfiles;
  }, [speakerProfiles]);

  const allKnownSpeakerNames = useMemo<string[]>(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const push = (name: string) => {
      const clean = sanitizeSpeakerName(name);
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(clean);
    };
    for (const sp of speakerProfiles) push(sp.name);
    for (const cat of categories) {
      for (const a of cat.regularAttendees) push(a);
    }
    return list;
  }, [categories, speakerProfiles]);

  const attachments = useMemo<ContextAttachment[]>(() => {
    if (!useCloud) return localAttachments;
    const cloudMerged = firestoreContextFiles.map((file) => {
      const overlay = localBinaryOverlayRef.current[file.id];
      return overlay ? { ...file, ...overlay } : file;
    });
    return [...localAttachments, ...cloudMerged].slice(0, 12);
  }, [useCloud, firestoreContextFiles, localAttachments]);

  // Resolve active cross-session memory (pinned sessions + auto-matched related sessions)
  const resolvedMemorySessions = useMemo<ResolvedMemoryItem[]>(() => {
    const out: ResolvedMemoryItem[] = [];
    const seen = new Set<string>();

    for (const id of pinnedMemoryIds) {
      if (id === activeSavedRecordingId || seen.has(id)) continue;
      const found = recordings.find((r) => r.id === id);
      if (found) {
        seen.add(found.id);
        out.push({ session: found, reason: 'pinned' });
      }
    }

    if (autoIncludeMemory) {
      const related = findRelatedSessions({
        currentTitle: sessionTitle,
        currentTranscript: `${transcript} ${interimTranscript}`.trim(),
        currentTopics: notes?.topics || [],
        allRecordings: recordings,
        excludeId: activeSavedRecordingId,
        limit: 3,
      });
      for (const item of related) {
        if (seen.has(item.session.id)) continue;
        seen.add(item.session.id);
        out.push({
          session: item.session,
          reason: 'related',
          matchedTerms: item.matchedTerms,
        });
        if (out.length >= 5) break;
      }
    }

    return out.slice(0, 5);
  }, [
    activeSavedRecordingId,
    autoIncludeMemory,
    interimTranscript,
    notes?.topics,
    pinnedMemoryIds,
    recordings,
    sessionTitle,
    transcript,
  ]);

  const memoryContextsForApi = useMemo<MemorySessionContext[]>(
    () => resolvedMemorySessions.map((item) => toMemorySessionContext(item.session)),
    [resolvedMemorySessions]
  );

  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  useEffect(() => {
    memoryContextsRef.current = memoryContextsForApi;
  }, [memoryContextsForApi]);

  useEffect(() => {
    screenSpeakerIdEnabledRef.current = screenSpeakerIdEnabled;
  }, [screenSpeakerIdEnabled]);

  useEffect(() => {
    selectedCaptureSourceIdRef.current = selectedCaptureSourceId;
  }, [selectedCaptureSourceId]);

  const handleToggleCaptureSystemAudio = useCallback((enabled: boolean) => {
    setCaptureSystemAudio(enabled);
    setSystemAudioHint(null);
    try {
      localStorage.setItem('recorder_flow_capture_system_audio', enabled ? 'true' : 'false');
    } catch {
      // Ignore storage error
    }
  }, []);

  const handleRefreshCaptureSources = useCallback(async () => {
    const sources = await desktopVisionRef.current.listCaptureSources();
    setCaptureSources(sources);
  }, []);

  const handleToggleScreenSpeakerId = useCallback((enabled: boolean) => {
    setScreenSpeakerIdEnabled(enabled);
    screenSpeakerIdEnabledRef.current = enabled;
    setScreenVisionHint(null);
    try {
      localStorage.setItem('recorder_flow_screen_speaker_id', enabled ? 'true' : 'false');
    } catch {
      // Ignore storage error
    }
    if (enabled && desktopVisionRef.current.isElectron) {
      void desktopVisionRef.current.listCaptureSources().then(setCaptureSources);
    }
  }, []);

  const handleSelectCaptureSource = useCallback((sourceId: string) => {
    setSelectedCaptureSourceId(sourceId);
    selectedCaptureSourceIdRef.current = sourceId;
    void desktopVisionRef.current.setPreferredCaptureSource(sourceId);
  }, []);

  const handleSelectActiveSpeaker = useCallback((speaker: string | null) => {
    const resolved = speaker
      ? resolveDeterministicSpeakerName(
          speaker,
          speakerProfilesRef.current,
          activeCategoryIdRef.current || undefined
        )
      : null;
    activeSpeakerRef.current = resolved;
    setActiveSpeaker(resolved);
  }, []);

  const handleAddManualSpeaker = useCallback((speakerName: string) => {
    const clean = resolveDeterministicSpeakerName(
      speakerName,
      speakerProfilesRef.current,
      activeCategoryIdRef.current || undefined
    );
    if (!clean) return;
    setManualSpeakers((prev) =>
      prev.some((s) => s.toLowerCase() === clean.toLowerCase()) ? prev : [...prev, clean]
    );
  }, []);

  const appendTranscriptChunk = useCallback((rawText: string) => {
    const chunk = rawText.trim();
    if (!chunk) return;
    const prev = transcriptRef.current.trim();
    const rawSpeaker = activeSpeakerRef.current;
    const speaker = rawSpeaker
      ? resolveDeterministicSpeakerName(
          rawSpeaker,
          speakerProfilesRef.current,
          activeCategoryIdRef.current || undefined
        )
      : null;

    let combined: string;
    if (speaker) {
      if (speaker !== lastAttributedSpeakerRef.current) {
        combined = prev ? `${prev}\n\n${speaker}: ${chunk}` : `${speaker}: ${chunk}`;
        lastAttributedSpeakerRef.current = speaker;
      } else {
        combined = prev ? `${prev} ${chunk}` : `${speaker}: ${chunk}`;
      }
    } else {
      combined = prev ? `${prev} ${chunk}` : chunk;
    }

    transcriptRef.current = combined;
    interimRef.current = '';
    setTranscript(combined);
    setInterimTranscript('');
  }, []);

  const handleAddFiles = useCallback(
    async (files: FileList | File[]) => {
      setAttachmentWarning(null);
      const { attachments: parsed, warnings } = await parseDesktopFiles(files);
      if (warnings.length > 0) {
        setAttachmentWarning(warnings.join(' '));
      }
      if (parsed.length === 0) return;

      if (!useCloud || !user) {
        setLocalAttachments((prev) => [...prev, ...parsed].slice(0, 8));
        return;
      }

      const targetUid = user.uid;
      const availableSlots = Math.max(1, 12 - firestoreContextFiles.length);
      const toUpload = parsed.slice(0, availableSlots);

      setLocalAttachments((prev) => [...prev, ...toUpload].slice(0, 12));

      for (const att of toUpload) {
        let extractedText = att.textContent || '';
        if ((att.kind === 'pdf' || att.kind === 'image') && att.base64Data) {
          try {
            const extracted = await extractContextFileText({
              name: att.name,
              mimeType: att.mimeType,
              base64Data: att.base64Data,
            });
            extractedText = extracted.textContent || '';
          } catch {
            setAttachmentWarning(
              `Saved "${att.name}" without extracted text — it stays active for this session.`
            );
          }
        }

        try {
          const cloudId = await createContextFile(targetUid, {
            name: att.name,
            mimeType: att.mimeType,
            kind: att.kind,
            sizeBytes: att.sizeBytes,
            textContent: extractedText,
          });
          if (att.base64Data || att.previewUrl) {
            localBinaryOverlayRef.current[cloudId] = {
              base64Data: att.base64Data,
              previewUrl: att.previewUrl,
            };
          }
          setLocalAttachments((prev) => prev.filter((item) => item.id !== att.id));
        } catch (err) {
          setAttachmentWarning(
            err instanceof Error
              ? `Could not sync "${att.name}" to cloud: ${err.message}`
              : `Could not sync "${att.name}" to cloud.`
          );
        }
      }
    },
    [firestoreContextFiles.length, useCloud, user]
  );

  const handleRemoveAttachment = useCallback(
    (id: string) => {
      setLocalAttachments((prev) => prev.filter((a) => a.id !== id));
      delete localBinaryOverlayRef.current[id];
      if (useCloud && firestoreContextFiles.some((f) => f.id === id)) {
        void deleteContextFile(id).catch((err) => {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to remove saved file.');
        });
      }
    },
    [firestoreContextFiles, useCloud]
  );

  const handleTogglePinMemory = useCallback(
    (id: string) => {
      setPinnedMemoryIds((prev) => {
        const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev].slice(0, 5);
        if (useCloud && user) {
          void savePinnedMemoryIds(user.uid, next).catch((err) => console.error(err));
        }
        return next;
      });
    },
    [useCloud, user]
  );

  const handlePinMultipleMemory = useCallback(
    (ids: string[]) => {
      setPinnedMemoryIds((prev) => {
        const next = Array.from(new Set([...ids, ...prev])).slice(0, 5);
        if (useCloud && user) {
          void savePinnedMemoryIds(user.uid, next).catch((err) => console.error(err));
        }
        return next;
      });
    },
    [useCloud, user]
  );

  const handleAskMemory = useCallback(
    async (queryText: string): Promise<MemorySearchResult> => {
      if (offlineOnlyRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        return queryMemoryLocally(queryText, recordings);
      }
      const sessionsPayload = recordings.slice(0, 20).map(toMemorySessionContext);
      return querySessionMemory({
        query: queryText,
        sessions: sessionsPayload,
      });
    },
    [recordings]
  );

  const armedAction = useMemo(() => {
    return (
      actions.find((a) => a.id === selectedActionId) ||
      actions.find((a) => a.isDefault) ||
      actions[0]
    );
  }, [actions, selectedActionId]);

  useEffect(() => {
    if (armedAction && armedAction.id !== selectedActionId) {
      setSelectedActionId(armedAction.id);
    }
  }, [armedAction, selectedActionId]);

  useEffect(() => {
    return () => {
      if (recordedAudioUrl) URL.revokeObjectURL(recordedAudioUrl);
    };
  }, [recordedAudioUrl]);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        setWorkspaceToken(getWorkspaceAccessToken());
        void ensureUserProfile(nextUser.uid, nextUser.displayName || 'Recorder User')
          .then((prefs) => {
            if (prefs.defaultRecipientEmail) {
              setDefaultRecipientEmail(prefs.defaultRecipientEmail);
            }
            if (prefs.smartRoutingEnabled !== null) {
              setSmartRoutingEnabled(prefs.smartRoutingEnabled);
              saveSmartRoutingEnabled(prefs.smartRoutingEnabled);
            }
            if (prefs.routingDeliveryMode !== null) {
              setRoutingDeliveryMode(prefs.routingDeliveryMode);
              saveRoutingDeliveryMode(prefs.routingDeliveryMode);
            }
            if (prefs.pinnedMemoryIds !== null) {
              setPinnedMemoryIds(prefs.pinnedMemoryIds);
            }
          })
          .catch((err) => console.error(err));
      } else {
        setWorkspaceToken(null);
      }
    });
    return unsub;
  }, []);

  // Firestore subscriptions gated on authReady, uid, and !offlineOnly
  const uid = user?.uid ?? null;
  useEffect(() => {
    if (!authReady || !uid || offlineOnly) {
      setFirestoreActions((prev) => (prev.length === 0 ? prev : []));
      setFirestoreRecordings((prev) => (prev.length === 0 ? prev : []));
      setFirestoreContextFiles((prev) => (prev.length === 0 ? prev : []));
      setFirestoreCategories((prev) => (prev.length === 0 ? prev : []));
      setFirestoreSpeakers((prev) => (prev.length === 0 ? prev : []));
      cloudRoutingRuleIdsRef.current = new Set();
      localBinaryOverlayRef.current = {};
      return;
    }

    const unsubActions = subscribeTriggeredActions(
      uid,
      (items) => {
        setFirestoreActions(items);
        const def = items.find((a) => a.isDefault);
        if (def) setSelectedActionId(def.id);
      },
      (err) => setErrorMessage(err.message)
    );

    const unsubRecordings = subscribeRecordings(
      uid,
      (items) => setFirestoreRecordings(items),
      (err) => setErrorMessage(err.message)
    );

    const unsubRoutingRules = subscribeRoutingRules(
      uid,
      (cloudRules) => {
        cloudRoutingRuleIdsRef.current = new Set(cloudRules.map((r) => r.id));
        if (cloudRules.length > 0 && !hasPendingRoutingWriteRef.current) {
          setRoutingRules(cloudRules);
          saveRoutingRules(cloudRules);
        }
      },
      (err) => setErrorMessage(err.message)
    );

    const unsubContextFiles = subscribeContextFiles(
      uid,
      (files) => setFirestoreContextFiles(files),
      (err) => setErrorMessage(err.message)
    );

    const unsubCategories = subscribeCategories(
      uid,
      (cats) => setFirestoreCategories(cats),
      (err) => setErrorMessage(err.message)
    );

    const unsubSpeakers = subscribeSpeakers(
      uid,
      (spks) => setFirestoreSpeakers(spks),
      (err) => setErrorMessage(err.message)
    );

    return () => {
      unsubActions();
      unsubRecordings();
      unsubRoutingRules();
      unsubContextFiles();
      unsubCategories();
      unsubSpeakers();
    };
  }, [authReady, uid, offlineOnly]);

  // Load Source Bridge status when user signs in (skipped in Offline-Only mode)
  useEffect(() => {
    if (!authReady || !user || offlineOnly) {
      setSourceStatus(null);
      setFreshSourceToken(null);
      setLoadingSourceStatus(false);
      return;
    }
    let cancelled = false;
    setLoadingSourceStatus(true);
    void user
      .getIdToken()
      .then((idToken) => fetchSourceStatus(idToken))
      .then((st) => {
        if (!cancelled) setSourceStatus(st);
      })
      .catch(() => {
        // Non-blocking
      })
      .finally(() => {
        if (!cancelled) setLoadingSourceStatus(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, user, offlineOnly]);

  const buildSourceSyncPayload = useCallback(() => {
    return {
      recordings: firestoreRecordings.slice(0, 50).map((r) => ({
        id: r.id,
        source: r.source,
        title: r.title,
        durationSec: r.durationSec,
        transcript: r.transcript,
        summary: r.summary,
        keyPoints: r.keyPoints,
        actionItems: r.actionItems,
        topics: r.topics,
        bookmarks: r.bookmarks,
        status: r.status,
        triggeredActionName: r.triggeredActionName,
        actionOutput: r.actionOutput,
        createdAtMs: r.createdAtMs,
        updatedAtMs: r.updatedAtMs,
      })),
      contextFiles: firestoreContextFiles.slice(0, 20).map((f) => ({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        kind: f.kind,
        sizeBytes: f.sizeBytes,
        textContent: f.textContent || '',
      })),
      actions: actions.slice(0, 40).map((a) => ({
        id: a.id,
        name: a.name,
        description: a.description,
        engine: a.engine,
        geminiPrompt: a.geminiPrompt,
        outputFormat: a.outputFormat,
        isDefault: Boolean(a.isDefault),
      })),
      routingRules: routingRules.slice(0, 25).map((rule) => ({
        id: rule.id,
        name: rule.name,
        description: rule.description,
        destinationEmail: rule.destinationEmail,
        actionId: rule.actionId,
        enabled: Boolean(rule.enabled),
      })),
    };
  }, [actions, firestoreContextFiles, firestoreRecordings, routingRules]);

  const importPendingIngestedSessions = useCallback(
    async (idToken: string, pendingSessions?: IngestedSourceSession[]) => {
      if (!user || !pendingSessions || pendingSessions.length === 0) return;
      const ackIds: string[] = [];
      for (const item of pendingSessions) {
        if (!item.id || importingIngestedRef.current.has(item.id)) continue;
        importingIngestedRef.current.add(item.id);
        try {
          await createRecordingSession(user.uid, {
            source: item.source === 'google_meet' ? 'google_meet' : 'google_recorder',
            title: item.title || 'API Recording',
            durationSec: item.durationSec || 0,
            transcript: item.transcript || '',
            summary: item.summary || '',
            keyPoints: Array.isArray(item.keyPoints) ? item.keyPoints : [],
            actionItems: Array.isArray(item.actionItems) ? item.actionItems : [],
            topics: Array.isArray(item.topics) ? item.topics : [],
            bookmarks: Array.isArray(item.bookmarks) ? item.bookmarks : [],
            status: 'saved',
            triggeredActionId: '',
            triggeredActionName: item.triggeredActionName || '',
            actionOutput: item.actionOutput || '',
            actionSummaryLine: item.summary ? item.summary.slice(0, 140) : '',
          });
          ackIds.push(item.id);
        } catch {
          importingIngestedRef.current.delete(item.id);
        }
      }
      if (ackIds.length > 0) {
        try {
          await syncSourceIndex(idToken, { ackIngestedIds: ackIds });
        } catch {
          // Non-blocking ack
        }
      }
    },
    [user]
  );

  const buildSourceSyncPayloadRef = useRef(buildSourceSyncPayload);
  const importPendingIngestedSessionsRef = useRef(importPendingIngestedSessions);
  const userRef = useRef(user);
  useEffect(() => {
    buildSourceSyncPayloadRef.current = buildSourceSyncPayload;
    importPendingIngestedSessionsRef.current = importPendingIngestedSessions;
    userRef.current = user;
  }, [buildSourceSyncPayload, importPendingIngestedSessions, user]);

  // Keep server-side Source Index synchronized when signed in & online
  useEffect(() => {
    if (!authReady || !uid || offlineOnly) return;
    if (
      firestoreRecordings.length === 0 &&
      firestoreContextFiles.length === 0 &&
      actions.length === 0 &&
      routingRules.length === 0
    ) {
      return;
    }

    if (sourceSyncTimerRef.current !== null) {
      window.clearTimeout(sourceSyncTimerRef.current);
    }
    sourceSyncTimerRef.current = window.setTimeout(() => {
      sourceSyncTimerRef.current = null;
      const currentUser = userRef.current;
      if (!currentUser) return;
      void currentUser
        .getIdToken()
        .then(async (idToken) => {
          const res = await syncSourceIndex(idToken, buildSourceSyncPayloadRef.current());
          setSourceStatus((prev) =>
            prev
              ? {
                  ...prev,
                  recordingsCount: res.recordingsCount,
                  contextFilesCount: res.contextFilesCount,
                  actionsCount: res.actionsCount,
                  routingRulesCount: res.routingRulesCount,
                  lastSyncedAtMs: res.lastSyncedAtMs,
                }
              : prev
          );
          if (res.pendingIngestedSessions && res.pendingIngestedSessions.length > 0) {
            await importPendingIngestedSessionsRef.current(idToken, res.pendingIngestedSessions);
          }
        })
        .catch(() => {
          // Non-blocking background sync
        });
    }, 1500);

    return () => {
      if (sourceSyncTimerRef.current !== null) {
        window.clearTimeout(sourceSyncTimerRef.current);
        sourceSyncTimerRef.current = null;
      }
    };
  }, [
    actions.length,
    authReady,
    firestoreContextFiles.length,
    firestoreRecordings.length,
    offlineOnly,
    routingRules.length,
    uid,
  ]);

  const handleSyncSourceNow = useCallback(async () => {
    if (!user) throw new Error('Sign in with Google first.');
    const idToken = await user.getIdToken();
    const res = await syncSourceIndex(idToken, buildSourceSyncPayload());
    setSourceStatus((prev) =>
      prev
        ? {
            ...prev,
            recordingsCount: res.recordingsCount,
            contextFilesCount: res.contextFilesCount,
            actionsCount: res.actionsCount,
            routingRulesCount: res.routingRulesCount,
            lastSyncedAtMs: res.lastSyncedAtMs,
          }
        : null
    );
    if (res.pendingIngestedSessions && res.pendingIngestedSessions.length > 0) {
      await importPendingIngestedSessions(idToken, res.pendingIngestedSessions);
    }
  }, [buildSourceSyncPayload, importPendingIngestedSessions, user]);

  const handleGenerateSourceToken = useCallback(async () => {
    if (!user) throw new Error('Sign in with Google first.');
    const idToken = await user.getIdToken();
    const res = await generateSourceToken(idToken);
    setFreshSourceToken(res.token);
    // Sync current recordings, context files, actions, and routing rules right away
    const synced = await syncSourceIndex(idToken, buildSourceSyncPayload());
    setSourceStatus({
      hasToken: true,
      tokenPreview: res.tokenPreview,
      tokenCreatedAtMs: res.tokenCreatedAtMs,
      lastSyncedAtMs: synced.lastSyncedAtMs,
      lastPulledAtMs: sourceStatus?.lastPulledAtMs ?? null,
      recordingsCount: synced.recordingsCount,
      contextFilesCount: synced.contextFilesCount,
      actionsCount: synced.actionsCount,
      routingRulesCount: synced.routingRulesCount,
      baseUrl: res.baseUrl,
    });
    if (synced.pendingIngestedSessions && synced.pendingIngestedSessions.length > 0) {
      await importPendingIngestedSessions(idToken, synced.pendingIngestedSessions);
    }
  }, [buildSourceSyncPayload, importPendingIngestedSessions, sourceStatus?.lastPulledAtMs, user]);

  const handleRevokeSourceToken = useCallback(async () => {
    if (!user) throw new Error('Sign in with Google first.');
    const idToken = await user.getIdToken();
    await revokeSourceToken(idToken);
    setFreshSourceToken(null);
    setSourceStatus((prev) =>
      prev ? { ...prev, hasToken: false, tokenPreview: null, tokenCreatedAtMs: null } : null
    );
  }, [user]);

  const handleTestSourceConnection = useCallback(async () => {
    if (!user) throw new Error('Sign in with Google first.');
    const token = freshSourceToken || (await user.getIdToken());
    return testMcpConnection(token);
  }, [freshSourceToken, user]);

  const handleSignIn = useCallback(async (): Promise<string | null> => {
    setErrorMessage(null);
    try {
      const res = await signInWithGoogleWorkspace();
      setWorkspaceToken(res.accessToken);
      return res.accessToken;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled.';
      if (!msg.includes('popup-closed-by-user')) {
        setErrorMessage(msg);
      }
      return null;
    }
  }, []);

  const handleSignOut = async () => {
    await signOutGoogleWorkspace();
    setWorkspaceToken(null);
  };

  // Default Local Transcripts Folder — automatic loading & file sync
  const loadFromLocalVault = useCallback(async (vaultName?: string) => {
    setLocalVaultSyncing(true);
    try {
      const dismissed = loadDismissedAutoLoadIds();
      const [vaultSessions, inboxFiles] = await Promise.all([
        readAllSessionsFromLocalVault(),
        readNewInboxFilesFromLocalVault(),
      ]);

      const inboxSessions = inboxFiles.map((file) =>
        parseMarkdownFileToSession(file.name, file.content, file.modifiedMs)
      );

      const mergedMap = new Map<string, RecordingSession>();
      for (const s of [...vaultSessions, ...inboxSessions]) {
        if (!dismissed.has(s.id) && !mergedMap.has(s.id)) {
          mergedMap.set(s.id, s);
        }
      }
      const loaded = Array.from(mergedMap.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
      setLocalVaultRecordings(loaded);
      const label = vaultName || localVaultRef.current.name || 'local folder';
      setLocalVaultStatus(
        loaded.length > 0
          ? `Loaded ${loaded.length} transcript${loaded.length === 1 ? '' : 's'} from ${label}.`
          : `Connected to ${label}. New recordings will save automatically.`
      );
    } catch (err) {
      setLocalVaultStatus(
        err instanceof Error ? err.message : 'Unable to read local transcripts folder.'
      );
    } finally {
      setLocalVaultSyncing(false);
    }
  }, []);

  // Auto-load Default Local Folder on startup
  useEffect(() => {
    let cancelled = false;
    void getInitialLocalVaultInfo()
      .then((info) => {
        if (cancelled) return;
        setLocalVault(info);
        localVaultRef.current = info;
        if (info.connected && !info.needsPermission) {
          void loadFromLocalVault(info.name);
        } else if (info.connected && info.needsPermission) {
          setLocalVaultStatus(`Click Reconnect to load transcripts from ${info.name}.`);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [loadFromLocalVault]);

  const handlePickLocalVault = useCallback(async () => {
    const info = await pickLocalVaultFolder();
    if (!info) return;
    setLocalVault(info);
    localVaultRef.current = info;
    await loadFromLocalVault(info.name);
  }, [loadFromLocalVault]);

  const handleReconnectLocalVault = useCallback(async () => {
    const info = await reconnectLocalVaultPermission();
    if (!info) return;
    setLocalVault(info);
    localVaultRef.current = info;
    if (info.connected && !info.needsPermission) {
      await loadFromLocalVault(info.name);
    }
  }, [loadFromLocalVault]);

  const handleReloadLocalVault = useCallback(async () => {
    if (!localVaultRef.current.connected || localVaultRef.current.needsPermission) return;
    await loadFromLocalVault(localVaultRef.current.name);
  }, [loadFromLocalVault]);

  const handleExportAllToLocalVault = useCallback(async () => {
    if (!localVaultRef.current.connected || localVaultRef.current.needsPermission) return;
    setLocalVaultSyncing(true);
    try {
      const count = await syncAllSessionsToLocalVault(recordings);
      setLocalVaultStatus(
        `Exported ${count} transcript${count === 1 ? '' : 's'} to ${localVaultRef.current.name}/sessions/.`
      );
    } catch (err) {
      setLocalVaultStatus(err instanceof Error ? err.message : 'Failed to export sessions.');
    } finally {
      setLocalVaultSyncing(false);
    }
  }, [recordings]);

  const handleOpenLocalVault = useCallback(async () => {
    await openLocalVaultFolderInOs();
  }, []);

  const handleClearLocalVault = useCallback(async () => {
    await disconnectLocalVaultFolder();
    const empty: LocalVaultInfo = { connected: false, name: '', path: null, mode: 'none' };
    setLocalVault(empty);
    localVaultRef.current = empty;
    setLocalVaultRecordings([]);
    setLocalVaultStatus(null);
  }, []);

  // Default Google Drive Folder — automatic loading when online & connected
  const loadFromDefaultDriveFolder = useCallback(
    async (folderOverride?: DefaultDriveFolder | null) => {
      const targetFolder = folderOverride !== undefined ? folderOverride : defaultDriveFolder;
      if (offlineOnlyRef.current || !targetFolder) return;
      const token = workspaceToken || getWorkspaceAccessToken();
      if (!token) return;

      setDriveFolderSyncing(true);
      setDriveFolderStatus(`Loading transcripts from "${targetFolder.name}"…`);
      try {
        const resp = await listDriveRecorderFiles(token, { folderId: targetFolder.id });
        setDefaultDriveFiles(resp.items);

        const dismissed = loadDismissedAutoLoadIds();
        const textItems = resp.items
          .filter((item) => item.kind !== 'audio' && !dismissed.has(`drive_${item.id}`))
          .slice(0, 15);

        const loadedSessions: RecordingSession[] = [];
        for (const item of textItems) {
          try {
            const imported = await importDriveRecorderFile(token, item);
            const cleanedText = (imported.transcript || '').trim();
            if (!cleanedText) continue;
            const localNotes = extractNotesLocally(cleanedText);
            const modMs = Date.parse(item.modifiedTime) || Date.now();
            loadedSessions.push({
              id: `drive_${item.id}`,
              ownerId: user?.uid || 'drive',
              source: 'google_recorder',
              title: imported.title || item.name,
              durationSec: 0,
              transcript: cleanedText,
              summary: localNotes.summary,
              keyPoints: localNotes.keyPoints,
              actionItems: localNotes.actionItems,
              topics: localNotes.topics,
              bookmarks: [],
              status: 'saved',
              triggeredActionId: '',
              triggeredActionName: '',
              actionOutput: '',
              actionSummaryLine: '',
              createdAtMs: modMs,
              updatedAtMs: modMs,
            });
          } catch {
            // Skip unreadable Drive file without failing the batch
          }
        }

        setDriveAutoLoadedRecordings(loadedSessions);
        setDriveFolderStatus(
          resp.items.length > 0
            ? `Loaded ${loadedSessions.length} transcript${loadedSessions.length === 1 ? '' : 's'} (${resp.items.length} file${resp.items.length === 1 ? '' : 's'}) from "${targetFolder.name}".`
            : `No transcript files found in "${targetFolder.name}".`
        );
      } catch (err) {
        setDriveFolderStatus(
          err instanceof Error ? err.message : 'Unable to load default Google Drive folder.'
        );
      } finally {
        setDriveFolderSyncing(false);
      }
    },
    [defaultDriveFolder, user?.uid, workspaceToken]
  );

  const loadFromDefaultDriveFolderRef = useRef(loadFromDefaultDriveFolder);
  const defaultDriveFolderRef = useRef(defaultDriveFolder);
  useEffect(() => {
    loadFromDefaultDriveFolderRef.current = loadFromDefaultDriveFolder;
    defaultDriveFolderRef.current = defaultDriveFolder;
  }, [defaultDriveFolder, loadFromDefaultDriveFolder]);

  // Auto-load Default Google Drive Folder whenever online, connected, and folder is set
  const defaultDriveFolderId = defaultDriveFolder?.id ?? null;
  useEffect(() => {
    if (offlineOnly || !workspaceToken || !defaultDriveFolderId || !defaultDriveFolderRef.current) {
      return;
    }
    void loadFromDefaultDriveFolderRef.current(defaultDriveFolderRef.current);
  }, [defaultDriveFolderId, offlineOnly, workspaceToken]);

  const handleListDriveFolders = useCallback(
    async (q?: string): Promise<DriveFolderItem[]> => {
      if (offlineOnlyRef.current) {
        throw new Error('Switch to Cloud + Local mode to browse Google Drive folders.');
      }
      let token = workspaceToken || getWorkspaceAccessToken();
      if (!token) {
        token = await handleSignIn();
      }
      if (!token) {
        throw new Error('Connect Google Drive to browse folders.');
      }
      const resp = await listDriveFolders(token, q);
      return resp.folders;
    },
    [handleSignIn, workspaceToken]
  );

  const handleSelectDefaultDriveFolder = useCallback(
    async (folder: DefaultDriveFolder | null) => {
      setDefaultDriveFolder(folder);
      saveDefaultDriveFolder(folder);
      if (!folder) {
        setDefaultDriveFiles([]);
        setDriveAutoLoadedRecordings([]);
        setDriveFolderStatus(null);
        return;
      }
      await loadFromDefaultDriveFolder(folder);
    },
    [loadFromDefaultDriveFolder]
  );

  const handleReloadDefaultDriveFolder = useCallback(async () => {
    await loadFromDefaultDriveFolder(defaultDriveFolder);
  }, [defaultDriveFolder, loadFromDefaultDriveFolder]);

  // Cleanup audio & socket resources
  const teardownCaptureResources = useCallback(() => {
    isRecordingRef.current = false;
    isPausedRef.current = false;
    autoStartedByZoomRef.current = false;

    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (liveNotesIntervalRef.current !== null) {
      window.clearInterval(liveNotesIntervalRef.current);
      liveNotesIntervalRef.current = null;
    }
    if (visionInitTimerRef.current !== null) {
      window.clearTimeout(visionInitTimerRef.current);
      visionInitTimerRef.current = null;
    }
    if (visionIntervalRef.current !== null) {
      window.clearInterval(visionIntervalRef.current);
      visionIntervalRef.current = null;
    }
    visionInFlightRef.current = false;

    if (waveformRafRef.current !== null) {
      cancelAnimationFrame(waveformRafRef.current);
      waveformRafRef.current = null;
    }

    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.stop();
      } catch {
        // Ignore stop error
      }
      speechRecognitionRef.current = null;
    }

    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ endOfStream: true }));
        }
        wsRef.current.close();
      } catch {
        // Ignore close error
      }
      wsRef.current = null;
    }

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }

    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }

    analyserRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (visionVideoRef.current) {
      visionVideoRef.current.srcObject = null;
      visionVideoRef.current = null;
    }

    if (visionStreamRef.current) {
      visionStreamRef.current.getTracks().forEach((track) => track.stop());
      visionStreamRef.current = null;
    }

    if (displayStreamRef.current) {
      displayStreamRef.current.getTracks().forEach((track) => track.stop());
      displayStreamRef.current = null;
    }
    setSystemAudioActive(false);
    setScreenVisionActive(false);
    setWatchingSourceName(null);
  }, []);

  useEffect(() => {
    return () => teardownCaptureResources();
  }, [teardownCaptureResources]);

  // Execute either Gemini or Antigravity Triggered Action
  const dispatchToAction = useCallback(
    async (
      targetAction: TriggeredAction,
      payload: {
        source: TranscriptSource;
        transcriptText: string;
        titleText: string;
        extracted: ExtractedNotes | null;
        duration: number;
        marks: string[];
        existingRecordingId?: string | null;
      }
    ) => {
      setStage('running_action');
      setIsRunningAction(true);
      setErrorMessage(null);
      setLiveAgentSteps([]);
      setLiveStreamedOutput('');
      setLastActionName(targetAction.name);
      setStudioTab('action_output');

      try {
        let result: ActionExecutionResult;
        const activeMemory = memoryContextsRef.current;
        const activeFiles = attachmentsRef.current;
        const isOfflineRun =
          offlineOnlyRef.current || (typeof navigator !== 'undefined' && !navigator.onLine);

        if (isOfflineRun) {
          result = runActionLocally({
            action: targetAction,
            title: payload.titleText,
            transcript: payload.transcriptText,
            notes: payload.extracted,
            bookmarks: payload.marks,
          });
        } else if (targetAction.engine === 'antigravity') {
          result = await runAntigravityActionStream(
            {
              transcript: payload.transcriptText,
              title: payload.titleText,
              summary: payload.extracted?.summary || '',
              keyPoints: payload.extracted?.keyPoints || [],
              actionItems: payload.extracted?.actionItems || [],
              memorySessions: activeMemory,
              attachments: activeFiles,
              action: {
                name: targetAction.name,
                geminiPrompt: targetAction.geminiPrompt,
                outputFormat: targetAction.outputFormat,
                webhookUrl: targetAction.webhookUrl,
              },
            },
            {
              onStep: (step) => {
                setLiveAgentSteps((prev) => [...prev.slice(-24), step]);
              },
              onDelta: (chunk) => {
                setLiveStreamedOutput((prev) => prev + chunk);
              },
            }
          );
        } else {
          result = await runTriggeredActionApi({
            transcript: payload.transcriptText,
            title: payload.titleText,
            summary: payload.extracted?.summary || '',
            keyPoints: payload.extracted?.keyPoints || [],
            actionItems: payload.extracted?.actionItems || [],
            memorySessions: activeMemory,
            attachments: activeFiles,
            action: {
              name: targetAction.name,
              geminiPrompt: targetAction.geminiPrompt,
              outputFormat: targetAction.outputFormat,
              webhookUrl: targetAction.webhookUrl,
            },
          });
        }

        setActionResult(result);
        setLiveStreamedOutput('');
        setStage('completed');
        notifyRef.current(
          `${targetAction.name} complete`,
          result.summaryLine || 'Your transcript workflow finished.'
        );

        const now = Date.now();
        const canUseCloud = Boolean(user && !offlineOnlyRef.current);
        const currentCatId = activeCategoryIdRef.current || '';
        const currentCatName =
          categoriesRef.current.find((c) => c.id === currentCatId)?.name || '';
        let savedRecordForDisk: RecordingSession;

        if (canUseCloud && user) {
          let resolvedId = payload.existingRecordingId || '';
          if (payload.existingRecordingId) {
            await updateRecordingActionDispatch(payload.existingRecordingId, {
              triggeredActionId: targetAction.id,
              triggeredActionName: targetAction.name,
              actionOutput: result.output,
              actionSummaryLine: result.summaryLine,
            });
          } else {
            resolvedId = await createRecordingSession(user.uid, {
              source: payload.source,
              title: payload.titleText || 'Untitled Recording',
              categoryId: currentCatId || undefined,
              categoryName: currentCatName || undefined,
              durationSec: payload.duration,
              transcript: payload.transcriptText,
              summary: payload.extracted?.summary || '',
              keyPoints: payload.extracted?.keyPoints || [],
              actionItems: payload.extracted?.actionItems || [],
              topics: payload.extracted?.topics || [],
              bookmarks: payload.marks,
              status: 'action_dispatched',
              triggeredActionId: targetAction.id,
              triggeredActionName: targetAction.name,
              actionOutput: result.output,
              actionSummaryLine: result.summaryLine,
            });
            setActiveSavedRecordingId(resolvedId);
          }

          if (!targetAction.isStarter) {
            await incrementActionRunCount(targetAction.id, targetAction.runCount);
          }

          savedRecordForDisk = {
            id: resolvedId || `rec_${now}`,
            ownerId: user.uid,
            source: payload.source,
            title: payload.titleText || 'Untitled Recording',
            categoryId: currentCatId || undefined,
            categoryName: currentCatName || undefined,
            durationSec: payload.duration,
            transcript: payload.transcriptText,
            summary: payload.extracted?.summary || '',
            keyPoints: payload.extracted?.keyPoints || [],
            actionItems: payload.extracted?.actionItems || [],
            topics: payload.extracted?.topics || [],
            bookmarks: payload.marks,
            status: 'action_dispatched',
            triggeredActionId: targetAction.id,
            triggeredActionName: targetAction.name,
            actionOutput: result.output,
            actionSummaryLine: result.summaryLine,
            createdAtMs: now,
            updatedAtMs: now,
          };
        } else {
          const localRec: RecordingSession = {
            id: payload.existingRecordingId || `local_${now}`,
            ownerId: 'local',
            source: payload.source,
            title: payload.titleText || 'Untitled Recording',
            categoryId: currentCatId || undefined,
            categoryName: currentCatName || undefined,
            durationSec: payload.duration,
            transcript: payload.transcriptText,
            summary: payload.extracted?.summary || '',
            keyPoints: payload.extracted?.keyPoints || [],
            actionItems: payload.extracted?.actionItems || [],
            topics: payload.extracted?.topics || [],
            bookmarks: payload.marks,
            status: 'action_dispatched',
            triggeredActionId: targetAction.id,
            triggeredActionName: targetAction.name,
            actionOutput: result.output,
            actionSummaryLine: result.summaryLine,
            createdAtMs: now,
            updatedAtMs: now,
          };
          savedRecordForDisk = localRec;
          setActiveSavedRecordingId(localRec.id);
          setLocalRecordings((prev) => {
            const exists = prev.some((r) => r.id === localRec.id);
            return exists
              ? prev.map((r) => (r.id === localRec.id ? localRec : r))
              : [localRec, ...prev];
          });
          setLocalActions((prev) =>
            prev.map((a) => (a.id === targetAction.id ? { ...a, runCount: a.runCount + 1 } : a))
          );
        }

        if (localVaultRef.current.connected && !localVaultRef.current.needsPermission) {
          void writeSessionToLocalVault(savedRecordForDisk).catch(() => undefined);
        }
        return result;
      } catch (err) {
        setStage('error');
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to execute triggered action.'
        );
        return null;
      } finally {
        setIsRunningAction(false);
      }
    },
    [user]
  );

  // Multi-turn Antigravity follow-up in the same workspace
  const handleAntigravityFollowUp = useCallback(
    async (followUpPrompt: string) => {
      if (!actionResult?.interactionId) return;
      setIsRunningAction(true);
      setErrorMessage(null);
      setLiveAgentSteps([]);
      setLiveStreamedOutput('');

      try {
        const nextResult = await runAntigravityActionStream(
          {
            followUpPrompt,
            previousInteractionId: actionResult.interactionId,
            previousEnvironmentId: actionResult.environmentId,
            action: {
              name: lastActionName || 'Antigravity Follow-Up',
              geminiPrompt: followUpPrompt,
              outputFormat: 'structured_brief',
              webhookUrl: '',
            },
          },
          {
            onStep: (step) => setLiveAgentSteps((prev) => [...prev.slice(-24), step]),
            onDelta: (chunk) => setLiveStreamedOutput((prev) => prev + chunk),
          }
        );

        setActionResult(nextResult);
        setLiveStreamedOutput('');

        if (user && activeSavedRecordingId) {
          await updateRecordingActionDispatch(activeSavedRecordingId, {
            triggeredActionId: armedAction?.id || '',
            triggeredActionName: lastActionName || 'Antigravity',
            actionOutput: nextResult.output,
            actionSummaryLine: nextResult.summaryLine,
          });
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Antigravity follow-up failed.');
      } finally {
        setIsRunningAction(false);
      }
    },
    [actionResult, activeSavedRecordingId, armedAction, lastActionName, user]
  );

  // Post-capture pipeline: Final AI Notes -> Auto or Manual Handoff
  const finalizeTranscriptPipeline = useCallback(
    async (
      finalTranscript: string,
      finalDuration: number,
      finalBookmarks: string[],
      source: TranscriptSource = 'google_recorder',
      presetTitle?: string
    ) => {
      const rawCleaned = finalTranscript.trim();
      if (!rawCleaned) {
        setStage('error');
        setErrorMessage(
          'No speech was detected in that recording. Please check your selected microphone or try uploading an audio file.'
        );
        return;
      }

      // Deterministic speaker alias resolution before notes & saving (zero LLM)
      const autoIdResult = autoIdentifyTranscriptSpeakers(
        rawCleaned,
        speakerProfilesRef.current,
        activeCategoryIdRef.current || undefined
      );
      const cleaned = autoIdResult.transcript;

      setActiveSource(source);
      setTranscript(cleaned);
      setInterimTranscript('');
      transcriptRef.current = cleaned;
      interimRef.current = '';

      setStage('extracting_notes');
      setIsRefreshingNotes(true);
      setErrorMessage(null);
      setRoutingDecision(null);
      setRoutingError(null);
      setRoutingEmailStatus('idle');

      let extracted: ExtractedNotes | null = null;
      let resolvedTitle = (presetTitle ?? sessionTitle).trim();
      const isOfflineRun =
        offlineOnlyRef.current || (typeof navigator !== 'undefined' && !navigator.onLine);

      try {
        if (isOfflineRun) {
          extracted = extractNotesLocally(cleaned, finalBookmarks);
        } else {
          const result = await extractAiNotes({
            transcript: cleaned,
            bookmarks: finalBookmarks,
            isFinal: true,
            memorySessions: memoryContextsRef.current,
            attachments: attachmentsRef.current,
          });
          extracted = {
            suggestedTitle: result.suggestedTitle,
            summary: result.summary,
            keyPoints: result.keyPoints,
            actionItems: result.actionItems,
            topics: result.topics,
          };
        }
        setNotes(extracted);
        if (!resolvedTitle) {
          resolvedTitle = extracted.suggestedTitle;
          setSessionTitle(extracted.suggestedTitle);
        } else {
          setSessionTitle(resolvedTitle);
        }
      } catch (err) {
        setStage('error');
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to generate AI notes with Gemini.'
        );
        setIsRefreshingNotes(false);
        return;
      } finally {
        setIsRefreshingNotes(false);
      }

      // One-Touch Smart Routing via Gemini Decisions API (skipped in Offline-Only mode)
      let decision: SmartRoutingDecision | null = null;
      const activeRoutingRules = routingRules.filter((r) => r.enabled);
      if (!isOfflineRun && smartRoutingEnabled && activeRoutingRules.length > 0) {
        setStage('routing');
        setRoutingEmailStatus('classifying');
        try {
          decision = await classifyRoutingDestination({
            transcript: cleaned,
            title: resolvedTitle || extracted.suggestedTitle,
            summary: extracted.summary,
            topics: extracted.topics,
            rules: activeRoutingRules,
          });
          setRoutingDecision(decision);
        } catch (err) {
          setRoutingError(
            err instanceof Error ? err.message : 'Smart routing classification failed.'
          );
          setRoutingEmailStatus('error');
        }
      }

      // If the matched routing rule pairs with a specific Gemini/Antigravity action, auto-select it
      const routedAction =
        decision?.shouldRoute && decision.actionId
          ? actions.find((a) => a.id === decision?.actionId)
          : undefined;
      if (routedAction) {
        setSelectedActionId(routedAction.id);
      }
      const targetAction = routedAction || armedAction;

      // Deterministic automatic category tagging if user did not manually pick one yet
      if (!activeCategoryIdRef.current && categoriesRef.current.length > 0) {
        const inferred = inferCategoryForSession(
          {
            title: resolvedTitle || extracted.suggestedTitle,
            transcript: cleaned,
            topics: extracted.topics,
            speakerNames: detectedParticipantsRef.current,
          },
          categoriesRef.current,
          speakerProfilesRef.current
        );
        if (inferred) {
          activeCategoryIdRef.current = inferred.categoryId;
          setActiveCategoryId(inferred.categoryId);
        }
      }

      const resolvedCatId = activeCategoryIdRef.current || '';
      const resolvedCatName =
        categoriesRef.current.find((c) => c.id === resolvedCatId)?.name || '';

      let actionOutcome: ActionExecutionResult | null = null;
      if (!targetAction) {
        setStage('completed');
      } else if (targetAction.triggerMode === 'manual_confirm' && (!smartRoutingEnabled || isOfflineRun)) {
        setStage('awaiting_confirm');
        setStudioTab('notes');
        notifyRef.current(
          'Notes ready to dispatch',
          `Review "${resolvedTitle || extracted.suggestedTitle}" and confirm sending to ${targetAction.name}.`
        );

        const now = Date.now();
        const canUseCloud = Boolean(user && !offlineOnlyRef.current);
        let initialSavedRec: RecordingSession;

        if (canUseCloud && user) {
          const savedId = await createRecordingSession(user.uid, {
            source,
            title: resolvedTitle || extracted.suggestedTitle,
            categoryId: resolvedCatId || undefined,
            categoryName: resolvedCatName || undefined,
            durationSec: finalDuration,
            transcript: cleaned,
            summary: extracted.summary,
            keyPoints: extracted.keyPoints,
            actionItems: extracted.actionItems,
            topics: extracted.topics,
            bookmarks: finalBookmarks,
            status: 'saved',
            triggeredActionId: '',
            triggeredActionName: '',
            actionOutput: '',
            actionSummaryLine: '',
          });
          setActiveSavedRecordingId(savedId);
          initialSavedRec = {
            id: savedId,
            ownerId: user.uid,
            source,
            title: resolvedTitle || extracted.suggestedTitle,
            categoryId: resolvedCatId || undefined,
            categoryName: resolvedCatName || undefined,
            durationSec: finalDuration,
            transcript: cleaned,
            summary: extracted.summary,
            keyPoints: extracted.keyPoints,
            actionItems: extracted.actionItems,
            topics: extracted.topics,
            bookmarks: finalBookmarks,
            status: 'saved',
            triggeredActionId: '',
            triggeredActionName: '',
            actionOutput: '',
            actionSummaryLine: '',
            createdAtMs: now,
            updatedAtMs: now,
          };
        } else {
          initialSavedRec = {
            id: `local_${now}`,
            ownerId: 'local',
            source,
            title: resolvedTitle || extracted.suggestedTitle,
            categoryId: resolvedCatId || undefined,
            categoryName: resolvedCatName || undefined,
            durationSec: finalDuration,
            transcript: cleaned,
            summary: extracted.summary,
            keyPoints: extracted.keyPoints,
            actionItems: extracted.actionItems,
            topics: extracted.topics,
            bookmarks: finalBookmarks,
            status: 'saved',
            triggeredActionId: '',
            triggeredActionName: '',
            actionOutput: '',
            actionSummaryLine: '',
            createdAtMs: now,
            updatedAtMs: now,
          };
          setActiveSavedRecordingId(initialSavedRec.id);
          setLocalRecordings((prev) => [initialSavedRec, ...prev]);
        }

        if (localVaultRef.current.connected && !localVaultRef.current.needsPermission) {
          void writeSessionToLocalVault(initialSavedRec).catch(() => undefined);
        }
        return;
      } else {
        actionOutcome = await dispatchToAction(targetAction, {
          source,
          transcriptText: cleaned,
          titleText: resolvedTitle || extracted.suggestedTitle,
          extracted,
          duration: finalDuration,
          marks: finalBookmarks,
          existingRecordingId: null,
        });
      }

      // Deliver or prepare smart-routed Gmail email (skipped in Offline-Only mode)
      if (!isOfflineRun && smartRoutingEnabled && decision) {
        if (!decision.shouldRoute || !decision.matchedRuleId) {
          setRoutingEmailStatus('no_match');
          return;
        }
        const destEmail = decision.destinationEmail.trim();
        const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destEmail);
        if (!emailValid) {
          setRoutingEmailStatus('needs_email');
          return;
        }

        const token = workspaceToken || getWorkspaceAccessToken();
        if (routingDeliveryMode === 'auto_send' && decision.confidence >= 0.75) {
          if (!token) {
            setRoutingEmailStatus('needs_auth');
            return;
          }
          setRoutingEmailStatus('sending');
          try {
            const emailPayload = composeRoutedEmailPayload({
              title: resolvedTitle || extracted.suggestedTitle,
              source,
              ruleName: decision.matchedRuleName,
              transcript: cleaned,
              notes: extracted,
              actionName: targetAction?.name,
              actionOutput: actionOutcome?.output,
            });
            await sendTranscriptEmail(token, {
              to: destEmail,
              subject: emailPayload.subject,
              body: emailPayload.body,
            });
            setRoutingEmailStatus('sent');
            notifyRef.current(
              `Auto-sent (${decision.matchedRuleName})`,
              `Transcript & notes emailed to ${destEmail}.`
            );
          } catch (err) {
            setRoutingError(
              err instanceof Error ? err.message : 'Unable to auto-send email via Gmail.'
            );
            setRoutingEmailStatus('ready');
          }
        } else {
          setRoutingEmailStatus(token ? 'ready' : 'needs_auth');
        }
      }
    },
    [
      actions,
      armedAction,
      dispatchToAction,
      routingDeliveryMode,
      routingRules,
      sessionTitle,
      smartRoutingEnabled,
      user,
      workspaceToken,
    ]
  );

  // 1-Tap send (or Save & Send) from the Smart Routing outcome card
  const handleSendRoutedEmail = useCallback(
    async (email: string, ruleId: string | null, saveToRule: boolean) => {
      const cleanEmail = email.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        setRoutingError('Please enter a valid email address.');
        return;
      }

      if (saveToRule && ruleId) {
        const nextRules = routingRules.map((r) =>
          r.id === ruleId ? { ...r, destinationEmail: cleanEmail } : r
        );
        setRoutingRules(nextRules);
        saveRoutingRules(nextRules);
        scheduleCloudRoutingSync(nextRules, true);
      }

      let token = workspaceToken || getWorkspaceAccessToken();
      if (!token) {
        token = await handleSignIn();
      }
      if (!token) {
        setRoutingEmailStatus('needs_auth');
        return;
      }

      const matchedRule = ruleId ? routingRules.find((r) => r.id === ruleId) : null;
      const ruleName = matchedRule?.name || routingDecision?.matchedRuleName || 'Smart Route';

      setRoutingError(null);
      setRoutingEmailStatus('sending');
      try {
        const emailPayload = composeRoutedEmailPayload({
          title: sessionTitle || notes?.suggestedTitle || 'Recording Session',
          source: activeSource,
          ruleName,
          transcript: `${transcript} ${interimTranscript}`.trim(),
          notes,
          actionName: lastActionName,
          actionOutput: actionResult?.output,
        });
        await sendTranscriptEmail(token, {
          to: cleanEmail,
          subject: emailPayload.subject,
          body: emailPayload.body,
        });
        setRoutingDecision((prev) =>
          prev
            ? {
                ...prev,
                matchedRuleId: ruleId ?? prev.matchedRuleId,
                matchedRuleName: ruleName,
                destinationEmail: cleanEmail,
              }
            : null
        );
        setRoutingEmailStatus('sent');
        notifyRef.current(`Sent (${ruleName})`, `Transcript & notes emailed to ${cleanEmail}.`);
      } catch (err) {
        setRoutingError(err instanceof Error ? err.message : 'Unable to send email via Gmail.');
        setRoutingEmailStatus('ready');
      }
    },
    [
      actionResult?.output,
      activeSource,
      handleSignIn,
      interimTranscript,
      lastActionName,
      notes,
      routingDecision?.matchedRuleName,
      routingRules,
      scheduleCloudRoutingSync,
      sessionTitle,
      transcript,
      workspaceToken,
    ]
  );

  // Start Live Recording Session using selected Microphone (or OS defaults for Zoom auto-record)
  const startRecording = useCallback(
    async (options?: {
      useSystemDefaults?: boolean;
      forceSystemAudio?: boolean;
      presetTitle?: string;
      triggeredByZoom?: boolean;
    }) => {
      if (isRecordingRef.current) return;
      stopAudioMicTest();

      const useSystemDefaults = Boolean(options?.useSystemDefaults);
      const wantSystemAudio = Boolean(options?.forceSystemAudio || captureSystemAudio);
      const isOfflineCapture = offlineOnlyRef.current;

      setErrorMessage(null);
      setActionResult(null);
      setLiveAgentSteps([]);
      setLiveStreamedOutput('');
      setNotes(null);
      setActiveSource('google_recorder');
      setSessionTitle(options?.presetTitle || '');
      setTranscript('');
      setInterimTranscript('');
      setBookmarks([]);
      setWaveformLevels([]);
      waveformTotalSamplesRef.current = 0;
      setWaveformTotalSamples(0);
      setWaveformMarkers([]);
      setDurationSec(0);
      setActiveSavedRecordingId(null);
      if (recordedAudioUrl) {
        URL.revokeObjectURL(recordedAudioUrl);
        setRecordedAudioUrl(null);
      }

      transcriptRef.current = '';
      interimRef.current = '';
      bookmarksRef.current = [];
      durationRef.current = 0;
      lastNotesLengthRef.current = 0;
      recordedChunksRef.current = [];
      activeSpeakerRef.current = null;
      lastAttributedSpeakerRef.current = null;
      detectedParticipantsRef.current = [];
      autoStartedByZoomRef.current = Boolean(options?.triggeredByZoom);
      setActiveSpeaker(null);
      setDetectedParticipants([]);
      setDetectedMeetingApp('none');
      setWatchingSourceName(null);
      setScreenVisionHint(null);
      setScreenVisionActive(false);

      try {
        setSystemAudioHint(null);
        setSystemAudioActive(false);

        const audioConstraints: MediaStreamConstraints['audio'] =
          useSystemDefaults || !selectedAudioMicId
            ? true
            : { deviceId: { exact: selectedAudioMicId } };
        const micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
        streamRef.current = micStream;

        // Refresh labels once mic permission is granted
        void refreshAudioDevices(false);

        const isElectronDesktop = desktopVisionRef.current.isElectron;
        const wantVision = !isOfflineCapture && screenSpeakerIdEnabledRef.current;

        // Unified desktop/tab capture: single picker in browsers for both System Audio & Speaker Vision
        let sysStream: MediaStream | null = null;
        if (isElectronDesktop) {
          if (wantSystemAudio && navigator.mediaDevices?.getDisplayMedia) {
            try {
              const displayStream = await navigator.mediaDevices.getDisplayMedia({
                audio: true,
                video: true,
              });
              displayStream.getVideoTracks().forEach((vt) => vt.stop());
              if (displayStream.getAudioTracks().length > 0) {
                sysStream = displayStream;
                displayStreamRef.current = displayStream;
                setSystemAudioActive(true);
              } else {
                displayStream.getTracks().forEach((t) => t.stop());
                setSystemAudioHint('No system audio track — mic only.');
              }
            } catch {
              setSystemAudioHint('System audio cancelled — mic only.');
            }
          }
          if (wantVision) {
            setScreenVisionActive(true);
          }
        } else if ((wantSystemAudio || wantVision) && navigator.mediaDevices?.getDisplayMedia) {
          try {
            const displayStream = await navigator.mediaDevices.getDisplayMedia({
              audio: wantSystemAudio,
              video: wantVision
                ? { frameRate: { ideal: 2, max: 5 }, width: { ideal: 1280 } }
                : true,
            });

            if (wantSystemAudio) {
              if (displayStream.getAudioTracks().length > 0) {
                sysStream = displayStream;
                displayStreamRef.current = displayStream;
                setSystemAudioActive(true);
              } else {
                setSystemAudioHint('No system audio shared — mic only.');
              }
            }

            if (wantVision) {
              const videoTrack = displayStream.getVideoTracks()[0];
              if (videoTrack) {
                visionStreamRef.current = displayStream;
                const videoEl = document.createElement('video');
                videoEl.muted = true;
                videoEl.playsInline = true;
                videoEl.srcObject = displayStream;
                visionVideoRef.current = videoEl;
                await videoEl.play().catch(() => undefined);

                const cleanLabel = videoTrack.label?.trim() || 'Screen';
                setWatchingSourceName(cleanLabel);
                setScreenVisionActive(true);
                videoTrack.onended = () => {
                  setScreenVisionActive(false);
                  setWatchingSourceName(null);
                };
              } else {
                setScreenVisionHint('No screen video shared — Speaker ID paused.');
              }
            } else {
              displayStream.getVideoTracks().forEach((vt) => vt.stop());
              if (!sysStream) {
                displayStream.getTracks().forEach((t) => t.stop());
              }
            }
          } catch {
            if (wantSystemAudio) {
              setSystemAudioHint('Screen picker cancelled — mic only.');
            }
            if (wantVision) {
              setScreenVisionHint('Screen picker cancelled — Speaker ID off.');
            }
          }
        }

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const audioCtx = new AudioCtx();
        audioCtxRef.current = audioCtx;

        const micSource = audioCtx.createMediaStreamSource(micStream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyserRef.current = analyser;

        const mixGain = audioCtx.createGain();
        mixGain.gain.value = 1;
        micSource.connect(mixGain);

        let recordingStream: MediaStream = micStream;
        if (sysStream) {
          const sysSource = audioCtx.createMediaStreamSource(sysStream);
          sysSource.connect(mixGain);
          const mixDest = audioCtx.createMediaStreamDestination();
          mixGain.connect(mixDest);
          recordingStream = mixDest.stream;
        }

        mixGain.connect(analyser);

        if (typeof MediaRecorder !== 'undefined') {
          const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/webm')
              ? 'audio/webm'
              : '';
          const recorder = preferredMime
            ? new MediaRecorder(recordingStream, { mimeType: preferredMime })
            : new MediaRecorder(recordingStream);
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              recordedChunksRef.current.push(ev.data);
            }
          };
          recorder.start(500);
          mediaRecorderRef.current = recorder;
        }

        const startLocalSpeechRecognition = () => {
          type BrowserSpeechRecognitionCtor = new () => {
            continuous: boolean;
            interimResults: boolean;
            lang: string;
            onresult: ((ev: {
              resultIndex: number;
              results: ArrayLike<{
                isFinal: boolean;
                0: { transcript: string };
              }>;
            }) => void) | null;
            onend: (() => void) | null;
            onerror: (() => void) | null;
            start: () => void;
            stop: () => void;
          };
          const w = window as unknown as {
            SpeechRecognition?: BrowserSpeechRecognitionCtor;
            webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
          };
          const SpeechRecCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
          if (!SpeechRecCtor) return;
          try {
            const rec = new SpeechRecCtor();
            rec.continuous = true;
            rec.interimResults = true;
            rec.lang = navigator.language || 'en-US';
            rec.onresult = (event) => {
              if (!isRecordingRef.current || isPausedRef.current) return;
              let interimText = '';
              for (let i = event.resultIndex; i < event.results.length; i++) {
                const res = event.results[i];
                const piece = res[0]?.transcript || '';
                if (res.isFinal) {
                  appendTranscriptChunk(piece);
                } else {
                  interimText += piece;
                }
              }
              interimRef.current = interimText;
              setInterimTranscript(interimText);
            };
            rec.onend = () => {
              if (isRecordingRef.current && !isPausedRef.current && speechRecognitionRef.current === rec) {
                try {
                  rec.start();
                } catch {
                  // Ignore restart race
                }
              }
            };
            rec.onerror = () => {
              // Keep local MediaRecorder running even if browser speech recognition pauses
            };
            speechRecognitionRef.current = rec;
            rec.start();
          } catch {
            // Browser speech recognition unavailable — audio recording still works offline
          }
        };

        if (isOfflineCapture) {
          startLocalSpeechRecognition();
        } else {
          const openLiveTranscribeSocket = () => {
            const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const ws = new WebSocket(`${wsProtocol}//${window.location.host}/ws/transcribe`);
            wsRef.current = ws;

            ws.onmessage = (event) => {
              try {
                const msg = JSON.parse(event.data as string) as {
                  transcript?: string;
                  interimTranscript?: string;
                  error?: string;
                };
                if (msg.error) setErrorMessage(msg.error);
                if (typeof msg.interimTranscript === 'string') {
                  interimRef.current = msg.interimTranscript;
                  setInterimTranscript(msg.interimTranscript);
                }
                if (typeof msg.transcript === 'string' && msg.transcript.trim()) {
                  appendTranscriptChunk(msg.transcript);
                }
              } catch {
                // Ignore malformed frame
              }
            };
          };

          openLiveTranscribeSocket();

          const processor = audioCtx.createScriptProcessor(4096, 1, 1);
          mixGain.connect(processor);
          processor.connect(audioCtx.destination);
          processorRef.current = processor;

          processor.onaudioprocess = (event) => {
            if (!isRecordingRef.current || isPausedRef.current) return;
            const socket = wsRef.current;
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            const channel = event.inputBuffer.getChannelData(0);
            const downsampled = downsampleFloat32(channel, audioCtx.sampleRate, 16000);
            const base64 = float32ToBase64Pcm16(downsampled);
            socket.send(JSON.stringify({ audio: base64 }));
          };
        }

        isRecordingRef.current = true;
        isPausedRef.current = false;
        setStage('recording');
        setStudioTab('notes');

        // Live Screen & Zoom Speaker Vision polling loop (cloud mode only)
        if (!isOfflineCapture && wantVision && (isElectronDesktop || visionVideoRef.current)) {
          const pollSpeakerFrame = async () => {
            if (
              !isRecordingRef.current ||
              isPausedRef.current ||
              !screenSpeakerIdEnabledRef.current ||
              visionInFlightRef.current
            ) {
              return;
            }

            visionInFlightRef.current = true;
            try {
              let imageBase64 = '';
              let mimeType = 'image/jpeg';

              if (desktopVisionRef.current.isElectron) {
                const frame = await desktopVisionRef.current.captureWindowFrame(
                  selectedCaptureSourceIdRef.current
                );
                if (frame?.imageBase64) {
                  imageBase64 = frame.imageBase64;
                  mimeType = frame.mimeType || 'image/jpeg';
                  if (frame.sourceName) {
                    setWatchingSourceName(frame.sourceName);
                  }
                }
              } else if (
                visionVideoRef.current &&
                visionVideoRef.current.readyState >= 2 &&
                visionVideoRef.current.videoWidth > 0 &&
                visionVideoRef.current.videoHeight > 0
              ) {
                const vid = visionVideoRef.current;
                const maxW = 1024;
                const scale = Math.min(1, maxW / vid.videoWidth);
                const w = Math.max(1, Math.round(vid.videoWidth * scale));
                const h = Math.max(1, Math.round(vid.videoHeight * scale));
                if (!visionCanvasRef.current) {
                  visionCanvasRef.current = document.createElement('canvas');
                }
                const canvas = visionCanvasRef.current;
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                if (ctx) {
                  ctx.drawImage(vid, 0, 0, w, h);
                  const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
                  imageBase64 = dataUrl.split(',')[1] || '';
                }
              }

              if (!imageBase64) return;

              const result = await detectSpeakerFromScreen({
                imageBase64,
                mimeType,
                knownParticipants: detectedParticipantsRef.current,
              });

              if (!isRecordingRef.current) return;

              setDetectedMeetingApp(result.meetingApp);

              if (result.visibleParticipants.length > 0) {
                const existingMap = new Map<string, string>();
                for (const name of detectedParticipantsRef.current) {
                  existingMap.set(name.toLowerCase(), name);
                }
                for (const name of result.visibleParticipants) {
                  const clean = resolveDeterministicSpeakerName(
                    name,
                    speakerProfilesRef.current,
                    activeCategoryIdRef.current || undefined
                  );
                  if (clean && !existingMap.has(clean.toLowerCase())) {
                    existingMap.set(clean.toLowerCase(), clean);
                  }
                }
                const merged = Array.from(existingMap.values()).slice(0, 16);
                detectedParticipantsRef.current = merged;
                setDetectedParticipants(merged);
              }

              if (result.activeSpeaker && result.confidence >= 0.35) {
                const speakerLabel = resolveDeterministicSpeakerName(
                  result.activeSpeaker,
                  speakerProfilesRef.current,
                  activeCategoryIdRef.current || undefined
                );
                if (speakerLabel) {
                  activeSpeakerRef.current = speakerLabel;
                  setActiveSpeaker(speakerLabel);
                  if (
                    !detectedParticipantsRef.current.some(
                      (p) => p.toLowerCase() === speakerLabel.toLowerCase()
                    )
                  ) {
                    const next = [speakerLabel, ...detectedParticipantsRef.current].slice(0, 16);
                    detectedParticipantsRef.current = next;
                    setDetectedParticipants(next);
                  }
                }
              }
            } catch {
              // Silently ignore transient vision errors so recording never interrupts
            } finally {
              visionInFlightRef.current = false;
            }
          };

          visionInitTimerRef.current = window.setTimeout(() => {
            void pollSpeakerFrame();
          }, 900);
          visionIntervalRef.current = window.setInterval(() => {
            void pollSpeakerFrame();
          }, 2800);
        }

        timerIntervalRef.current = window.setInterval(() => {
          if (!isPausedRef.current && isRecordingRef.current) {
            durationRef.current += 0.1;
            setDurationSec(durationRef.current);
          }
        }, 100);

        const timeData = new Uint8Array(analyser.fftSize);
        let lastPush = 0;
        const sampleLoop = (ts: number) => {
          if (!isRecordingRef.current) return;
          if (!isPausedRef.current && analyserRef.current && ts - lastPush >= 60) {
            lastPush = ts;
            analyserRef.current.getByteTimeDomainData(timeData);
            let sumSq = 0;
            for (let i = 0; i < timeData.length; i++) {
              const normalized = (timeData[i] - 128) / 128;
              sumSq += normalized * normalized;
            }
            const rms = Math.sqrt(sumSq / timeData.length);
            const scaled = Math.min(1, rms * 4.2);
            waveformTotalSamplesRef.current += 1;
            setWaveformTotalSamples(waveformTotalSamplesRef.current);
            setWaveformLevels((prev) => [...prev.slice(-119), scaled]);
          }
          waveformRafRef.current = requestAnimationFrame(sampleLoop);
        };
        waveformRafRef.current = requestAnimationFrame(sampleLoop);

        liveNotesIntervalRef.current = window.setInterval(() => {
          if (!isRecordingRef.current || isPausedRef.current) return;
          const currentText = `${transcriptRef.current} ${interimRef.current}`.trim();
          if (currentText.length >= 60 && currentText.length - lastNotesLengthRef.current >= 45) {
            lastNotesLengthRef.current = currentText.length;
            if (offlineOnlyRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
              const localLive = extractNotesLocally(currentText, bookmarksRef.current);
              setNotes(localLive);
              setSessionTitle((prev) => prev || localLive.suggestedTitle);
              return;
            }
            setIsRefreshingNotes(true);
            void extractAiNotes({
              transcript: currentText,
              bookmarks: bookmarksRef.current,
              isFinal: false,
            })
              .then((res) => {
                setNotes({
                  suggestedTitle: res.suggestedTitle,
                  summary: res.summary,
                  keyPoints: res.keyPoints,
                  actionItems: res.actionItems,
                  topics: res.topics,
                });
                setSessionTitle((prev) => prev || res.suggestedTitle);
              })
              .catch(() => undefined)
              .finally(() => setIsRefreshingNotes(false));
          }
        }, 14000);
      } catch (err) {
        teardownCaptureResources();
        setStage('error');
        setErrorMessage(
          err instanceof Error
            ? `Microphone error: ${err.message}. Check your microphone selection in Audio Devices.`
            : 'Unable to access selected microphone.'
        );
      }
    },
    [
      appendTranscriptChunk,
      captureSystemAudio,
      recordedAudioUrl,
      refreshAudioDevices,
      selectedAudioMicId,
      stopAudioMicTest,
      teardownCaptureResources,
    ]
  );

  const handlePauseToggle = useCallback(() => {
    if (!isRecordingRef.current) return;
    const nextPaused = !isPausedRef.current;
    isPausedRef.current = nextPaused;

    if (nextPaused) {
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.stop();
        } catch {
          // Ignore
        }
      }
      // Flush any in-flight utterance cleanly when pausing
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ endOfStream: true }));
        } catch {
          // Ignore socket send error
        }
      }
      if (interimRef.current.trim()) {
        appendTranscriptChunk(interimRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.pause();
      }
    } else {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'paused') {
        mediaRecorderRef.current.resume();
      }
      if (offlineOnlyRef.current) {
        if (speechRecognitionRef.current) {
          try {
            speechRecognitionRef.current.start();
          } catch {
            // Ignore restart error
          }
        }
      } else if (
        !wsRef.current ||
        wsRef.current.readyState === WebSocket.CLOSED ||
        wsRef.current.readyState === WebSocket.CLOSING
      ) {
        // Reopen live transcription stream if it closed during a long pause
        const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${wsProtocol}//${window.location.host}/ws/transcribe`);
        wsRef.current = ws;
        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data as string) as {
              transcript?: string;
              interimTranscript?: string;
              error?: string;
            };
            if (msg.error) setErrorMessage(msg.error);
            if (typeof msg.interimTranscript === 'string') {
              interimRef.current = msg.interimTranscript;
              setInterimTranscript(msg.interimTranscript);
            }
            if (typeof msg.transcript === 'string' && msg.transcript.trim()) {
              appendTranscriptChunk(msg.transcript);
            }
          } catch {
            // Ignore malformed frame
          }
        };
      }
    }

    setStage(nextPaused ? 'paused' : 'recording');
  }, [appendTranscriptChunk]);

  const handleDiscardRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore stop error
      }
      mediaRecorderRef.current = null;
    }
    recordedChunksRef.current = [];
    teardownCaptureResources();
    transcriptRef.current = '';
    interimRef.current = '';
    bookmarksRef.current = [];
    durationRef.current = 0;
    activeSpeakerRef.current = null;
    lastAttributedSpeakerRef.current = null;
    detectedParticipantsRef.current = [];
    setTranscript('');
    setInterimTranscript('');
    setBookmarks([]);
    setWaveformLevels([]);
    waveformTotalSamplesRef.current = 0;
    setWaveformTotalSamples(0);
    setWaveformMarkers([]);
    setDurationSec(0);
    setNotes(null);
    setSessionTitle('');
    setActiveSpeaker(null);
    setDetectedParticipants([]);
    setDetectedMeetingApp('none');
    setScreenVisionHint(null);
    setErrorMessage(null);
    setStage('idle');
  }, [teardownCaptureResources]);

  const stopRecording = useCallback(async () => {
    if (!isRecordingRef.current) return;

    const finalDuration = durationRef.current;
    const finalBookmarks = [...bookmarksRef.current];

    // Signal end of stream briefly so live transcription flushes final words
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ endOfStream: true }));
      } catch {
        // Ignore
      }
      await new Promise((r) => setTimeout(r, 220));
    }

    let audioBlob: Blob | null = null;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      const mr = mediaRecorderRef.current;
      audioBlob = await new Promise<Blob | null>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          const type = mr.mimeType || 'audio/webm';
          resolve(
            recordedChunksRef.current.length > 0
              ? new Blob(recordedChunksRef.current, { type })
              : null
          );
        };
        const safetyTimer = window.setTimeout(finish, 1200);
        mr.onstop = () => {
          window.clearTimeout(safetyTimer);
          finish();
        };
        try {
          if (mr.state === 'paused') {
            mr.resume();
          }
          mr.stop();
        } catch {
          window.clearTimeout(safetyTimer);
          finish();
        }
      });
      mediaRecorderRef.current = null;
    }

    if (audioBlob) {
      setRecordedAudioUrl(URL.createObjectURL(audioBlob));
    }

    if (interimRef.current.trim()) {
      appendTranscriptChunk(interimRef.current);
    }

    teardownCaptureResources();
    setStage('transcribing');

    let combinedTranscript = transcriptRef.current.trim();
    const isOfflineStop =
      offlineOnlyRef.current || (typeof navigator !== 'undefined' && !navigator.onLine);

    if (isOfflineStop) {
      if (!combinedTranscript && audioBlob && audioBlob.size > 0) {
        combinedTranscript = `[Recorded offline audio — ${formatShortDuration(finalDuration)}]`;
      }
    } else if (
      (!combinedTranscript || combinedTranscript.length < 15) &&
      audioBlob &&
      audioBlob.size > 500
    ) {
      try {
        const base64 = await blobToBase64(audioBlob);
        const res = await transcribeAudioBlob(base64, audioBlob.type || 'audio/webm');
        if (res.transcript.trim()) {
          combinedTranscript = res.transcript.trim();
        }
      } catch (err) {
        setStage('error');
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to transcribe recorded audio with Gemini.'
        );
        return;
      }
    }

    await finalizeTranscriptPipeline(combinedTranscript, finalDuration, finalBookmarks, 'google_recorder');
  }, [appendTranscriptChunk, finalizeTranscriptPipeline, teardownCaptureResources]);

  const handleAddBookmark = useCallback(() => {
    if (!isRecordingRef.current) return;
    const stamp = formatShortDuration(durationRef.current);
    const snippet = `${transcriptRef.current} ${interimRef.current}`
      .trim()
      .split(/\s+/)
      .slice(-7)
      .join(' ');
    const entry = snippet ? `${stamp} · "${snippet}..."` : `${stamp} · Marked moment`;
    bookmarksRef.current = [...bookmarksRef.current.slice(-19), entry];
    setBookmarks(bookmarksRef.current);
    const marker: WaveformMarker = {
      id: `wm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sampleIndex: Math.max(0, waveformTotalSamplesRef.current - 1),
      timeLabel: stamp,
    };
    setWaveformMarkers((prev) => [...prev.slice(-19), marker]);
  }, []);

  const handleUploadAudio = useCallback(
    async (file: File) => {
      if (offlineOnlyRef.current) {
        setStage('error');
        setErrorMessage(
          'Offline-Only mode does not upload audio files to the cloud. Paste a transcript or record live locally.'
        );
        return;
      }
      setErrorMessage(null);
      setActionResult(null);
      setLiveAgentSteps([]);
      setLiveStreamedOutput('');
      setNotes(null);
      setActiveSource('google_recorder');
      const baseTitle = file.name.replace(/\.[^/.]+$/, '');
      setSessionTitle(baseTitle);
      setTranscript('');
      setInterimTranscript('');
      setBookmarks([]);
      setActiveSavedRecordingId(null);
      setRecordedAudioUrl(URL.createObjectURL(file));
      setStage('transcribing');
      setStudioTab('transcript');

      try {
        const base64 = await blobToBase64(file);
        const res = await transcribeAudioBlob(base64, file.type || 'audio/mpeg');
        await finalizeTranscriptPipeline(res.transcript, 0, [], 'google_recorder', baseTitle);
      } catch (err) {
        setStage('error');
        setErrorMessage(err instanceof Error ? err.message : 'Audio transcription failed.');
      }
    },
    [finalizeTranscriptPipeline]
  );

  const handleSubmitPastedTranscript = useCallback(
    async (text: string) => {
      setErrorMessage(null);
      setActionResult(null);
      setLiveAgentSteps([]);
      setLiveStreamedOutput('');
      setNotes(null);
      setSessionTitle('');
      setBookmarks([]);
      setActiveSavedRecordingId(null);
      setDurationSec(0);
      await finalizeTranscriptPipeline(text, 0, [], 'google_recorder');
    },
    [finalizeTranscriptPipeline]
  );

  const handleConfirmDispatch = useCallback(async () => {
    if (!armedAction) return;
    await dispatchToAction(armedAction, {
      source: activeSource,
      transcriptText: transcript,
      titleText: sessionTitle || notes?.suggestedTitle || 'Untitled Recording',
      extracted: notes,
      duration: durationSec,
      marks: bookmarks,
      existingRecordingId: activeSavedRecordingId,
    });
  }, [
    activeSavedRecordingId,
    activeSource,
    armedAction,
    bookmarks,
    dispatchToAction,
    durationSec,
    notes,
    sessionTitle,
    transcript,
  ]);

  const handleRefreshNotes = useCallback(async () => {
    const text = `${transcript} ${interimTranscript}`.trim();
    if (!text) return;
    setIsRefreshingNotes(true);
    setErrorMessage(null);
    try {
      if (offlineOnlyRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        const localNotes = extractNotesLocally(text, bookmarks);
        setNotes(localNotes);
        if (!sessionTitle) setSessionTitle(localNotes.suggestedTitle);
        return;
      }
      const res = await extractAiNotes({
        transcript: text,
        bookmarks,
        isFinal: true,
        memorySessions: memoryContextsRef.current,
        attachments: attachmentsRef.current,
      });
      setNotes({
        suggestedTitle: res.suggestedTitle,
        summary: res.summary,
        keyPoints: res.keyPoints,
        actionItems: res.actionItems,
        topics: res.topics,
      });
      if (!sessionTitle) setSessionTitle(res.suggestedTitle);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to refresh AI notes.');
    } finally {
      setIsRefreshingNotes(false);
    }
  }, [bookmarks, interimTranscript, sessionTitle, transcript]);

  const handleRunSpecificAction = useCallback(
    async (action: TriggeredAction) => {
      const text = `${transcript} ${interimTranscript}`.trim();
      if (!text) return;
      await dispatchToAction(action, {
        source: activeSource,
        transcriptText: text,
        titleText: sessionTitle || notes?.suggestedTitle || 'Untitled Recording',
        extracted: notes,
        duration: durationSec,
        marks: bookmarks,
        existingRecordingId: activeSavedRecordingId,
      });
    },
    [
      activeSavedRecordingId,
      activeSource,
      bookmarks,
      dispatchToAction,
      durationSec,
      interimTranscript,
      notes,
      sessionTitle,
      transcript,
    ]
  );

  // Google Meet Sync & Import
  const handleSyncMeetTranscripts = useCallback(async (): Promise<MeetTranscriptItem[]> => {
    let token = workspaceToken || getWorkspaceAccessToken();
    if (!token) {
      token = await handleSignIn();
    }
    if (!token) {
      throw new Error('Sign in with Google to access your Google Meet transcripts and notes.');
    }
    const resp = await listGoogleMeetTranscripts(token);
    return resp.items;
  }, [handleSignIn, workspaceToken]);

  const handleImportMeetTranscript = useCallback(
    async (item: MeetTranscriptItem) => {
      const token = workspaceToken || getWorkspaceAccessToken();
      if (!token) {
        throw new Error('Google Workspace authorization required to import Meet transcripts.');
      }
      const imported = await importGoogleMeetTranscript(token, item);

      // Extract AI notes and store in unified library + open in Studio
      setActiveView('widget');
      setActionResult(null);
      setLiveAgentSteps([]);
      setLiveStreamedOutput('');
      setRecordedAudioUrl(null);
      setDurationSec(0);
      setBookmarks([]);
      setActiveSavedRecordingId(null);

      await finalizeTranscriptPipeline(
        imported.transcript,
        0,
        [],
        'google_meet',
        imported.title
      );
    },
    [finalizeTranscriptPipeline, workspaceToken]
  );

  // Google Drive (Exported Google Recorder Docs, Text & Audio) Sync & Import
  const handleListDriveRecorderFiles = useCallback(
    async (options?: {
      q?: string;
      filter?: 'all' | 'docs' | 'audio';
      folderId?: string;
    }): Promise<DriveRecorderItem[]> => {
      if (offlineOnlyRef.current) {
        throw new Error('Switch to Cloud + Local mode to browse Google Drive files.');
      }
      let token = workspaceToken || getWorkspaceAccessToken();
      if (!token) {
        token = await handleSignIn();
      }
      if (!token) {
        throw new Error('Sign in with Google to browse your Google Drive transcripts and audio.');
      }
      const resp = await listDriveRecorderFiles(token, options);
      return resp.items;
    },
    [handleSignIn, workspaceToken]
  );

  const handleImportDriveRecorderFile = useCallback(
    async (item: DriveRecorderItem) => {
      const token = workspaceToken || getWorkspaceAccessToken();
      if (!token) {
        throw new Error('Connect Google Drive to import this transcript.');
      }
      const imported = await importDriveRecorderFile(token, item);

      setActiveView('widget');
      setActionResult(null);
      setLiveAgentSteps([]);
      setLiveStreamedOutput('');
      setRecordedAudioUrl(null);
      setDurationSec(0);
      setBookmarks([]);
      setActiveSavedRecordingId(null);

      await finalizeTranscriptPipeline(
        imported.transcript,
        0,
        [],
        'google_recorder',
        imported.title
      );
    },
    [finalizeTranscriptPipeline, workspaceToken]
  );

  // Open any saved session (Recorder or Google Meet) inside Live Studio
  const handleOpenInStudio = useCallback((rec: RecordingSession) => {
    setActiveSource(rec.source);
    setSessionTitle(rec.title);
    setTranscript(rec.transcript);
    transcriptRef.current = rec.transcript;
    setInterimTranscript('');
    interimRef.current = '';
    setActiveCategoryId(rec.categoryId || '');
    activeCategoryIdRef.current = rec.categoryId || '';
    setDurationSec(rec.durationSec);
    setBookmarks(rec.bookmarks);
    setNotes({
      suggestedTitle: rec.title,
      summary: rec.summary,
      keyPoints: rec.keyPoints,
      actionItems: rec.actionItems,
      topics: rec.topics,
    });
    setActiveSavedRecordingId(rec.id);
    setLastActionName(rec.triggeredActionName);
    setActionResult(
      rec.actionOutput
        ? {
            output: rec.actionOutput,
            summaryLine: rec.actionSummaryLine,
            model: 'gemini-4-hydrogen',
            engine: 'gemini',
            executedAt: new Date(rec.updatedAtMs).toISOString(),
          }
        : null
    );
    setLiveAgentSteps([]);
    setLiveStreamedOutput('');
    setStage('completed');
    setStudioTab('notes');
    setActiveView('widget');
  }, []);

  // Send Email Confirmed via Gmail API
  const handleSendEmailConfirmed = useCallback(
    async (payload: {
      to: string;
      subject: string;
      body: string;
      rememberRecipient: boolean;
    }) => {
      const token = workspaceToken || getWorkspaceAccessToken();
      if (!token) {
        throw new Error('Please connect your Google account to send email via Gmail.');
      }
      await sendTranscriptEmail(token, {
        to: payload.to,
        subject: payload.subject,
        body: payload.body,
      });
      if (payload.rememberRecipient) {
        setDefaultRecipientEmail(payload.to);
        try {
          localStorage.setItem('recorder_flow_recipient_email', payload.to);
        } catch {
          // Ignore storage error
        }
        if (user) {
          void saveDefaultRecipientEmail(user.uid, payload.to).catch(() => undefined);
        }
      }
    },
    [user, workspaceToken]
  );

  // Electron Desktop Bridge (global shortcuts, floating window, native notifications, Zoom auto-record)
  const handleDesktopToggleRecording = useCallback(() => {
    if (isRecordingRef.current) {
      void stopRecording();
    } else {
      setActiveView('widget');
      void startRecording();
    }
  }, [startRecording, stopRecording]);

  const handleZoomCallStarted = useCallback(
    (meetingTitle: string) => {
      if (isRecordingRef.current) return;
      void startRecording({
        useSystemDefaults: true,
        forceSystemAudio: true,
        presetTitle: meetingTitle || 'Zoom Meeting',
        triggeredByZoom: true,
      });
    },
    [startRecording]
  );

  const handleZoomCallEnded = useCallback(() => {
    if (!isRecordingRef.current || !autoStartedByZoomRef.current) return;
    void stopRecording();
  }, [stopRecording]);

  const desktopBridge = useDesktopBridge({
    onToggleRecording: handleDesktopToggleRecording,
    onAddBookmark: handleAddBookmark,
    onZoomCallStarted: handleZoomCallStarted,
    onZoomCallEnded: handleZoomCallEnded,
  });

  const startRecordingRef = useRef(startRecording);
  const stopRecordingRef = useRef(stopRecording);
  useEffect(() => {
    startRecordingRef.current = startRecording;
    stopRecordingRef.current = stopRecording;
  }, [startRecording, stopRecording]);

  const {
    isElectron: desktopIsElectron,
    platform: desktopPlatform,
    zoomCallActive: desktopZoomCallActive,
    calendarFetchIcsUrl: desktopCalendarFetchIcsUrl,
    calendarPickIcsFile: desktopCalendarPickIcsFile,
    calendarReadIcsFile: desktopCalendarReadIcsFile,
    calendarClearIcsFile: desktopCalendarClearIcsFile,
    calendarReadWindowsOutlook: desktopCalendarReadWindowsOutlook,
  } = desktopBridge;

  // Zero-OAuth Enterprise Calendar Cue (Windows Outlook / Free-Busy ICS URL / Local .ics File)
  const [calendarSettings, setCalendarSettings] = useState<CalendarCueSettings>(() =>
    loadCalendarCueSettings()
  );
  const calendarSettingsRef = useRef<CalendarCueSettings>(calendarSettings);
  useEffect(() => {
    calendarSettingsRef.current = calendarSettings;
  }, [calendarSettings]);

  const [calendarEvents, setCalendarEvents] = useState<CalendarEventItem[]>(() =>
    loadCachedCalendarEvents()
  );
  const [calendarSyncing, setCalendarSyncing] = useState(false);
  const [calendarStatus, setCalendarStatus] = useState<string | null>(null);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [dismissedCalendarCueId, setDismissedCalendarCueId] = useState<string | null>(null);
  const [calendarEvaluation, setCalendarEvaluation] = useState<CalendarCueEvaluation>(() =>
    evaluateCalendarCue(loadCachedCalendarEvents(), Date.now(), loadCalendarCueSettings().leadMinutes)
  );

  const handleUpdateCalendarSettings = useCallback((partial: Partial<CalendarCueSettings>) => {
    setCalendarSettings((prev) => {
      const next = { ...prev, ...partial };
      calendarSettingsRef.current = next;
      saveCalendarCueSettings(next);
      return next;
    });
    setCalendarError(null);
  }, []);

  const handleSyncCalendarNow = useCallback(
    async (override?: Partial<CalendarCueSettings>) => {
      const cfg: CalendarCueSettings = { ...calendarSettingsRef.current, ...override };
      setCalendarSyncing(true);
      setCalendarError(null);
      try {
        if (cfg.sourceType === 'ics_url') {
          const url = cfg.icsUrl.trim();
          if (!url) {
            setCalendarStatus('Paste a Free/Busy ICS URL to sync.');
            return;
          }
          if (offlineOnlyRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
            setCalendarStatus('Offline Only active — using cached Busy blocks.');
            return;
          }
          const fetched = desktopIsElectron
            ? await desktopCalendarFetchIcsUrl(url)
            : await fetchCalendarIcsViaProxy(url);
          if (!fetched?.icsText) {
            throw new Error('Could not read calendar feed.');
          }
          const parsed = parseIcsCalendar(fetched.icsText, 'ics_url');
          setCalendarEvents(parsed);
          saveCachedCalendarEvents(parsed);
          setCalendarStatus(
            parsed.length > 0
              ? `Synced ${parsed.length} upcoming timed block${parsed.length === 1 ? '' : 's'} from ICS feed.`
              : 'Synced ICS feed — no timed Busy blocks in the next 36 hours.'
          );
        } else if (cfg.sourceType === 'ics_file') {
          let icsText = '';
          let fileName = cfg.icsFileName;
          if (desktopIsElectron) {
            const diskFile = await desktopCalendarReadIcsFile();
            if (diskFile?.icsText) {
              icsText = diskFile.icsText;
              fileName = diskFile.name;
            }
          } else {
            icsText = loadLocalIcsContent();
          }
          if (!icsText) {
            setCalendarStatus('Choose a local .ics file to load Busy blocks.');
            return;
          }
          const parsed = parseIcsCalendar(icsText, 'ics_file');
          setCalendarEvents(parsed);
          saveCachedCalendarEvents(parsed);
          setCalendarStatus(
            parsed.length > 0
              ? `Loaded ${parsed.length} upcoming timed block${parsed.length === 1 ? '' : 's'} from ${fileName || 'local .ics'}.`
              : `Loaded ${fileName || 'local .ics'} — no timed Busy blocks in the next 36 hours.`
          );
        } else if (cfg.sourceType === 'windows_outlook') {
          const res = await desktopCalendarReadWindowsOutlook();
          if (!res.available) {
            setCalendarError(res.reason || 'Windows Outlook Classic was not detected.');
            return;
          }
          const mapped: CalendarEventItem[] = res.events.map((ev) => ({
            id: ev.id,
            title: ev.title || 'Busy',
            isGenericBusy: isGenericBusyTitle(ev.title || 'Busy'),
            startMs: ev.startMs,
            endMs: ev.endMs,
            busyStatus: ev.busyStatus || 'busy',
            source: 'windows_outlook',
          }));
          setCalendarEvents(mapped);
          saveCachedCalendarEvents(mapped);
          setCalendarStatus(
            mapped.length > 0
              ? `Synced ${mapped.length} timed block${mapped.length === 1 ? '' : 's'} from local Windows Outlook.`
              : 'Connected to local Windows Outlook — no timed Busy blocks in the next 24 hours.'
          );
        }
      } catch (err) {
        setCalendarError(err instanceof Error ? err.message : 'Unable to sync calendar source.');
      } finally {
        setCalendarSyncing(false);
      }
    },
    [
      desktopCalendarFetchIcsUrl,
      desktopCalendarReadIcsFile,
      desktopCalendarReadWindowsOutlook,
      desktopIsElectron,
    ]
  );

  const handlePickCalendarIcsFile = useCallback(
    async (browserFile?: File) => {
      setCalendarSyncing(true);
      setCalendarError(null);
      try {
        let icsText = '';
        let fileName = '';
        if (desktopIsElectron) {
          const picked = await desktopCalendarPickIcsFile();
          if (!picked) return;
          icsText = picked.icsText;
          fileName = picked.name;
        } else if (browserFile) {
          if (browserFile.size > 5 * 1024 * 1024) {
            throw new Error('Calendar .ics file must be under 5 MB.');
          }
          icsText = await browserFile.text();
          if (!icsText.includes('BEGIN:VCALENDAR')) {
            throw new Error('Selected file is not a valid iCalendar (.ics) file.');
          }
          fileName = browserFile.name;
          saveLocalIcsContent(icsText);
        } else {
          return;
        }
        const parsed = parseIcsCalendar(icsText, 'ics_file');
        setCalendarEvents(parsed);
        saveCachedCalendarEvents(parsed);
        handleUpdateCalendarSettings({
          enabled: true,
          sourceType: 'ics_file',
          icsFileName: fileName,
        });
        setCalendarStatus(
          parsed.length > 0
            ? `Loaded ${parsed.length} upcoming timed block${parsed.length === 1 ? '' : 's'} from ${fileName}.`
            : `Loaded ${fileName} — no timed Busy blocks in the next 36 hours.`
        );
      } catch (err) {
        setCalendarError(err instanceof Error ? err.message : 'Unable to load .ics file.');
      } finally {
        setCalendarSyncing(false);
      }
    },
    [desktopCalendarPickIcsFile, desktopIsElectron, handleUpdateCalendarSettings]
  );

  const handleClearCalendarSource = useCallback(async () => {
    const src = calendarSettingsRef.current.sourceType;
    if (src === 'ics_file') {
      if (desktopIsElectron) {
        await desktopCalendarClearIcsFile();
      }
      saveLocalIcsContent('');
      handleUpdateCalendarSettings({ icsFileName: '' });
    } else if (src === 'ics_url') {
      handleUpdateCalendarSettings({ icsUrl: '' });
    }
    setCalendarEvents([]);
    saveCachedCalendarEvents([]);
    setCalendarStatus(null);
    setCalendarError(null);
  }, [desktopCalendarClearIcsFile, desktopIsElectron, handleUpdateCalendarSettings]);

  const syncCalendarNowRef = useRef(handleSyncCalendarNow);
  useEffect(() => {
    syncCalendarNowRef.current = handleSyncCalendarNow;
  }, [handleSyncCalendarNow]);

  // Periodic background calendar sync (every 10 min when enabled)
  useEffect(() => {
    if (!calendarSettings.enabled) return;
    const hasConfiguredSource =
      (calendarSettings.sourceType === 'ics_url' && Boolean(calendarSettings.icsUrl.trim())) ||
      (calendarSettings.sourceType === 'ics_file' && Boolean(calendarSettings.icsFileName)) ||
      (calendarSettings.sourceType === 'windows_outlook' &&
        desktopIsElectron &&
        desktopPlatform === 'win32');
    if (!hasConfiguredSource) return;

    void syncCalendarNowRef.current();
    const syncTimer = window.setInterval(() => {
      void syncCalendarNowRef.current();
    }, 10 * 60 * 1000);
    return () => window.clearInterval(syncTimer);
  }, [
    calendarSettings.enabled,
    calendarSettings.icsFileName,
    calendarSettings.icsUrl,
    calendarSettings.sourceType,
    desktopIsElectron,
    desktopPlatform,
  ]);

  // Evaluate active/upcoming calendar Busy blocks every 15 seconds & fire cue/auto-record/auto-stop
  useEffect(() => {
    const evaluateNow = () => {
      const evalResult = evaluateCalendarCue(
        calendarEvents,
        Date.now(),
        calendarSettings.leadMinutes
      );
      setCalendarEvaluation((prev) => {
        if (
          prev.activeEvent?.id === evalResult.activeEvent?.id &&
          prev.upcomingEvent?.id === evalResult.upcomingEvent?.id &&
          prev.minutesUntilNext === evalResult.minutesUntilNext
        ) {
          return prev;
        }
        return evalResult;
      });

      if (!calendarSettings.enabled) return;

      const active = evalResult.activeEvent;

      // Auto-stop when a calendar-auto-started Busy block finishes
      if (
        calendarSettings.autoStopOnBlockEnd &&
        isRecordingRef.current &&
        autoStartedByCalendarEventIdRef.current &&
        (!active || active.id !== autoStartedByCalendarEventIdRef.current)
      ) {
        autoStartedByCalendarEventIdRef.current = null;
        notifyRef.current('Busy block ended', 'Stopping recording and saving your transcript.');
        void stopRecordingRef.current();
        return;
      }

      if (!active) return;

      const alreadyNotified = notifiedCalendarEventIdsRef.current.has(active.id);
      const displayLabel = formatCalendarDisplayLabel(active);
      const timeRange = formatTimeRange(active.startMs, active.endMs);

      if (calendarSettings.cueMode === 'auto_all_busy') {
        if (!alreadyNotified) {
          notifiedCalendarEventIdsRef.current.add(active.id);
          setDismissedCalendarCueId(null);
          if (!isRecordingRef.current) {
            autoStartedByCalendarEventIdRef.current = active.id;
            notifyRef.current(
              `${displayLabel} started`,
              'Auto-recording with system default mic and speakers.'
            );
            void startRecordingRef.current({
              useSystemDefaults: true,
              forceSystemAudio: true,
              presetTitle: active.isGenericBusy ? '' : active.title,
              triggeredByZoom: false,
            });
          }
        }
      } else if (calendarSettings.cueMode === 'auto_with_call') {
        if (desktopZoomCallActive && !isRecordingRef.current) {
          notifiedCalendarEventIdsRef.current.add(active.id);
          autoStartedByCalendarEventIdRef.current = active.id;
          notifyRef.current(
            `${displayLabel} + Zoom call active`,
            'Auto-recording started using system default mic and speakers.'
          );
          void startRecordingRef.current({
            useSystemDefaults: true,
            forceSystemAudio: true,
            presetTitle: active.isGenericBusy ? '' : active.title,
            triggeredByZoom: true,
          });
        } else if (!alreadyNotified) {
          notifiedCalendarEventIdsRef.current.add(active.id);
          setDismissedCalendarCueId(null);
          if (!isRecordingRef.current) {
            notifyRef.current(
              `Calendar cue: ${displayLabel}`,
              `${timeRange} — ready to record or will auto-start if Zoom opens.`
            );
          }
        }
      } else if (!alreadyNotified) {
        notifiedCalendarEventIdsRef.current.add(active.id);
        setDismissedCalendarCueId(null);
        if (!isRecordingRef.current) {
          notifyRef.current(`Calendar cue: ${displayLabel}`, `${timeRange} — click to start recording.`);
        }
      }
    };

    evaluateNow();
    const tick = window.setInterval(evaluateNow, 15_000);
    return () => window.clearInterval(tick);
  }, [
    calendarEvents,
    calendarSettings.autoStopOnBlockEnd,
    calendarSettings.cueMode,
    calendarSettings.enabled,
    calendarSettings.leadMinutes,
    desktopZoomCallActive,
  ]);

  // Clear calendar auto-start ref if user manually stops or discards recording
  useEffect(() => {
    if (stage === 'idle' || stage === 'completed' || stage === 'error') {
      autoStartedByCalendarEventIdRef.current = null;
    }
  }, [stage]);

  useEffect(() => {
    notifyRef.current = desktopBridge.sendDesktopNotification;
  }, [desktopBridge.sendDesktopNotification]);

  useEffect(() => {
    desktopVisionRef.current = {
      isElectron: desktopBridge.isElectron,
      captureWindowFrame: desktopBridge.captureWindowFrame,
      listCaptureSources: desktopBridge.listCaptureSources,
      setPreferredCaptureSource: desktopBridge.setPreferredCaptureSource,
    };
    if (desktopBridge.isElectron) {
      void desktopBridge.listCaptureSources().then(setCaptureSources);
    }
  }, [
    desktopBridge.captureWindowFrame,
    desktopBridge.isElectron,
    desktopBridge.listCaptureSources,
    desktopBridge.setPreferredCaptureSource,
  ]);

  // Desktop keyboard shortcuts (in-window)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key === 'r') {
        e.preventDefault();
        handleDesktopToggleRecording();
      } else if (key === 'p' && isRecordingRef.current) {
        e.preventDefault();
        handlePauseToggle();
      } else if (key === 'b' && isRecordingRef.current) {
        e.preventDefault();
        handleAddBookmark();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleAddBookmark, handleDesktopToggleRecording, handlePauseToggle]);

  // Actions CRUD
  const handleSaveAction = async (
    editingId: string | null,
    payload: {
      name: string;
      description: string;
      engine: ActionEngine;
      geminiPrompt: string;
      triggerMode: TriggerMode;
      outputFormat: ActionOutputFormat;
      webhookUrl: string;
      isDefault: boolean;
    }
  ) => {
    if (useCloud && user) {
      if (editingId) {
        await updateTriggeredAction(editingId, payload);
        if (payload.isDefault) {
          await setDefaultTriggeredAction(user.uid, editingId, firestoreActions);
        }
      } else {
        const newId = await createTriggeredAction(user.uid, payload);
        setSelectedActionId(newId);
        if (payload.isDefault) {
          await setDefaultTriggeredAction(user.uid, newId, [
            ...firestoreActions,
            {
              id: newId,
              ownerId: user.uid,
              ...payload,
              runCount: 0,
              createdAtMs: Date.now(),
              updatedAtMs: Date.now(),
            },
          ]);
        }
      }
    } else {
      const now = Date.now();
      if (editingId) {
        setLocalActions((prev) =>
          prev.map((a) =>
            a.id === editingId
              ? { ...a, ...payload, updatedAtMs: now }
              : payload.isDefault
                ? { ...a, isDefault: false }
                : a
          )
        );
      } else {
        const newAct: TriggeredAction = {
          id: `local_act_${now}`,
          ownerId: 'local',
          ...payload,
          runCount: 0,
          createdAtMs: now,
          updatedAtMs: now,
        };
        setLocalActions((prev) => [
          newAct,
          ...prev.map((a) => (payload.isDefault ? { ...a, isDefault: false } : a)),
        ]);
        setSelectedActionId(newAct.id);
      }
    }
  };

  const handleSetDefaultAction = async (id: string) => {
    setSelectedActionId(id);
    if (useCloud && user) {
      const target = actions.find((a) => a.id === id);
      if (target?.isStarter) {
        const createdId = await createTriggeredAction(user.uid, {
          name: target.name,
          description: target.description,
          engine: target.engine,
          geminiPrompt: target.geminiPrompt,
          triggerMode: target.triggerMode,
          outputFormat: target.outputFormat,
          webhookUrl: target.webhookUrl,
          isDefault: true,
        });
        setSelectedActionId(createdId);
      } else {
        await setDefaultTriggeredAction(user.uid, id, firestoreActions);
      }
    } else {
      setLocalActions((prev) => prev.map((a) => ({ ...a, isDefault: a.id === id })));
    }
  };

  const handleDeleteAction = async (id: string) => {
    if (useCloud && user) {
      await deleteTriggeredAction(id);
    } else {
      setLocalActions((prev) => prev.filter((a) => a.id !== id));
    }
  };

  // History re-run (supports both Gemini, Antigravity, and Offline local mode)
  const handleRerunSavedRecording = async (
    recording: RecordingSession,
    action: TriggeredAction
  ) => {
    const isOfflineRun =
      offlineOnlyRef.current || (typeof navigator !== 'undefined' && !navigator.onLine);
    const res = isOfflineRun
      ? runActionLocally({
          action,
          title: recording.title,
          transcript: recording.transcript,
          notes: {
            suggestedTitle: recording.title,
            summary: recording.summary,
            keyPoints: recording.keyPoints,
            actionItems: recording.actionItems,
            topics: recording.topics,
          },
          bookmarks: recording.bookmarks,
        })
      : action.engine === 'antigravity'
        ? await runAntigravityActionStream(
            {
              transcript: recording.transcript,
              title: recording.title,
              summary: recording.summary,
              keyPoints: recording.keyPoints,
              actionItems: recording.actionItems,
              action: {
                name: action.name,
                geminiPrompt: action.geminiPrompt,
                outputFormat: action.outputFormat,
                webhookUrl: action.webhookUrl,
              },
            },
            {}
          )
        : await runTriggeredActionApi({
            transcript: recording.transcript,
            title: recording.title,
            summary: recording.summary,
            keyPoints: recording.keyPoints,
            actionItems: recording.actionItems,
            action: {
              name: action.name,
              geminiPrompt: action.geminiPrompt,
              outputFormat: action.outputFormat,
              webhookUrl: action.webhookUrl,
            },
          });

    const updatedRec: RecordingSession = {
      ...recording,
      status: 'action_dispatched',
      triggeredActionId: action.id,
      triggeredActionName: action.name,
      actionOutput: res.output,
      actionSummaryLine: res.summaryLine,
      updatedAtMs: Date.now(),
    };

    const isFirestoreDoc = useCloud && firestoreRecordings.some((r) => r.id === recording.id);
    if (isFirestoreDoc && user) {
      await updateRecordingActionDispatch(recording.id, {
        triggeredActionId: action.id,
        triggeredActionName: action.name,
        actionOutput: res.output,
        actionSummaryLine: res.summaryLine,
      });
      if (!action.isStarter) {
        await incrementActionRunCount(action.id, action.runCount);
      }
    } else {
      setLocalRecordings((prev) =>
        prev.map((r) => (r.id === recording.id ? updatedRec : r))
      );
      setLocalVaultRecordings((prev) =>
        prev.map((r) => (r.id === recording.id ? updatedRec : r))
      );
      setDriveAutoLoadedRecordings((prev) =>
        prev.map((r) => (r.id === recording.id ? updatedRec : r))
      );
    }

    if (localVaultRef.current.connected && !localVaultRef.current.needsPermission) {
      void writeSessionToLocalVault(updatedRec).catch(() => undefined);
    }
  };

  const handleArchiveRecording = async (id: string) => {
    if (useCloud && firestoreRecordings.some((r) => r.id === id)) {
      await archiveRecordingSession(id);
    } else {
      setLocalRecordings((prev) =>
        prev.map((r) => (r.id === id ? { ...r, status: 'archived' } : r))
      );
      setLocalVaultRecordings((prev) =>
        prev.map((r) => (r.id === id ? { ...r, status: 'archived' } : r))
      );
      setDriveAutoLoadedRecordings((prev) =>
        prev.map((r) => (r.id === id ? { ...r, status: 'archived' } : r))
      );
    }
  };

  const resetStudioSession = useCallback(() => {
    transcriptRef.current = '';
    interimRef.current = '';
    bookmarksRef.current = [];
    durationRef.current = 0;
    waveformTotalSamplesRef.current = 0;
    setSessionTitle('');
    setTranscript('');
    setInterimTranscript('');
    setNotes(null);
    setBookmarks([]);
    setWaveformLevels([]);
    setWaveformTotalSamples(0);
    setWaveformMarkers([]);
    setDurationSec(0);
    setActionResult(null);
    setLiveAgentSteps([]);
    setLiveStreamedOutput('');
    setLastActionName('');
    setActiveSavedRecordingId(null);
    setRoutingDecision(null);
    setRoutingEmailStatus('idle');
    setRoutingError(null);
    setErrorMessage(null);
    setStage('idle');
    if (recordedAudioUrl) {
      URL.revokeObjectURL(recordedAudioUrl);
      setRecordedAudioUrl(null);
    }
  }, [recordedAudioUrl]);

  const prunePinnedMemoryIds = useCallback(
    (removedIds: Set<string>) => {
      setPinnedMemoryIds((prev) => {
        const next = prev.filter((pid) => !removedIds.has(pid));
        if (next.length !== prev.length && useCloud && user) {
          void savePinnedMemoryIds(user.uid, next).catch(() => undefined);
        }
        return next;
      });
    },
    [useCloud, user]
  );

  const handleDeleteRecording = async (id: string) => {
    if (useCloud && firestoreRecordings.some((r) => r.id === id)) {
      await deleteRecordingSession(id);
    }
    setLocalRecordings((prev) => prev.filter((r) => r.id !== id));
    setLocalVaultRecordings((prev) => prev.filter((r) => r.id !== id));
    setDriveAutoLoadedRecordings((prev) => prev.filter((r) => r.id !== id));
    addDismissedAutoLoadIds([id]);
    if (localVaultRef.current.connected && !localVaultRef.current.needsPermission) {
      void deleteSessionFromLocalVault(id).catch(() => undefined);
    }
    prunePinnedMemoryIds(new Set([id]));
    if (activeSavedRecordingId === id) {
      resetStudioSession();
    }
  };

  const handleDeleteMultipleRecordings = async (ids: string[]) => {
    const idSet = new Set(ids);
    if (idSet.size === 0) return;
    if (useCloud) {
      const cloudIds = ids.filter((id) => firestoreRecordings.some((r) => r.id === id));
      if (cloudIds.length > 0) {
        await deleteRecordingSessionsBatch(cloudIds);
      }
    }
    setLocalRecordings((prev) => prev.filter((r) => !idSet.has(r.id)));
    setLocalVaultRecordings((prev) => prev.filter((r) => !idSet.has(r.id)));
    setDriveAutoLoadedRecordings((prev) => prev.filter((r) => !idSet.has(r.id)));
    addDismissedAutoLoadIds(ids);
    if (localVaultRef.current.connected && !localVaultRef.current.needsPermission) {
      for (const id of ids) {
        void deleteSessionFromLocalVault(id).catch(() => undefined);
      }
    }
    prunePinnedMemoryIds(idSet);
    if (activeSavedRecordingId && idSet.has(activeSavedRecordingId)) {
      resetStudioSession();
    }
  };

  const handleClearRecordingTranscript = async (id?: string | null) => {
    if (id) {
      const targetRec = recordings.find((r) => r.id === id);
      if (useCloud && firestoreRecordings.some((r) => r.id === id)) {
        await clearRecordingTranscript(id);
      }
      const now = Date.now();
      setLocalRecordings((prev) =>
        prev.map((r) => (r.id === id ? { ...r, transcript: '', updatedAtMs: now } : r))
      );
      setLocalVaultRecordings((prev) =>
        prev.map((r) => (r.id === id ? { ...r, transcript: '', updatedAtMs: now } : r))
      );
      setDriveAutoLoadedRecordings((prev) =>
        prev.map((r) => (r.id === id ? { ...r, transcript: '', updatedAtMs: now } : r))
      );
      if (targetRec && localVaultRef.current.connected && !localVaultRef.current.needsPermission) {
        void writeSessionToLocalVault({ ...targetRec, transcript: '', updatedAtMs: now }).catch(
          () => undefined
        );
      }
      if (activeSavedRecordingId === id) {
        transcriptRef.current = '';
        interimRef.current = '';
        setTranscript('');
        setInterimTranscript('');
      }
    } else {
      transcriptRef.current = '';
      interimRef.current = '';
      setTranscript('');
      setInterimTranscript('');
    }
  };

  const handleDeleteOrClearActiveStudio = async () => {
    if (activeSavedRecordingId) {
      await handleDeleteRecording(activeSavedRecordingId);
    } else {
      resetStudioSession();
    }
  };

  // ============================================================================
  // LIVE SPEAKER IDENTIFICATION, CATEGORIES, & DETERMINISTIC SPEAKER PROFILES
  // ============================================================================

  const persistRecordingTranscriptEdit = useCallback(
    async (recordingId: string, nextTranscript: string) => {
      const now = Date.now();
      if (useCloud && firestoreRecordings.some((r) => r.id === recordingId)) {
        await updateRecordingTranscript(recordingId, nextTranscript).catch((err) => {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to save speaker edit.');
        });
      }
      setLocalRecordings((prev) =>
        prev.map((r) =>
          r.id === recordingId ? { ...r, transcript: nextTranscript, updatedAtMs: now } : r
        )
      );
      setLocalVaultRecordings((prev) =>
        prev.map((r) =>
          r.id === recordingId ? { ...r, transcript: nextTranscript, updatedAtMs: now } : r
        )
      );
      setDriveAutoLoadedRecordings((prev) =>
        prev.map((r) =>
          r.id === recordingId ? { ...r, transcript: nextTranscript, updatedAtMs: now } : r
        )
      );
      const targetRec = recordings.find((r) => r.id === recordingId);
      if (targetRec && localVaultRef.current.connected && !localVaultRef.current.needsPermission) {
        void writeSessionToLocalVault({
          ...targetRec,
          transcript: nextTranscript,
          updatedAtMs: now,
        }).catch(() => undefined);
      }
    },
    [firestoreRecordings, recordings, useCloud]
  );

  const handleRenameSpeakerInActiveStudio = useCallback(
    (oldName: string, newName: string) => {
      const cleanNew = sanitizeSpeakerName(newName);
      if (!cleanNew) return;
      const nextTranscript = renameSpeakerInTranscript(transcriptRef.current, oldName, cleanNew);
      transcriptRef.current = nextTranscript;
      setTranscript(nextTranscript);

      if (activeSpeakerRef.current?.toLowerCase() === oldName.trim().toLowerCase()) {
        activeSpeakerRef.current = cleanNew;
        setActiveSpeaker(cleanNew);
      }
      if (lastAttributedSpeakerRef.current?.toLowerCase() === oldName.trim().toLowerCase()) {
        lastAttributedSpeakerRef.current = cleanNew;
      }

      const replaceInList = (list: string[]) => {
        const mapped = list.map((item) =>
          item.toLowerCase() === oldName.trim().toLowerCase() ? cleanNew : item
        );
        const seen = new Set<string>();
        return mapped.filter((item) => {
          const k = item.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      };

      detectedParticipantsRef.current = replaceInList(detectedParticipantsRef.current);
      setDetectedParticipants(detectedParticipantsRef.current);
      setManualSpeakers((prev) => replaceInList(prev));

      if (activeSavedRecordingId) {
        void persistRecordingTranscriptEdit(activeSavedRecordingId, nextTranscript);
      }
    },
    [activeSavedRecordingId, persistRecordingTranscriptEdit]
  );

  const handleChangeBlockSpeakerInActiveStudio = useCallback(
    (blockIndex: number, nextSpeaker: string | null) => {
      const nextTranscript = setBlockSpeakerInTranscript(
        transcriptRef.current,
        blockIndex,
        nextSpeaker
      );
      transcriptRef.current = nextTranscript;
      setTranscript(nextTranscript);
      if (activeSavedRecordingId) {
        void persistRecordingTranscriptEdit(activeSavedRecordingId, nextTranscript);
      }
    },
    [activeSavedRecordingId, persistRecordingTranscriptEdit]
  );

  const handleLabelUnlabeledInActiveStudio = useCallback(
    (speakerName: string) => {
      const nextTranscript = labelUnlabeledBlocks(transcriptRef.current, speakerName);
      transcriptRef.current = nextTranscript;
      setTranscript(nextTranscript);
      if (activeSavedRecordingId) {
        void persistRecordingTranscriptEdit(activeSavedRecordingId, nextTranscript);
      }
    },
    [activeSavedRecordingId, persistRecordingTranscriptEdit]
  );

  const handleRenameSpeakerInRecording = useCallback(
    (recordingId: string, oldName: string, newName: string) => {
      if (recordingId === activeSavedRecordingId) {
        handleRenameSpeakerInActiveStudio(oldName, newName);
        return;
      }
      const target = recordings.find((r) => r.id === recordingId);
      if (!target) return;
      const nextTranscript = renameSpeakerInTranscript(target.transcript, oldName, newName);
      if (nextTranscript === target.transcript) return;
      void persistRecordingTranscriptEdit(recordingId, nextTranscript);
    },
    [
      activeSavedRecordingId,
      handleRenameSpeakerInActiveStudio,
      persistRecordingTranscriptEdit,
      recordings,
    ]
  );

  const handleChangeBlockSpeakerInRecording = useCallback(
    (recordingId: string, blockIndex: number, nextSpeaker: string | null) => {
      if (recordingId === activeSavedRecordingId) {
        handleChangeBlockSpeakerInActiveStudio(blockIndex, nextSpeaker);
        return;
      }
      const target = recordings.find((r) => r.id === recordingId);
      if (!target) return;
      const nextTranscript = setBlockSpeakerInTranscript(target.transcript, blockIndex, nextSpeaker);
      if (nextTranscript === target.transcript) return;
      void persistRecordingTranscriptEdit(recordingId, nextTranscript);
    },
    [
      activeSavedRecordingId,
      handleChangeBlockSpeakerInActiveStudio,
      persistRecordingTranscriptEdit,
      recordings,
    ]
  );

  const handleCreateCategory = useCallback(
    async (input: {
      name: string;
      description: string;
      regularAttendees: string[];
    }): Promise<string | null> => {
      const cleanName = input.name.trim().slice(0, 80);
      if (!cleanName) return null;
      const now = Date.now();
      if (useCloud && user) {
        try {
          const newId = await createMeetingCategory(user.uid, {
            name: cleanName,
            description: input.description.trim(),
            regularAttendees: input.regularAttendees,
          });
          return newId;
        } catch (err) {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to create category.');
          return null;
        }
      }
      const id = `cat_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const nextCat: MeetingCategory = {
        id,
        ownerId: 'local',
        name: cleanName,
        description: input.description.trim().slice(0, 300),
        regularAttendees: input.regularAttendees,
        createdAtMs: now,
        updatedAtMs: now,
      };
      setLocalCategories((prev) => [...prev, nextCat]);
      return id;
    },
    [useCloud, user]
  );

  const handleUpdateCategory = useCallback(
    async (
      id: string,
      input: { name: string; description: string; regularAttendees: string[] }
    ) => {
      const cleanName = input.name.trim().slice(0, 80) || 'Category';
      const now = Date.now();
      let resolvedId = id;

      if (useCloud && user) {
        const existsInCloud = firestoreCategories.some((c) => c.id === id);
        if (existsInCloud) {
          await updateMeetingCategory(id, {
            name: cleanName,
            description: input.description.trim(),
            regularAttendees: input.regularAttendees,
          });
        } else {
          // Promote starter/local category into Firestore
          resolvedId = await createMeetingCategory(user.uid, {
            name: cleanName,
            description: input.description.trim(),
            regularAttendees: input.regularAttendees,
          });
        }
      } else {
        setLocalCategories((prev) =>
          prev.map((cat) =>
            cat.id === id
              ? {
                  ...cat,
                  name: cleanName,
                  description: input.description.trim().slice(0, 300),
                  regularAttendees: input.regularAttendees,
                  updatedAtMs: now,
                }
              : cat
          )
        );
      }

      // Bidirectional sync: keep SpeakerProfile.categoryIds aligned with regularAttendees
      const attendeeLowerSet = new Set(input.regularAttendees.map((a) => a.trim().toLowerCase()));
      for (const sp of speakerProfilesRef.current) {
        const shouldLink = attendeeLowerSet.has(sp.name.trim().toLowerCase());
        const isLinked = sp.categoryIds.includes(resolvedId);
        if (shouldLink !== isLinked) {
          const nextCatIds = shouldLink
            ? Array.from(new Set([...sp.categoryIds, resolvedId]))
            : sp.categoryIds.filter((cid) => cid !== resolvedId);
          if (useCloud && user && firestoreSpeakers.some((fs) => fs.id === sp.id)) {
            void updateSpeakerProfile(sp.id, { ...sp, categoryIds: nextCatIds }).catch(
              () => undefined
            );
          } else {
            setLocalSpeakers((prev) =>
              prev.map((item) =>
                item.id === sp.id ? { ...item, categoryIds: nextCatIds, updatedAtMs: now } : item
              )
            );
          }
        }
      }

      // Keep local recording categoryName snapshots synced
      setLocalRecordings((prev) =>
        prev.map((r) => (r.categoryId === id ? { ...r, categoryId: resolvedId, categoryName: cleanName } : r))
      );
    },
    [firestoreCategories, firestoreSpeakers, useCloud, user]
  );

  const handleDeleteCategory = useCallback(
    async (id: string) => {
      if (useCloud && firestoreCategories.some((c) => c.id === id)) {
        await deleteMeetingCategory(id);
      }
      setLocalCategories((prev) => prev.filter((c) => c.id !== id));
      if (activeCategoryIdRef.current === id) {
        activeCategoryIdRef.current = '';
        setActiveCategoryId('');
      }
      setLocalRecordings((prev) =>
        prev.map((r) =>
          r.categoryId === id ? { ...r, categoryId: undefined, categoryName: undefined } : r
        )
      );
    },
    [firestoreCategories, useCloud]
  );

  const handleTagRecordingCategory = useCallback(
    async (recordingId: string, categoryId: string) => {
      const cat = categoriesRef.current.find((c) => c.id === categoryId) || null;
      const resolvedCatId = cat ? cat.id : '';
      const resolvedCatName = cat ? cat.name : '';
      const now = Date.now();

      if (recordingId === activeSavedRecordingId) {
        activeCategoryIdRef.current = resolvedCatId;
        setActiveCategoryId(resolvedCatId);
      }

      if (useCloud && firestoreRecordings.some((r) => r.id === recordingId)) {
        await updateRecordingCategory(recordingId, resolvedCatId, resolvedCatName).catch((err) => {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to update category.');
        });
      }

      const applyTag = (list: RecordingSession[]) =>
        list.map((r) =>
          r.id === recordingId
            ? {
                ...r,
                categoryId: resolvedCatId || undefined,
                categoryName: resolvedCatName || undefined,
                updatedAtMs: now,
              }
            : r
        );

      setLocalRecordings(applyTag);
      setLocalVaultRecordings(applyTag);
      setDriveAutoLoadedRecordings(applyTag);

      const targetRec = recordings.find((r) => r.id === recordingId);
      if (targetRec && localVaultRef.current.connected && !localVaultRef.current.needsPermission) {
        void writeSessionToLocalVault({
          ...targetRec,
          categoryId: resolvedCatId || undefined,
          categoryName: resolvedCatName || undefined,
          updatedAtMs: now,
        }).catch(() => undefined);
      }
    },
    [activeSavedRecordingId, firestoreRecordings, recordings, useCloud]
  );

  const handleSelectStudioCategory = useCallback(
    (categoryId: string) => {
      activeCategoryIdRef.current = categoryId;
      setActiveCategoryId(categoryId);
      if (activeSavedRecordingId) {
        void handleTagRecordingCategory(activeSavedRecordingId, categoryId);
      }
    },
    [activeSavedRecordingId, handleTagRecordingCategory]
  );

  const handleGenerateCategoryBriefing = useCallback(
    async (category: MeetingCategory) => {
      const catSessions = recordings
        .filter((r) => r.categoryId === category.id)
        .sort((a, b) => b.createdAtMs - a.createdAtMs);

      setLoadingBriefingCategoryId(category.id);
      setBriefingError(null);
      try {
        const isOffline =
          offlineOnlyRef.current || (typeof navigator !== 'undefined' && !navigator.onLine);
        if (isOffline || catSessions.length === 0) {
          const localBrief = buildLocalCategoryBriefing(category, catSessions);
          setCategoryBriefings((prev) => ({ ...prev, [category.id]: localBrief }));
          return;
        }
        const briefing = await generateCategoryBriefingApi({
          categoryId: category.id,
          categoryName: category.name,
          description: category.description,
          regularAttendees: category.regularAttendees,
          sessions: catSessions.slice(0, 12).map((s) => ({
            id: s.id,
            title: s.title,
            createdAtMs: s.createdAtMs,
            summary: s.summary,
            keyPoints: s.keyPoints,
            actionItems: s.actionItems,
            topics: s.topics,
            transcript: s.transcript.slice(0, 4500),
          })),
        });
        setCategoryBriefings((prev) => ({ ...prev, [category.id]: briefing }));
      } catch (err) {
        setBriefingError(
          err instanceof Error ? err.message : 'Unable to generate category briefing.'
        );
      } finally {
        setLoadingBriefingCategoryId(null);
      }
    },
    [recordings]
  );

  const handleStartRecordingInCategory = useCallback(
    (categoryId: string) => {
      if (stage === 'completed' || stage === 'awaiting_confirm' || stage === 'error') {
        resetStudioSession();
      }
      activeCategoryIdRef.current = categoryId;
      setActiveCategoryId(categoryId);
      setActiveView('widget');
      setStudioTab('transcript');
    },
    [resetStudioSession, stage]
  );

  const syncSpeakerCategoriesBidirectional = useCallback(
    async (speakerName: string, linkedCategoryIds: string[]) => {
      const cleanName = sanitizeSpeakerName(speakerName);
      if (!cleanName) return;
      const now = Date.now();
      const linkedSet = new Set(linkedCategoryIds);

      for (const cat of categoriesRef.current) {
        const shouldContain = linkedSet.has(cat.id);
        const alreadyContains = cat.regularAttendees.some(
          (a) => a.toLowerCase() === cleanName.toLowerCase()
        );
        if (shouldContain === alreadyContains) continue;

        const nextAttendees = shouldContain
          ? [...cat.regularAttendees, cleanName].slice(0, 25)
          : cat.regularAttendees.filter((a) => a.toLowerCase() !== cleanName.toLowerCase());

        if (useCloud && user && firestoreCategories.some((fc) => fc.id === cat.id)) {
          void updateMeetingCategory(cat.id, {
            name: cat.name,
            description: cat.description,
            regularAttendees: nextAttendees,
          }).catch(() => undefined);
        } else {
          setLocalCategories((prev) =>
            prev.map((c) =>
              c.id === cat.id ? { ...c, regularAttendees: nextAttendees, updatedAtMs: now } : c
            )
          );
        }
      }
    },
    [firestoreCategories, useCloud, user]
  );

  const handleCreateSpeaker = useCallback(
    async (
      input: Omit<SpeakerProfile, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>
    ): Promise<string | null> => {
      const cleanName = sanitizeSpeakerName(input.name);
      if (!cleanName) return null;
      const now = Date.now();
      let createdId: string | null = null;

      if (useCloud && user) {
        try {
          createdId = await createSpeakerProfile(user.uid, { ...input, name: cleanName });
        } catch (err) {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to save speaker profile.');
          return null;
        }
      } else {
        createdId = `spk_${now}_${Math.random().toString(36).slice(2, 6)}`;
        const nextProfile: SpeakerProfile = {
          ...input,
          id: createdId,
          ownerId: 'local',
          name: cleanName,
          createdAtMs: now,
          updatedAtMs: now,
        };
        setLocalSpeakers((prev) => [...prev, nextProfile]);
      }

      await syncSpeakerCategoriesBidirectional(cleanName, input.categoryIds);
      return createdId;
    },
    [syncSpeakerCategoriesBidirectional, useCloud, user]
  );

  const handleUpdateSpeaker = useCallback(
    async (
      id: string,
      input: Omit<SpeakerProfile, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>
    ) => {
      const cleanName = sanitizeSpeakerName(input.name) || 'Speaker';
      const now = Date.now();

      if (useCloud && user && firestoreSpeakers.some((s) => s.id === id)) {
        await updateSpeakerProfile(id, { ...input, name: cleanName });
      } else {
        setLocalSpeakers((prev) =>
          prev.map((s) => (s.id === id ? { ...s, ...input, name: cleanName, updatedAtMs: now } : s))
        );
      }

      await syncSpeakerCategoriesBidirectional(cleanName, input.categoryIds);
    },
    [firestoreSpeakers, syncSpeakerCategoriesBidirectional, useCloud, user]
  );

  const handleDeleteSpeaker = useCallback(
    async (id: string) => {
      if (useCloud && firestoreSpeakers.some((s) => s.id === id)) {
        await deleteSpeakerProfile(id);
      }
      setLocalSpeakers((prev) => prev.filter((s) => s.id !== id));
    },
    [firestoreSpeakers, useCloud]
  );

  const handleAutoIdentifyAllTranscripts = useCallback(async (): Promise<{
    updatedSessions: number;
    replacements: number;
  }> => {
    let updatedSessions = 0;
    let replacements = 0;

    for (const rec of recordings) {
      if (rec.status === 'archived' || !rec.transcript) continue;
      const res = autoIdentifyTranscriptSpeakers(
        rec.transcript,
        speakerProfilesRef.current,
        rec.categoryId
      );
      if (res.replacements.length > 0 && res.transcript !== rec.transcript) {
        updatedSessions += 1;
        replacements += res.replacements.length;
        await persistRecordingTranscriptEdit(rec.id, res.transcript);
        if (rec.id === activeSavedRecordingId) {
          transcriptRef.current = res.transcript;
          setTranscript(res.transcript);
        }
      }
    }

    return { updatedSessions, replacements };
  }, [activeSavedRecordingId, persistRecordingTranscriptEdit, recordings]);

  const handleRenameSpeakerGlobally = useCallback(
    async (oldName: string, newName: string, saveAsAlias: boolean): Promise<number> => {
      const cleanNew = sanitizeSpeakerName(newName);
      if (!cleanNew) return 0;
      let updatedCount = 0;

      for (const rec of recordings) {
        if (rec.status === 'archived' || !rec.transcript) continue;
        const nextTranscript = renameSpeakerInTranscript(rec.transcript, oldName, cleanNew);
        if (nextTranscript !== rec.transcript) {
          updatedCount += 1;
          await persistRecordingTranscriptEdit(rec.id, nextTranscript);
          if (rec.id === activeSavedRecordingId) {
            transcriptRef.current = nextTranscript;
            setTranscript(nextTranscript);
          }
        }
      }

      if (saveAsAlias) {
        const cleanOld = sanitizeSpeakerName(oldName);
        if (cleanOld && cleanOld.toLowerCase() !== cleanNew.toLowerCase()) {
          const existingProfile = speakerProfilesRef.current.find(
            (p) => p.name.toLowerCase() === cleanNew.toLowerCase()
          );
          if (existingProfile) {
            const hasAlias = existingProfile.aliases.some(
              (a) => a.toLowerCase() === cleanOld.toLowerCase()
            );
            if (!hasAlias) {
              await handleUpdateSpeaker(existingProfile.id, {
                name: existingProfile.name,
                role: existingProfile.role,
                company: existingProfile.company,
                email: existingProfile.email,
                notes: existingProfile.notes,
                aliases: [...existingProfile.aliases, cleanOld].slice(0, 20),
                categoryIds: existingProfile.categoryIds,
                isSelf: existingProfile.isSelf,
              });
            }
          } else {
            await handleCreateSpeaker({
              name: cleanNew,
              role: '',
              company: '',
              email: '',
              notes: '',
              aliases: [cleanOld],
              categoryIds: [],
              isSelf: false,
            });
          }
        }
      }

      return updatedCount;
    },
    [
      activeSavedRecordingId,
      handleCreateSpeaker,
      handleUpdateSpeaker,
      persistRecordingTranscriptEdit,
      recordings,
    ]
  );

  const handleAutoTagUncategorized = useCallback(async (): Promise<number> => {
    const validIds = new Set(categoriesRef.current.map((c) => c.id));
    const uncategorized = recordings.filter(
      (r) => !r.categoryId || !validIds.has(r.categoryId)
    );
    let tagged = 0;
    for (const rec of uncategorized) {
      const inferred = inferCategoryForSession(
        {
          title: rec.title,
          transcript: rec.transcript,
          topics: rec.topics,
        },
        categoriesRef.current,
        speakerProfilesRef.current
      );
      if (inferred) {
        await handleTagRecordingCategory(rec.id, inferred.categoryId);
        tagged += 1;
      }
    }
    return tagged;
  }, [handleTagRecordingCategory, recordings]);

  return (
    <div className="min-h-screen bg-[#F0F4F9] dark:bg-[#131314] text-[#1F1F1F] dark:text-[#E3E3E3] pb-16 md:pb-8">
      {/* Strict 3-Zone Compact Google Material 3 Top App Bar */}
      <header className="sticky top-0 z-30 border-b border-[#E0E3E7] dark:border-[#282A2C] bg-white/95 dark:bg-[#1E1F20]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-8 px-4 sm:px-5 lg:px-6">
          <button
            type="button"
            onClick={() => setActiveView('widget')}
            className="font-display text-[17px] font-semibold tracking-tight text-[#1F1F1F] dark:text-[#E3E3E3] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Recorder Flow
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-1 text-xs font-medium"
          >
            {(
              [
                { id: 'widget', label: 'Record' },
                { id: 'categories', label: 'Categories' },
                { id: 'speakers', label: 'Speakers' },
                { id: 'sessions', label: 'Sessions' },
                { id: 'actions', label: 'Actions' },
                { id: 'settings', label: 'Settings' },
              ] as const
            ).map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  className={`rounded-full px-3 py-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                      : 'text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            {offlineOnly ? (
              <button
                type="button"
                onClick={() => setActiveView('settings')}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <WifiOff className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
                <span>Offline Only</span>
              </button>
            ) : user ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex items-center gap-2 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="max-w-[120px] truncate">{user.displayName || user.email}</span>
                <LogOut className="h-3.5 w-3.5 text-[#444746] dark:text-[#C4C7C5]" />
              </button>
            ) : (
              <GoogleSignInButton onClick={() => void handleSignIn()} compact />
            )}
          </div>
        </div>
      </header>

      {/* Main Content Container (Compact Density Default) */}
      <main className="mx-auto max-w-7xl px-4 py-4 sm:px-5 lg:px-6 lg:py-5">
        {activeView === 'widget' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                {calendarSettings.enabled &&
                  !calendarEvaluation.activeEvent &&
                  calendarEvaluation.upcomingEvent &&
                  calendarEvaluation.minutesUntilNext !== null &&
                  calendarEvaluation.minutesUntilNext <= 45 && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                      <Calendar className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA] shrink-0" />
                      <span className="truncate">
                        Next: {formatCalendarDisplayLabel(calendarEvaluation.upcomingEvent)} ·{' '}
                        {formatTimeRange(
                          calendarEvaluation.upcomingEvent.startMs,
                          calendarEvaluation.upcomingEvent.endMs
                        )}{' '}
                        (in {calendarEvaluation.minutesUntilNext}m)
                      </span>
                    </span>
                  )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <div
                  role="group"
                  aria-label="Widget layout density"
                  className="inline-flex items-center rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] p-0.5"
                >
                  {(
                    [
                      { id: 'compact', label: 'Compact' },
                      { id: 'expanded', label: 'Expanded' },
                    ] as const
                  ).map((sz) => (
                    <button
                      key={sz.id}
                      type="button"
                      onClick={() => handleSetWidgetSize(sz.id)}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        widgetSize === sz.id
                          ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                          : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                      }`}
                    >
                      {sz.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => handleToggleOfflineOnly(!offlineOnly)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    offlineOnly
                      ? 'border-[#0B57D0] dark:border-[#A8C7FA] bg-[#D3E3FD] dark:bg-[#004A77] text-[#041E49] dark:text-[#C2E7FF]'
                      : 'border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
                  }`}
                >
                  <WifiOff className="h-3.5 w-3.5" />
                  <span>{offlineOnly ? 'Offline Only' : 'Offline'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
                  aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {theme === 'dark' ? (
                    <Sun className="h-3.5 w-3.5 text-[#A8C7FA]" />
                  ) : (
                    <Moon className="h-3.5 w-3.5 text-[#0B57D0]" />
                  )}
                  <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
                </button>

                {!desktopBridge.isElectron && <PWAInstallButton />}
              </div>
            </div>

            {calendarSettings.enabled &&
              calendarEvaluation.activeEvent &&
              stage === 'idle' &&
              dismissedCalendarCueId !== calendarEvaluation.activeEvent.id && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-[#0B57D0]/30 dark:border-[#A8C7FA]/30 bg-[#D3E3FD]/40 dark:bg-[#004A77]/30 px-4 py-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Calendar className="h-4 w-4 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                    <p className="text-xs text-[#1F1F1F] dark:text-[#E3E3E3] truncate tabular-nums">
                      <span className="font-semibold">
                        {formatCalendarDisplayLabel(calendarEvaluation.activeEvent)}
                      </span>{' '}
                      <span className="text-[#444746] dark:text-[#C4C7C5]">
                        ·{' '}
                        {formatTimeRange(
                          calendarEvaluation.activeEvent.startMs,
                          calendarEvaluation.activeEvent.endMs
                        )}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const ev = calendarEvaluation.activeEvent;
                        if (!ev) return;
                        autoStartedByCalendarEventIdRef.current = ev.id;
                        void startRecording({
                          useSystemDefaults: true,
                          forceSystemAudio: true,
                          presetTitle: ev.isGenericBusy ? '' : ev.title,
                          triggeredByZoom: false,
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer whitespace-nowrap"
                    >
                      <Mic className="h-3.5 w-3.5" />
                      <span>Start Recording</span>
                    </button>
                    <button
                      type="button"
                      aria-label="Dismiss calendar cue"
                      onClick={() => setDismissedCalendarCueId(calendarEvaluation.activeEvent?.id || null)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[#444746] dark:text-[#C4C7C5] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
              <div className="lg:col-span-5">
                <RecorderWidget
                  widgetSize={widgetSize}
                  stage={stage}
                  durationSec={durationSec}
                  waveformLevels={waveformLevels}
                  waveformTotalSamples={waveformTotalSamples}
                  waveformMarkers={waveformMarkers}
                  liveTranscriptPreview={transcript}
                  interimTranscript={interimTranscript}
                  bookmarks={bookmarks}
                  actions={actions}
                  selectedActionId={armedAction?.id || ''}
                  onSelectAction={(id) => setSelectedActionId(id)}
                  onStartRecording={() => void startRecording()}
                  onPauseToggle={handlePauseToggle}
                  onStopRecording={() => void stopRecording()}
                  onDiscardRecording={handleDiscardRecording}
                  onAddBookmark={handleAddBookmark}
                  onUploadAudio={(file) => void handleUploadAudio(file)}
                  onSubmitPastedTranscript={(text) => void handleSubmitPastedTranscript(text)}
                  onConfirmDispatch={() => void handleConfirmDispatch()}
                  errorMessage={errorMessage}
                  liveNotesCount={
                    (notes?.keyPoints.length ?? 0) + (notes?.actionItems.length ?? 0)
                  }
                  recordedAudioUrl={recordedAudioUrl}
                  microphones={audioDevices.microphones}
                  speakers={audioDevices.speakers}
                  selectedMicId={audioDevices.selectedMicId}
                  selectedSpeakerId={audioDevices.selectedSpeakerId}
                  onSelectMic={audioDevices.setSelectedMicId}
                  onSelectSpeaker={audioDevices.setSelectedSpeakerId}
                  supportsSpeakerRouting={audioDevices.supportsSpeakerRouting}
                  isTestingMic={audioDevices.isTestingMic}
                  micTestLevel={audioDevices.micTestLevel}
                  isTestingSpeaker={audioDevices.isTestingSpeaker}
                  deviceError={audioDevices.deviceError}
                  onRefreshDevices={() => void audioDevices.refreshDevices(true)}
                  onToggleMicTest={() => void audioDevices.toggleMicTest()}
                  onTestSpeaker={() => void audioDevices.testSpeaker()}
                  onRoutePlaybackAudio={(el) => void audioDevices.routeAudioElementToSpeaker(el)}
                  captureSystemAudio={captureSystemAudio}
                  onToggleCaptureSystemAudio={handleToggleCaptureSystemAudio}
                  systemAudioActive={systemAudioActive}
                  systemAudioHint={systemAudioHint}
                  notificationsEnabled={desktopBridge.notificationsEnabled}
                  notificationPermission={desktopBridge.notificationPermission}
                  onToggleNotifications={() => void desktopBridge.toggleNotifications()}
                  onTestNotification={() =>
                    desktopBridge.sendDesktopNotification(
                      'Recorder Flow notifications active',
                      'You will be notified when Gemini or Antigravity finishes running an action.'
                    )
                  }
                  isElectron={desktopBridge.isElectron}
                  alwaysOnTop={desktopBridge.alwaysOnTop}
                  onToggleAlwaysOnTop={() => void desktopBridge.toggleAlwaysOnTop()}
                  shortcutHint={
                    desktopBridge.isElectron
                      ? `${desktopBridge.globalShortcuts.toggleRecord} Record · Alt+P Pause · ${desktopBridge.globalShortcuts.bookmark} Mark`
                      : 'Alt+R Record · Alt+P Pause · Alt+B Mark'
                  }
                  smartRoutingEnabled={smartRoutingEnabled}
                  onToggleSmartRouting={handleToggleSmartRouting}
                  routingDeliveryMode={routingDeliveryMode}
                  onChangeRoutingDeliveryMode={handleChangeRoutingDeliveryMode}
                  routingRules={routingRules}
                  onChangeRoutingRules={handleChangeRoutingRules}
                  routingDecision={routingDecision}
                  routingEmailStatus={routingEmailStatus}
                  routingError={routingError}
                  hasWorkspaceToken={Boolean(workspaceToken)}
                  onSendRoutedEmail={handleSendRoutedEmail}
                  onReconnectGoogle={handleSignIn}
                  screenSpeakerIdEnabled={screenSpeakerIdEnabled}
                  onToggleScreenSpeakerId={handleToggleScreenSpeakerId}
                  screenVisionActive={screenVisionActive}
                  activeSpeaker={activeSpeaker}
                  detectedMeetingApp={detectedMeetingApp}
                  detectedParticipants={detectedParticipants}
                  watchingSourceName={watchingSourceName}
                  screenVisionHint={screenVisionHint}
                  captureSources={captureSources}
                  selectedCaptureSourceId={selectedCaptureSourceId}
                  onSelectCaptureSource={handleSelectCaptureSource}
                  onRefreshCaptureSources={() => void handleRefreshCaptureSources()}
                  onSelectActiveSpeaker={handleSelectActiveSpeaker}
                />
              </div>

              <div className="lg:col-span-7">
                <LiveStudioPanel
                  activeTab={studioTab}
                  onTabChange={setStudioTab}
                  stage={stage}
                  source={activeSource}
                  title={sessionTitle}
                  onTitleChange={setSessionTitle}
                  transcript={transcript}
                  interimTranscript={interimTranscript}
                  notes={notes}
                  bookmarks={bookmarks}
                  actionResult={actionResult}
                  liveAgentSteps={liveAgentSteps}
                  liveStreamedOutput={liveStreamedOutput}
                  lastActionName={lastActionName}
                  actions={actions}
                  selectedActionId={armedAction?.id || ''}
                  onRefreshNotes={() => void handleRefreshNotes()}
                  onRunAction={(act) => void handleRunSpecificAction(act)}
                  onAntigravityFollowUp={(prompt) => void handleAntigravityFollowUp(prompt)}
                  onOpenEmailModal={() =>
                    setEmailModalContext({
                      title: sessionTitle || notes?.suggestedTitle || 'Recording Session',
                      source: activeSource,
                      transcript: `${transcript} ${interimTranscript}`.trim(),
                      summary: notes?.summary || '',
                      keyPoints: notes?.keyPoints || [],
                      actionItems: notes?.actionItems || [],
                      actionName: lastActionName,
                      actionOutput: actionResult?.output || '',
                    })
                  }
                  isRefreshingNotes={isRefreshingNotes}
                  isRunningAction={isRunningAction}
                  attachments={attachments}
                  onAddFiles={handleAddFiles}
                  onRemoveAttachment={handleRemoveAttachment}
                  attachmentWarning={attachmentWarning}
                  allRecordings={recordings}
                  activeRecordingId={activeSavedRecordingId}
                  autoIncludeMemory={autoIncludeMemory}
                  onToggleAutoIncludeMemory={setAutoIncludeMemory}
                  pinnedMemoryIds={pinnedMemoryIds}
                  onTogglePinMemory={handleTogglePinMemory}
                  resolvedMemorySessions={resolvedMemorySessions}
                  activeSpeaker={activeSpeaker}
                  detectedParticipants={detectedParticipants}
                  manualSpeakers={manualSpeakers}
                  detectedMeetingApp={detectedMeetingApp}
                  onSelectActiveSpeaker={handleSelectActiveSpeaker}
                  onAddManualSpeaker={handleAddManualSpeaker}
                  onRenameSpeaker={handleRenameSpeakerInActiveStudio}
                  onChangeBlockSpeaker={handleChangeBlockSpeakerInActiveStudio}
                  onLabelUnlabeledBlocks={handleLabelUnlabeledInActiveStudio}
                  categories={categories}
                  selectedCategoryId={activeCategoryId}
                  onSelectCategory={handleSelectStudioCategory}
                  onQuickCreateCategory={(name) =>
                    handleCreateCategory({ name, description: '', regularAttendees: [] })
                  }
                  onDeleteOrClearSession={handleDeleteOrClearActiveStudio}
                  onClearTranscript={() => handleClearRecordingTranscript(activeSavedRecordingId)}
                />
              </div>
            </div>
          </div>
        )}

        {activeView === 'categories' && (
          <CategoriesView
            categories={categories}
            recordings={recordings}
            speakerProfiles={speakerProfiles}
            briefings={categoryBriefings}
            loadingBriefingCategoryId={loadingBriefingCategoryId}
            briefingError={briefingError}
            initialSelectedCategoryId={focusedCategoryId}
            onCreateCategory={handleCreateCategory}
            onUpdateCategory={handleUpdateCategory}
            onDeleteCategory={handleDeleteCategory}
            onTagRecordingCategory={handleTagRecordingCategory}
            onGenerateBriefing={handleGenerateCategoryBriefing}
            onStartRecordingInCategory={handleStartRecordingInCategory}
            onOpenInStudio={handleOpenInStudio}
            onRenameSpeakerInRecording={handleRenameSpeakerInRecording}
            onChangeBlockSpeakerInRecording={handleChangeBlockSpeakerInRecording}
            onNavigateToSpeaker={(speakerName) => {
              setFocusedSpeakerName(speakerName);
              setActiveView('speakers');
            }}
            onAutoTagUncategorized={handleAutoTagUncategorized}
          />
        )}

        {activeView === 'speakers' && (
          <SpeakersView
            speakerProfiles={speakerProfiles}
            categories={categories}
            recordings={recordings}
            initialSelectedSpeakerName={focusedSpeakerName}
            onCreateSpeaker={handleCreateSpeaker}
            onUpdateSpeaker={handleUpdateSpeaker}
            onDeleteSpeaker={handleDeleteSpeaker}
            onNavigateToCategory={(categoryId) => {
              setFocusedCategoryId(categoryId);
              setActiveView('categories');
            }}
            onOpenInStudio={handleOpenInStudio}
            onAutoIdentifyAllTranscripts={handleAutoIdentifyAllTranscripts}
            onRenameSpeakerGlobally={handleRenameSpeakerGlobally}
          />
        )}

        {activeView === 'sessions' && (
          <SessionsHistoryView
            recordings={recordings}
            actions={actions}
            isSignedIn={Boolean(user)}
            hasWorkspaceToken={Boolean(workspaceToken)}
            offlineOnly={offlineOnly}
            localVault={localVault}
            onReconnectLocalVault={handleReconnectLocalVault}
            onReloadLocalVault={handleReloadLocalVault}
            onOpenSettings={() => setActiveView('settings')}
            defaultDriveFolder={defaultDriveFolder}
            defaultDriveFiles={defaultDriveFiles}
            driveFolderSyncing={driveFolderSyncing}
            onReloadDefaultDriveFolder={handleReloadDefaultDriveFolder}
            onSignIn={() => void handleSignIn()}
            onGoToWidget={() => setActiveView('widget')}
            onSyncMeetTranscripts={handleSyncMeetTranscripts}
            onImportMeetTranscript={handleImportMeetTranscript}
            onListDriveRecorderFiles={handleListDriveRecorderFiles}
            onImportDriveRecorderFile={handleImportDriveRecorderFile}
            onOpenInStudio={handleOpenInStudio}
            onEmailSession={(rec) =>
              setEmailModalContext({
                title: rec.title,
                source: rec.source,
                transcript: rec.transcript,
                summary: rec.summary,
                keyPoints: rec.keyPoints,
                actionItems: rec.actionItems,
                actionName: rec.triggeredActionName,
                actionOutput: rec.actionOutput,
              })
            }
            onRerunAction={handleRerunSavedRecording}
            onArchiveRecording={handleArchiveRecording}
            onDeleteRecording={handleDeleteRecording}
            onDeleteMultipleRecordings={handleDeleteMultipleRecordings}
            onClearTranscript={(id) => handleClearRecordingTranscript(id)}
            pinnedMemoryIds={pinnedMemoryIds}
            onTogglePinMemory={handleTogglePinMemory}
            onPinMultipleMemory={handlePinMultipleMemory}
            onAskMemory={handleAskMemory}
            categories={categories}
            availableSpeakers={allKnownSpeakerNames}
            onChangeRecordingCategory={handleTagRecordingCategory}
            onRenameSpeakerInRecording={handleRenameSpeakerInRecording}
            onChangeBlockSpeakerInRecording={handleChangeBlockSpeakerInRecording}
          />
        )}

        {activeView === 'actions' && (
          <TriggeredActionsView
            actions={actions}
            selectedActionId={armedAction?.id || ''}
            isSignedIn={Boolean(user)}
            onSignIn={() => void handleSignIn()}
            onSaveAction={handleSaveAction}
            onSetDefault={handleSetDefaultAction}
            onDeleteAction={handleDeleteAction}
            sourceStatus={sourceStatus}
            loadingSourceStatus={loadingSourceStatus}
            freshSourceToken={freshSourceToken}
            onDismissFreshSourceToken={() => setFreshSourceToken(null)}
            onGenerateSourceToken={handleGenerateSourceToken}
            onRevokeSourceToken={handleRevokeSourceToken}
            onSyncSourceNow={handleSyncSourceNow}
            onTestSourceConnection={handleTestSourceConnection}
            recordingsCount={recordings.length}
            contextFilesCount={attachments.length}
          />
        )}

        {activeView === 'settings' && (
          <SettingsView
            offlineOnly={offlineOnly}
            onToggleOfflineOnly={handleToggleOfflineOnly}
            isElectron={desktopBridge.isElectron}
            desktopPrefs={desktopBridge.desktopPrefs}
            onUpdateDesktopPrefs={desktopBridge.updateDesktopPrefs}
            zoomCallActive={desktopBridge.zoomCallActive}
            zoomMeetingTitle={desktopBridge.zoomMeetingTitle}
            localVault={localVault}
            localVaultSyncing={localVaultSyncing}
            localVaultStatus={localVaultStatus}
            onPickLocalVault={handlePickLocalVault}
            onReconnectLocalVault={handleReconnectLocalVault}
            onReloadLocalVault={handleReloadLocalVault}
            onExportAllToLocalVault={handleExportAllToLocalVault}
            onOpenLocalVault={handleOpenLocalVault}
            onClearLocalVault={handleClearLocalVault}
            isSignedIn={Boolean(user)}
            hasWorkspaceToken={Boolean(workspaceToken)}
            onSignIn={() => void handleSignIn()}
            defaultDriveFolder={defaultDriveFolder}
            driveFolderSyncing={driveFolderSyncing}
            driveFolderStatus={driveFolderStatus}
            onListDriveFolders={handleListDriveFolders}
            onSelectDefaultDriveFolder={handleSelectDefaultDriveFolder}
            onReloadDefaultDriveFolder={handleReloadDefaultDriveFolder}
            platform={desktopBridge.platform}
            calendarSettings={calendarSettings}
            calendarEventsCount={calendarEvents.length}
            calendarEvaluation={calendarEvaluation}
            calendarSyncing={calendarSyncing}
            calendarStatus={calendarStatus}
            calendarError={calendarError}
            onUpdateCalendarSettings={handleUpdateCalendarSettings}
            onSyncCalendarNow={handleSyncCalendarNow}
            onPickCalendarIcsFile={handlePickCalendarIcsFile}
            onClearCalendarSource={handleClearCalendarSource}
          />
        )}
      </main>

      {/* Compact Mobile Material 3 Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 grid h-14 grid-cols-6 items-center border-t border-[#E0E3E7] dark:border-[#282A2C] bg-[#F0F4F9]/95 dark:bg-[#1E1F20]/95 backdrop-blur-md md:hidden"
      >
        {(
          [
            { id: 'widget', label: 'Record', Icon: Mic },
            { id: 'categories', label: 'Categories', Icon: FolderKanban },
            { id: 'speakers', label: 'Speakers', Icon: Users },
            { id: 'sessions', label: 'Sessions', Icon: FolderClock },
            { id: 'actions', label: 'Actions', Icon: Zap },
            { id: 'settings', label: 'Settings', Icon: Settings },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = activeView === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveView(id)}
              className="flex h-full flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer"
            >
              <span
                className={`flex h-6 w-10 items-center justify-center rounded-full transition-colors ${
                  active
                    ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                    : 'text-[#444746] dark:text-[#C4C7C5]'
                }`}
              >
                <Icon className="h-4 w-4" />
              </span>
              <span
                className={
                  active
                    ? 'text-[#1F1F1F] dark:text-[#E3E3E3] font-semibold'
                    : 'text-[#444746] dark:text-[#9AA0A6]'
                }
              >
                {label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Explicit Gmail Send Confirmation Modal */}
      {emailModalContext && (
        <SendEmailModal
          isOpen={true}
          onClose={() => setEmailModalContext(null)}
          defaultRecipientEmail={defaultRecipientEmail}
          hasWorkspaceToken={Boolean(workspaceToken)}
          onReconnectGoogle={handleSignIn}
          sessionTitle={emailModalContext.title}
          sourceLabel={
            emailModalContext.source === 'google_meet' ? 'Google Meet' : 'Google Recorder'
          }
          transcript={emailModalContext.transcript}
          summary={emailModalContext.summary}
          keyPoints={emailModalContext.keyPoints}
          actionItems={emailModalContext.actionItems}
          actionName={emailModalContext.actionName}
          actionOutput={emailModalContext.actionOutput}
          onSendConfirmed={handleSendEmailConfirmed}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <RecorderFlowApp />
    </ErrorBoundary>
  );
}
