import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type express from 'express';
import { ThinkingLevel, Type, type GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const DATA_DIR = path.resolve(__dirname, '..', '.data');
const INDEX_FILE = path.resolve(DATA_DIR, 'source-index.json');
const FIREBASE_CONFIG_PATH = path.resolve(__dirname, '..', 'firebase-applet-config.json');

interface FirebaseWebConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

export interface SourceBridgeGeminiDeps {
  ai: GoogleGenAI;
  liveAi: GoogleGenAI;
  formatApiError: (err: unknown) => { status: number; message: string };
}

export interface IndexedRecording {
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

export interface IndexedContextFile {
  id: string;
  name: string;
  mimeType: string;
  kind: 'text' | 'pdf' | 'image';
  sizeBytes: number;
  textContent: string;
}

export interface IndexedTriggeredAction {
  id: string;
  name: string;
  description: string;
  engine: 'gemini' | 'antigravity';
  geminiPrompt: string;
  outputFormat: 'structured_brief' | 'email_draft' | 'task_checklist' | 'json_payload';
  isDefault: boolean;
}

export interface IndexedRoutingRule {
  id: string;
  name: string;
  description: string;
  destinationEmail: string;
  actionId?: string;
  enabled: boolean;
}

interface UserSourceRecord {
  uid: string;
  email: string;
  displayName: string;
  tokenHash: string | null;
  tokenPreview: string | null;
  tokenCreatedAtMs: number | null;
  lastSyncedAtMs: number | null;
  lastPulledAtMs: number | null;
  recordings: IndexedRecording[];
  contextFiles: IndexedContextFile[];
  triggeredActions: IndexedTriggeredAction[];
  routingRules: IndexedRoutingRule[];
  pendingIngestedIds: string[];
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  displayName: string;
}

function loadFirebaseConfig(): FirebaseWebConfig | null {
  try {
    const raw = fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<FirebaseWebConfig>;
    if (parsed.projectId && parsed.apiKey) {
      return {
        projectId: String(parsed.projectId),
        apiKey: String(parsed.apiKey),
        firestoreDatabaseId: parsed.firestoreDatabaseId
          ? String(parsed.firestoreDatabaseId)
          : '(default)',
      };
    }
  } catch {
    // Config missing
  }
  return null;
}

const firebaseConfig = loadFirebaseConfig();

// In-memory store keyed by verified uid (Map avoids prototype pollution)
const userStore = new Map<string, UserSourceRecord>();

function loadPersistedIndex(): void {
  try {
    if (!fs.existsSync(INDEX_FILE)) return;
    const raw = fs.readFileSync(INDEX_FILE, 'utf8');
    const parsed = JSON.parse(raw) as { users?: Record<string, UserSourceRecord> };
    if (!parsed || typeof parsed.users !== 'object' || !parsed.users) return;
    for (const [uid, rec] of Object.entries(parsed.users)) {
      if (!SAFE_ID_REGEX.test(uid) || !rec || typeof rec !== 'object') continue;
      userStore.set(uid, {
        uid,
        email: typeof rec.email === 'string' ? rec.email.slice(0, 254) : '',
        displayName: typeof rec.displayName === 'string' ? rec.displayName.slice(0, 120) : '',
        tokenHash:
          typeof rec.tokenHash === 'string' && /^[a-f0-9]{64}$/.test(rec.tokenHash)
            ? rec.tokenHash
            : null,
        tokenPreview: typeof rec.tokenPreview === 'string' ? rec.tokenPreview.slice(0, 32) : null,
        tokenCreatedAtMs: typeof rec.tokenCreatedAtMs === 'number' ? rec.tokenCreatedAtMs : null,
        lastSyncedAtMs: typeof rec.lastSyncedAtMs === 'number' ? rec.lastSyncedAtMs : null,
        lastPulledAtMs: typeof rec.lastPulledAtMs === 'number' ? rec.lastPulledAtMs : null,
        recordings: Array.isArray(rec.recordings) ? rec.recordings.slice(0, 50) : [],
        contextFiles: Array.isArray(rec.contextFiles) ? rec.contextFiles.slice(0, 20) : [],
        triggeredActions: Array.isArray(rec.triggeredActions)
          ? rec.triggeredActions.slice(0, 30)
          : [],
        routingRules: Array.isArray(rec.routingRules) ? rec.routingRules.slice(0, 25) : [],
        pendingIngestedIds: Array.isArray(rec.pendingIngestedIds)
          ? rec.pendingIngestedIds.filter((x) => typeof x === 'string' && SAFE_ID_REGEX.test(x)).slice(0, 25)
          : [],
      });
    }
  } catch {
    // Start clean if file is corrupt or unreadable
  }
}

function persistIndex(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    }
    const obj: Record<string, UserSourceRecord> = {};
    for (const [uid, rec] of userStore.entries()) {
      obj[uid] = rec;
    }
    const tmpFile = path.resolve(DATA_DIR, `source-index.${process.pid}.tmp`);
    fs.writeFileSync(tmpFile, JSON.stringify({ version: 2, users: obj }), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpFile, INDEX_FILE);
  } catch {
    // Non-fatal persistence error; in-memory state remains active
  }
}

loadPersistedIndex();

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length !== 64) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function extractBearer(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length >= 16 && token.length <= 4096 ? token : null;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser | null> {
  if (!firebaseConfig?.apiKey) return null;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        displayName?: string;
      }>;
    };
    const u = data.users?.[0];
    if (!u || !u.localId || !SAFE_ID_REGEX.test(u.localId)) return null;
    if (u.emailVerified !== true) return null;
    return {
      uid: u.localId,
      email: typeof u.email === 'string' ? u.email.slice(0, 254) : '',
      displayName: typeof u.displayName === 'string' ? u.displayName.slice(0, 120) : '',
    };
  } catch {
    return null;
  }
}

function getOrCreateUserRecord(user: VerifiedFirebaseUser): UserSourceRecord {
  const existing = userStore.get(user.uid);
  if (existing) {
    existing.email = user.email || existing.email;
    existing.displayName = user.displayName || existing.displayName;
    return existing;
  }
  const fresh: UserSourceRecord = {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    tokenHash: null,
    tokenPreview: null,
    tokenCreatedAtMs: null,
    lastSyncedAtMs: null,
    lastPulledAtMs: null,
    recordings: [],
    contextFiles: [],
    triggeredActions: [],
    routingRules: [],
    pendingIngestedIds: [],
  };
  userStore.set(user.uid, fresh);
  return fresh;
}

