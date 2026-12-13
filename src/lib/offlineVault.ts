import type {
  ActionExecutionResult,
  CategoryBriefing,
  ContextAttachment,
  ExtractedNotes,
  MeetingCategory,
  MemorySearchResult,
  RecordingSession,
  SpeakerProfile,
  TriggeredAction,
} from '../types';
import { STARTER_TRIGGERED_ACTIONS } from './starterActions';

const OFFLINE_ONLY_KEY = 'recorder_flow_offline_only';
const LOCAL_RECORDINGS_KEY = 'recorder_flow_local_recordings_v1';
const LOCAL_ACTIONS_KEY = 'recorder_flow_local_actions_v1';
const LOCAL_CONTEXT_KEY = 'recorder_flow_local_context_v1';
const LOCAL_CATEGORIES_KEY = 'recorder_flow_categories_v1';
const LOCAL_SPEAKERS_KEY = 'recorder_flow_speakers_v1';
const CATEGORY_BRIEFINGS_KEY = 'recorder_flow_category_briefings_v1';
const IMPORTED_INBOX_KEY = 'recorder_flow_vault_imported_inbox_v1';
const DEFAULT_DRIVE_FOLDER_KEY = 'recorder_flow_default_drive_folder_v1';
const DISMISSED_AUTOLOAD_KEY = 'recorder_flow_dismissed_autoload_ids_v1';

export const STARTER_CATEGORIES: MeetingCategory[] = [
  {
    id: 'cat_team_sync',
    ownerId: 'local',
    name: 'Team Standup',
    description: 'Recurring team status updates, blockers, and sprint deliverables.',
    regularAttendees: [],
    createdAtMs: 1700000001000,
    updatedAtMs: 1700000001000,
  },
  {
    id: 'cat_one_on_one',
    ownerId: 'local',
    name: '1:1 Check-ins',
    description: 'Direct coaching, feedback, career goals, and personal follow-ups.',
    regularAttendees: [],
    createdAtMs: 1700000002000,
    updatedAtMs: 1700000002000,
  },
  {
    id: 'cat_client_calls',
    ownerId: 'local',
    name: 'Client & Partner Calls',
    description: 'External stakeholder meetings, scope discussions, and commitments.',
    regularAttendees: [],
    createdAtMs: 1700000003000,
    updatedAtMs: 1700000003000,
  },
];

const IDB_NAME = 'recorder_flow_local_vault_db';
const IDB_STORE = 'handles';
const IDB_DIR_KEY = 'default_local_folder';

export interface LocalVaultInfo {
  connected: boolean;
  needsPermission?: boolean;
  name: string;
  path: string | null;
  mode: 'electron' | 'fs_api' | 'none';
}

export interface DefaultDriveFolder {
  id: string;
  name: string;
  webViewLink?: string;
}

export interface VaultInboxFile {
  name: string;
  content: string;
  modifiedMs: number;
}

// Browser File System Access API runtime handle
interface FsWritableStream {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
}

interface FsFileHandle {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<FsWritableStream>;
}

