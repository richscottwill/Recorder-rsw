import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Bookmark,
  ChevronDown,
  Eye,
  FileAudio,
  Headphones,
  Loader2,
  Mic,
  MonitorSpeaker,
  Pause,
  Pin,
  Play,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  Type as TypeIcon,
  Volume2,
  X,
} from 'lucide-react';
import type {
  DesktopCaptureSource,
  MeetingAppKind,
  PipelineStage,
  RoutingDeliveryMode,
  SmartRoutingDecision,
  SmartRoutingRule,
  TriggeredAction,
  WidgetSize,
} from '../types';
import type { AudioDeviceOption } from '../hooks/useAudioDevices';
import { formatDuration } from '../lib/audioRecorder';
import { WaveformCanvas, type WaveformMarker } from './WaveformCanvas';
import {
  SmartRoutingOutcomeCard,
  SmartRoutingStrip,
  type RoutingEmailStatus,
} from './SmartRoutingPanel';

interface RecorderWidgetProps {
  widgetSize: WidgetSize;
  stage: PipelineStage;
  durationSec: number;
  waveformLevels: number[];
  waveformTotalSamples: number;
  waveformMarkers: WaveformMarker[];
  liveTranscriptPreview: string;
  interimTranscript: string;
  bookmarks: string[];
  actions: TriggeredAction[];
  selectedActionId: string;
  onSelectAction: (id: string) => void;
  onStartRecording: () => void;
  onPauseToggle: () => void;
  onStopRecording: () => void;
  onDiscardRecording: () => void;
  onAddBookmark: () => void;
  onUploadAudio: (file: File) => void;
  onSubmitPastedTranscript: (text: string) => void;
  onConfirmDispatch: () => void;
  errorMessage: string | null;
  liveNotesCount: number;
  recordedAudioUrl: string | null;
  // Zoom-style audio device controls
  microphones: AudioDeviceOption[];
  speakers: AudioDeviceOption[];
  selectedMicId: string;
  selectedSpeakerId: string;
  onSelectMic: (id: string) => void;
  onSelectSpeaker: (id: string) => void;
  supportsSpeakerRouting: boolean;
  isTestingMic: boolean;
  micTestLevel: number;
  isTestingSpeaker: boolean;
  deviceError: string | null;
  onRefreshDevices: () => void;
  onToggleMicTest: () => void;
  onTestSpeaker: () => void;
  onRoutePlaybackAudio: (el: HTMLAudioElement | null) => void;
  // System audio capture, desktop notifications & Electron desktop bridge
  captureSystemAudio: boolean;
  onToggleCaptureSystemAudio: (enabled: boolean) => void;
  systemAudioActive: boolean;
  systemAudioHint: string | null;
  notificationsEnabled: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  onToggleNotifications: () => void;
  onTestNotification: () => void;
  isElectron: boolean;
  alwaysOnTop: boolean;
  onToggleAlwaysOnTop: () => void;
  shortcutHint: string;
  // One-touch smart routing
  smartRoutingEnabled: boolean;
  onToggleSmartRouting: (enabled: boolean) => void;
  routingDeliveryMode: RoutingDeliveryMode;
  onChangeRoutingDeliveryMode: (mode: RoutingDeliveryMode) => void;
  routingRules: SmartRoutingRule[];
  onChangeRoutingRules: (rules: SmartRoutingRule[]) => void;
  routingDecision: SmartRoutingDecision | null;
  routingEmailStatus: RoutingEmailStatus;
  routingError: string | null;
  hasWorkspaceToken: boolean;
  onSendRoutedEmail: (email: string, ruleId: string | null, saveToRule: boolean) => Promise<void>;
  onReconnectGoogle: () => Promise<string | null>;
  // Screen & Zoom Speaker Vision
  screenSpeakerIdEnabled: boolean;
  onToggleScreenSpeakerId: (enabled: boolean) => void;
  screenVisionActive: boolean;
  activeSpeaker: string | null;
  detectedMeetingApp: MeetingAppKind;
  detectedParticipants: string[];
  watchingSourceName: string | null;
  screenVisionHint: string | null;
  captureSources: DesktopCaptureSource[];
  selectedCaptureSourceId: string;
  onSelectCaptureSource: (id: string) => void;
  onRefreshCaptureSources: () => void;
  onSelectActiveSpeaker: (speaker: string | null) => void;
}