function fromFirestoreVal(val: Record<string, unknown> | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return String(val.stringValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('timestampValue' in val) return Date.parse(String(val.timestampValue)) || Date.now();
  if ('arrayValue' in val) {
    const arr = (val.arrayValue as { values?: Array<Record<string, unknown>> })?.values;
    return Array.isArray(arr) ? arr.map((v) => fromFirestoreVal(v)) : [];
  }
  return undefined;
}

async function fetchFirestoreFallback(
  idToken: string,
  uid: string
): Promise<{ recordings: IndexedRecording[]; contextFiles: IndexedContextFile[] } | null> {
  if (!firebaseConfig) return null;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents:runQuery`;

  const runColQuery = async (collectionId: string, maxRows: number) => {
    const resp = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'ownerId' },
              op: 'EQUAL',
              value: { stringValue: uid },
            },
          },
          limit: maxRows,
        },
      }),
    });
    if (!resp.ok) return [];
    const rows = (await resp.json()) as Array<{
      document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
    }>;
    return rows.filter((r) => r.document && r.document.fields);
  };

  try {
    const [recRows, fileRows] = await Promise.all([
      runColQuery('recordings', 50),
      runColQuery('contextFiles', 20),
    ]);

    const recordings: IndexedRecording[] = recRows
      .map((r) => {
        const docName = r.document?.name || '';
        const id = docName.split('/').pop() || '';
        const f = r.document?.fields || {};
        return {
          id,
          source:
            fromFirestoreVal(f.source) === 'google_meet'
              ? ('google_meet' as const)
              : ('google_recorder' as const),
          title: String(fromFirestoreVal(f.title) ?? 'Untitled Recording').slice(0, 160),
          durationSec: Number(fromFirestoreVal(f.durationSec) ?? 0),
          transcript: String(fromFirestoreVal(f.transcript) ?? '').slice(0, 60000),
          summary: String(fromFirestoreVal(f.summary) ?? '').slice(0, 4000),
          keyPoints: ((fromFirestoreVal(f.keyPoints) as unknown[]) || []).map(String).slice(0, 25),
          actionItems: ((fromFirestoreVal(f.actionItems) as unknown[]) || [])
            .map(String)
            .slice(0, 25),
          topics: ((fromFirestoreVal(f.topics) as unknown[]) || []).map(String).slice(0, 10),
          bookmarks: ((fromFirestoreVal(f.bookmarks) as unknown[]) || []).map(String).slice(0, 20),
          status: String(fromFirestoreVal(f.status) ?? 'saved'),
          triggeredActionName: String(fromFirestoreVal(f.triggeredActionName) ?? '').slice(0, 100),
          actionOutput: String(fromFirestoreVal(f.actionOutput) ?? '').slice(0, 30000),
          createdAtMs: Number(fromFirestoreVal(f.createdAt) ?? Date.now()),
          updatedAtMs: Number(fromFirestoreVal(f.updatedAt) ?? Date.now()),
        };
      })
      .filter((r) => SAFE_ID_REGEX.test(r.id))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    const contextFiles: IndexedContextFile[] = fileRows
      .map((r) => {
        const docName = r.document?.name || '';
        const id = docName.split('/').pop() || '';
        const f = r.document?.fields || {};
        const rawKind = fromFirestoreVal(f.kind);
        const kind =
          rawKind === 'pdf' || rawKind === 'image' ? (rawKind as 'pdf' | 'image') : ('text' as const);
        return {
          id,
          name: String(fromFirestoreVal(f.name) ?? 'Context File').slice(0, 160),
          mimeType: String(fromFirestoreVal(f.mimeType) ?? 'text/plain').slice(0, 120),
          kind,
          sizeBytes: Number(fromFirestoreVal(f.sizeBytes) ?? 0),
          textContent: String(fromFirestoreVal(f.textContent) ?? '').slice(0, 24000),
        };
      })
      .filter((c) => SAFE_ID_REGEX.test(c.id));

    return { recordings, contextFiles };
  } catch {
    return null;
  }
}

async function authenticateExternalSourceCaller(
  req: express.Request
): Promise<UserSourceRecord | null> {
  const token = extractBearer(req);
  if (!token) return null;

  // Path 1: Scoped Personal Source Token (rf_...)
  if (token.startsWith('rf_')) {
    const incomingHash = sha256Hex(token);
    let matched: UserSourceRecord | null = null;
    for (const rec of userStore.values()) {
      if (rec.tokenHash && timingSafeHexEqual(incomingHash, rec.tokenHash)) {
        matched = rec;
      }
    }
    if (matched) {
      matched.lastPulledAtMs = Date.now();
      return matched;
    }
    return null;
  }

  // Path 2: Verified Firebase ID Token (direct Google user auth)
  const verified = await verifyFirebaseIdToken(token);
  if (!verified) return null;
  const record = getOrCreateUserRecord(verified);

  if (record.recordings.length === 0 && record.contextFiles.length === 0) {
    const fallback = await fetchFirestoreFallback(token, verified.uid);
    if (fallback) {
      record.recordings = fallback.recordings;
      record.contextFiles = fallback.contextFiles;
      record.lastSyncedAtMs = Date.now();
      persistIndex();
    }
  }
  record.lastPulledAtMs = Date.now();
  return record;
}

function sanitizeSyncRecordings(raw: unknown): IndexedRecording[] {
  if (!Array.isArray(raw)) return [];
  const out: IndexedRecording[] = [];
  for (const item of raw.slice(0, 50)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id.trim() : '';
    if (!SAFE_ID_REGEX.test(id)) continue;
    const toStrArr = (v: unknown, max: number, len: number) =>
      Array.isArray(v)
        ? v
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .slice(0, max)
            .map((x) => x.trim().slice(0, len))
        : [];
    out.push({
      id,
      source: r.source === 'google_meet' ? 'google_meet' : 'google_recorder',
      title: String(r.title ?? 'Untitled Recording').trim().slice(0, 160) || 'Untitled Recording',
      durationSec: Math.min(86400, Math.max(0, Number(r.durationSec) || 0)),
      transcript: String(r.transcript ?? '').slice(0, 60000),
      summary: String(r.summary ?? '').slice(0, 4000),
      keyPoints: toStrArr(r.keyPoints, 25, 500),
      actionItems: toStrArr(r.actionItems, 25, 500),
      topics: toStrArr(r.topics, 10, 80),
      bookmarks: toStrArr(r.bookmarks, 20, 200),
      status: String(r.status ?? 'saved').slice(0, 40),
      triggeredActionName: String(r.triggeredActionName ?? '').slice(0, 100),
      actionOutput: String(r.actionOutput ?? '').slice(0, 30000),
      createdAtMs: typeof r.createdAtMs === 'number' ? r.createdAtMs : Date.now(),
      updatedAtMs: typeof r.updatedAtMs === 'number' ? r.updatedAtMs : Date.now(),
    });
  }
  out.sort((a, b) => b.createdAtMs - a.createdAtMs);
  return out;
}

function sanitizeSyncContextFiles(raw: unknown): IndexedContextFile[] {
  if (!Array.isArray(raw)) return [];
  const out: IndexedContextFile[] = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    const id = typeof f.id === 'string' ? f.id.trim() : '';
    if (!SAFE_ID_REGEX.test(id)) continue;
    const kind = f.kind === 'pdf' || f.kind === 'image' ? f.kind : 'text';
    out.push({
      id,
      name: String(f.name ?? 'Context File').trim().slice(0, 160) || 'Context File',
      mimeType: String(f.mimeType ?? 'text/plain').trim().slice(0, 120) || 'text/plain',
      kind,
      sizeBytes: Math.min(50000000, Math.max(0, Math.round(Number(f.sizeBytes) || 0))),
      textContent: String(f.textContent ?? '').slice(0, 24000),
    });
  }
  return out;
}

function sanitizeSyncActions(raw: unknown): IndexedTriggeredAction[] {
  if (!Array.isArray(raw)) return [];
  const out: IndexedTriggeredAction[] = [];
  for (const item of raw.slice(0, 30)) {
    if (!item || typeof item !== 'object') continue;
    const a = item as Record<string, unknown>;
    const id = typeof a.id === 'string' ? a.id.trim() : '';
    if (!SAFE_ID_REGEX.test(id)) continue;
    const fmt = a.outputFormat;
    const outputFormat: IndexedTriggeredAction['outputFormat'] =
      fmt === 'email_draft' || fmt === 'task_checklist' || fmt === 'json_payload'
        ? fmt
        : 'structured_brief';
    out.push({
      id,
      name: String(a.name ?? 'Action').trim().slice(0, 100) || 'Action',
      description: String(a.description ?? '').trim().slice(0, 300),
      engine: a.engine === 'antigravity' ? 'antigravity' : 'gemini',
      geminiPrompt: String(a.geminiPrompt ?? '').trim().slice(0, 4000),
      outputFormat,
      isDefault: Boolean(a.isDefault),
    });
  }
  return out;
}

function sanitizeSyncRoutingRules(raw: unknown): IndexedRoutingRule[] {
  if (!Array.isArray(raw)) return [];
  const out: IndexedRoutingRule[] = [];
  for (const item of raw.slice(0, 25)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id.trim() : '';
    if (!SAFE_ID_REGEX.test(id)) continue;
    out.push({
      id,
      name: String(r.name ?? 'Rule').trim().slice(0, 60) || 'Rule',
      description: String(r.description ?? '').trim().slice(0, 300),
      destinationEmail: String(r.destinationEmail ?? '').trim().slice(0, 254),
      actionId:
        typeof r.actionId === 'string' && SAFE_ID_REGEX.test(r.actionId.trim())
          ? r.actionId.trim()
          : undefined,
      enabled: r.enabled !== false,
    });
  }
  return out;
}

function formatRecordingSummary(r: IndexedRecording) {
  return {
    id: r.id,
    title: r.title,
    source: r.source,
    durationSec: r.durationSec,
    createdAt: new Date(r.createdAtMs).toISOString(),
    summary: r.summary,
    topics: r.topics,
    keyPointsCount: r.keyPoints.length,
    actionItemsCount: r.actionItems.length,
    actionItems: r.actionItems,
    bookmarksCount: r.bookmarks.length,
    bookmarks: r.bookmarks,
    transcriptLength: r.transcript.length,
  };
}

function formatRecordingMarkdown(r: IndexedRecording): string {
  const dateStr = new Date(r.createdAtMs).toISOString();
  const lines = [
    `# ${r.title}`,
    `ID: ${r.id} | Source: ${r.source === 'google_meet' ? 'Google Meet' : 'Google Recorder'} | Date: ${dateStr} | Duration: ${r.durationSec}s`,
    '',
  ];
  if (r.summary) {
    lines.push('## Summary', r.summary, '');
  }
  if (r.keyPoints.length > 0) {
    lines.push('## Key Points', ...r.keyPoints.map((k) => `- ${k}`), '');
  }
  if (r.actionItems.length > 0) {
    lines.push('## Action Items', ...r.actionItems.map((a) => `- [ ] ${a}`), '');
  }
  if (r.bookmarks.length > 0) {
    lines.push('## Marked Moments', ...r.bookmarks.map((b) => `- ${b}`), '');
  }
  if (r.topics.length > 0) {
    lines.push(`Topics: ${r.topics.join(', ')}`, '');
  }
  if (r.actionOutput) {
    lines.push(
      `## Action Output${r.triggeredActionName ? ` (${r.triggeredActionName})` : ''}`,
      r.actionOutput,
      ''
    );
  }
  lines.push('## Transcript', r.transcript || '(Empty transcript)');
  return lines.join('\n');
}

