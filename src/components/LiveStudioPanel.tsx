import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  Copy,
  Download,
  FileCode2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mail,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Send,
  Square,
  Tag,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  ActionExecutionResult,
  AgentWorkStep,
  ContextAttachment,
  ExtractedNotes,
  MeetingAppKind,
  MeetingCategory,
  PipelineStage,
  RecordingSession,
  TranscriptSource,
  TriggeredAction,
} from '../types';
import { formatFileSize } from '../lib/contextUtils';
import {
  extractTranscriptSpeakers,
  nextGenericSpeakerLabel,
  parseTranscriptBlocks,
  sanitizeSpeakerName,
} from '../lib/speakerUtils';
import { TranscriptView } from './TranscriptView';

export type StudioTab = 'notes' | 'transcript' | 'context' | 'action_output';

export interface ResolvedMemoryItem {
  session: RecordingSession;
  reason: 'pinned' | 'related';
  matchedTerms?: string[];
}

interface LiveStudioPanelProps {
  activeTab: StudioTab;
  onTabChange: (tab: StudioTab) => void;
  stage: PipelineStage;
  source: TranscriptSource;
  title: string;
  onTitleChange: (title: string) => void;
  transcript: string;
  interimTranscript: string;
  notes: ExtractedNotes | null;
  bookmarks: string[];
  actionResult: ActionExecutionResult | null;
  liveAgentSteps: AgentWorkStep[];
  liveStreamedOutput: string;
  lastActionName: string;
  actions: TriggeredAction[];
  selectedActionId: string;
  onRefreshNotes: () => void;
  onRunAction: (action: TriggeredAction) => void;
  onAntigravityFollowUp: (prompt: string) => void;
  onOpenEmailModal: () => void;
  isRefreshingNotes: boolean;
  isRunningAction: boolean;
  // Cross-session memory & local desktop file context
  attachments: ContextAttachment[];
  onAddFiles: (files: FileList | File[]) => Promise<void>;
  onRemoveAttachment: (id: string) => void;
  attachmentWarning: string | null;
  allRecordings: RecordingSession[];
  activeRecordingId: string | null;
  autoIncludeMemory: boolean;
  onToggleAutoIncludeMemory: (enabled: boolean) => void;
  pinnedMemoryIds: string[];
  onTogglePinMemory: (id: string) => void;
  resolvedMemorySessions: ResolvedMemoryItem[];
  // Live speaker vision & manual identification
  activeSpeaker?: string | null;
  detectedParticipants?: string[];
  manualSpeakers?: string[];
  detectedMeetingApp?: MeetingAppKind;
  onSelectActiveSpeaker?: (speaker: string | null) => void;
  onAddManualSpeaker?: (speakerName: string) => void;
  onRenameSpeaker?: (oldName: string, newName: string) => void;
  onChangeBlockSpeaker?: (blockIndex: number, nextSpeaker: string | null) => void;
  onLabelUnlabeledBlocks?: (speakerName: string) => void;
  // Category tagging (before, during, or after meeting)
  categories?: MeetingCategory[];
  selectedCategoryId?: string;
  onSelectCategory?: (categoryId: string) => void;
  onQuickCreateCategory?: (name: string) => Promise<string | null>;
  onDeleteOrClearSession?: () => Promise<void>;
  onClearTranscript?: () => Promise<void>;
}