export const RecorderWidget: React.FC<RecorderWidgetProps> = ({
  widgetSize,
  stage,
  durationSec,
  waveformLevels,
  waveformTotalSamples,
  waveformMarkers,
  liveTranscriptPreview,
  interimTranscript,
  bookmarks,
  actions,
  selectedActionId,
  onSelectAction,
  onStartRecording,
  onPauseToggle,
  onStopRecording,
  onDiscardRecording,
  onAddBookmark,
  onUploadAudio,
  onSubmitPastedTranscript,
  onConfirmDispatch,
  errorMessage,
  liveNotesCount,
  recordedAudioUrl,
  microphones,
  speakers,
  selectedMicId,
  selectedSpeakerId,
  onSelectMic,
  onSelectSpeaker,
  supportsSpeakerRouting,
  isTestingMic,
  micTestLevel,
  isTestingSpeaker,
  deviceError,
  onRefreshDevices,
  onToggleMicTest,
  onTestSpeaker,
  onRoutePlaybackAudio,
  captureSystemAudio,
  onToggleCaptureSystemAudio,
  systemAudioActive,
  systemAudioHint,
  notificationsEnabled,
  notificationPermission,
  onToggleNotifications,
  onTestNotification,
  isElectron,
  alwaysOnTop,
  onToggleAlwaysOnTop,
  shortcutHint,
  smartRoutingEnabled,
  onToggleSmartRouting,
  routingDeliveryMode,
  onChangeRoutingDeliveryMode,
  routingRules,
  onChangeRoutingRules,
  routingDecision,
  routingEmailStatus,
  routingError,
  hasWorkspaceToken,
  onSendRoutedEmail,
  onReconnectGoogle,
  screenSpeakerIdEnabled,
  onToggleScreenSpeakerId,
  screenVisionActive,
  activeSpeaker,
  detectedMeetingApp,
  detectedParticipants,
  watchingSourceName,
  screenVisionHint,
  captureSources,
  selectedCaptureSourceId,
  onSelectCaptureSource,
  onRefreshCaptureSources,
  onSelectActiveSpeaker,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const playbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [showAudioSettings, setShowAudioSettings] = useState(false);
  const [showSpeakerSettings, setShowSpeakerSettings] = useState(false);
  const [pastedText, setPastedText] = useState('');

  const isRecording = stage === 'recording';
  const isPaused = stage === 'paused';
  const isActiveCapture = isRecording || isPaused;
  const isProcessing =
    stage === 'transcribing' ||
    stage === 'extracting_notes' ||
    stage === 'routing' ||
    stage === 'running_action';

  const armedAction = actions.find((a) => a.id === selectedActionId) || actions[0];
  const currentMicLabel =
    microphones.find((m) => m.deviceId === selectedMicId)?.label || 'Default microphone';
  const currentSpeakerLabel =
    speakers.find((s) => s.deviceId === selectedSpeakerId)?.label || 'System headphones / speaker';

  useEffect(() => {
    if (playbackAudioRef.current) {
      onRoutePlaybackAudio(playbackAudioRef.current);
    }
  }, [recordedAudioUrl, selectedSpeakerId, onRoutePlaybackAudio]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadAudio(file);
      e.target.value = '';
    }
  };

  const handlePasteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pastedText.trim()) return;
    onSubmitPastedTranscript(pastedText.trim());
    setPastedText('');
    setShowPasteModal(false);
  };

  const stageLabel: Record<PipelineStage, string> = {
    idle: 'Ready',
    recording: 'Recording',
    paused: 'Paused',
    transcribing: 'Transcribing…',
    extracting_notes: 'Summarizing…',
    routing: 'Routing…',
    awaiting_confirm: 'Ready to run',
    running_action: 'Running…',
    completed: 'Done',
    error: 'Error',
  };

  const previewText = `${liveTranscriptPreview} ${interimTranscript}`.trim();

  const isCompact = widgetSize === 'compact';

  const showPostCard =
    isProcessing ||
    stage === 'awaiting_confirm' ||
    Boolean(errorMessage) ||
    (smartRoutingEnabled && (routingEmailStatus !== 'idle' || Boolean(routingDecision)));

  return (
    <div className="space-y-3">
      {/* Tactile Google Pixel Recorder Material 3 Dark Widget Surface */}
      <section
        aria-label="Google Recorder Widget"
        className={`rounded-[24px] bg-[#1E1F20] text-[#E3E3E3] border border-[#333537] ${
          isCompact ? 'p-4' : 'p-5'
        }`}
      >
        {/* Top Row: Widget Identity & Live Timer */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {isRecording && (
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full bg-[#EA4335] animate-pulse shrink-0"
                />
              )}
              {isPaused && (
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full bg-amber-400 shrink-0"
                />
              )}
              <span className="font-display text-sm font-semibold tracking-tight text-white">
                Recorder
              </span>
              <span className="text-xs text-[#8E918F]">·</span>
              <span className="text-xs text-[#C4C7C5] truncate">{stageLabel[stage]}</span>
            </div>
          </div>

          <div
            className={`font-mono font-medium tracking-tight text-white tabular-nums shrink-0 ${
              isCompact ? 'text-xl sm:text-2xl' : 'text-2xl sm:text-[26px]'
            }`}
          >
            {formatDuration(durationSec)}
          </div>
        </div>

        {/* Post-Recording Action Selector */}
        <div className={isCompact ? 'mt-3' : 'mt-4'}>
          <div className="relative">
            <select
              id="armed-action-select"
              aria-label="Post-recording action"
              value={armedAction?.id || ''}
              onChange={(e) => onSelectAction(e.target.value)}
              disabled={isProcessing}
              className="w-full appearance-none rounded-xl border border-[#3C4043] bg-[#282A2C] py-2 pl-3 pr-9 text-xs font-medium text-[#E3E3E3] focus:border-[#A8C7FA] focus:outline-none disabled:opacity-60 cursor-pointer"
            >
              {actions.map((action) => (
                <option key={action.id} value={action.id} className="bg-[#1E1F20] text-[#E3E3E3]">
                  {action.name}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9AA0A6]" />
          </div>
        </div>

        {/* One-Touch Smart Routing Destinations Strip */}
        <SmartRoutingStrip
          enabled={smartRoutingEnabled}
          onToggleEnabled={onToggleSmartRouting}
          deliveryMode={routingDeliveryMode}
          onChangeDeliveryMode={onChangeRoutingDeliveryMode}
          rules={routingRules}
          onChangeRules={onChangeRoutingRules}
          actions={actions}
          disabled={isProcessing}
        />

        {/* Screen & Zoom Speaker ID Strip */}
        <div className="mt-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const nextOpen = !showSpeakerSettings;
                setShowSpeakerSettings(nextOpen);
                if (nextOpen && isElectron) {
                  onRefreshCaptureSources();
                }
              }}
              aria-expanded={showSpeakerSettings}
              className="flex flex-1 min-w-0 items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#20232A] px-3 py-2 text-left text-xs text-slate-300 hover:bg-[#272B34] transition-colors cursor-pointer"
            >
              <span className="flex min-w-0 items-center gap-2 truncate">
                <Eye
                  className={`h-3.5 w-3.5 shrink-0 ${
                    screenSpeakerIdEnabled ? 'text-[#A8C7FA]' : 'text-slate-500'
                  }`}
                />
                <span className="font-medium text-white shrink-0">Speaker ID</span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span className="truncate text-slate-300">
                  {!screenSpeakerIdEnabled
                    ? 'Off'
                    : activeSpeaker
                      ? activeSpeaker
                      : isActiveCapture && screenVisionActive
                        ? watchingSourceName || 'Watching'
                        : isElectron && selectedCaptureSourceId !== 'auto'
                          ? captureSources.find((s) => s.id === selectedCaptureSourceId)?.name ||
                            'Zoom / Screen'
                          : 'Zoom / Screen'}
                </span>
              </span>
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            </button>

            <button
              type="button"
              disabled={isActiveCapture || isProcessing}
              onClick={() => onToggleScreenSpeakerId(!screenSpeakerIdEnabled)}
              aria-pressed={screenSpeakerIdEnabled}
              className={`h-9 shrink-0 rounded-xl border px-2.5 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                screenSpeakerIdEnabled
                  ? 'border-[#1A73E8] bg-[#1A73E8]/20 text-[#A8C7FA]'
                  : 'border-white/10 bg-[#20232A] text-slate-400 hover:text-white'
              }`}
            >
              {screenSpeakerIdEnabled ? 'On' : 'Off'}
            </button>
          </div>

          {screenVisionHint && (
            <p className="mt-1.5 text-[11px] text-amber-400">{screenVisionHint}</p>
          )}

          {showSpeakerSettings && (
            <div className="mt-2 rounded-2xl border border-white/10 bg-[#13151A] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-xs font-semibold text-white">
                  Screen &amp; Zoom Vision
                </span>
                {isElectron && (
                  <button
                    type="button"
                    onClick={onRefreshCaptureSources}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-300 hover:text-white cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Refresh</span>
                  </button>
                )}
              </div>

              {isElectron ? (
                <div>
                  <label htmlFor="capture-source-select" className="block text-[11px] text-slate-400 mb-1">
                    Window or screen
                  </label>
                  <select
                    id="capture-source-select"
                    value={selectedCaptureSourceId}
                    onChange={(e) => onSelectCaptureSource(e.target.value)}
                    className="w-full rounded-lg border border-white/12 bg-[#20232A] px-2.5 py-2 text-xs text-white focus:border-[#1A73E8] focus:outline-none"
                  >
                    <option value="auto" className="bg-[#181A1F]">
                      Auto (Zoom / Active Call)
                    </option>
                    {captureSources.map((src) => (
                      <option key={src.id} value={src.id} className="bg-[#181A1F]">
                        {src.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <p className="text-[11px] text-slate-400">
                  Pick your Zoom window or screen when recording starts.
                </p>
              )}

              {detectedParticipants.length > 0 && (
                <div className="space-y-1.5 pt-1 border-t border-white/10">
                  <span className="block text-[11px] text-slate-400">Detected speakers</span>
                  <div className="flex flex-wrap gap-1.5">
                    {detectedParticipants.map((name) => {
                      const isActive = activeSpeaker === name;
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => onSelectActiveSpeaker(isActive ? null : name)}
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-[#1A73E8]/30 text-[#A8C7FA] border border-[#1A73E8]'
                              : 'bg-[#20232A] text-slate-300 border border-white/10 hover:text-white'
                          }`}
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Zoom-Style Audio Input / Output & Desktop Strip */}
        <div className="mt-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAudioSettings((v) => !v)}
              aria-expanded={showAudioSettings}
              className="flex flex-1 min-w-0 items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#20232A] px-3 py-2 text-left text-xs text-slate-300 hover:bg-[#272B34] transition-colors cursor-pointer"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  {captureSystemAudio ? (
                    <MonitorSpeaker className="h-3.5 w-3.5 shrink-0 text-[#60A5FA]" />
                  ) : (
                    <Mic className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  )}
                  <span className="truncate">
                    {captureSystemAudio ? `Mic + System Audio` : currentMicLabel}
                  </span>
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  <Headphones className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span className="truncate">{currentSpeakerLabel}</span>
                </span>
              </div>
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            </button>

            {isElectron && (
              <button
                type="button"
                onClick={onToggleAlwaysOnTop}
                title={alwaysOnTop ? 'Unpin floating widget' : 'Keep widget floating on top'}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                  alwaysOnTop
                    ? 'border-[#1A73E8] bg-[#1A73E8]/20 text-[#60A5FA]'
                    : 'border-white/10 bg-[#20232A] text-slate-400 hover:text-white'
                }`}
              >
                <Pin className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {systemAudioActive && isActiveCapture && (
            <p className="mt-1.5 text-[11px] text-[#60A5FA]">Mic + System audio active</p>
          )}
          {systemAudioHint && (
            <p className="mt-1.5 text-[11px] text-amber-400">{systemAudioHint}</p>
          )}

          {showAudioSettings && (
            <div className="mt-2 rounded-2xl border border-white/10 bg-[#13151A] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-xs font-semibold text-white">Audio</span>
                <button
                  type="button"
                  onClick={onRefreshDevices}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-300 hover:text-white cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Refresh</span>
                </button>
              </div>

              {/* Capture Mode */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={isActiveCapture}
                  onClick={() => onToggleCaptureSystemAudio(false)}
                  className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer ${
                    !captureSystemAudio
                      ? 'border-[#1A73E8] bg-[#1A73E8]/20 text-white'
                      : 'border-white/10 bg-[#20232A] text-slate-300 hover:bg-[#272B34]'
                  }`}
                >
                  Mic Only
                </button>
                <button
                  type="button"
                  disabled={isActiveCapture}
                  onClick={() => onToggleCaptureSystemAudio(true)}
                  className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer ${
                    captureSystemAudio
                      ? 'border-[#1A73E8] bg-[#1A73E8]/20 text-white'
                      : 'border-white/10 bg-[#20232A] text-slate-300 hover:bg-[#272B34]'
                  }`}
                >
                  Mic + System
                </button>
              </div>

              {/* Microphone Picker + Live Test */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="mic-device-select" className="text-[11px] text-slate-400">
                    Microphone
                  </label>
                  <button
                    type="button"
                    disabled={isActiveCapture}
                    onClick={onToggleMicTest}
                    className="text-[11px] font-medium text-[#60A5FA] hover:text-white disabled:opacity-40 cursor-pointer"
                  >
                    {isTestingMic ? 'Stop mic test' : 'Test Mic'}
                  </button>
                </div>
                <select
                  id="mic-device-select"
                  value={selectedMicId}
                  onChange={(e) => onSelectMic(e.target.value)}
                  disabled={isActiveCapture}
                  className="w-full rounded-lg border border-white/12 bg-[#20232A] px-2.5 py-2 text-xs text-white focus:border-[#1A73E8] focus:outline-none disabled:opacity-50"
                >
                  {microphones.length === 0 ? (
                    <option value="">System Default Microphone</option>
                  ) : (
                    microphones.map((mic) => (
                      <option key={mic.deviceId} value={mic.deviceId} className="bg-[#181A1F]">
                        {mic.label}
                      </option>
                    ))
                  )}
                </select>
                {isTestingMic && (
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-[width] duration-75"
                      style={{ width: `${Math.max(4, Math.round(micTestLevel * 100))}%` }}
                    />
                  </div>
                )}
              </div>

              {/* Headphones / Speaker Picker + Chime Test */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="speaker-device-select" className="text-[11px] text-slate-400">
                    Headphones / Speaker
                  </label>
                  <button
                    type="button"
                    disabled={isTestingSpeaker}
                    onClick={onTestSpeaker}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#60A5FA] hover:text-white disabled:opacity-40 cursor-pointer"
                  >
                    <Volume2 className="h-3 w-3" />
                    <span>{isTestingSpeaker ? 'Playing tone...' : 'Test Speaker'}</span>
                  </button>
                </div>
                <select
                  id="speaker-device-select"
                  value={selectedSpeakerId}
                  onChange={(e) => onSelectSpeaker(e.target.value)}
                  className="w-full rounded-lg border border-white/12 bg-[#20232A] px-2.5 py-2 text-xs text-white focus:border-[#1A73E8] focus:outline-none"
                >
                  {speakers.length === 0 ? (
                    <option value="">System Default Output</option>
                  ) : (
                    speakers.map((spk) => (
                      <option key={spk.deviceId} value={spk.deviceId} className="bg-[#181A1F]">
                        {spk.label}
                      </option>
                    ))
                  )}
                </select>
                {!supportsSpeakerRouting && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Uses system output in this browser.
                  </p>
                )}
              </div>

              {/* Notifications & Window Pin */}
              <div className="border-t border-white/10 pt-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs text-slate-200">
                    <Bell className="h-3.5 w-3.5 text-slate-400" />
                    <span>Notifications</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {notificationsEnabled && (
                      <button
                        type="button"
                        onClick={onTestNotification}
                        className="text-[11px] font-medium text-[#60A5FA] hover:text-white cursor-pointer"
                      >
                        Test
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onToggleNotifications}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                        notificationsEnabled
                          ? 'bg-emerald-600/25 text-emerald-300 border border-emerald-500/30'
                          : 'bg-[#20232A] text-slate-300 border border-white/10 hover:bg-[#272B34]'
                      }`}
                    >
                      {notificationsEnabled ? 'On' : 'Off'}
                    </button>
                  </div>
                </div>
                {notificationPermission === 'denied' && !isElectron && (
                  <p className="text-[11px] text-amber-400">Blocked in browser settings.</p>
                )}

                {isElectron && (
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-200">
                    <span>Always on top</span>
                    <button
                      type="button"
                      onClick={onToggleAlwaysOnTop}
                      className="text-[11px] font-medium text-[#60A5FA] hover:text-white cursor-pointer whitespace-nowrap"
                    >
                      {alwaysOnTop ? 'Unpin' : 'Pin'}
                    </button>
                  </div>
                )}
              </div>

              {deviceError && (
                <p className="text-[11px] text-amber-400">{deviceError}</p>
              )}
            </div>
          )}
        </div>

        {/* Live Active Speaker Indicator */}
        {isActiveCapture && screenVisionActive && (
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-[#333537] bg-[#131314] px-3 py-1.5 text-[11px]">
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full shrink-0 ${
                  activeSpeaker ? 'bg-emerald-400 animate-pulse' : 'bg-[#A8C7FA]'
                }`}
              />
              <span className="truncate font-medium text-[#E3E3E3]">
                {activeSpeaker
                  ? `Speaking: ${activeSpeaker}`
                  : `Watching ${
                      detectedMeetingApp === 'zoom'
                        ? 'Zoom'
                        : detectedMeetingApp === 'google_meet'
                          ? 'Meet'
                          : detectedMeetingApp === 'teams'
                            ? 'Teams'
                            : watchingSourceName || 'Screen'
                    }`}
              </span>
            </div>
            {detectedParticipants.length > 0 && (
              <span className="text-[#9AA0A6] tabular-nums shrink-0">
                {detectedParticipants.length} in call
              </span>
            )}
          </div>
        )}

        {/* Live Waveform */}
        <div className={`${isCompact ? 'mt-3' : 'mt-4'} rounded-2xl bg-[#131314] px-3 py-2 border border-[#333537]`}>
          <WaveformCanvas
            levels={waveformLevels}
            totalSamples={waveformTotalSamples}
            markers={waveformMarkers}
            isRecording={isRecording}
            isPaused={isPaused}
            height={
              waveformMarkers.length > 0
                ? isCompact
                  ? 64
                  : 88
                : isCompact
                  ? 50
                  : 78
            }
          />
        </div>

        {/* Recorded Audio Playback routed to selected headphones */}
        {recordedAudioUrl && !isActiveCapture && (
          <div className="mt-2.5 rounded-xl bg-[#282A2C] px-3 py-2 border border-[#3C4043]">
            <div className="flex items-center justify-between text-[11px] text-[#C4C7C5] mb-1">
              <span>Latest recording playback</span>
              <span className="truncate max-w-[180px]">{currentSpeakerLabel}</span>
            </div>
            <audio
              ref={playbackAudioRef}
              controls
              src={recordedAudioUrl}
              className="h-8 w-full"
            />
          </div>
        )}

        {/* Expanded Widget Surface: Live Transcript Preview */}
        {widgetSize === 'expanded' && (
          <div className="mt-3.5 rounded-2xl bg-[#282A2C] px-3.5 py-2.5 border border-[#3C4043]">
            <div className="flex items-center justify-between gap-3 text-xs text-[#9AA0A6]">
              <span>Live transcript</span>
              {liveNotesCount > 0 && (
                <span className="tabular-nums">{liveNotesCount} notes</span>
              )}
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-[#E3E3E3] line-clamp-3 min-h-[3rem]">
              {previewText ? (
                <>
                  <span>{liveTranscriptPreview}</span>
                  {interimTranscript && (
                    <span className="text-[#9AA0A6]"> {interimTranscript}</span>
                  )}
                </>
              ) : (
                <span className="text-[#8E918F]">Tap record to transcribe.</span>
              )}
            </p>
            {bookmarks.length > 0 && (
              <div className="mt-2 pt-2 border-t border-[#3C4043] text-xs text-[#9AA0A6] tabular-nums truncate">
                Mark: {bookmarks[bookmarks.length - 1]}
              </div>
            )}
          </div>
        )}

        {/* Tactile Primary Recording Controls */}
        {isActiveCapture ? (
          <div className={`${isCompact ? 'mt-3.5' : 'mt-5'} space-y-2.5`}>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onPauseToggle}
                className={`flex h-11 flex-1 items-center justify-center gap-2 rounded-full px-4 text-xs font-medium active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap ${
                  isPaused
                    ? 'bg-[#A8C7FA] text-[#062E6F] hover:bg-[#D3E3FD]'
                    : 'bg-[#282A2C] text-[#E3E3E3] border border-[#3C4043] hover:bg-[#333537]'
                }`}
                aria-label={isPaused ? 'Resume recording' : 'Pause recording'}
              >
                {isPaused ? <Play className="h-4 w-4 fill-current" /> : <Pause className="h-4 w-4" />}
                <span>{isPaused ? 'Resume' : 'Pause'}</span>
              </button>

              <button
                type="button"
                onClick={onStopRecording}
                aria-label="Stop recording and save"
                className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-[#EA4335] px-4 text-xs font-semibold text-white shadow-lg shadow-[#EA4335]/30 ring-2 ring-[#EA4335]/30 hover:bg-[#DC382B] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>Stop</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onAddBookmark}
                className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-[#282A2C] px-3.5 text-xs font-medium text-[#E3E3E3] hover:bg-[#333537] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
              >
                <Bookmark className={`h-3.5 w-3.5 ${bookmarks.length > 0 ? 'text-amber-400 fill-amber-400/30' : 'text-[#A8C7FA]'}`} />
                <span className="tabular-nums">
                  {bookmarks.length > 0 ? `Mark Moment · ${bookmarks.length}` : 'Mark Moment'}
                </span>
              </button>

              <button
                type="button"
                onClick={onDiscardRecording}
                aria-label="Discard current recording"
                className="flex h-9 items-center justify-center gap-1.5 rounded-full border border-[#3C4043] bg-transparent px-3.5 text-xs font-medium text-[#C4C7C5] hover:border-red-400/50 hover:bg-red-950/40 hover:text-red-300 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Discard</span>
              </button>
            </div>
          </div>
        ) : (
          <div className={`${isCompact ? 'mt-3.5' : 'mt-5'} flex items-center justify-between gap-2.5`}>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isProcessing}
              className="flex h-10 min-w-[44px] items-center justify-center gap-1.5 rounded-full bg-[#282A2C] px-3.5 text-xs font-medium text-[#E3E3E3] hover:bg-[#333537] active:scale-[0.98] transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <FileAudio className="h-3.5 w-3.5 text-[#C4C7C5]" />
              <span>Upload Audio</span>
            </button>

            {/* Center Focal CTA: Crimson Record Button */}
            <button
              type="button"
              onClick={onStartRecording}
              disabled={isProcessing}
              aria-label="Start recording session"
              className={`relative flex items-center justify-center rounded-full bg-[#EA4335] text-white shadow-lg shadow-[#EA4335]/25 hover:bg-[#DC382B] transition-all active:scale-95 disabled:opacity-60 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white ${
                isCompact ? 'h-14 w-14' : 'h-16 w-16'
              }`}
            >
              {isProcessing ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <Mic className="h-6 w-6" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowPasteModal(true)}
              disabled={isProcessing}
              className="flex h-10 min-w-[44px] items-center justify-center gap-1.5 rounded-full bg-[#282A2C] px-3.5 text-xs font-medium text-[#E3E3E3] hover:bg-[#333537] active:scale-[0.98] transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <TypeIcon className="h-3.5 w-3.5 text-[#C4C7C5]" />
              <span>Paste Note</span>
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*"
          onChange={handleFileChange}
          className="hidden"
        />

        {/* Quiet Desktop Shortcut Hint */}
        <div className={`${isCompact ? 'mt-3 pt-2.5' : 'mt-4 pt-3'} flex items-center justify-center border-t border-[#333537] text-[11px] text-[#9AA0A6]`}>
          <span className="truncate">{shortcutHint}</span>
        </div>
      </section>

      {/* Minimal Post-Recording Status, Smart Routing & Error Card */}
      {showPostCard && (
        <section
          aria-label="Recording status"
          className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-3.5 space-y-2.5"
        >
          {isProcessing && (
            <div className="flex items-center gap-2 text-xs text-[#1F1F1F] dark:text-[#E3E3E3]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0B57D0] dark:text-[#A8C7FA] shrink-0" />
              <span>{stageLabel[stage]}</span>
            </div>
          )}

          {stage === 'awaiting_confirm' && armedAction && (
            <button
              type="button"
              onClick={onConfirmDispatch}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-2 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] active:scale-[0.99] transition-all cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Run {armedAction.name}</span>
            </button>
          )}

          {smartRoutingEnabled && (
            <SmartRoutingOutcomeCard
              decision={routingDecision}
              status={routingEmailStatus}
              error={routingError}
              rules={routingRules}
              hasWorkspaceToken={hasWorkspaceToken}
              onSendRoutedEmail={onSendRoutedEmail}
              onReconnectGoogle={onReconnectGoogle}
            />
          )}

          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-800 dark:text-red-300"
            >
              {errorMessage}
            </div>
          )}
        </section>
      )}

      {/* Paste Transcript Modal */}
      {showPasteModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="paste-transcript-title"
        >
          <form
            onSubmit={handlePasteSubmit}
            className="w-full max-w-lg rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 shadow-xl"
          >
            <div className="flex items-center justify-between gap-4">
              <h3
                id="paste-transcript-title"
                className="font-display text-base font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]"
              >
                Paste transcript
              </h3>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                aria-label="Close modal"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <textarea
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              rows={5}
              required
              placeholder="Paste transcript or notes..."
              className="mt-3 w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-2.5 text-sm text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
            />

            <div className="mt-3.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-4 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer"
              >
                Process
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