function searchUserSource(
  record: UserSourceRecord,
  rawQuery: string,
  limit = 8,
  includeFiles = true
) {
  const cleanQuery = rawQuery.trim().slice(0, 500);
  const terms = cleanQuery
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2)
    .slice(0, 12);

  const clampedLimit = Math.min(20, Math.max(1, limit));

  const scoreText = (haystack: string, weight: number): number => {
    if (!haystack || terms.length === 0) return 0;
    const lower = haystack.toLowerCase();
    let score = 0;
    if (lower.includes(cleanQuery.toLowerCase())) score += weight * 3;
    for (const term of terms) {
      if (lower.includes(term)) score += weight;
    }
    return score;
  };

  const extractSnippet = (text: string): string => {
    if (!text) return '';
    const lower = text.toLowerCase();
    let idx = lower.indexOf(cleanQuery.toLowerCase());
    if (idx < 0) {
      for (const t of terms) {
        idx = lower.indexOf(t);
        if (idx >= 0) break;
      }
    }
    if (idx < 0) return text.slice(0, 320);
    const start = Math.max(0, idx - 120);
    const end = Math.min(text.length, idx + 280);
    return `${start > 0 ? '...' : ''}${text.slice(start, end)}${end < text.length ? '...' : ''}`;
  };

  const sessionMatches = record.recordings
    .map((r) => {
      const score =
        scoreText(r.title, 5) +
        scoreText(r.topics.join(' '), 4) +
        scoreText(r.bookmarks.join(' '), 4) +
        scoreText(r.summary, 3) +
        scoreText(r.actionItems.join(' '), 3) +
        scoreText(r.keyPoints.join(' '), 2) +
        scoreText(r.transcript, 1);
      return { recording: r, score };
    })
    .filter((x) => (terms.length === 0 ? true : x.score > 0))
    .sort((a, b) => b.score - a.score || b.recording.createdAtMs - a.recording.createdAtMs)
    .slice(0, clampedLimit)
    .map(({ recording, score }) => ({
      type: 'recording' as const,
      id: recording.id,
      title: recording.title,
      source: recording.source,
      createdAt: new Date(recording.createdAtMs).toISOString(),
      score,
      summary: recording.summary,
      topics: recording.topics,
      bookmarks: recording.bookmarks,
      actionItems: recording.actionItems,
      excerpt: extractSnippet(recording.transcript || recording.summary),
    }));

  const fileMatches = includeFiles
    ? record.contextFiles
        .map((f) => {
          const score = scoreText(f.name, 5) + scoreText(f.textContent, 2);
          return { file: f, score };
        })
        .filter((x) => (terms.length === 0 ? true : x.score > 0))
        .sort((a, b) => b.score - a.score)
        .slice(0, Math.min(6, clampedLimit))
        .map(({ file, score }) => ({
          type: 'context_file' as const,
          id: file.id,
          name: file.name,
          kind: file.kind,
          mimeType: file.mimeType,
          score,
          excerpt: extractSnippet(file.textContent),
        }))
    : [];

  return {
    query: cleanQuery,
    totalMatches: sessionMatches.length + fileMatches.length,
    recordings: sessionMatches,
    contextFiles: fileMatches,
  };
}

// ── Shared Gemini-Powered Harness Operations ──

async function runGeminiNotesExtraction(
  deps: SourceBridgeGeminiDeps,
  params: {
    transcript: string;
    bookmarks?: string[];
    contextFiles?: IndexedContextFile[];
  }
) {
  const clippedTranscript = params.transcript.trim().slice(0, 60000);
  const bookmarkBlock =
    Array.isArray(params.bookmarks) && params.bookmarks.length > 0
      ? `\nUser-marked moments:\n${params.bookmarks
          .slice(0, 20)
          .map((b) => `- ${String(b).slice(0, 200)}`)
          .join('\n')}\n`
      : '';
  const filesBlock =
    Array.isArray(params.contextFiles) && params.contextFiles.length > 0
      ? params.contextFiles
          .filter((f) => f.textContent.trim().length > 0)
          .slice(0, 4)
          .map((f) => `--- Context File: ${f.name} ---\n${f.textContent.slice(0, 6000)}`)
          .join('\n\n')
      : '';

  const response = await deps.ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Analyze this transcript and produce crisp, high-signal structured notes.
${bookmarkBlock}
Transcript:
"""
${clippedTranscript}
"""${filesBlock ? `\n\n${filesBlock}` : ''}`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          suggestedTitle: { type: Type.STRING },
          summary: { type: Type.STRING },
          keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
          actionItems: { type: Type.ARRAY, items: { type: Type.STRING } },
          topics: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['suggestedTitle', 'summary', 'keyPoints', 'actionItems', 'topics'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    suggestedTitle?: string;
    summary?: string;
    keyPoints?: string[];
    actionItems?: string[];
    topics?: string[];
  };

  return {
    suggestedTitle: (parsed.suggestedTitle || 'Untitled Recording').slice(0, 160),
    summary: (parsed.summary || '').slice(0, 4000),
    keyPoints: Array.isArray(parsed.keyPoints)
      ? parsed.keyPoints.filter((s) => typeof s === 'string' && s.trim()).slice(0, 20)
      : [],
    actionItems: Array.isArray(parsed.actionItems)
      ? parsed.actionItems.filter((s) => typeof s === 'string' && s.trim()).slice(0, 20)
      : [],
    topics: Array.isArray(parsed.topics)
      ? parsed.topics.filter((s) => typeof s === 'string' && s.trim()).slice(0, 8)
      : [],
    model: 'gemini-4-hydrogen',
  };
}

async function runGeminiHarnessAction(
  deps: SourceBridgeGeminiDeps,
  record: UserSourceRecord,
  params: {
    transcript: string;
    title: string;
    summary?: string;
    keyPoints?: string[];
    actionItems?: string[];
    actionName: string;
    prompt: string;
    outputFormat?: string;
  }
) {
  const safeTitle = params.title.trim().slice(0, 160) || 'Recording Session';
  const clippedTranscript = params.transcript.trim().slice(0, 60000);
  const notesBlock = [
    params.summary ? `Summary: ${params.summary.slice(0, 3000)}` : '',
    Array.isArray(params.keyPoints) && params.keyPoints.length > 0
      ? `Key Points:\n${params.keyPoints.map((p) => `- ${p}`).join('\n')}`
      : '',
    Array.isArray(params.actionItems) && params.actionItems.length > 0
      ? `Action Items:\n${params.actionItems.map((a) => `- [ ] ${a}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const filesBlock = record.contextFiles
    .filter((f) => f.textContent.trim().length > 0)
    .slice(0, 5)
    .map((f) => `--- Context File: ${f.name} (${f.kind.toUpperCase()}) ---\n${f.textContent.slice(0, 6000)}`)
    .join('\n\n');

  let hydratedPrompt = params.prompt.trim().slice(0, 4000);
  const hasPlaceholders =
    hydratedPrompt.includes('{{transcript}}') ||
    hydratedPrompt.includes('{{notes}}') ||
    hydratedPrompt.includes('{{title}}') ||
    hydratedPrompt.includes('{{files}}');

  if (hasPlaceholders) {
    hydratedPrompt = hydratedPrompt
      .replaceAll('{{transcript}}', clippedTranscript)
      .replaceAll('{{notes}}', notesBlock || 'No pre-extracted notes.')
      .replaceAll('{{title}}', safeTitle)
      .replaceAll('{{files}}', filesBlock || 'No context files attached.');
  } else {
    hydratedPrompt = `${hydratedPrompt}\n\nSession Title: ${safeTitle}${
      notesBlock ? `\n\nAI Notes:\n${notesBlock}` : ''
    }${filesBlock ? `\n\n${filesBlock}` : ''}\n\nTranscript:\n${clippedTranscript}`;
  }

  const formatGuidanceMap: Record<string, string> = {
    structured_brief:
      'Format the output as clean Markdown with clear headings and concise bullet points.',
    email_draft:
      'Format the output as clean email body content with NO salutation or greeting (do not start with "Hi", "Hello", "Dear", or "Team,") and NO sign-off or closing (do not end with "Best", "Thanks", "Regards", or a signature). Start directly with the content sections.',
    task_checklist:
      'Format the output as a prioritized task checklist using Markdown checkboxes (- [ ]) with clear owners and deliverables.',
    json_payload:
      'Format the output as valid raw JSON only without markdown fences.',
  };
  const formatGuidance =
    formatGuidanceMap[params.outputFormat || 'structured_brief'] ||
    formatGuidanceMap.structured_brief;

  const response = await deps.ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: hydratedPrompt,
    config: {
      systemInstruction: `You are executing the Recorder Flow action "${params.actionName.slice(0, 100)}". ${formatGuidance}`,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
    },
  });

  const output = (response.text ?? '').trim().slice(0, 30000);
  const summaryLine =
    output
      .split('\n')
      .map((l) => l.replace(/^[#*\-\s{"]+/, '').trim())
      .find((l) => l.length > 6)
      ?.slice(0, 260) || 'Action completed.';

  return {
    actionName: params.actionName,
    output,
    summaryLine,
    model: 'gemini-4-hydrogen',
    executedAt: new Date().toISOString(),
  };
}

async function runGeminiMemoryQuery(
  deps: SourceBridgeGeminiDeps,
  record: UserSourceRecord,
  rawQuery: string
) {
  const cleanQuery = rawQuery.trim().slice(0, 600);
  if (record.recordings.length === 0 && record.contextFiles.length === 0) {
    return {
      answer: 'No recordings or Context files are synced in Recorder Flow yet.',
      citations: [],
      openCommitments: [],
      suggestedSessionIds: [],
      model: 'gemini-4-hydrogen',
    };
  }

  const sessionCorpus = record.recordings
    .slice(0, 25)
    .map((s) => {
      const dateStr = new Date(s.createdAtMs).toISOString().slice(0, 10);
      return [
        `SESSION_ID: ${s.id}`,
        `TITLE: ${s.title}`,
        `DATE: ${dateStr}`,
        s.summary ? `SUMMARY: ${s.summary.slice(0, 700)}` : '',
        s.keyPoints.length > 0 ? `KEY_POINTS: ${s.keyPoints.slice(0, 6).join(' | ')}` : '',
        s.actionItems.length > 0 ? `ACTION_ITEMS: ${s.actionItems.slice(0, 6).join(' | ')}` : '',
        s.bookmarks.length > 0 ? `BOOKMARKS: ${s.bookmarks.slice(0, 6).join(' | ')}` : '',
        s.transcript ? `TRANSCRIPT_EXCERPT: ${s.transcript.slice(0, 1200)}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n---\n\n');

  const filesCorpus = record.contextFiles
    .filter((f) => f.textContent.trim().length > 0)
    .slice(0, 8)
    .map((f) => `FILE_ID: ${f.id}\nNAME: ${f.name}\nCONTENT: ${f.textContent.slice(0, 1500)}`)
    .join('\n\n---\n\n');

  const response = await deps.ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `You are the cross-session memory engine for Recorder Flow.
Answer the query strictly using the user's saved sessions and Context files below. Cite exact session IDs and titles, and list any unresolved commitments.

Question: ${cleanQuery}

Saved Sessions:
${sessionCorpus || '(None)'}

Saved Context Files:
${filesCorpus || '(None)'}`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          answer: { type: Type.STRING },
          citations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                sessionId: { type: Type.STRING },
                title: { type: Type.STRING },
                relevance: { type: Type.STRING },
              },
              required: ['sessionId', 'title', 'relevance'],
            },
          },
          openCommitments: { type: Type.ARRAY, items: { type: Type.STRING } },
          suggestedSessionIds: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['answer', 'citations', 'openCommitments', 'suggestedSessionIds'],
      },
    },
  });

  const validIds = new Set(record.recordings.map((r) => r.id));
  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    answer?: string;
    citations?: Array<{ sessionId: string; title: string; relevance: string }>;
    openCommitments?: string[];
    suggestedSessionIds?: string[];
  };

  const safeCitations = Array.isArray(parsed.citations)
    ? parsed.citations.filter((c) => c && validIds.has(c.sessionId)).slice(0, 6)
    : [];
  const safeSuggested = Array.isArray(parsed.suggestedSessionIds)
    ? parsed.suggestedSessionIds.filter((id) => validIds.has(id)).slice(0, 4)
    : safeCitations.map((c) => c.sessionId).slice(0, 4);

  return {
    answer: (parsed.answer || 'No matching details found in your saved sessions.').slice(0, 6000),
    citations: safeCitations,
    openCommitments: Array.isArray(parsed.openCommitments)
      ? parsed.openCommitments.filter((s) => typeof s === 'string' && s.trim()).slice(0, 10)
      : [],
    suggestedSessionIds: safeSuggested,
    model: 'gemini-4-hydrogen',
  };
}

