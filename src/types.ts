export type TriggerMode = 'auto_after_stop' | 'manual_confirm';

export type ActionEngine = 'gemini' | 'antigravity';

export type ActionOutputFormat =
  | 'structured_brief'
  | 'email_draft'
  | 'task_checklist'
  | 'json_payload';

export type RecordingStatus = 'saved' | 'action_dispatched' | 'archived';

export type TranscriptSource = 'google_recorder' | 'google_meet';

export interface TriggeredAction {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  engine: ActionEngine;
  geminiPrompt: string;
  triggerMode: TriggerMode;
  outputFormat: ActionOutputFormat;
  webhookUrl: string;
  isDefault: boolean;
  runCount: number;
  createdAtMs: number;
  updatedAtMs: number;
  isStarter?: boolean;
}

export interface ExtractedNotes {
  suggestedTitle: string;
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  topics: string[];
}

export interface AgentWorkStep {
  id: string;
  type: 'thought' | 'tool_call' | 'tool_result' | 'output' | 'status';
  label: string;
  detail?: string;
}

export interface ActionExecutionResult {
  output: string;
  summaryLine: string;
  model: string;
  engine: ActionEngine;
  executedAt: string;
  interactionId?: string;
  environmentId?: string;
  steps?: AgentWorkStep[];
  webhookResult?: {
    sent: boolean;
    statusCode?: number;
    error?: string;
  };
}

export interface MeetingCategory {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  regularAttendees: string[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CategoryPromiseItem {
  owner: string;
  commitment: string;
  sourceTitle: string;
  timeframe?: string;
}

export interface CategoryActionSummaryItem {
  item: string;
  owner?: string;
  sourceTitle?: string;
}

export interface CategoryBriefing {
  categoryId: string;
  overview: string;
  recentTopics: string[];
  actionItems: CategoryActionSummaryItem[];
  promises: CategoryPromiseItem[];
  sessionCount: number;
  generatedAtMs: number;
  model: string;
}

export interface SpeakerProfile {
  id: string;
  ownerId: string;
  name: string;
  role: string;
  company: string;
  email: string;
  notes: string;
  aliases: string[];
  categoryIds: string[];
  isSelf?: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SpeakerPromiseRecord {
  id: string;
  direction: 'by_speaker' | 'to_speaker';
  speakerName: string;
  counterparty: string;
  commitment: string;
  timeframe?: string;
  sourceSessionId: string;
  sourceTitle: string;
  categoryName?: string;
  createdAtMs: number;
}

export interface DeterministicSpeakerSummary {
  speakerName: string;
  sessionCount: number;
  totalTurns: number;
  totalWords: number;
  lastSpokeAtMs: number | null;
  connectedCategories: Array<{ id: string; name: string; sessionCount: number; linkedInProfile: boolean }>;
  recentTopics: Array<{ label: string; count: number }>;
  promisesBySpeaker: SpeakerPromiseRecord[];
  promisesToSpeaker: SpeakerPromiseRecord[];
  actionItemsMentioningSpeaker: Array<{
    item: string;
    sourceSessionId: string;
    sourceTitle: string;
    createdAtMs: number;
  }>;
  recentSessions: Array<{
    sessionId: string;
    title: string;
    categoryId?: string;
    categoryName?: string;
    createdAtMs: number;
    turnCount: number;
    wordCount: number;
    keyExcerpt: string;
  }>;
}

export interface RecordingSession {
  id: string;
  ownerId: string;
  source: TranscriptSource;
  title: string;
  categoryId?: string;
  categoryName?: string;
  durationSec: number;
  transcript: string;
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  topics: string[];
  bookmarks: string[];
  status: RecordingStatus;
  triggeredActionId: string;
  triggeredActionName: string;
  actionOutput: string;
  actionSummaryLine: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface MeetTranscriptItem {
  id: string;
  title: string;
  createdTime: string;
  kind: 'drive_doc' | 'meet_transcript';
  fileId?: string;
  transcriptName?: string;
  webViewLink?: string;
}

export interface DriveRecorderItem {
  id: string;
  name: string;
  mimeType: string;
  kind: 'google_doc' | 'text' | 'audio';
  modifiedTime: string;
  sizeBytes?: number;
  webViewLink?: string;
}

export interface ContextAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'pdf' | 'text';
  base64Data?: string;
  textContent?: string;
  previewUrl?: string;
}

export interface MemorySessionContext {
  id: string;
  title: string;
  source: TranscriptSource;
  createdAtMs: number;
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  topics: string[];
  transcriptExcerpt: string;
}

export interface MemorySearchResult {
  answer: string;
  citations: Array<{
    sessionId: string;
    title: string;
    relevance: string;
  }>;
  openCommitments: string[];
  suggestedSessionIds: string[];
}

export type WidgetSize = 'compact' | 'expanded';

export type PipelineStage =
  | 'idle'
  | 'recording'
  | 'paused'
  | 'transcribing'
  | 'extracting_notes'
  | 'routing'
  | 'awaiting_confirm'
  | 'running_action'
  | 'completed'
  | 'error';

export type RoutingDeliveryMode = 'auto_send' | 'confirm_one_tap';

export interface SmartRoutingRule {
  id: string;
  name: string;
  description: string;
  destinationEmail: string;
  actionId?: string;
  enabled: boolean;
}

export interface SmartRoutingDecision {
  matchedRuleId: string | null;
  matchedRuleName: string;
  destinationEmail: string;
  actionId?: string;
  confidence: number;
  shouldRoute: boolean;
  probabilities: Record<string, number>;
  model: string;
}

export type MeetingAppKind = 'zoom' | 'google_meet' | 'teams' | 'slack' | 'other' | 'none';

export interface ScreenSpeakerDetection {
  activeSpeaker: string | null;
  visibleParticipants: string[];
  meetingApp: MeetingAppKind;
  confidence: number;
  model: string;
}

export interface DesktopCaptureSource {
  id: string;
  name: string;
  kind: 'window' | 'screen';
  isMeetingApp: boolean;
}