export const LiveStudioPanel: React.FC<LiveStudioPanelProps> = ({
  activeTab,
  onTabChange,
  stage,
  source,
  title,
  onTitleChange,
  transcript,
  interimTranscript,
  notes,
  bookmarks,
  actionResult,
  liveAgentSteps,
  liveStreamedOutput,
  lastActionName,
  actions,
  selectedActionId,
  onRefreshNotes,
  onRunAction,
  onAntigravityFollowUp,
  onOpenEmailModal,
  isRefreshingNotes,
  isRunningAction,
  attachments,
  onAddFiles,
  onRemoveAttachment,
  attachmentWarning,
  allRecordings,
  activeRecordingId,
  autoIncludeMemory,
  onToggleAutoIncludeMemory,
  pinnedMemoryIds,
  onTogglePinMemory,
  resolvedMemorySessions,
  activeSpeaker = null,
  detectedParticipants = [],
  manualSpeakers = [],
  detectedMeetingApp = 'none',
  onSelectActiveSpeaker,
  onAddManualSpeaker,
  onRenameSpeaker,
  onChangeBlockSpeaker,
  onLabelUnlabeledBlocks,
  categories = [],
  selectedCategoryId = '',
  onSelectCategory,
  onQuickCreateCategory,
  onDeleteOrClearSession,
  onClearTranscript,
}) => {
  const [copiedField, setCopiedField] = useState<'transcript' | 'output' | 'notes' | null>(null);
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});
  const [rerunActionId, setRerunActionId] = useState<string>(selectedActionId);
  const [followUpText, setFollowUpText] = useState('');
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [memoryFilter, setMemoryFilter] = useState('');
  const [confirmDeleteSession, setConfirmDeleteSession] = useState(false);
  const [deletingSession, setDeletingSession] = useState(false);
  const [confirmClearTranscript, setConfirmClearTranscript] = useState(false);
  const [clearingTranscript, setClearingTranscript] = useState(false);
  const [creatingCategoryInline, setCreatingCategoryInline] = useState(false);
  const [inlineCategoryName, setInlineCategoryName] = useState('');
  const [savingInlineCategory, setSavingInlineCategory] = useState(false);
  const [showSpeakerEditor, setShowSpeakerEditor] = useState(false);
  const [addingSpeakerInline, setAddingSpeakerInline] = useState(false);
  const [newSpeakerInput, setNewSpeakerInput] = useState('');
  const [renamingSpeaker, setRenamingSpeaker] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const filePickerRef = useRef<HTMLInputElement | null>(null);

  const fullTranscript = `${transcript} ${interimTranscript}`.trim();
  const isLiveCapture = stage === 'recording' || stage === 'paused';
  const hasStudioContent = Boolean(fullTranscript || notes || actionResult || activeRecordingId);
  const wordCount = fullTranscript ? fullTranscript.split(/\s+/).filter(Boolean).length : 0;
  const totalContextCount = attachments.length + resolvedMemorySessions.length;

  const selectedCategory = useMemo(
    () => categories.find((cat) => cat.id === selectedCategoryId) || null,
    [categories, selectedCategoryId]
  );

  const transcriptSpeakers = useMemo(() => extractTranscriptSpeakers(transcript), [transcript]);

  const unlabeledBlockCount = useMemo(
    () => parseTranscriptBlocks(transcript).filter((block) => !block.speaker).length,
    [transcript]
  );

  const availableSpeakers = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const push = (raw?: string | null) => {
      if (!raw) return;
      const clean = sanitizeSpeakerName(raw);
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(clean);
    };
    if (activeSpeaker) push(activeSpeaker);
    for (const s of transcriptSpeakers) push(s.name);
    for (const attendee of selectedCategory?.regularAttendees || []) push(attendee);
    for (const p of detectedParticipants) push(p);
    for (const m of manualSpeakers) push(m);
    return list;
  }, [activeSpeaker, detectedParticipants, manualSpeakers, selectedCategory, transcriptSpeakers]);

  const nextGenericSpeaker = useMemo(
    () => nextGenericSpeakerLabel(availableSpeakers),
    [availableSpeakers]
  );

  const handleCreateInlineCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = inlineCategoryName.trim();
    if (!clean || !onQuickCreateCategory) return;
    setSavingInlineCategory(true);
    try {
      const createdId = await onQuickCreateCategory(clean);
      if (createdId) {
        onSelectCategory?.(createdId);
      }
      setInlineCategoryName('');
      setCreatingCategoryInline(false);
    } finally {
      setSavingInlineCategory(false);
    }
  };

  const handleSubmitNewSpeaker = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sanitizeSpeakerName(newSpeakerInput) || nextGenericSpeaker;
    onAddManualSpeaker?.(clean);
    onSelectActiveSpeaker?.(clean);
    setNewSpeakerInput('');
    setAddingSpeakerInline(false);
  };

  const handleCommitSpeakerRename = (oldName: string) => {
    const clean = sanitizeSpeakerName(renameDraft);
    if (!clean) return;
    onRenameSpeaker?.(oldName, clean);
    setRenamingSpeaker(null);
    setRenameDraft('');
  };

  const selectablePastSessions = useMemo(() => {
    const q = memoryFilter.trim().toLowerCase();
    return allRecordings
      .filter((r) => r.id !== activeRecordingId)
      .filter((r) => {
        if (!q) return true;
        return (
          r.title.toLowerCase().includes(q) ||
          r.summary.toLowerCase().includes(q) ||
          r.topics.some((t) => t.toLowerCase().includes(q))
        );
      });
  }, [activeRecordingId, allRecordings, memoryFilter]);

  const handleCopy = async (text: string, field: 'transcript' | 'output' | 'notes') => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleExportMarkdown = () => {
    const sections = [
      `# ${title || 'Recording Session'}`,
      notes?.summary ? `## AI Summary\n${notes.summary}` : '',
      notes?.keyPoints?.length
        ? `## Key Points\n${notes.keyPoints.map((p) => `- ${p}`).join('\n')}`
        : '',
      notes?.actionItems?.length
        ? `## Action Items\n${notes.actionItems.map((a) => `- [ ] ${a}`).join('\n')}`
        : '',
      actionResult?.output
        ? `## ${actionResult.engine === 'antigravity' ? 'Antigravity' : 'Gemini'} Action (${lastActionName})\n${actionResult.output}`
        : '',
      fullTranscript ? `## Full Transcript\n${fullTranscript}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const blob = new Blob([sections], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'recording-session').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      setIsDraggingFiles(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void onAddFiles(e.dataTransfer.files);
      onTabChange('context');
    }
  };

  const handlePasteScreenshot = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void onAddFiles(files);
      onTabChange('context');
    }
  };

  const activeRerunAction =
    actions.find((a) => a.id === rerunActionId) ||
    actions.find((a) => a.id === selectedActionId) ||
    actions[0];

  const displaySteps =
    liveAgentSteps.length > 0 ? liveAgentSteps : actionResult?.steps || [];
  const displayedOutput = actionResult?.output || liveStreamedOutput;

  const handleFollowUpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!followUpText.trim() || isRunningAction) return;
    onAntigravityFollowUp(followUpText.trim());
    setFollowUpText('');
  };

  return (
    <section
      aria-label="Live AI Notes and Triggered Action Workspace"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onPaste={handlePasteScreenshot}
      className={`relative flex flex-col rounded-[24px] border bg-white dark:bg-[#1E1F20] min-h-[440px] transition-colors ${
        isDraggingFiles
          ? 'border-[#0B57D0] dark:border-[#A8C7FA] ring-2 ring-[#0B57D0]/20 dark:ring-[#A8C7FA]/25'
          : 'border-[#E0E3E7] dark:border-[#333537]'
      }`}
    >
      {isDraggingFiles && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center rounded-[24px] bg-[#D3E3FD]/55 dark:bg-[#004A77]/55 backdrop-blur-[1px]">
          <Upload className="h-6 w-6 text-[#0B57D0] dark:text-[#C2E7FF]" />
          <p className="mt-2 font-display text-xs font-semibold text-[#041E49] dark:text-[#C2E7FF]">
            Drop files to attach
          </p>
        </div>
      )}

      {/* Compact Top Studio Header & Material 3 Segmented Tabs */}
      <div className="flex flex-col gap-3 border-b border-[#E0E3E7] dark:border-[#333537] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <input
            type="text"
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder="Untitled recording"
            aria-label="Session title"
            className="w-full bg-transparent font-display text-base font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:outline-none truncate"
          />
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
            <span>{source === 'google_meet' ? 'Meet' : 'Recorder'}</span>
            {wordCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{wordCount} words</span>
              </>
            )}
            {onSelectCategory && (
              <>
                <span aria-hidden="true">·</span>
                {creatingCategoryInline ? (
                  <form
                    onSubmit={(e) => void handleCreateInlineCategory(e)}
                    className="inline-flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={inlineCategoryName}
                      onChange={(e) => setInlineCategoryName(e.target.value)}
                      placeholder="New category..."
                      aria-label="New category name"
                      autoFocus
                      className="w-32 rounded-lg border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] px-2 py-0.5 text-[11px] text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={savingInlineCategory || !inlineCategoryName.trim()}
                      className="rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-2 py-0.5 text-[11px] font-medium text-white dark:text-[#062E6F] disabled:opacity-45 cursor-pointer"
                    >
                      {savingInlineCategory ? '...' : 'Add'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingCategoryInline(false);
                        setInlineCategoryName('');
                      }}
                      className="text-[11px] text-[#747775] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <label className="inline-flex items-center gap-1 text-[11px] text-[#444746] dark:text-[#C4C7C5]">
                    <Tag className="h-3 w-3 text-[#0B57D0] dark:text-[#A8C7FA] shrink-0" />
                    <select
                      aria-label="Meeting category"
                      value={selectedCategoryId}
                      onChange={(e) => {
                        if (e.target.value === '__create_new__') {
                          setCreatingCategoryInline(true);
                          return;
                        }
                        onSelectCategory(e.target.value);
                      }}
                      className="rounded-lg border border-transparent bg-transparent py-0 pr-1 font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:border-[#C4C7C5] dark:hover:border-[#444746] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none cursor-pointer"
                    >
                      <option value="" className="bg-white dark:bg-[#1E1F20]">
                        Uncategorized
                      </option>
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id} className="bg-white dark:bg-[#1E1F20]">
                          {cat.name}
                        </option>
                      ))}
                      {onQuickCreateCategory && (
                        <option value="__create_new__" className="bg-white dark:bg-[#1E1F20]">
                          + New category...
                        </option>
                      )}
                    </select>
                  </label>
                )}
              </>
            )}
          </div>
        </div>

        {/* Interactive Material 3 Segmented Tab Control + Email / Delete Actions */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {!isLiveCapture && hasStudioContent && onDeleteOrClearSession && (
            confirmDeleteSession ? (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={deletingSession}
                  onClick={async () => {
                    setDeletingSession(true);
                    try {
                      await onDeleteOrClearSession();
                      setConfirmDeleteSession(false);
                    } finally {
                      setDeletingSession(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-[#B3261E] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#8C1D18] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {deletingSession ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Trash2 className="h-3 w-3" />
                  )}
                  <span>Confirm</span>
                </button>
                <button
                  type="button"
                  disabled={deletingSession}
                  onClick={() => setConfirmDeleteSession(false)}
                  className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2 py-1 text-xs font-medium text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  if (activeRecordingId) {
                    setConfirmDeleteSession(true);
                  } else {
                    setDeletingSession(true);
                    try {
                      await onDeleteOrClearSession();
                    } finally {
                      setDeletingSession(false);
                    }
                  }
                }}
                aria-label={activeRecordingId ? 'Delete session' : 'Clear session'}
                className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-2.5 py-1 text-xs font-medium text-[#B3261E] dark:text-[#F2B8B5] hover:border-red-300 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{activeRecordingId ? 'Delete' : 'Clear'}</span>
              </button>
            )
          )}

          <button
            type="button"
            disabled={!fullTranscript}
            onClick={onOpenEmailModal}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Mail className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
            <span>Email</span>
          </button>

          <div
            role="tablist"
            aria-label="Session output views"
            className="inline-flex items-center gap-0.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F0F4F9] dark:bg-[#131314] p-0.5 shrink-0"
          >
            {(
              [
                { id: 'notes', label: 'Notes' },
                { id: 'transcript', label: 'Transcript' },
                {
                  id: 'context',
                  label: totalContextCount > 0 ? `Context (${totalContextCount})` : 'Context',
                },
                { id: 'action_output', label: 'Output' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={activeTab === tab.id}
                onClick={() => onTabChange(tab.id)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                    : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Compact Tab Body */}
      <div className="flex-1 p-4">
        {/* TAB 1: AI NOTES */}
        {activeTab === 'notes' && (
          <div className="space-y-4">
            {!notes && !isRefreshingNotes ? (
              <div className="flex flex-col items-center justify-center py-14 text-center">
                <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">No notes yet.</p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                    Summary
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={onRefreshNotes}
                      disabled={isRefreshingNotes || !fullTranscript}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${isRefreshingNotes ? 'animate-spin' : ''}`}
                      />
                      <span>Refresh</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          `${notes?.summary || ''}\n\n${(notes?.keyPoints || [])
                            .map((p) => `- ${p}`)
                            .join('\n')}`,
                          'notes'
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                    >
                      {copiedField === 'notes' ? (
                        <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      <span>{copiedField === 'notes' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>

                {isRefreshingNotes && !notes ? (
                  <div className="space-y-2.5 animate-pulse">
                    <div className="h-3.5 w-5/6 rounded bg-[#E0E3E7] dark:bg-[#282A2C]" />
                    <div className="h-3.5 w-4/6 rounded bg-[#E0E3E7] dark:bg-[#282A2C]" />
                    <div className="h-3.5 w-3/6 rounded bg-[#E0E3E7] dark:bg-[#282A2C]" />
                  </div>
                ) : (
                  <>
                    <p className="text-sm leading-relaxed text-[#1F1F1F] dark:text-[#E3E3E3]">
                      {notes?.summary}
                    </p>

                    <div className="border-t border-[#E0E3E7] dark:border-[#333537] pt-3.5">
                      <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                        Key Points
                      </h3>
                      {notes && notes.keyPoints.length > 0 ? (
                        <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#444746] dark:text-[#C4C7C5]">
                          {notes.keyPoints.map((point, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#747775] dark:bg-[#8E918F]" />
                              <span>{point}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1.5 text-xs text-[#444746] dark:text-[#9AA0A6]">None yet.</p>
                      )}
                    </div>

                    <div className="border-t border-[#E0E3E7] dark:border-[#333537] pt-3.5">
                      <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                        Action Items
                      </h3>
                      {notes && notes.actionItems.length > 0 ? (
                        <ul className="mt-2 space-y-1">
                          {notes.actionItems.map((item, idx) => {
                            const done = Boolean(checkedItems[idx]);
                            return (
                              <li key={idx}>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCheckedItems((prev) => ({ ...prev, [idx]: !prev[idx] }))
                                  }
                                  className="flex w-full items-start gap-2 rounded-lg py-1 text-left text-xs text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] transition-colors cursor-pointer"
                                >
                                  {done ? (
                                    <CheckSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                                  ) : (
                                    <Square className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#747775] dark:text-[#8E918F]" />
                                  )}
                                  <span
                                    className={
                                      done ? 'line-through text-[#747775] dark:text-[#8E918F]' : ''
                                    }
                                  >
                                    {item}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="mt-1.5 text-xs text-[#444746] dark:text-[#9AA0A6]">None.</p>
                      )}
                    </div>

                    {bookmarks.length > 0 && (
                      <div className="border-t border-[#E0E3E7] dark:border-[#333537] pt-3.5">
                        <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                          Marks
                        </h3>
                        <ul className="mt-2 space-y-1 text-xs text-[#444746] dark:text-[#C4C7C5] tabular-nums">
                          {bookmarks.map((mark, idx) => (
                            <li key={idx}>{mark}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB 2: LIVE TRANSCRIPT */}
        {activeTab === 'transcript' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#444746] dark:text-[#9AA0A6]">
                <span>
                  {stage === 'recording'
                    ? 'Live'
                    : source === 'google_meet'
                      ? 'Meet'
                      : 'Transcript'}
                </span>
                {activeSpeaker && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-[#0B57D0] dark:text-[#A8C7FA]">
                      {detectedMeetingApp !== 'none' && detectedMeetingApp !== 'other'
                        ? `${
                            detectedMeetingApp === 'zoom'
                              ? 'Zoom'
                              : detectedMeetingApp === 'google_meet'
                                ? 'Meet'
                                : detectedMeetingApp === 'teams'
                                  ? 'Teams'
                                  : 'Slack'
                          } · `
                        : ''}
                      {activeSpeaker}
                    </span>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(onRenameSpeaker || onChangeBlockSpeaker || onSelectActiveSpeaker) && (
                  <button
                    type="button"
                    onClick={() => setShowSpeakerEditor((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      showSpeakerEditor
                        ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                        : 'border border-[#C4C7C5] dark:border-[#444746] text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
                    }`}
                  >
                    <Users className="h-3 w-3" />
                    <span>
                      Speakers
                      {transcriptSpeakers.length > 0 ? ` (${transcriptSpeakers.length})` : ''}
                    </span>
                  </button>
                )}

                {!isLiveCapture && fullTranscript && onClearTranscript && (
                  confirmClearTranscript ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={clearingTranscript}
                        onClick={async () => {
                          setClearingTranscript(true);
                          try {
                            await onClearTranscript();
                            setConfirmClearTranscript(false);
                          } finally {
                            setClearingTranscript(false);
                          }
                        }}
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
                      onClick={async () => {
                        if (activeRecordingId) {
                          setConfirmClearTranscript(true);
                        } else {
                          setClearingTranscript(true);
                          try {
                            await onClearTranscript();
                          } finally {
                            setClearingTranscript(false);
                          }
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#B3261E] dark:text-[#F2B8B5] hover:border-red-300 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Clear</span>
                    </button>
                  )
                )}
                <button
                  type="button"
                  onClick={() => void handleCopy(fullTranscript, 'transcript')}
                  disabled={!fullTranscript}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  {copiedField === 'transcript' ? (
                    <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedField === 'transcript' ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportMarkdown}
                  disabled={!fullTranscript}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  <Download className="h-3 w-3" />
                  <span>Export</span>
                </button>
              </div>
            </div>

            {/* Live Active Speaker Switcher (during or before recording, or when Speakers panel is open) */}
            {onSelectActiveSpeaker && (isLiveCapture || showSpeakerEditor || availableSpeakers.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-[#444746] dark:text-[#9AA0A6] mr-0.5">
                  {isLiveCapture ? 'Speaking now:' : 'Next speaker:'}
                </span>

                {availableSpeakers.map((name) => {
                  const isActive = activeSpeaker?.toLowerCase() === name.toLowerCase();
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => onSelectActiveSpeaker(isActive ? null : name)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                          : 'border border-[#C4C7C5] dark:border-[#444746] text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}

                {addingSpeakerInline ? (
                  <form
                    onSubmit={handleSubmitNewSpeaker}
                    className="inline-flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={newSpeakerInput}
                      onChange={(e) => setNewSpeakerInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setAddingSpeakerInline(false);
                          setNewSpeakerInput('');
                        }
                      }}
                      placeholder={nextGenericSpeaker}
                      aria-label="New speaker name"
                      autoFocus
                      className="w-28 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] px-2.5 py-0.5 text-[11px] text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-2 py-0.5 text-[11px] font-medium text-white dark:text-[#062E6F] cursor-pointer"
                    >
                      Set
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingSpeakerInline(false);
                        setNewSpeakerInput('');
                      }}
                      aria-label="Cancel add speaker"
                      className="text-[#747775] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3] cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingSpeakerInline(true)}
                    className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#C4C7C5] dark:border-[#444746] px-2.5 py-0.5 text-[11px] font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add speaker</span>
                  </button>
                )}
              </div>
            )}

            {/* Speaker Identification & Bulk Rename Editor Panel */}
            {showSpeakerEditor && (
              <div className="rounded-2xl border border-[#E0E3E7] dark:border-[#333537] bg-[#F8FAFD] dark:bg-[#131314] p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                      Speaker Identification
                    </h4>
                    <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                      Rename speakers across the transcript or click any name below to edit one turn.
                    </p>
                  </div>
                  {unlabeledBlockCount > 0 && onLabelUnlabeledBlocks && (
                    <button
                      type="button"
                      onClick={() =>
                        onLabelUnlabeledBlocks(activeSpeaker || nextGenericSpeaker)
                      }
                      className="rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-2.5 py-1 text-[11px] font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                    >
                      Label {unlabeledBlockCount} unlabeled as{' '}
                      {activeSpeaker || nextGenericSpeaker}
                    </button>
                  )}
                </div>

                {transcriptSpeakers.length === 0 ? (
                  <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                    No speaker labels in this transcript yet. Pick a speaker above before speaking, or click Label on any paragraph below.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C] rounded-xl border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20]">
                    {transcriptSpeakers.map((entry) => {
                      const isRenaming = renamingSpeaker === entry.name;
                      const attendeeSuggestions = (selectedCategory?.regularAttendees || []).filter(
                        (a) => a.toLowerCase() !== entry.name.toLowerCase()
                      );

                      return (
                        <li key={entry.name} className="px-3 py-2 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-display text-xs font-semibold text-[#0B57D0] dark:text-[#A8C7FA] truncate">
                                {entry.name}
                              </span>
                              <span className="text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                                {entry.turnCount} {entry.turnCount === 1 ? 'turn' : 'turns'}
                              </span>
                            </div>

                            {!isRenaming ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingSpeaker(entry.name);
                                  setRenameDraft(entry.name);
                                }}
                                className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-0.5 text-[11px] font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
                              >
                                <Pencil className="h-3 w-3" />
                                <span>Rename</span>
                              </button>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <input
                                  type="text"
                                  value={renameDraft}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      setRenamingSpeaker(null);
                                      setRenameDraft('');
                                    } else if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleCommitSpeakerRename(entry.name);
                                    }
                                  }}
                                  placeholder="e.g. John"
                                  aria-label={`Rename ${entry.name}`}
                                  autoFocus
                                  className="w-36 rounded-lg border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-2 py-0.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={!sanitizeSpeakerName(renameDraft)}
                                  onClick={() => handleCommitSpeakerRename(entry.name)}
                                  className="rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-2.5 py-0.5 text-[11px] font-medium text-white dark:text-[#062E6F] disabled:opacity-45 cursor-pointer"
                                >
                                  Apply
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenamingSpeaker(null);
                                    setRenameDraft('');
                                  }}
                                  className="text-[11px] text-[#747775] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            )}
                          </div>

                          {isRenaming && attendeeSuggestions.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="text-[11px] text-[#747775] dark:text-[#9AA0A6] mr-1">
                                Regular attendees:
                              </span>
                              {attendeeSuggestions.map((attendee) => (
                                <button
                                  key={attendee}
                                  type="button"
                                  onClick={() => {
                                    onRenameSpeaker?.(entry.name, attendee);
                                    setRenamingSpeaker(null);
                                    setRenameDraft('');
                                  }}
                                  className="rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-2 py-0.5 text-[11px] font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:border-[#0B57D0] dark:hover:border-[#A8C7FA] hover:text-[#0B57D0] dark:hover:text-[#A8C7FA] cursor-pointer"
                                >
                                  {attendee}
                                </button>
                              ))}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            <TranscriptView
              transcript={transcript}
              interimTranscript={interimTranscript}
              activeSpeaker={activeSpeaker}
              editable={Boolean(onRenameSpeaker || onChangeBlockSpeaker)}
              availableSpeakers={availableSpeakers}
              onRenameSpeaker={onRenameSpeaker}
              onChangeBlockSpeaker={onChangeBlockSpeaker}
            />
          </div>
        )}

        {/* TAB 3: CONTEXT (FILES & PAST SESSIONS) */}
        {activeTab === 'context' && (
          <div className="space-y-4">
            {/* Files & Screenshots */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                  Files
                </h3>
                <button
                  type="button"
                  onClick={() => filePickerRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                >
                  <Paperclip className="h-3 w-3 text-[#0B57D0] dark:text-[#A8C7FA]" />
                  <span>Attach</span>
                </button>
                <input
                  ref={filePickerRef}
                  type="file"
                  multiple
                  accept="image/*,.pdf,.txt,.md,.csv,.json,.yaml,.yml,.js,.ts,.tsx,.py,.sql,.html,.css,.log"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      void onAddFiles(e.target.files);
                      e.target.value = '';
                    }
                  }}
                  className="hidden"
                />
              </div>

              {attachments.length === 0 ? (
                <button
                  type="button"
                  onClick={() => filePickerRef.current?.click()}
                  className="flex w-full flex-col items-center justify-center rounded-2xl border border-dashed border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-4 py-4 text-center hover:border-[#0B57D0] dark:hover:border-[#A8C7FA] transition-colors cursor-pointer"
                >
                  <Upload className="h-4 w-4 text-[#747775] dark:text-[#9AA0A6]" />
                  <span className="mt-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
                    Add files or paste image
                  </span>
                </button>
              ) : (
                <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {attachments.map((att) => (
                    <li
                      key={att.id}
                      className="flex items-center gap-2.5 rounded-xl border border-[#E0E3E7] dark:border-[#333537] bg-[#F8FAFD] dark:bg-[#282A2C] p-2"
                    >
                      {att.kind === 'image' && att.previewUrl ? (
                        <img
                          src={att.previewUrl}
                          alt={att.name}
                          className="h-9 w-9 rounded-lg object-cover border border-[#E0E3E7] dark:border-[#3C4043] shrink-0"
                        />
                      ) : att.kind === 'pdf' ? (
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 shrink-0">
                          <FileText className="h-4 w-4" />
                        </div>
                      ) : att.kind === 'image' ? (
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#D3E3FD] dark:bg-[#004A77] text-[#0B57D0] dark:text-[#C2E7FF] shrink-0">
                          <ImageIcon className="h-4 w-4" />
                        </div>
                      ) : (
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#E0E3E7] dark:bg-[#333537] text-[#444746] dark:text-[#C4C7C5] shrink-0">
                          <FileCode2 className="h-4 w-4" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] truncate">
                          {att.name}
                        </p>
                        <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                          {att.kind.toUpperCase()} · {formatFileSize(att.sizeBytes)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveAttachment(att.id)}
                        aria-label={`Remove ${att.name}`}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#747775] dark:text-[#9AA0A6] hover:bg-[#E0E3E7] dark:hover:bg-[#333537] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3] cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {attachmentWarning && (
                <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">
                  {attachmentWarning}
                </p>
              )}
            </div>

            {/* Past Sessions */}
            <div className="border-t border-[#E0E3E7] dark:border-[#333537] pt-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                  Past Sessions
                </h3>

                <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoIncludeMemory}
                    onChange={(e) => onToggleAutoIncludeMemory(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[#C4C7C5] dark:border-[#444746] accent-[#0B57D0] dark:accent-[#A8C7FA]"
                  />
                  <span>Auto-link</span>
                </label>
              </div>

              {resolvedMemorySessions.length > 0 && (
                <div className="rounded-xl border border-[#E0E3E7] dark:border-[#333537] bg-[#F8FAFD] dark:bg-[#131314] p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-[#444746] dark:text-[#9AA0A6]">
                    <span className="font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">Linked</span>
                    <span className="tabular-nums">{resolvedMemorySessions.length}</span>
                  </div>
                  <ul className="space-y-1">
                    {resolvedMemorySessions.map(({ session, reason, matchedTerms }) => (
                      <li
                        key={session.id}
                        className="flex items-center justify-between gap-2 text-xs text-[#444746] dark:text-[#C4C7C5]"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
                            {session.title}
                          </span>
                          <span className="mx-1.5 text-[#747775]">·</span>
                          <span className="text-[#444746] dark:text-[#9AA0A6]">
                            {reason === 'pinned'
                              ? 'Pinned'
                              : matchedTerms && matchedTerms.length > 0
                                ? matchedTerms.join(', ')
                                : 'Recent'}
                          </span>
                        </div>
                        {reason === 'pinned' && (
                          <button
                            type="button"
                            onClick={() => onTogglePinMemory(session.id)}
                            className="text-[11px] text-[#0B57D0] dark:text-[#A8C7FA] hover:underline cursor-pointer shrink-0"
                          >
                            Unpin
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {allRecordings.filter((r) => r.id !== activeRecordingId).length === 0 ? (
                <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">No past sessions yet.</p>
              ) : (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#747775] dark:text-[#9AA0A6]" />
                    <input
                      type="search"
                      value={memoryFilter}
                      onChange={(e) => setMemoryFilter(e.target.value)}
                      placeholder="Filter sessions..."
                      className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] py-1.5 pl-8.5 pr-3 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                    />
                  </div>
                  <ul className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C] rounded-xl border border-[#E0E3E7] dark:border-[#333537] max-h-40 overflow-y-auto">
                    {selectablePastSessions.slice(0, 12).map((rec) => {
                      const isPinned = pinnedMemoryIds.includes(rec.id);
                      return (
                        <li
                          key={rec.id}
                          className="flex items-center justify-between gap-3 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] truncate">
                              {rec.title}
                            </p>
                            <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                              {rec.source === 'google_meet' ? 'Meet' : 'Recorder'} ·{' '}
                              {new Date(rec.createdAtMs).toLocaleDateString([], {
                                month: 'short',
                                day: 'numeric',
                              })}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onTogglePinMemory(rec.id)}
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
                              isPinned
                                ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                                : 'border border-[#C4C7C5] dark:border-[#444746] text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
                            }`}
                          >
                            <Pin className="h-3 w-3" />
                            <span>{isPinned ? 'Pinned' : 'Pin'}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: ACTION OUTPUT */}
        {activeTab === 'action_output' && (
          <div className="space-y-3.5">
            {/* Run Action Bar */}
            <div className="flex flex-col gap-2 border-b border-[#E0E3E7] dark:border-[#333537] pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-1 items-center gap-2">
                <select
                  aria-label="Choose action"
                  value={activeRerunAction?.id || ''}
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
                  disabled={!fullTranscript || isRunningAction || !activeRerunAction}
                  onClick={() => activeRerunAction && onRunAction(activeRerunAction)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isRunningAction ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  <span>Run</span>
                </button>
              </div>

              {displayedOutput && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopy(displayedOutput, 'output')}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                  >
                    {copiedField === 'output' ? (
                      <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedField === 'output' ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportMarkdown}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                  >
                    <Download className="h-3 w-3" />
                    <span>Export</span>
                  </button>
                </div>
              )}
            </div>

            {isRunningAction && !displayedOutput ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#444746] dark:text-[#9AA0A6]">
                <Loader2 className="h-4 w-4 animate-spin text-[#0B57D0] dark:text-[#A8C7FA]" />
                <span>Working…</span>
              </div>
            ) : displayedOutput ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#444746] dark:text-[#9AA0A6]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
                      {lastActionName}
                    </span>
                    {actionResult?.executedAt && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {new Date(actionResult.executedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </>
                    )}
                    {actionResult?.webhookResult && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            actionResult.webhookResult.sent
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }
                        >
                          {actionResult.webhookResult.sent
                            ? 'Webhook sent'
                            : actionResult.webhookResult.error}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div
                  className={`rounded-2xl bg-[#F8FAFD] dark:bg-[#131314] border border-[#E0E3E7] dark:border-[#282A2C] p-4 text-sm leading-relaxed text-[#1F1F1F] dark:text-[#E3E3E3] whitespace-pre-wrap max-h-[340px] overflow-y-auto ${
                    displayedOutput.trim().startsWith('{') ? 'font-mono text-xs' : ''
                  }`}
                >
                  {displayedOutput}
                </div>

                {displaySteps.length > 0 && (
                  <details className="rounded-xl border border-[#E0E3E7] dark:border-[#333537] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-2 text-xs text-[#444746] dark:text-[#9AA0A6]">
                    <summary className="cursor-pointer font-medium text-[#1F1F1F] dark:text-[#C4C7C5]">
                      Steps ({displaySteps.length})
                    </summary>
                    <ul className="mt-2 space-y-1 max-h-28 overflow-y-auto">
                      {displaySteps.map((step) => (
                        <li key={step.id} className="flex items-start gap-2">
                          <span className="font-medium text-[#1F1F1F] dark:text-[#E3E3E3] shrink-0">
                            {step.label}:
                          </span>
                          <span className="truncate">{step.detail || 'Done'}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                {/* Multi-turn Follow-Up Bar */}
                {actionResult?.engine === 'antigravity' && actionResult.interactionId && (
                  <form
                    onSubmit={handleFollowUpSubmit}
                    className="flex items-center gap-2 border-t border-[#E0E3E7] dark:border-[#333537] pt-3"
                  >
                    <input
                      type="text"
                      value={followUpText}
                      onChange={(e) => setFollowUpText(e.target.value)}
                      disabled={isRunningAction}
                      placeholder="Ask a follow-up..."
                      className="flex-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] px-3.5 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={isRunningAction || !followUpText.trim()}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {isRunningAction ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      <span>Send</span>
                    </button>
                  </form>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-14 text-center">
                <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">No output yet.</p>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