async function runGeminiSmartRoutingClassification(
  deps: SourceBridgeGeminiDeps,
  params: {
    transcript: string;
    title?: string;
    summary?: string;
    topics?: string[];
    rules: IndexedRoutingRule[];
  }
) {
  const activeRules = params.rules
    .filter((r) => r && r.enabled !== false && SAFE_ID_REGEX.test(r.id) && r.name.trim().length > 0)
    .slice(0, 20);

  if (activeRules.length === 0) {
    return {
      matchedRuleId: null,
      matchedRuleName: 'No routing rules configured',
      destinationEmail: '',
      confidence: 0,
      shouldRoute: false,
      probabilities: {},
      model: 'gemini-decision-1',
    };
  }

  const criteria: Record<string, string> = {};
  const ruleByKey = new Map<string, IndexedRoutingRule>();
  for (const rule of activeRules) {
    const key = `rule_${rule.id}`;
    ruleByKey.set(key, rule);
    criteria[key] = `${rule.name.trim()}: ${(rule.description || rule.name).trim().slice(0, 280)}`;
  }
  criteria.other =
    'Does not clearly match any of the configured destinations above, or is too brief/ambiguous to route.';

  const inputParts = [
    params.title ? `Session Title: ${params.title.slice(0, 160)}` : '',
    params.summary ? `AI Summary: ${params.summary.slice(0, 1000)}` : '',
    Array.isArray(params.topics) && params.topics.length > 0
      ? `Topics: ${params.topics.slice(0, 8).join(', ').slice(0, 300)}`
      : '',
    `Transcript:\n${params.transcript.trim().slice(0, 30000)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const decisionResult = await deps.liveAi.decisions.create({
    model: 'gemini-decision-1',
    input: inputParts,
    questions: {
      destination: {
        type: 'choice',
        instructions:
          'Based on the conversation content, topic, and context, which destination category best matches where this transcript and notes should be routed?',
        criteria,
      },
      clear_match: {
        type: 'noul',
        instructions:
          'Does this conversation clearly belong to one of the specific named categories rather than being unrelated or too ambiguous to route?',
        criteria: {
          true_description:
            'The transcript has clear subject matter matching one of the user-defined destinations.',
          false_description:
            'The transcript is empty, accidental noise, or too ambiguous to route automatically.',
        },
      },
    },
  });

  const destAnswer = decisionResult.answers?.destination;
  const clearAnswer = decisionResult.answers?.clear_match;
  if (destAnswer?.type !== 'choice') {
    throw new Error('Gemini Decisions did not return a routing classification.');
  }

  const clearProb = clearAnswer?.type === 'noul' ? clearAnswer.noul : destAnswer.confidence;
  const pickedKey = destAnswer.choice;
  const matchedRule = pickedKey !== 'other' ? ruleByKey.get(pickedKey) : undefined;
  const shouldRoute = Boolean(
    matchedRule && destAnswer.confidence >= 0.55 && clearProb >= 0.5
  );

  const probabilities: Record<string, number> = {};
  for (const [k, prob] of Object.entries(destAnswer.probabilities || {})) {
    const cleanKey = k.startsWith('rule_') ? k.slice(5) : k;
    probabilities[cleanKey] = prob;
  }

  return {
    matchedRuleId: shouldRoute && matchedRule ? matchedRule.id : null,
    matchedRuleName: shouldRoute && matchedRule ? matchedRule.name.trim() : 'No clear match',
    destinationEmail:
      shouldRoute && matchedRule ? matchedRule.destinationEmail.trim() : '',
    actionId: shouldRoute && matchedRule ? matchedRule.actionId : undefined,
    confidence: destAnswer.confidence,
    shouldRoute,
    probabilities,
    model: 'gemini-decision-1',
  };
}

async function runSessionIngest(
  deps: SourceBridgeGeminiDeps,
  record: UserSourceRecord,
  params: {
    title?: string;
    source?: 'google_recorder' | 'google_meet';
    transcript?: string;
    audioBase64?: string;
    audioMimeType?: string;
    durationSec?: number;
    bookmarks?: string[];
    extractNotes?: boolean;
    classifyRouting?: boolean;
    actionId?: string;
  }
) {
  let finalTranscript = typeof params.transcript === 'string' ? params.transcript.trim() : '';
  let transcribedFromAudio = false;

  if (!finalTranscript && typeof params.audioBase64 === 'string' && params.audioBase64.length > 20) {
    const cleanMime =
      typeof params.audioMimeType === 'string' && params.audioMimeType.startsWith('audio/')
        ? params.audioMimeType.split(';')[0]
        : 'audio/webm';
    const resp = await deps.liveAi.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          { inlineData: { mimeType: cleanMime, data: params.audioBase64 } },
          {
            text: 'Transcribe this audio accurately with clear punctuation and natural paragraph breaks. Output only the transcript text.',
          },
        ],
      },
    });
    finalTranscript = (resp.text ?? '').trim();
    transcribedFromAudio = true;
  }

  if (!finalTranscript) {
    throw new Error('Either transcript text or audioBase64 is required.');
  }

  const safeBookmarks = Array.isArray(params.bookmarks)
    ? params.bookmarks
        .filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
        .slice(0, 20)
        .map((b) => b.trim().slice(0, 200))
    : [];

  let extractedNotes: Awaited<ReturnType<typeof runGeminiNotesExtraction>> | null = null;
  if (params.extractNotes !== false) {
    extractedNotes = await runGeminiNotesExtraction(deps, {
      transcript: finalTranscript,
      bookmarks: safeBookmarks,
      contextFiles: record.contextFiles,
    });
  }

  const resolvedTitle =
    (params.title || extractedNotes?.suggestedTitle || 'API Ingested Session')
      .trim()
      .slice(0, 160) || 'API Ingested Session';

  let routingDecision: Awaited<ReturnType<typeof runGeminiSmartRoutingClassification>> | null = null;
  if (params.classifyRouting && record.routingRules.length > 0) {
    routingDecision = await runGeminiSmartRoutingClassification(deps, {
      transcript: finalTranscript,
      title: resolvedTitle,
      summary: extractedNotes?.summary,
      topics: extractedNotes?.topics,
      rules: record.routingRules,
    });
  }

  let actionOutcome: Awaited<ReturnType<typeof runGeminiHarnessAction>> | null = null;
  const resolvedActionId = params.actionId || routingDecision?.actionId;
  if (resolvedActionId) {
    const matchedAction = record.triggeredActions.find(
      (a) => a.id === resolvedActionId || a.name.toLowerCase() === resolvedActionId.toLowerCase()
    );
    if (matchedAction && matchedAction.geminiPrompt) {
      actionOutcome = await runGeminiHarnessAction(deps, record, {
        transcript: finalTranscript,
        title: resolvedTitle,
        summary: extractedNotes?.summary,
        keyPoints: extractedNotes?.keyPoints,
        actionItems: extractedNotes?.actionItems,
        actionName: matchedAction.name,
        prompt: matchedAction.geminiPrompt,
        outputFormat: matchedAction.outputFormat,
      });
    }
  }

  const now = Date.now();
  const id = `api_${now}_${crypto.randomBytes(4).toString('hex')}`;
  const createdSession: IndexedRecording = {
    id,
    source: params.source === 'google_meet' ? 'google_meet' : 'google_recorder',
    title: resolvedTitle,
    durationSec: Math.min(86400, Math.max(0, Math.round(Number(params.durationSec) || 0))),
    transcript: finalTranscript.slice(0, 60000),
    summary: extractedNotes?.summary || '',
    keyPoints: extractedNotes?.keyPoints || [],
    actionItems: extractedNotes?.actionItems || [],
    topics: extractedNotes?.topics || [],
    bookmarks: safeBookmarks,
    status: actionOutcome ? 'action_dispatched' : 'saved',
    triggeredActionName: actionOutcome?.actionName || '',
    actionOutput: actionOutcome?.output || '',
    createdAtMs: now,
    updatedAtMs: now,
  };

  record.recordings = [createdSession, ...record.recordings].slice(0, 50);
  record.pendingIngestedIds = [id, ...record.pendingIngestedIds.filter((x) => x !== id)].slice(0, 25);
  record.lastSyncedAtMs = now;
  persistIndex();

  return {
    session: {
      ...createdSession,
      createdAt: new Date(createdSession.createdAtMs).toISOString(),
      markdown: formatRecordingMarkdown(createdSession),
    },
    transcribedFromAudio,
    routingDecision,
    actionOutcome,
  };
}

// ── MCP Tools Catalog ──

const MCP_TOOLS = [
  {
    name: 'list_recordings',
    description:
      'List recent voice recordings and Google Meet transcripts from Recorder Flow with summaries, topics, marked moments/bookmarks, and action item counts.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Maximum number of recordings to return (1-30, default 10).',
        },
        source: {
          type: 'string',
          enum: ['all', 'google_recorder', 'google_meet'],
          description: 'Filter by source (default "all").',
        },
        topic: {
          type: 'string',
          description: 'Optional topic keyword filter.',
        },
      },
    },
  },
  {
    name: 'get_latest_recording',
    description:
      'Retrieve the most recent recording or Google Meet session from Recorder Flow, including full transcript, speaker labels, marked moments/bookmarks, summary, key points, and action items.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_recording',
    description:
      'Fetch the full transcript, speaker labels, marked moments/bookmarks, AI summary, key points, action items, and action output for a specific recording ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The recording session ID returned by list_recordings or search_recordings.',
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'search_recordings',
    description:
      'Search across all Recorder Flow transcripts, marked moments, summaries, action items, and uploaded Context files (PDFs, images, docs) for a query.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search keywords, speaker name, project, or topic.',
        },
        limit: {
          type: 'number',
          description: 'Max results to return (1-20, default 8).',
        },
        include_files: {
          type: 'boolean',
          description: 'Also search saved Context files (default true).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'list_context_files',
    description:
      'List all saved Context files (notes, code, CSV, PDFs, and image OCR summaries) stored in Recorder Flow.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Max files to return (1-20, default 20).',
        },
      },
    },
  },
  {
    name: 'get_context_file',
    description: 'Fetch the full text content of a saved Context file by its ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The context file ID returned by list_context_files.',
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'list_actions',
    description:
      'List all saved and starter Triggered Actions configured in Recorder Flow so you can run them on recordings.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_routing_rules',
    description:
      'List the user’s configured Smart Routing destination rules (e.g., Work Meeting, Client Call, Personal).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'ask_memory',
    description:
      'Ask a natural-language question across all saved Recorder Flow sessions and Context files using Gemini cross-session memory synthesis.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Question to answer across past recordings and saved Context files.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'extract_notes',
    description:
      'Run Gemini AI notes extraction (title, summary, key points, action items, topics) on a recording session ID or raw transcript text.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: {
          type: 'string',
          description: 'Existing recording ID or "latest". Optional if transcript is provided.',
        },
        transcript: {
          type: 'string',
          description: 'Raw transcript text to summarize if session_id is omitted.',
        },
        bookmarks: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional marked moments to emphasize.',
        },
        save: {
          type: 'boolean',
          description: 'When session_id is provided, update the stored summary/notes (default false).',
        },
      },
    },
  },
  {
    name: 'run_action',
    description:
      'Execute a saved Recorder Flow Triggered Action (by action_id or action_name) or a custom prompt against a recording session or raw transcript.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: {
          type: 'string',
          description: 'Existing recording ID or "latest". Optional if transcript is provided.',
        },
        transcript: {
          type: 'string',
          description: 'Raw transcript text if session_id is omitted.',
        },
        action_id: {
          type: 'string',
          description: 'Saved action ID or name from list_actions.',
        },
        prompt: {
          type: 'string',
          description: 'Custom prompt to run if action_id is omitted.',
        },
        output_format: {
          type: 'string',
          enum: ['structured_brief', 'email_draft', 'task_checklist', 'json_payload'],
          description: 'Desired output format (default "structured_brief").',
        },
      },
    },
  },
  {
    name: 'classify_routing',
    description:
      'Run Gemini Smart Routing classification (gemini-decision-1) on a recording session or raw transcript to determine which destination rule matches.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: {
          type: 'string',
          description: 'Existing recording ID or "latest". Optional if transcript is provided.',
        },
        transcript: {
          type: 'string',
          description: 'Raw transcript text if session_id is omitted.',
        },
        title: {
          type: 'string',
          description: 'Optional session title.',
        },
      },
    },
  },
  {
    name: 'ingest_transcript',
    description:
      'Submit a new transcript to Recorder Flow, automatically extract AI notes, optionally classify Smart Routing and run an action, and save it to the user’s library.',
    inputSchema: {
      type: 'object',
      properties: {
        transcript: {
          type: 'string',
          description: 'Full transcript text to ingest.',
        },
        title: {
          type: 'string',
          description: 'Optional session title (auto-generated if omitted).',
        },
        source: {
          type: 'string',
          enum: ['google_recorder', 'google_meet'],
          description: 'Source tag (default "google_recorder").',
        },
        bookmarks: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of marked moments.',
        },
        extract_notes: {
          type: 'boolean',
          description: 'Extract AI summary, key points, and action items (default true).',
        },
        classify_routing: {
          type: 'boolean',
          description: 'Also run Smart Routing classification (default false).',
        },
        action_id: {
          type: 'string',
          description: 'Optional Triggered Action ID or name to run automatically.',
        },
      },
      required: ['transcript'],
    },
  },
];

function resolveSessionOrTranscript(
  record: UserSourceRecord,
  sessionId?: unknown,
  rawTranscript?: unknown
): { session: IndexedRecording | null; transcript: string; error?: string } {
  const sid = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (sid) {
    if (sid === 'latest') {
      const latest = record.recordings[0];
      if (!latest) return { session: null, transcript: '', error: 'No recordings synced yet.' };
      return { session: latest, transcript: latest.transcript };
    }
    if (!SAFE_ID_REGEX.test(sid)) {
      return { session: null, transcript: '', error: 'Invalid session ID.' };
    }
    const found = record.recordings.find((r) => r.id === sid);
    if (!found) return { session: null, transcript: '', error: `Recording "${sid}" not found.` };
    return { session: found, transcript: found.transcript };
  }
  const text = typeof rawTranscript === 'string' ? rawTranscript.trim() : '';
  if (!text) {
    return {
      session: null,
      transcript: '',
      error: 'Provide either session_id (or "latest") or transcript text.',
    };
  }
  return { session: null, transcript: text };
}

async function executeMcpTool(
  deps: SourceBridgeGeminiDeps,
  record: UserSourceRecord,
  toolName: string,
  args: Record<string, unknown>
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
  try {
    switch (toolName) {
      case 'list_recordings': {
        const limit = Math.min(30, Math.max(1, Number(args.limit) || 10));
        const source = typeof args.source === 'string' ? args.source : 'all';
        const topic = typeof args.topic === 'string' ? args.topic.trim().toLowerCase() : '';
        let list = record.recordings;
        if (source === 'google_recorder' || source === 'google_meet') {
          list = list.filter((r) => r.source === source);
        }
        if (topic) {
          list = list.filter(
            (r) =>
              r.topics.some((t) => t.toLowerCase().includes(topic)) ||
              r.title.toLowerCase().includes(topic)
          );
        }
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  total: list.length,
                  recordings: list.slice(0, limit).map(formatRecordingSummary),
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case 'get_latest_recording': {
        const latest = record.recordings[0];
        if (!latest) {
          return {
            content: [{ type: 'text', text: 'No recordings are synced yet in Recorder Flow.' }],
          };
        }
        return {
          content: [{ type: 'text', text: formatRecordingMarkdown(latest) }],
        };
      }

      case 'get_recording': {
        const id = typeof args.id === 'string' ? args.id.trim() : '';
        if (!SAFE_ID_REGEX.test(id)) {
          return { isError: true, content: [{ type: 'text', text: 'Invalid recording ID.' }] };
        }
        const found = record.recordings.find((r) => r.id === id);
        if (!found) {
          return { isError: true, content: [{ type: 'text', text: `Recording "${id}" not found.` }] };
        }
        return { content: [{ type: 'text', text: formatRecordingMarkdown(found) }] };
      }

      case 'search_recordings': {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) {
          return { isError: true, content: [{ type: 'text', text: 'Search query is required.' }] };
        }
        const limit = Math.min(20, Math.max(1, Number(args.limit) || 8));
        const includeFiles = args.include_files !== false;
        const results = searchUserSource(record, query, limit, includeFiles);
        return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
      }

      case 'list_context_files': {
        const limit = Math.min(20, Math.max(1, Number(args.limit) || 20));
        const files = record.contextFiles.slice(0, limit).map((f) => ({
          id: f.id,
          name: f.name,
          kind: f.kind,
          mimeType: f.mimeType,
          sizeBytes: f.sizeBytes,
          textLength: f.textContent.length,
          preview: f.textContent.slice(0, 240),
        }));
        return { content: [{ type: 'text', text: JSON.stringify({ total: files.length, files }, null, 2) }] };
      }

      case 'get_context_file': {
        const id = typeof args.id === 'string' ? args.id.trim() : '';
        if (!SAFE_ID_REGEX.test(id)) {
          return { isError: true, content: [{ type: 'text', text: 'Invalid context file ID.' }] };
        }
        const found = record.contextFiles.find((f) => f.id === id);
        if (!found) {
          return { isError: true, content: [{ type: 'text', text: `Context file "${id}" not found.` }] };
        }
        return {
          content: [
            {
              type: 'text',
              text: `# ${found.name} (${found.kind.toUpperCase()})\nMIME: ${found.mimeType}\n\n${found.textContent || '(No extracted text)'}`,
            },
          ],
        };
      }

      case 'list_actions': {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  total: record.triggeredActions.length,
                  actions: record.triggeredActions.map((a) => ({
                    id: a.id,
                    name: a.name,
                    description: a.description,
                    engine: a.engine,
                    outputFormat: a.outputFormat,
                    isDefault: a.isDefault,
                  })),
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case 'list_routing_rules': {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  total: record.routingRules.length,
                  rules: record.routingRules,
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case 'ask_memory': {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) {
          return { isError: true, content: [{ type: 'text', text: 'Query is required.' }] };
        }
        const res = await runGeminiMemoryQuery(deps, record, query);
        return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }

      case 'extract_notes': {
        const resolved = resolveSessionOrTranscript(record, args.session_id, args.transcript);
        if (resolved.error) {
          return { isError: true, content: [{ type: 'text', text: resolved.error }] };
        }
        const bookmarks = Array.isArray(args.bookmarks)
          ? args.bookmarks.map(String)
          : resolved.session?.bookmarks || [];
        const notes = await runGeminiNotesExtraction(deps, {
          transcript: resolved.transcript,
          bookmarks,
          contextFiles: record.contextFiles,
        });
        if (resolved.session && args.save === true) {
          resolved.session.summary = notes.summary;
          resolved.session.keyPoints = notes.keyPoints;
          resolved.session.actionItems = notes.actionItems;
          resolved.session.topics = notes.topics;
          resolved.session.updatedAtMs = Date.now();
          persistIndex();
        }
        return { content: [{ type: 'text', text: JSON.stringify(notes, null, 2) }] };
      }

      case 'run_action': {
        const resolved = resolveSessionOrTranscript(record, args.session_id, args.transcript);
        if (resolved.error) {
          return { isError: true, content: [{ type: 'text', text: resolved.error }] };
        }
        const rawActionKey = typeof args.action_id === 'string' ? args.action_id.trim() : '';
        const matchedAction = rawActionKey
          ? record.triggeredActions.find(
              (a) => a.id === rawActionKey || a.name.toLowerCase() === rawActionKey.toLowerCase()
            )
          : undefined;
        const customPrompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
        const prompt = matchedAction?.geminiPrompt || customPrompt;
        if (!prompt) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: rawActionKey
                  ? `Action "${rawActionKey}" not found. Call list_actions or pass a custom prompt.`
                  : 'Provide either action_id (from list_actions) or a custom prompt.',
              },
            ],
          };
        }
        const outcome = await runGeminiHarnessAction(deps, record, {
          transcript: resolved.transcript,
          title: resolved.session?.title || 'Recording Session',
          summary: resolved.session?.summary,
          keyPoints: resolved.session?.keyPoints,
          actionItems: resolved.session?.actionItems,
          actionName: matchedAction?.name || 'Custom Harness Action',
          prompt,
          outputFormat:
            typeof args.output_format === 'string'
              ? args.output_format
              : matchedAction?.outputFormat || 'structured_brief',
        });
        return { content: [{ type: 'text', text: JSON.stringify(outcome, null, 2) }] };
      }

      case 'classify_routing': {
        const resolved = resolveSessionOrTranscript(record, args.session_id, args.transcript);
        if (resolved.error) {
          return { isError: true, content: [{ type: 'text', text: resolved.error }] };
        }
        const decision = await runGeminiSmartRoutingClassification(deps, {
          transcript: resolved.transcript,
          title:
            typeof args.title === 'string' && args.title.trim()
              ? args.title.trim()
              : resolved.session?.title,
          summary: resolved.session?.summary,
          topics: resolved.session?.topics,
          rules: record.routingRules,
        });
        return { content: [{ type: 'text', text: JSON.stringify(decision, null, 2) }] };
      }

      case 'ingest_transcript': {
        const text = typeof args.transcript === 'string' ? args.transcript.trim() : '';
        if (!text) {
          return { isError: true, content: [{ type: 'text', text: 'transcript is required.' }] };
        }
        const res = await runSessionIngest(deps, record, {
          transcript: text,
          title: typeof args.title === 'string' ? args.title : undefined,
          source: args.source === 'google_meet' ? 'google_meet' : 'google_recorder',
          bookmarks: Array.isArray(args.bookmarks) ? args.bookmarks.map(String) : undefined,
          extractNotes: args.extract_notes !== false,
          classifyRouting: args.classify_routing === true,
          actionId: typeof args.action_id === 'string' ? args.action_id : undefined,
        });
        return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }

      default:
        return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${toolName}` }] };
    }
  } catch (err) {
    const formatted = deps.formatApiError(err);
    return { isError: true, content: [{ type: 'text', text: formatted.message }] };
  }
}

function getPublicBaseUrl(req: express.Request): string {
  if (process.env.APP_URL && /^https?:\/\//i.test(process.env.APP_URL)) {
    return process.env.APP_URL.replace(/\/+$/, '');
  }
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : req.protocol || 'http';
  const rawHost = req.get('host') || 'localhost:3000';
  const safeHost = rawHost.replace(/[^a-zA-Z0-9.:_-]/g, '') || 'localhost:3000';
  return `${proto}://${safeHost}`;
}

