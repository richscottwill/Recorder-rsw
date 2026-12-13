import type {
  ActionExecutionResult,
  AgentWorkStep,
  CategoryBriefing,
  ContextAttachment,
  DriveRecorderItem,
  ExtractedNotes,
  MeetTranscriptItem,
  MemorySearchResult,
  MemorySessionContext,
  RecordingSession,
  ScreenSpeakerDetection,
  SmartRoutingDecision,
  SmartRoutingRule,
  TriggeredAction,
} from '../types';

export type ContextAttachmentWire = Pick<
  ContextAttachment,
  'name' | 'mimeType' | 'kind' | 'base64Data' | 'textContent'
>;

export function serializeAttachmentsForApi(
  attachments?: ContextAttachment[]
): ContextAttachmentWire[] | undefined {
  if (!attachments || attachments.length === 0) return undefined;
  return attachments.map((a) => ({
    name: a.name,
    mimeType: a.mimeType,
    kind: a.kind,
    base64Data: a.base64Data,
    textContent: a.textContent,
  }));
}

async function parseJsonResponse<T>(resp: Response): Promise<T> {
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg =
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed with status ${resp.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export async function transcribeAudioBlob(
  audioBase64: string,
  mimeType: string
): Promise<{ transcript: string; model: string }> {
  const resp = await fetch('/api/transcribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audioBase64, mimeType }),
  });
  return parseJsonResponse<{ transcript: string; model: string }>(resp);
}

export async function extractAiNotes(params: {
  transcript: string;
  bookmarks?: string[];
  isFinal?: boolean;
  memorySessions?: MemorySessionContext[];
  attachments?: ContextAttachment[];
}): Promise<ExtractedNotes & { model: string }> {
  const resp = await fetch('/api/notes/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...params,
      attachments: serializeAttachmentsForApi(params.attachments),
    }),
  });
  return parseJsonResponse<ExtractedNotes & { model: string }>(resp);
}

export async function runTriggeredActionApi(params: {
  transcript: string;
  title: string;
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  memorySessions?: MemorySessionContext[];
  attachments?: ContextAttachment[];
  action: Pick<TriggeredAction, 'name' | 'geminiPrompt' | 'outputFormat' | 'webhookUrl'>;
}): Promise<ActionExecutionResult> {
  const resp = await fetch('/api/actions/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...params,
      attachments: serializeAttachmentsForApi(params.attachments),
    }),
  });
  return parseJsonResponse<ActionExecutionResult>(resp);
}