interface FsDirectoryHandle {
  kind: 'directory';
  name: string;
  getDirectoryHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<FsDirectoryHandle>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FsFileHandle>;
  removeEntry: (name: string) => Promise<void>;
  entries: () => AsyncIterable<[string, FsFileHandle | FsDirectoryHandle]>;
  queryPermission?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

let activeBrowserDirHandle: FsDirectoryHandle | null = null;
let savedBrowserDirHandle: FsDirectoryHandle | null = null;

// IndexedDB helpers for persisting FileSystemDirectoryHandle across browser reloads
function openHandleDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function persistBrowserDirHandle(handle: FsDirectoryHandle | null): Promise<void> {
  const db = await openHandleDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      if (handle) store.put(handle, IDB_DIR_KEY);
      else store.delete(IDB_DIR_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  db.close();
}

async function loadPersistedBrowserDirHandle(): Promise<FsDirectoryHandle | null> {
  const db = await openHandleDb();
  if (!db) return null;
  const result = await new Promise<FsDirectoryHandle | null>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_DIR_KEY);
      req.onsuccess = () => resolve((req.result as FsDirectoryHandle) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  db.close();
  return result;
}

export function supportsBrowserDirectoryPicker(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      'function'
  );
}

export function loadOfflineOnlyMode(): boolean {
  try {
    return localStorage.getItem(OFFLINE_ONLY_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveOfflineOnlyMode(enabled: boolean): void {
  try {
    localStorage.setItem(OFFLINE_ONLY_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage error
  }
}

export function loadDefaultDriveFolder(): DefaultDriveFolder | null {
  try {
    const raw = localStorage.getItem(DEFAULT_DRIVE_FOLDER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DefaultDriveFolder>;
    if (parsed && typeof parsed.id === 'string' && parsed.id && typeof parsed.name === 'string') {
      return {
        id: parsed.id,
        name: parsed.name,
        webViewLink: typeof parsed.webViewLink === 'string' ? parsed.webViewLink : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveDefaultDriveFolder(folder: DefaultDriveFolder | null): void {
  try {
    if (!folder) {
      localStorage.removeItem(DEFAULT_DRIVE_FOLDER_KEY);
      return;
    }
    localStorage.setItem(DEFAULT_DRIVE_FOLDER_KEY, JSON.stringify(folder));
  } catch {
    // Ignore storage error
  }
}

export function loadDismissedAutoLoadIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DISMISSED_AUTOLOAD_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function addDismissedAutoLoadIds(ids: string[]): void {
  try {
    const next = loadDismissedAutoLoadIds();
    for (const id of ids) {
      if (id) next.add(id);
    }
    localStorage.setItem(DISMISSED_AUTOLOAD_KEY, JSON.stringify(Array.from(next).slice(-400)));
  } catch {
    // Ignore storage error
  }
}

export function loadLocalRecordings(): RecordingSession[] {
  try {
    const raw = localStorage.getItem(LOCAL_RECORDINGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is RecordingSession => Boolean(item && typeof item.id === 'string'))
      .slice(0, 100);
  } catch {
    return [];
  }
}

export function saveLocalRecordings(recordings: RecordingSession[]): void {
  try {
    const trimmed = recordings.slice(0, 100);
    localStorage.setItem(LOCAL_RECORDINGS_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore quota error
  }
}

export function loadLocalActions(): TriggeredAction[] {
  try {
    const raw = localStorage.getItem(LOCAL_ACTIONS_KEY);
    if (!raw) return STARTER_TRIGGERED_ACTIONS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return STARTER_TRIGGERED_ACTIONS;
    return parsed.slice(0, 40) as TriggeredAction[];
  } catch {
    return STARTER_TRIGGERED_ACTIONS;
  }
}

export function saveLocalActions(actions: TriggeredAction[]): void {
  try {
    localStorage.setItem(LOCAL_ACTIONS_KEY, JSON.stringify(actions.slice(0, 40)));
  } catch {
    // Ignore storage error
  }
}

export function loadLocalContextFiles(): ContextAttachment[] {
  try {
    const raw = localStorage.getItem(LOCAL_CONTEXT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 20) as ContextAttachment[];
  } catch {
    return [];
  }
}

export function saveLocalContextFiles(files: ContextAttachment[]): void {
  try {
    const light = files.slice(0, 20).map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      kind: f.kind,
      sizeBytes: f.sizeBytes,
      textContent: (f.textContent || '').slice(0, 20000),
    }));
    localStorage.setItem(LOCAL_CONTEXT_KEY, JSON.stringify(light));
  } catch {
    // Ignore quota error
  }
}

export function loadLocalCategories(): MeetingCategory[] {
  try {
    const raw = localStorage.getItem(LOCAL_CATEGORIES_KEY);
    if (!raw) return STARTER_CATEGORIES;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return STARTER_CATEGORIES;
    return parsed
      .filter((c): c is MeetingCategory => Boolean(c && typeof c.id === 'string' && typeof c.name === 'string'))
      .slice(0, 40)
      .map((c) => ({
        id: c.id,
        ownerId: c.ownerId || 'local',
        name: c.name.trim().slice(0, 80) || 'Category',
        description: typeof c.description === 'string' ? c.description.slice(0, 300) : '',
        regularAttendees: Array.isArray(c.regularAttendees)
          ? c.regularAttendees
              .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
              .map((a) => a.trim().slice(0, 80))
              .slice(0, 25)
          : [],
        createdAtMs: typeof c.createdAtMs === 'number' ? c.createdAtMs : Date.now(),
        updatedAtMs: typeof c.updatedAtMs === 'number' ? c.updatedAtMs : Date.now(),
      }));
  } catch {
    return STARTER_CATEGORIES;
  }
}

export function saveLocalCategories(categories: MeetingCategory[]): void {
  try {
    localStorage.setItem(LOCAL_CATEGORIES_KEY, JSON.stringify(categories.slice(0, 40)));
  } catch {
    // Ignore quota error
  }
}

export function loadCategoryBriefingCache(): Record<string, CategoryBriefing> {
  try {
    const raw = localStorage.getItem(CATEGORY_BRIEFINGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, CategoryBriefing>) : {};
  } catch {
    return {};
  }
}

export function saveCategoryBriefingCache(cache: Record<string, CategoryBriefing>): void {
  try {
    localStorage.setItem(CATEGORY_BRIEFINGS_KEY, JSON.stringify(cache));
  } catch {
    // Ignore quota error
  }
}

export function loadLocalSpeakers(): SpeakerProfile[] {
  try {
    const raw = localStorage.getItem(LOCAL_SPEAKERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is SpeakerProfile => Boolean(s && typeof s.id === 'string' && typeof s.name === 'string'))
      .slice(0, 100)
      .map((s) => ({
        id: s.id,
        ownerId: s.ownerId || 'local',
        name: s.name.trim().slice(0, 80) || 'Speaker',
        role: typeof s.role === 'string' ? s.role.slice(0, 120) : '',
        company: typeof s.company === 'string' ? s.company.slice(0, 120) : '',
        email: typeof s.email === 'string' ? s.email.slice(0, 160) : '',
        notes: typeof s.notes === 'string' ? s.notes.slice(0, 2000) : '',
        aliases: Array.isArray(s.aliases)
          ? s.aliases
              .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
              .map((a) => a.trim().slice(0, 60))
              .slice(0, 20)
          : [],
        categoryIds: Array.isArray(s.categoryIds)
          ? s.categoryIds
              .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
              .slice(0, 40)
          : [],
        isSelf: Boolean(s.isSelf),
        createdAtMs: typeof s.createdAtMs === 'number' ? s.createdAtMs : Date.now(),
        updatedAtMs: typeof s.updatedAtMs === 'number' ? s.updatedAtMs : Date.now(),
      }));
  } catch {
    return [];
  }
}

export function saveLocalSpeakers(speakers: SpeakerProfile[]): void {
  try {
    localStorage.setItem(LOCAL_SPEAKERS_KEY, JSON.stringify(speakers.slice(0, 100)));
  } catch {
    // Ignore quota error
  }
}

function loadImportedInboxKeys(): Set<string> {
  try {
    const raw = localStorage.getItem(IMPORTED_INBOX_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveImportedInboxKeys(keys: Set<string>): void {
  try {
    localStorage.setItem(IMPORTED_INBOX_KEY, JSON.stringify(Array.from(keys).slice(-200)));
  } catch {
    // Ignore storage error
  }
}

export function buildSessionFileName(session: RecordingSession): string {
  const date = new Date(session.createdAtMs || Date.now());
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const slug =
    (session.title || 'session')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 44) || 'session';
  const safeId = session.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(-14) || 'rec';
  return `${yyyy}-${mm}-${dd}_${slug}_${safeId}.md`;
}

export function formatSessionToMarkdown(session: RecordingSession): string {
  const createdIso = new Date(session.createdAtMs || Date.now()).toISOString();
  const safeTitle = (session.title || 'Untitled Recording').replace(/\r?\n/g, ' ').trim();
  const frontmatterLines = [
    '---',
    `id: "${session.id}"`,
    `title: "${safeTitle.replace(/"/g, '\\"')}"`,
    `source: "${session.source}"`,
    `created: "${createdIso}"`,
    `duration_sec: ${Math.round(session.durationSec || 0)}`,
  ];
  if (session.categoryId) {
    frontmatterLines.push(`category_id: "${session.categoryId.replace(/"/g, '')}"`);
  }
  if (session.categoryName) {
    frontmatterLines.push(`category_name: "${session.categoryName.replace(/"/g, '\\"')}"`);
  }
  frontmatterLines.push('---');
  const frontmatter = frontmatterLines.join('\n');

  const sections: string[] = [frontmatter, `# ${safeTitle}`];
  if (session.summary?.trim()) {
    sections.push(`## Summary\n${session.summary.trim()}`);
  }
  if (session.keyPoints?.length) {
    sections.push(`## Key Points\n${session.keyPoints.map((p) => `- ${p}`).join('\n')}`);
  }
  if (session.actionItems?.length) {
    sections.push(`## Action Items\n${session.actionItems.map((a) => `- [ ] ${a}`).join('\n')}`);
  }
  if (session.bookmarks?.length) {
    sections.push(`## Marked Moments\n${session.bookmarks.map((b) => `- ${b}`).join('\n')}`);
  }
  if (session.actionOutput?.trim()) {
    const label = session.triggeredActionName || 'Action Output';
    sections.push(`## ${label}\n${session.actionOutput.trim()}`);
  }
  if (session.transcript?.trim()) {
    sections.push(`## Transcript\n${session.transcript.trim()}`);
  }
  return `${sections.join('\n\n')}\n`;
}

export function parseMarkdownFileToSession(
  fileName: string,
  rawContent: string,
  modifiedMs: number
): RecordingSession {
  const text = rawContent.replace(/\r\n/g, '\n').trim();
  let body = text;
  let id = '';
  let title = '';
  let source: 'google_recorder' | 'google_meet' = 'google_recorder';
  let createdAtMs = modifiedMs || Date.now();
  let durationSec = 0;
  let categoryId = '';
  let categoryName = '';

  // Parse optional YAML frontmatter
  const fmMatch = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (fmMatch) {
    const fmBlock = fmMatch[1];
    body = fmMatch[2].trim();
    for (const line of fmBlock.split('\n')) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim();
      const val = line
        .slice(idx + 1)
        .trim()
        .replace(/^"(.*)"$/, '$1')
        .replace(/\\"/g, '"');
      if (key === 'id' && val) id = val;
      else if (key === 'title' && val) title = val;
      else if (key === 'source' && val === 'google_meet') source = 'google_meet';
      else if (key === 'category_id' && val) categoryId = val;
      else if (key === 'category_name' && val) categoryName = val;
      else if (key === 'created' && val) {
        const parsed = Date.parse(val);
        if (!Number.isNaN(parsed)) createdAtMs = parsed;
      } else if (key === 'duration_sec') {
        const n = Number(val);
        if (!Number.isNaN(n) && n >= 0) durationSec = n;
      }
    }
  }

  // Extract H1 title if missing
  if (!title) {
    const h1 = body.match(/^#\s+(.+)$/m);
    title = h1 ? h1[1].trim() : fileName.replace(/\.(md|markdown|txt)$/i, '').replace(/[_-]+/g, ' ');
  }

  // Extract structured sections if present
  const extractSection = (heading: string): string => {
    const re = new RegExp(`^##\\s+${heading}\\s*\\n([\\s\\S]*?)(?=^##\\s+|$)`, 'im');
    const m = body.match(re);
    return m ? m[1].trim() : '';
  };

  const summarySec = extractSection('Summary');
  const keyPointsSec = extractSection('Key Points');
  const actionItemsSec = extractSection('Action Items');
  const bookmarksSec = extractSection('Marked Moments');
  const transcriptSec = extractSection('Transcript');

  const parseBullets = (block: string) =>
    block
      .split('\n')
      .map((l) => l.replace(/^\s*[-*]\s+(\[[ xX]\]\s+)?/, '').trim())
      .filter(Boolean);

  const transcript = transcriptSec || body.replace(/^#\s+.+\n?/, '').trim();
  const fallbackNotes =
    !summarySec && transcript ? extractNotesLocally(transcript, parseBullets(bookmarksSec)) : null;

  const safeSlug = fileName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const resolvedId = id || `vault_${safeSlug || 'file'}`;

  return {
    id: resolvedId,
    ownerId: 'local',
    source,
    title: title || 'Local Transcript',
    categoryId: categoryId || undefined,
    categoryName: categoryName || undefined,
    durationSec,
    transcript,
    summary: summarySec || fallbackNotes?.summary || '',
    keyPoints: keyPointsSec ? parseBullets(keyPointsSec) : fallbackNotes?.keyPoints || [],
    actionItems: actionItemsSec ? parseBullets(actionItemsSec) : fallbackNotes?.actionItems || [],
    topics: fallbackNotes?.topics || [],
    bookmarks: bookmarksSec ? parseBullets(bookmarksSec) : [],
    status: 'saved',
    triggeredActionId: '',
    triggeredActionName: '',
    actionOutput: '',
    actionSummaryLine: (summarySec || fallbackNotes?.summary || '').slice(0, 140),
    createdAtMs,
    updatedAtMs: modifiedMs || createdAtMs,
  };
}

// ============================================================================
// LOCAL FOLDER TWO-WAY VAULT (ELECTRON NATIVE FS OR FILE SYSTEM ACCESS API)
// ============================================================================

export async function getInitialLocalVaultInfo(): Promise<LocalVaultInfo> {
  const desktop = typeof window !== 'undefined' ? window.recorderDesktop : undefined;
  if (desktop?.isElectron && desktop.getVaultFolder) {
    try {
      const info = await desktop.getVaultFolder();
      if (info?.path) {
        return {
          connected: true,
          needsPermission: false,
          name: info.name || info.path.split(/[\\/]/).pop() || 'Local Folder',
          path: info.path,
          mode: 'electron',
        };
      }
    } catch {
      // Fall through
    }
  }

  if (activeBrowserDirHandle) {
    return {
      connected: true,
      needsPermission: false,
      name: activeBrowserDirHandle.name,
      path: null,
      mode: 'fs_api',
    };
  }

  // Restore saved browser FileSystemDirectoryHandle from IndexedDB
  const persisted = await loadPersistedBrowserDirHandle();
  if (persisted) {
    savedBrowserDirHandle = persisted;
    try {
      const perm = persisted.queryPermission
        ? await persisted.queryPermission({ mode: 'readwrite' })
        : 'prompt';
      if (perm === 'granted') {
        activeBrowserDirHandle = persisted;
        return {
          connected: true,
          needsPermission: false,
          name: persisted.name,
          path: null,
          mode: 'fs_api',
        };
      }
      return {
        connected: true,
        needsPermission: true,
        name: persisted.name,
        path: null,
        mode: 'fs_api',
      };
    } catch {
      return {
        connected: true,
        needsPermission: true,
        name: persisted.name,
        path: null,
        mode: 'fs_api',
      };
    }
  }

  return { connected: false, needsPermission: false, name: '', path: null, mode: 'none' };
}

export async function reconnectLocalVaultPermission(): Promise<LocalVaultInfo | null> {
  const handle = activeBrowserDirHandle || savedBrowserDirHandle || (await loadPersistedBrowserDirHandle());
  if (!handle) return null;
  try {
    const perm = handle.requestPermission
      ? await handle.requestPermission({ mode: 'readwrite' })
      : 'granted';
    if (perm !== 'granted') return null;
    activeBrowserDirHandle = handle;
    savedBrowserDirHandle = handle;
    return {
      connected: true,
      needsPermission: false,
      name: handle.name,
      path: null,
      mode: 'fs_api',
    };
  } catch {
    return null;
  }
}

export async function pickLocalVaultFolder(): Promise<LocalVaultInfo | null> {
  const desktop = typeof window !== 'undefined' ? window.recorderDesktop : undefined;
  if (desktop?.isElectron && desktop.pickVaultFolder) {
    const picked = await desktop.pickVaultFolder();
    if (!picked?.path) return null;
    return {
      connected: true,
      needsPermission: false,
      name: picked.name || picked.path.split(/[\\/]/).pop() || 'Local Folder',
      path: picked.path,
      mode: 'electron',
    };
  }

  if (supportsBrowserDirectoryPicker()) {
    const picker = (
      window as unknown as {
        showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FsDirectoryHandle>;
      }
    ).showDirectoryPicker;
    try {
      const handle = await picker({ mode: 'readwrite' });
      activeBrowserDirHandle = handle;
      savedBrowserDirHandle = handle;
      await persistBrowserDirHandle(handle);
      await handle.getDirectoryHandle('sessions', { create: true });
      await handle.getDirectoryHandle('inbox', { create: true });
      return {
        connected: true,
        needsPermission: false,
        name: handle.name,
        path: null,
        mode: 'fs_api',
      };
    } catch {
      return null;
    }
  }

  return null;
}

export async function disconnectLocalVaultFolder(): Promise<void> {
  activeBrowserDirHandle = null;
  savedBrowserDirHandle = null;
  await persistBrowserDirHandle(null);
  const desktop = typeof window !== 'undefined' ? window.recorderDesktop : undefined;
  if (desktop?.isElectron && desktop.clearVaultFolder) {
    await desktop.clearVaultFolder().catch(() => undefined);
  }
}

export async function openLocalVaultFolderInOs(): Promise<boolean> {
  const desktop = typeof window !== 'undefined' ? window.recorderDesktop : undefined;
  if (desktop?.isElectron && desktop.openVaultFolder) {
    return desktop.openVaultFolder();
  }
  return false;
}

export async function writeSessionToLocalVault(session: RecordingSession): Promise<boolean> {
  const fileName = buildSessionFileName(session);
  const content = formatSessionToMarkdown(session);
  const desktop = typeof window !== 'undefined' ? window.recorderDesktop : undefined;

  if (desktop?.isElectron && desktop.vaultWriteSession) {
    try {
      return await desktop.vaultWriteSession({ fileName, content });
    } catch {
      return false;
    }
  }

  if (activeBrowserDirHandle) {
    try {
      const sessionsDir = await activeBrowserDirHandle.getDirectoryHandle('sessions', {
        create: true,
      });
      const fileHandle = await sessionsDir.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(content);
      await writable.close();
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

export async function syncAllSessionsToLocalVault(sessions: RecordingSession[]): Promise<number> {
  let written = 0;
  for (const rec of sessions) {
    const ok = await writeSessionToLocalVault(rec);
    if (ok) written += 1;
  }
  return written;
}

export async function deleteSessionFromLocalVault(sessionId: string): Promise<void> {
  const idSuffix = sessionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(-14);
  if (!idSuffix) return;
  const desktop = typeof window !== 'undefined' ? window.recorderDesktop : undefined;

  if (desktop?.isElectron && desktop.vaultDeleteSession) {
    await desktop.vaultDeleteSession({ idSuffix }).catch(() => undefined);
    return;
  }

  if (activeBrowserDirHandle) {
    try {
      const sessionsDir = await activeBrowserDirHandle.getDirectoryHandle('sessions', {
        create: false,
      });
      const suffixMatch = `_${idSuffix}.md`;
      for await (const [entryName, handle] of sessionsDir.entries()) {
        if (handle.kind === 'file' && entryName.endsWith(suffixMatch)) {
          await sessionsDir.removeEntry(entryName);
        }
      }
    } catch {
      // Folder may not exist yet
    }
  }
}

export async function readAllSessionsFromLocalVault(): Promise<RecordingSession[]> {
  const dismissed = loadDismissedAutoLoadIds();
  const desktop = typeof window !== 'undefined' ? window.recorderDesktop : undefined;
  const parsed: RecordingSession[] = [];

  if (desktop?.isElectron && desktop.vaultReadSessions) {
    try {
      const files = (await desktop.vaultReadSessions()) || [];
      for (const f of files) {
        const session = parseMarkdownFileToSession(f.name, f.content, f.modifiedMs);
        if (!dismissed.has(session.id)) {
          parsed.push(session);
        }
      }
    } catch {
      // Ignore read failure
    }
  } else if (activeBrowserDirHandle) {
    const readDir = async (dir: FsDirectoryHandle) => {
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind !== 'file') continue;
        if (!/\.(md|markdown|txt)$/i.test(name)) continue;
        try {
          const file = await handle.getFile();
          if (file.size === 0 || file.size > 512 * 1024) continue;
          const content = (await file.text()).slice(0, 60000);
          const session = parseMarkdownFileToSession(name, content, file.lastModified || Date.now());
          if (!dismissed.has(session.id)) {
            parsed.push(session);
          }
        } catch {
          // Skip unreadable file
        }
      }
    };

    try {
      const sessionsDir = await activeBrowserDirHandle.getDirectoryHandle('sessions', {
        create: false,
      });
      await readDir(sessionsDir);
    } catch {
      // sessions/ may not exist yet
    }
    try {
      await readDir(activeBrowserDirHandle);
    } catch {
      // Ignore root read failure
    }
  }

  // Deduplicate by id (prefer newer modified time)
  const byId = new Map<string, RecordingSession>();
  for (const s of parsed) {
    const existing = byId.get(s.id);
    if (!existing || s.updatedAtMs > existing.updatedAtMs) {
      byId.set(s.id, s);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export async function readNewInboxFilesFromLocalVault(): Promise<VaultInboxFile[]> {
  const importedKeys = loadImportedInboxKeys();
  const desktop = typeof window !== 'undefined' ? window.recorderDesktop : undefined;
  let rawFiles: VaultInboxFile[] = [];

  if (desktop?.isElectron && desktop.vaultReadInbox) {
    try {
      rawFiles = (await desktop.vaultReadInbox()) || [];
    } catch {
      rawFiles = [];
    }
  } else if (activeBrowserDirHandle) {
    try {
      const inboxDir = await activeBrowserDirHandle.getDirectoryHandle('inbox', { create: true });
      for await (const [name, handle] of inboxDir.entries()) {
        if (handle.kind !== 'file') continue;
        if (!/\.(md|markdown|txt)$/i.test(name)) continue;
        try {
          const file = await handle.getFile();
          if (file.size === 0 || file.size > 512 * 1024) continue;
          const content = await file.text();
          rawFiles.push({
            name,
            content: content.slice(0, 50000),
            modifiedMs: file.lastModified || Date.now(),
          });
        } catch {
          // Skip unreadable file
        }
      }
    } catch {
      rawFiles = [];
    }
  }

  const fresh: VaultInboxFile[] = [];
  for (const f of rawFiles) {
    const key = `${f.name}::${f.modifiedMs}`;
    if (importedKeys.has(key)) continue;
    importedKeys.add(key);
    fresh.push(f);
  }
  if (fresh.length > 0) {
    saveImportedInboxKeys(importedKeys);
  }
  return fresh;
}

// ============================================================================
// ON-DEVICE OFFLINE NOTES, ACTIONS & MEMORY ENGINE (ZERO NETWORK CALLS)
// ============================================================================

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'have', 'from', 'they', 'will',
  'would', 'there', 'their', 'what', 'about', 'which', 'when', 'make', 'like',
  'just', 'into', 'your', 'some', 'could', 'them', 'other', 'than', 'then',
  'also', 'more', 'been', 'were', 'very', 'here', 'going', 'yeah', 'okay',
  'really', 'think', 'know', 'want', 'need', 'speaker', 'marked',
]);

export function extractNotesLocally(transcript: string, bookmarks: string[] = []): ExtractedNotes {
  const clean = transcript.replace(/\r/g, '').trim();
  const sentences = clean
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^[A-Za-z0-9 ._-]{1,30}:\s+/, '').trim())
    .filter((s) => s.length >= 12);

  const freq = new Map<string, number>();
  for (const word of clean.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)) {
    if (word.length < 4 || STOP_WORDS.has(word)) continue;
    freq.set(word, (freq.get(word) || 0) + 1);
  }
  const topics = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([w]) => w.charAt(0).toUpperCase() + w.slice(1));

  const firstSentence = sentences[0] || clean.slice(0, 64) || 'Offline Recording';
  const titleWords = firstSentence
    .replace(/[^a-zA-Z0-9\s-]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 6)
    .join(' ');
  const suggestedTitle =
    titleWords.length >= 4
      ? titleWords.charAt(0).toUpperCase() + titleWords.slice(1)
      : topics.length > 0
        ? `${topics.slice(0, 2).join(' & ')} Notes`
        : 'Offline Recording';

  const summary =
    sentences.slice(0, 3).join(' ').slice(0, 520) || clean.slice(0, 320) || 'Recorded offline.';

  const actionPattern =
    /\b(will|need to|needs to|should|must|todo|to-do|follow up|follow-up|send|schedule|review|share|update|create|fix|ship|email|check|confirm|by friday|by monday|by tomorrow|next week|action item)\b/i;
  const actionItems = sentences
    .filter((s) => actionPattern.test(s))
    .slice(0, 6)
    .map((s) => s.slice(0, 180));

  const keyPoints: string[] = [];
  const seen = new Set<string>();
  for (const s of sentences) {
    const norm = s.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    keyPoints.push(s.slice(0, 180));
    if (keyPoints.length >= 5) break;
  }
  if (keyPoints.length === 0 && bookmarks.length > 0) {
    keyPoints.push(...bookmarks.slice(0, 4));
  }

  return {
    suggestedTitle,
    summary,
    keyPoints,
    actionItems,
    topics,
  };
}

export function runActionLocally(payload: {
  action: TriggeredAction;
  title: string;
  transcript: string;
  notes: ExtractedNotes | null;
  bookmarks: string[];
}): ActionExecutionResult {
  const notes = payload.notes || extractNotesLocally(payload.transcript, payload.bookmarks);
  const sections: string[] = [];

  if (payload.action.outputFormat === 'json_payload') {
    const jsonOut = JSON.stringify(
      {
        title: payload.title || notes.suggestedTitle,
        summary: notes.summary,
        keyPoints: notes.keyPoints,
        actionItems: notes.actionItems,
        topics: notes.topics,
        bookmarks: payload.bookmarks,
        mode: 'offline_local',
      },
      null,
      2
    );
    return {
      output: jsonOut,
      summaryLine: `${payload.action.name} generated offline`,
      engine: 'gemini',
      model: 'local-offline',
      executedAt: new Date().toISOString(),
    };
  }

  if (payload.action.outputFormat === 'task_checklist') {
    const items = notes.actionItems.length > 0 ? notes.actionItems : notes.keyPoints;
    sections.push(`# ${payload.title || notes.suggestedTitle}`);
    sections.push(
      items.length > 0 ? items.map((i) => `- [ ] ${i}`).join('\n') : '- [ ] Review recording'
    );
  } else {
    if (notes.summary) {
      sections.push(`Recap\n${notes.summary}`);
    }
    if (notes.keyPoints.length > 0) {
      sections.push(`Key Points\n${notes.keyPoints.map((p) => `- ${p}`).join('\n')}`);
    }
    if (notes.actionItems.length > 0) {
      sections.push(`Next Steps\n${notes.actionItems.map((a) => `- [ ] ${a}`).join('\n')}`);
    }
    if (payload.bookmarks.length > 0) {
      sections.push(`Marked Moments\n${payload.bookmarks.map((b) => `- ${b}`).join('\n')}`);
    }
  }

  return {
    output: sections.join('\n\n') || payload.transcript.slice(0, 800),
    summaryLine: `${payload.action.name} formatted locally (offline)`,
    engine: 'gemini',
    model: 'local-offline',
    executedAt: new Date().toISOString(),
  };
}

export function queryMemoryLocally(
  question: string,
  recordings: RecordingSession[]
): MemorySearchResult {
  const terms = question
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));

  const scored = recordings
    .map((rec) => {
      const hay = [
        rec.title,
        rec.summary,
        rec.transcript,
        rec.keyPoints.join(' '),
        rec.actionItems.join(' '),
        rec.bookmarks.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      let score = 0;
      const matched: string[] = [];
      for (const t of terms) {
        if (hay.includes(t)) {
          score += 1;
          matched.push(t);
        }
      }
      return { rec, score, matched };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  if (scored.length === 0) {
    return {
      answer: 'No local sessions matched those keywords.',
      citations: [],
      openCommitments: [],
      suggestedSessionIds: [],
    };
  }

  const lines = scored.map(
    ({ rec, matched }) =>
      `• ${rec.title} (${matched.join(', ')}): ${rec.summary || rec.transcript.slice(0, 140)}`
  );
  const openCommitments = scored.flatMap(({ rec }) => rec.actionItems).slice(0, 6);

  return {
    answer: `Matched ${scored.length} local session${scored.length === 1 ? '' : 's'}:\n${lines.join('\n')}`,
    citations: scored.map(({ rec, matched }) => ({
      sessionId: rec.id,
      title: rec.title,
      relevance: `Matched: ${matched.join(', ')}`,
    })),
    openCommitments,
    suggestedSessionIds: scored.slice(0, 3).map(({ rec }) => rec.id),
  };
}