function buildOpenApiSpec(baseUrl: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Recorder Flow AI Harness API',
      version: '2.0.0',
      description:
        'Authenticated API and Remote MCP server for Kiro, Gemini, Antigravity, and external AI harnesses to pull recordings, bookmarks, and Context files, ingest transcripts or audio, query cross-session memory, classify Smart Routing, and run Triggered Actions.',
    },
    servers: [{ url: baseUrl }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Scoped Recorder Flow Source Token (rf_...) generated in Actions > Connect Source.',
        },
      },
    },
    paths: {
      '/api/v1/sessions': {
        get: {
          operationId: 'listRecordings',
          summary: 'List recent recordings, bookmarks, and Google Meet transcripts',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 15, minimum: 1, maximum: 50 } },
            { name: 'source', in: 'query', schema: { type: 'string', enum: ['all', 'google_recorder', 'google_meet'] } },
            { name: 'topic', in: 'query', schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'List of recording summaries with bookmarks' } },
        },
      },
      '/api/v1/sessions/latest': {
        get: {
          operationId: 'getLatestRecording',
          summary: 'Get the most recent recording with full transcript, marked moments, and notes',
          responses: { '200': { description: 'Latest recording session' } },
        },
      },
      '/api/v1/sessions/{id}': {
        get: {
          operationId: 'getRecordingById',
          summary: 'Get a specific recording session with full transcript, bookmarks, notes, and action items',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Full recording session' } },
        },
      },
      '/api/v1/sessions/ingest': {
        post: {
          operationId: 'ingestSession',
          summary: 'Submit a transcript or base64 audio to transcribe, extract AI notes, classify Smart Routing, and save',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    source: { type: 'string', enum: ['google_recorder', 'google_meet'] },
                    transcript: { type: 'string' },
                    audioBase64: { type: 'string' },
                    audioMimeType: { type: 'string' },
                    durationSec: { type: 'number' },
                    bookmarks: { type: 'array', items: { type: 'string' } },
                    extractNotes: { type: 'boolean', default: true },
                    classifyRouting: { type: 'boolean', default: false },
                    actionId: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Processed and stored session' } },
        },
      },
      '/api/v1/search': {
        get: {
          operationId: 'searchRecordingsAndFiles',
          summary: 'Search across transcripts, marked moments, summaries, action items, and saved Context files',
          parameters: [
            { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 8, minimum: 1, maximum: 20 } },
          ],
          responses: { '200': { description: 'Ranked matching sessions and context files' } },
        },
      },
      '/api/v1/context-files': {
        get: {
          operationId: 'listContextFiles',
          summary: 'List saved Context files (text, code, PDFs, image OCR)',
          responses: { '200': { description: 'Saved context files' } },
        },
      },
      '/api/v1/context-files/{id}': {
        get: {
          operationId: 'getContextFileById',
          summary: 'Get the full text content of a saved Context file',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Context file content' } },
        },
      },
      '/api/v1/actions': {
        get: {
          operationId: 'listTriggeredActions',
          summary: 'List user-configured and starter Triggered Actions',
          responses: { '200': { description: 'Configured actions list' } },
        },
      },
      '/api/v1/actions/run': {
        post: {
          operationId: 'runTriggeredAction',
          summary: 'Run a saved Triggered Action or custom prompt against a session or raw transcript',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    sessionId: { type: 'string', description: 'Recording ID or "latest"' },
                    transcript: { type: 'string' },
                    title: { type: 'string' },
                    actionId: { type: 'string' },
                    prompt: { type: 'string' },
                    outputFormat: {
                      type: 'string',
                      enum: ['structured_brief', 'email_draft', 'task_checklist', 'json_payload'],
                    },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Generated action output' } },
        },
      },
      '/api/v1/notes/extract': {
        post: {
          operationId: 'extractAiNotes',
          summary: 'Extract structured AI notes (title, summary, key points, action items, topics)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    sessionId: { type: 'string', description: 'Recording ID or "latest"' },
                    transcript: { type: 'string' },
                    bookmarks: { type: 'array', items: { type: 'string' } },
                    save: { type: 'boolean', default: false },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Structured AI notes' } },
        },
      },
      '/api/v1/memory/query': {
        post: {
          operationId: 'queryCrossSessionMemory',
          summary: 'Ask a cross-session question across saved recordings and Context files via Gemini',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['query'],
                  properties: { query: { type: 'string' } },
                },
              },
            },
          },
          responses: { '200': { description: 'Synthesized answer with citations and open commitments' } },
        },
      },
      '/api/v1/routing/rules': {
        get: {
          operationId: 'listRoutingRules',
          summary: 'List configured Smart Routing destination rules',
          responses: { '200': { description: 'Smart Routing rules' } },
        },
      },
      '/api/v1/routing/classify': {
        post: {
          operationId: 'classifySmartRouting',
          summary: 'Classify a recording or transcript into a Smart Routing destination using Gemini Decisions API',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    sessionId: { type: 'string', description: 'Recording ID or "latest"' },
                    transcript: { type: 'string' },
                    title: { type: 'string' },
                    summary: { type: 'string' },
                    topics: { type: 'array', items: { type: 'string' } },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Calibrated routing decision and probabilities' } },
        },
      },
    },
  };
}