export async function runAntigravityActionStream(
  params: {
    transcript?: string;
    title?: string;
    summary?: string;
    keyPoints?: string[];
    actionItems?: string[];
    memorySessions?: MemorySessionContext[];
    attachments?: ContextAttachment[];
    action?: Pick<TriggeredAction, 'name' | 'geminiPrompt' | 'outputFormat' | 'webhookUrl'>;
    followUpPrompt?: string;
    previousInteractionId?: string;
    previousEnvironmentId?: string;
  },
  callbacks: {
    onStep?: (step: AgentWorkStep) => void;
    onDelta?: (text: string) => void;
  }
): Promise<ActionExecutionResult> {
  const resp = await fetch('/api/antigravity/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...params,
      attachments: serializeAttachmentsForApi(params.attachments),
    }),
  });

  if (!resp.ok || !resp.body) {
    const errData = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(errData.error || `Antigravity request failed (${resp.status})`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: ActionExecutionResult | null = null;
  let streamError: string | null = null;

  const processEventBlock = (block: string) => {
    const lines = block.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    try {
      const payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
      if (eventName === 'step') {
        callbacks.onStep?.(payload as unknown as AgentWorkStep);
      } else if (eventName === 'delta' && typeof payload.text === 'string') {
        callbacks.onDelta?.(payload.text);
      } else if (eventName === 'done') {
        finalResult = payload as unknown as ActionExecutionResult;
      } else if (eventName === 'error' && typeof payload.error === 'string') {
        streamError = payload.error;
      }
    } catch {
      // Ignore malformed SSE chunk
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';
    for (const part of parts) {
      if (part.trim()) processEventBlock(part);
    }
  }
  if (buffer.trim()) processEventBlock(buffer);

  if (streamError) {
    throw new Error(streamError);
  }
  if (!finalResult) {
    throw new Error('Antigravity stream ended without a completed result.');
  }
  return finalResult;
}

export async function querySessionMemory(params: {
  query: string;
  sessions: MemorySessionContext[];
}): Promise<MemorySearchResult> {
  const resp = await fetch('/api/memory/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonResponse<MemorySearchResult>(resp);
}

export async function classifyRoutingDestination(params: {
  transcript: string;
  title?: string;
  summary?: string;
  topics?: string[];
  rules: SmartRoutingRule[];
}): Promise<SmartRoutingDecision> {
  const resp = await fetch('/api/routing/classify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonResponse<SmartRoutingDecision>(resp);
}

export async function detectSpeakerFromScreen(params: {
  imageBase64: string;
  mimeType?: string;
  knownParticipants?: string[];
}): Promise<ScreenSpeakerDetection> {
  const resp = await fetch('/api/vision/detect-speaker', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonResponse<ScreenSpeakerDetection>(resp);
}

export async function listGoogleMeetTranscripts(
  accessToken: string
): Promise<{ items: MeetTranscriptItem[]; warnings: string[] }> {
  const resp = await fetch('/api/workspace/meet-transcripts', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return parseJsonResponse<{ items: MeetTranscriptItem[]; warnings: string[] }>(resp);
}

export async function importGoogleMeetTranscript(
  accessToken: string,
  item: Pick<MeetTranscriptItem, 'fileId' | 'transcriptName' | 'title'>
): Promise<{ title: string; transcript: string }> {
  const resp = await fetch('/api/workspace/meet-transcripts/import', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(item),
  });
  return parseJsonResponse<{ title: string; transcript: string }>(resp);
}

export interface DriveFolderItem {
  id: string;
  name: string;
  modifiedTime: string;
  webViewLink?: string;
}

export async function listDriveFolders(
  accessToken: string,
  q?: string
): Promise<{ folders: DriveFolderItem[] }> {
  const params = new URLSearchParams();
  if (q?.trim()) params.set('q', q.trim());
  const qs = params.toString();
  const resp = await fetch(`/api/workspace/drive/folders${qs ? `?${qs}` : ''}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return parseJsonResponse<{ folders: DriveFolderItem[] }>(resp);
}

export async function listDriveRecorderFiles(
  accessToken: string,
  options?: { q?: string; filter?: 'all' | 'docs' | 'audio'; folderId?: string }
): Promise<{ items: DriveRecorderItem[] }> {
  const params = new URLSearchParams();
  if (options?.q?.trim()) params.set('q', options.q.trim());
  if (options?.filter && options.filter !== 'all') params.set('filter', options.filter);
  if (options?.folderId?.trim()) params.set('folderId', options.folderId.trim());
  const qs = params.toString();
  const resp = await fetch(`/api/workspace/drive/recorder-files${qs ? `?${qs}` : ''}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return parseJsonResponse<{ items: DriveRecorderItem[] }>(resp);
}

export async function importDriveRecorderFile(
  accessToken: string,
  item: Pick<DriveRecorderItem, 'id' | 'mimeType' | 'name'>
): Promise<{ title: string; transcript: string; transcribedFromAudio: boolean }> {
  const resp = await fetch('/api/workspace/drive/import', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fileId: item.id,
      mimeType: item.mimeType,
      name: item.name,
    }),
  });
  return parseJsonResponse<{ title: string; transcript: string; transcribedFromAudio: boolean }>(
    resp
  );
}

export async function sendTranscriptEmail(
  accessToken: string,
  payload: { to: string; subject: string; body: string }
): Promise<{ sent: boolean; messageId: string | null; to: string }> {
  const resp = await fetch('/api/workspace/gmail/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ sent: boolean; messageId: string | null; to: string }>(resp);
}

export async function extractContextFileText(payload: {
  name: string;
  mimeType: string;
  base64Data: string;
}): Promise<{ textContent: string; model: string }> {
  const resp = await fetch('/api/context/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ textContent: string; model: string }>(resp);
}

export interface SourceBridgeStatus {
  hasToken: boolean;
  tokenPreview: string | null;
  tokenCreatedAtMs: number | null;
  lastSyncedAtMs: number | null;
  lastPulledAtMs: number | null;
  recordingsCount: number;
  contextFilesCount: number;
  actionsCount?: number;
  routingRulesCount?: number;
  baseUrl: string;
}

export interface IngestedSourceSession {
  id: string;
  source: 'google_recorder' | 'google_meet';
  title: string;
  durationSec: number;
  transcript: string;
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  topics: string[];
  bookmarks: string[];
  status: string;
  triggeredActionName: string;
  actionOutput: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export async function fetchSourceStatus(idToken: string): Promise<SourceBridgeStatus> {
  const resp = await fetch('/api/source/status', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  return parseJsonResponse<SourceBridgeStatus>(resp);
}

export async function generateSourceToken(idToken: string): Promise<{
  token: string;
  tokenPreview: string;
  tokenCreatedAtMs: number;
  baseUrl: string;
}> {
  const resp = await fetch('/api/source/token', {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  return parseJsonResponse<{
    token: string;
    tokenPreview: string;
    tokenCreatedAtMs: number;
    baseUrl: string;
  }>(resp);
}

export async function revokeSourceToken(idToken: string): Promise<{ revoked: boolean }> {
  const resp = await fetch('/api/source/token', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  return parseJsonResponse<{ revoked: boolean }>(resp);
}

export async function syncSourceIndex(
  idToken: string,
  payload: {
    recordings?: IngestedSourceSession[];
    contextFiles?: Array<{
      id: string;
      name: string;
      mimeType: string;
      kind: 'text' | 'pdf' | 'image';
      sizeBytes: number;
      textContent: string;
    }>;
    actions?: Array<{
      id: string;
      name: string;
      description: string;
      engine: 'gemini' | 'antigravity';
      geminiPrompt: string;
      outputFormat: string;
      isDefault: boolean;
    }>;
    routingRules?: Array<{
      id: string;
      name: string;
      description: string;
      destinationEmail: string;
      actionId?: string;
      enabled: boolean;
    }>;
    ackIngestedIds?: string[];
  }
): Promise<{
  synced: boolean;
  recordingsCount: number;
  contextFilesCount: number;
  actionsCount: number;
  routingRulesCount: number;
  lastSyncedAtMs: number;
  pendingIngestedSessions?: IngestedSourceSession[];
}> {
  const resp = await fetch('/api/source/sync', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{
    synced: boolean;
    recordingsCount: number;
    contextFilesCount: number;
    actionsCount: number;
    routingRulesCount: number;
    lastSyncedAtMs: number;
    pendingIngestedSessions?: IngestedSourceSession[];
  }>(resp);
}

export async function testMcpConnection(bearerToken: string): Promise<{
  toolNames: string[];
  recordingsCount: number;
}> {
  const listResp = await fetch('/api/mcp', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  const listJson = await parseJsonResponse<{
    result?: { tools?: Array<{ name: string }> };
    error?: { message?: string };
  }>(listResp);
  if (listJson.error) {
    throw new Error(listJson.error.message || 'MCP tools/list failed.');
  }
  const toolNames = (listJson.result?.tools || []).map((t) => t.name);

  const callResp = await fetch('/api/mcp', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'list_recordings', arguments: { limit: 5 } },
    }),
  });
  const callJson = await parseJsonResponse<{
    result?: { content?: Array<{ text?: string }> };
    error?: { message?: string };
  }>(callResp);
  if (callJson.error) {
    throw new Error(callJson.error.message || 'MCP list_recordings failed.');
  }
  let recordingsCount = 0;
  try {
    const parsed = JSON.parse(callJson.result?.content?.[0]?.text || '{}') as { total?: number };
    recordingsCount = typeof parsed.total === 'number' ? parsed.total : 0;
  } catch {
    recordingsCount = 0;
  }

  return { toolNames, recordingsCount };
}

export async function fetchCalendarIcsViaProxy(
  url: string
): Promise<{ icsText: string; fetchedAtMs: number }> {
  const resp = await fetch('/api/calendar/ics-proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  return parseJsonResponse<{ icsText: string; fetchedAtMs: number }>(resp);
}

export async function generateCategoryBriefingApi(params: {
  categoryId: string;
  categoryName: string;
  description: string;
  regularAttendees: string[];
  sessions: Array<
    Pick<
      RecordingSession,
      'id' | 'title' | 'createdAtMs' | 'summary' | 'keyPoints' | 'actionItems' | 'topics' | 'transcript'
    >
  >;
}): Promise<CategoryBriefing> {
  const resp = await fetch('/api/categories/briefing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonResponse<CategoryBriefing>(resp);
}