export function registerSourceBridgeRoutes(
  app: express.Express,
  deps: SourceBridgeGeminiDeps
): void {
  // ── User Management Endpoints (Firebase ID Token authenticated) ──

  app.get('/api/source/status', async (req, res) => {
    const idToken = extractBearer(req);
    if (!idToken) {
      res.status(401).json({ error: 'Sign in with Google to view source status.' });
      return;
    }
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ error: 'Invalid or expired Google session.' });
      return;
    }
    const rec = getOrCreateUserRecord(verified);
    res.json({
      hasToken: Boolean(rec.tokenHash),
      tokenPreview: rec.tokenPreview,
      tokenCreatedAtMs: rec.tokenCreatedAtMs,
      lastSyncedAtMs: rec.lastSyncedAtMs,
      lastPulledAtMs: rec.lastPulledAtMs,
      recordingsCount: rec.recordings.length,
      contextFilesCount: rec.contextFiles.length,
      actionsCount: rec.triggeredActions.length,
      routingRulesCount: rec.routingRules.length,
      baseUrl: getPublicBaseUrl(req),
    });
  });

  app.post('/api/source/token', async (req, res) => {
    const idToken = extractBearer(req);
    if (!idToken) {
      res.status(401).json({ error: 'Sign in with Google to generate a source token.' });
      return;
    }
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ error: 'Invalid or expired Google session.' });
      return;
    }
    const rec = getOrCreateUserRecord(verified);
    const rawToken = `rf_${crypto.randomBytes(32).toString('base64url')}`;
    rec.tokenHash = sha256Hex(rawToken);
    rec.tokenPreview = `${rawToken.slice(0, 7)}...${rawToken.slice(-4)}`;
    rec.tokenCreatedAtMs = Date.now();
    persistIndex();

    res.json({
      token: rawToken,
      tokenPreview: rec.tokenPreview,
      tokenCreatedAtMs: rec.tokenCreatedAtMs,
      baseUrl: getPublicBaseUrl(req),
    });
  });

  app.delete('/api/source/token', async (req, res) => {
    const idToken = extractBearer(req);
    if (!idToken) {
      res.status(401).json({ error: 'Sign in with Google to revoke your source token.' });
      return;
    }
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ error: 'Invalid or expired Google session.' });
      return;
    }
    const rec = getOrCreateUserRecord(verified);
    rec.tokenHash = null;
    rec.tokenPreview = null;
    rec.tokenCreatedAtMs = null;
    persistIndex();
    res.json({ revoked: true });
  });

  app.post('/api/source/sync', async (req, res) => {
    const idToken = extractBearer(req);
    if (!idToken) {
      res.status(401).json({ error: 'Sign in with Google to sync source data.' });
      return;
    }
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ error: 'Invalid or expired Google session.' });
      return;
    }
    const rec = getOrCreateUserRecord(verified);
    const body = req.body as {
      recordings?: unknown;
      contextFiles?: unknown;
      actions?: unknown;
      routingRules?: unknown;
      ackIngestedIds?: unknown;
    };

    if (Array.isArray(body.ackIngestedIds)) {
      const ackSet = new Set(
        body.ackIngestedIds.filter((x): x is string => typeof x === 'string' && SAFE_ID_REGEX.test(x))
      );
      rec.pendingIngestedIds = rec.pendingIngestedIds.filter((id) => !ackSet.has(id));
    }

    if (Array.isArray(body.recordings)) {
      const clientRecs = sanitizeSyncRecordings(body.recordings);
      const clientIds = new Set(clientRecs.map((r) => r.id));
      // Preserve any unacknowledged API-ingested sessions until client saves them to Firestore
      const preservedPending = rec.recordings.filter(
        (r) => rec.pendingIngestedIds.includes(r.id) && !clientIds.has(r.id)
      );
      rec.recordings = [...preservedPending, ...clientRecs]
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .slice(0, 50);
    }
    if (Array.isArray(body.contextFiles)) {
      rec.contextFiles = sanitizeSyncContextFiles(body.contextFiles);
    }
    if (Array.isArray(body.actions)) {
      rec.triggeredActions = sanitizeSyncActions(body.actions);
    }
    if (Array.isArray(body.routingRules)) {
      rec.routingRules = sanitizeSyncRoutingRules(body.routingRules);
    }

    rec.lastSyncedAtMs = Date.now();
    persistIndex();

    const pendingIngestedSessions = rec.recordings.filter((r) =>
      rec.pendingIngestedIds.includes(r.id)
    );

    res.json({
      synced: true,
      recordingsCount: rec.recordings.length,
      contextFilesCount: rec.contextFiles.length,
      actionsCount: rec.triggeredActions.length,
      routingRulesCount: rec.routingRules.length,
      lastSyncedAtMs: rec.lastSyncedAtMs,
      pendingIngestedSessions,
    });
  });

  // ── Remote Streamable HTTP MCP Server (/api/mcp) ──

  app.get('/api/mcp', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Use POST with JSON-RPC 2.0 payloads for MCP requests.' });
  });

  app.post('/api/mcp', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'Unauthorized. Provide Authorization: Bearer <rf_token>.' },
      });
      return;
    }

    const msg = req.body as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };

    if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') {
      res.status(400).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request.' },
      });
      return;
    }

    const reqId = msg.id ?? null;
    const params = msg.params && typeof msg.params === 'object' ? msg.params : {};

    if (msg.method === 'notifications/initialized' || msg.method === 'notifications/cancelled') {
      res.status(202).end();
      return;
    }

    switch (msg.method) {
      case 'initialize': {
        const clientVersion =
          typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-03-26';
        res.json({
          jsonrpc: '2.0',
          id: reqId,
          result: {
            protocolVersion: clientVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
            },
            serverInfo: {
              name: 'recorder-flow',
              version: '2.0.0',
            },
            instructions:
              'Recorder Flow MCP server for Kiro, Gemini, and Antigravity. Pull transcripts, marked moments, and Context files; query cross-session memory; extract notes; classify Smart Routing; run Triggered Actions; or ingest new transcripts.',
          },
        });
        return;
      }

      case 'ping': {
        res.json({ jsonrpc: '2.0', id: reqId, result: {} });
        return;
      }

      case 'tools/list': {
        res.json({
          jsonrpc: '2.0',
          id: reqId,
          result: { tools: MCP_TOOLS },
        });
        return;
      }

      case 'tools/call': {
        const toolName = typeof params.name === 'string' ? params.name : '';
        const toolArgs =
          params.arguments && typeof params.arguments === 'object'
            ? (params.arguments as Record<string, unknown>)
            : {};
        const toolResult = await executeMcpTool(deps, record, toolName, toolArgs);
        res.json({
          jsonrpc: '2.0',
          id: reqId,
          result: toolResult,
        });
        return;
      }

      case 'resources/list': {
        const resources: Array<{
          uri: string;
          name: string;
          description: string;
          mimeType: string;
        }> = [];
        if (record.recordings[0]) {
          resources.push({
            uri: 'recorder://sessions/latest',
            name: `Latest: ${record.recordings[0].title}`,
            description: 'Most recent recording or meeting transcript with AI notes & marked moments',
            mimeType: 'text/markdown',
          });
        }
        for (const r of record.recordings.slice(0, 20)) {
          resources.push({
            uri: `recorder://sessions/${r.id}`,
            name: r.title,
            description: r.summary.slice(0, 140) || 'Recorded session transcript',
            mimeType: 'text/markdown',
          });
        }
        for (const f of record.contextFiles.slice(0, 15)) {
          resources.push({
            uri: `recorder://files/${f.id}`,
            name: f.name,
            description: `Saved ${f.kind.toUpperCase()} context file`,
            mimeType: 'text/plain',
          });
        }
        res.json({
          jsonrpc: '2.0',
          id: reqId,
          result: { resources },
        });
        return;
      }

      case 'resources/read': {
        const uri = typeof params.uri === 'string' ? params.uri.trim() : '';
        if (uri === 'recorder://sessions/latest') {
          const latest = record.recordings[0];
          if (!latest) {
            res.json({
              jsonrpc: '2.0',
              id: reqId,
              error: { code: -32002, message: 'No recordings available.' },
            });
            return;
          }
          res.json({
            jsonrpc: '2.0',
            id: reqId,
            result: {
              contents: [{ uri, mimeType: 'text/markdown', text: formatRecordingMarkdown(latest) }],
            },
          });
          return;
        }
        if (uri.startsWith('recorder://sessions/')) {
          const id = uri.slice('recorder://sessions/'.length);
          const found = SAFE_ID_REGEX.test(id)
            ? record.recordings.find((r) => r.id === id)
            : undefined;
          if (!found) {
            res.json({
              jsonrpc: '2.0',
              id: reqId,
              error: { code: -32002, message: `Session not found: ${id}` },
            });
            return;
          }
          res.json({
            jsonrpc: '2.0',
            id: reqId,
            result: {
              contents: [{ uri, mimeType: 'text/markdown', text: formatRecordingMarkdown(found) }],
            },
          });
          return;
        }
        if (uri.startsWith('recorder://files/')) {
          const id = uri.slice('recorder://files/'.length);
          const found = SAFE_ID_REGEX.test(id)
            ? record.contextFiles.find((f) => f.id === id)
            : undefined;
          if (!found) {
            res.json({
              jsonrpc: '2.0',
              id: reqId,
              error: { code: -32002, message: `File not found: ${id}` },
            });
            return;
          }
          res.json({
            jsonrpc: '2.0',
            id: reqId,
            result: {
              contents: [{ uri, mimeType: 'text/plain', text: found.textContent }],
            },
          });
          return;
        }
        res.json({
          jsonrpc: '2.0',
          id: reqId,
          error: { code: -32602, message: `Unsupported resource URI: ${uri}` },
        });
        return;
      }

      default:
        res.json({
          jsonrpc: '2.0',
          id: reqId,
          error: { code: -32601, message: `Method not found: ${msg.method}` },
        });
    }
  });

  // ── Public OpenAPI 3.1 Schema (no user data) ──

  app.get('/api/v1/openapi.json', (req, res) => {
    res.json(buildOpenApiSpec(getPublicBaseUrl(req)));
  });

  // ── Authenticated REST Source & Feature API (/api/v1/*) ──

  app.get('/api/v1/sessions', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 15));
    const source = typeof req.query.source === 'string' ? req.query.source : 'all';
    const topic = typeof req.query.topic === 'string' ? req.query.topic.trim().toLowerCase() : '';
    let list = record.recordings;
    if (source === 'google_recorder' || source === 'google_meet') {
      list = list.filter((r) => r.source === source);
    }
    if (topic) {
      list = list.filter(
        (r) =>
          r.topics.some((t) => t.toLowerCase().includes(topic)) ||
          r.title.toLowerCase().includes(topic)
      );
    }
    res.json({
      total: list.length,
      sessions: list.slice(0, limit).map(formatRecordingSummary),
    });
  });

  app.get('/api/v1/sessions/latest', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    const latest = record.recordings[0];
    if (!latest) {
      res.status(404).json({ error: 'No recordings synced yet.' });
      return;
    }
    res.json({
      session: {
        ...latest,
        createdAt: new Date(latest.createdAtMs).toISOString(),
        markdown: formatRecordingMarkdown(latest),
      },
    });
  });

  app.get('/api/v1/sessions/:id', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    const id = req.params.id?.trim() || '';
    if (!SAFE_ID_REGEX.test(id)) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }
    const found = record.recordings.find((r) => r.id === id);
    if (!found) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    res.json({
      session: {
        ...found,
        createdAt: new Date(found.createdAtMs).toISOString(),
        markdown: formatRecordingMarkdown(found),
      },
    });
  });

  app.post('/api/v1/sessions/ingest', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    try {
      const body = req.body as {
        title?: string;
        source?: 'google_recorder' | 'google_meet';
        transcript?: string;
        audioBase64?: string;
        audioMimeType?: string;
        durationSec?: number;
        bookmarks?: string[];
        extractNotes?: boolean;
        classifyRouting?: boolean;
        actionId?: string;
      };
      const outcome = await runSessionIngest(deps, record, body || {});
      res.status(201).json(outcome);
    } catch (err) {
      const formatted = deps.formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/v1/search', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.status(400).json({ error: 'Query parameter "q" is required.' });
      return;
    }
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 8));
    res.json(searchUserSource(record, q, limit, true));
  });

  app.get('/api/v1/context-files', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    res.json({
      total: record.contextFiles.length,
      files: record.contextFiles.map((f) => ({
        id: f.id,
        name: f.name,
        kind: f.kind,
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes,
        textLength: f.textContent.length,
        preview: f.textContent.slice(0, 240),
      })),
    });
  });

  app.get('/api/v1/context-files/:id', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    const id = req.params.id?.trim() || '';
    if (!SAFE_ID_REGEX.test(id)) {
      res.status(400).json({ error: 'Invalid file ID.' });
      return;
    }
    const found = record.contextFiles.find((f) => f.id === id);
    if (!found) {
      res.status(404).json({ error: 'Context file not found.' });
      return;
    }
    res.json({ file: found });
  });

  app.get('/api/v1/actions', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    res.json({
      total: record.triggeredActions.length,
      actions: record.triggeredActions.map((a) => ({
        id: a.id,
        name: a.name,
        description: a.description,
        engine: a.engine,
        outputFormat: a.outputFormat,
        isDefault: a.isDefault,
      })),
    });
  });

  app.post('/api/v1/actions/run', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    try {
      const body = req.body as {
        sessionId?: string;
        transcript?: string;
        title?: string;
        actionId?: string;
        prompt?: string;
        outputFormat?: string;
      };
      const resolved = resolveSessionOrTranscript(record, body?.sessionId, body?.transcript);
      if (resolved.error) {
        res.status(400).json({ error: resolved.error });
        return;
      }
      const rawActionKey = typeof body?.actionId === 'string' ? body.actionId.trim() : '';
      const matchedAction = rawActionKey
        ? record.triggeredActions.find(
            (a) => a.id === rawActionKey || a.name.toLowerCase() === rawActionKey.toLowerCase()
          )
        : undefined;
      const prompt = matchedAction?.geminiPrompt || (typeof body?.prompt === 'string' ? body.prompt.trim() : '');
      if (!prompt) {
        res.status(400).json({ error: 'Provide either a valid actionId or a custom prompt.' });
        return;
      }
      const result = await runGeminiHarnessAction(deps, record, {
        transcript: resolved.transcript,
        title:
          (typeof body?.title === 'string' && body.title.trim()) ||
          resolved.session?.title ||
          'Recording Session',
        summary: resolved.session?.summary,
        keyPoints: resolved.session?.keyPoints,
        actionItems: resolved.session?.actionItems,
        actionName: matchedAction?.name || 'Custom Harness Action',
        prompt,
        outputFormat: body?.outputFormat || matchedAction?.outputFormat || 'structured_brief',
      });
      res.json(result);
    } catch (err) {
      const formatted = deps.formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/v1/notes/extract', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    try {
      const body = req.body as {
        sessionId?: string;
        transcript?: string;
        bookmarks?: string[];
        save?: boolean;
      };
      const resolved = resolveSessionOrTranscript(record, body?.sessionId, body?.transcript);
      if (resolved.error) {
        res.status(400).json({ error: resolved.error });
        return;
      }
      const bookmarks = Array.isArray(body?.bookmarks)
        ? body.bookmarks.map(String)
        : resolved.session?.bookmarks || [];
      const notes = await runGeminiNotesExtraction(deps, {
        transcript: resolved.transcript,
        bookmarks,
        contextFiles: record.contextFiles,
      });
      if (resolved.session && body?.save === true) {
        resolved.session.summary = notes.summary;
        resolved.session.keyPoints = notes.keyPoints;
        resolved.session.actionItems = notes.actionItems;
        resolved.session.topics = notes.topics;
        resolved.session.updatedAtMs = Date.now();
        persistIndex();
      }
      res.json(notes);
    } catch (err) {
      const formatted = deps.formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/v1/memory/query', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    try {
      const body = req.body as { query?: string };
      if (!body?.query || typeof body.query !== 'string' || !body.query.trim()) {
        res.status(400).json({ error: 'Query text is required.' });
        return;
      }
      const result = await runGeminiMemoryQuery(deps, record, body.query);
      res.json(result);
    } catch (err) {
      const formatted = deps.formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/v1/routing/rules', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    res.json({
      total: record.routingRules.length,
      rules: record.routingRules,
    });
  });

  app.post('/api/v1/routing/classify', async (req, res) => {
    const record = await authenticateExternalSourceCaller(req);
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="recorder-flow"');
      res.status(401).json({ error: 'Authorization: Bearer <token> is required.' });
      return;
    }
    try {
      const body = req.body as {
        sessionId?: string;
        transcript?: string;
        title?: string;
        summary?: string;
        topics?: string[];
        rules?: unknown;
      };
      const resolved = resolveSessionOrTranscript(record, body?.sessionId, body?.transcript);
      if (resolved.error) {
        res.status(400).json({ error: resolved.error });
        return;
      }
      const customRules = Array.isArray(body?.rules) ? sanitizeSyncRoutingRules(body.rules) : [];
      const rulesToUse = customRules.length > 0 ? customRules : record.routingRules;
      const decision = await runGeminiSmartRoutingClassification(deps, {
        transcript: resolved.transcript,
        title:
          (typeof body?.title === 'string' && body.title.trim()) ||
          resolved.session?.title,
        summary:
          (typeof body?.summary === 'string' && body.summary.trim()) ||
          resolved.session?.summary,
        topics: Array.isArray(body?.topics) ? body.topics.map(String) : resolved.session?.topics,
        rules: rulesToUse,
      });
      res.json(decision);
    } catch (err) {
      const formatted = deps.formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
}
