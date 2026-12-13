import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  ActionEngine,
  ActionOutputFormat,
  ContextAttachment,
  MeetingCategory,
  RecordingSession,
  RecordingStatus,
  RoutingDeliveryMode,
  SmartRoutingRule,
  SpeakerProfile,
  TranscriptSource,
  TriggeredAction,
  TriggerMode,
} from '../types';

// Validation constants synchronized verbatim with firebase-blueprint.json
export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const OPTIONAL_ID_PATTERN = /^[a-zA-Z0-9_-]*$/;

export const LIMITS = {
  id: 128,
  displayName: 120,
  recipientEmail: 254,
  routingRuleName: 60,
  routingRuleDescription: 300,
  contextFileName: 160,
  contextFileMimeType: 120,
  contextFileText: 24000,
  maxPinnedMemoryIds: 5,
  actionName: 100,
  actionDescription: 300,
  actionPrompt: 4000,
  webhookUrl: 500,
  recordingTitle: 160,
  transcript: 60000,
  summary: 4000,
  actionOutput: 30000,
  actionSummaryLine: 300,
  maxKeyPoints: 25,
  maxActionItems: 25,
  maxTopics: 10,
  maxBookmarks: 20,
  maxListItemLen: 500,
  maxTopicLen: 80,
  maxBookmarkLen: 200,
  categoryName: 80,
  categoryDescription: 300,
  maxCategoryAttendees: 25,
  attendeeName: 80,
  speakerName: 80,
  speakerRole: 120,
  speakerCompany: 120,
  speakerEmail: 160,
  speakerNotes: 2000,
  maxSpeakerAliases: 20,
  speakerAliasLen: 60,
  maxSpeakerCategories: 40,
} as const;

export function generateSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const id = `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
  return id.slice(0, LIMITS.id);
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  return Date.now();
}

function sanitizeStringArray(arr: string[], maxItems: number, maxItemLen: number): string[] {
  return arr
    .filter((item) => typeof item === 'string' && item.trim().length > 0)
    .slice(0, maxItems)
    .map((item) => item.trim().slice(0, maxItemLen));
}

export interface UserProfilePrefs {
  defaultRecipientEmail: string;
  smartRoutingEnabled: boolean | null;
  routingDeliveryMode: RoutingDeliveryMode | null;
  pinnedMemoryIds: string[] | null;
}

export async function ensureUserProfile(
  uid: string,
  displayName: string
): Promise<UserProfilePrefs> {
  if (!ID_PATTERN.test(uid)) {
    return {
      defaultRecipientEmail: '',
      smartRoutingEnabled: null,
      routingDeliveryMode: null,
      pinnedMemoryIds: null,
    };
  }
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        displayName: (displayName || 'Recorder User').trim().slice(0, LIMITS.displayName),
        defaultActionId: '',
        defaultRecipientEmail: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        defaultRecipientEmail: '',
        smartRoutingEnabled: null,
        routingDeliveryMode: null,
        pinnedMemoryIds: null,
      };
    }
    const data = snap.data();
    return {
      defaultRecipientEmail:
        typeof data.defaultRecipientEmail === 'string' ? data.defaultRecipientEmail : '',
      smartRoutingEnabled:
        typeof data.smartRoutingEnabled === 'boolean' ? data.smartRoutingEnabled : null,
      routingDeliveryMode:
        data.routingDeliveryMode === 'auto_send' || data.routingDeliveryMode === 'confirm_one_tap'
          ? data.routingDeliveryMode
          : null,
      pinnedMemoryIds: Array.isArray(data.pinnedMemoryIds)
        ? data.pinnedMemoryIds
            .filter((x): x is string => typeof x === 'string' && ID_PATTERN.test(x))
            .slice(0, LIMITS.maxPinnedMemoryIds)
        : null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveDefaultRecipientEmail(uid: string, email: string): Promise<void> {
  if (!ID_PATTERN.test(uid)) return;
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      defaultRecipientEmail: email.trim().slice(0, LIMITS.recipientEmail),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveRoutingPreferences(
  uid: string,
  prefs: {
    smartRoutingEnabled?: boolean;
    routingDeliveryMode?: RoutingDeliveryMode;
  }
): Promise<void> {
  if (!ID_PATTERN.test(uid)) return;
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof prefs.smartRoutingEnabled === 'boolean') {
    payload.smartRoutingEnabled = prefs.smartRoutingEnabled;
  }
  if (
    prefs.routingDeliveryMode === 'auto_send' ||
    prefs.routingDeliveryMode === 'confirm_one_tap'
  ) {
    payload.routingDeliveryMode = prefs.routingDeliveryMode;
  }
  if (Object.keys(payload).length <= 1) return;
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function savePinnedMemoryIds(uid: string, ids: string[]): Promise<void> {
  if (!ID_PATTERN.test(uid)) return;
  const safeIds = Array.from(
    new Set(ids.filter((id) => typeof id === 'string' && ID_PATTERN.test(id)))
  ).slice(0, LIMITS.maxPinnedMemoryIds);
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      pinnedMemoryIds: safeIds,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function toScopedRoutingRuleId(uid: string, rawRuleId: string): string {
  const prefix = `${uid.slice(0, 14)}_`;
  const cleanRaw = rawRuleId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'rule';
  if (cleanRaw.startsWith(prefix)) {
    return cleanRaw.slice(0, LIMITS.id);
  }
  return `${prefix}${cleanRaw}`.slice(0, LIMITS.id);
}

export function subscribeRoutingRules(
  uid: string,
  onData: (rules: SmartRoutingRule[]) => void,
  onError?: (err: Error) => void
): () => void {
  const colPath = 'routingRules';
  const q = query(collection(db, colPath), where('ownerId', '==', uid), limit(30));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          rule: {
            id: d.id,
            name: String(data.name ?? 'Destination').slice(0, LIMITS.routingRuleName),
            description: String(data.description ?? '').slice(0, LIMITS.routingRuleDescription),
            destinationEmail: String(data.destinationEmail ?? '').slice(0, LIMITS.recipientEmail),
            actionId:
              typeof data.actionId === 'string' && data.actionId.trim()
                ? data.actionId.trim().slice(0, LIMITS.id)
                : undefined,
            enabled: data.enabled !== false,
          } as SmartRoutingRule,
          sortOrder: typeof data.sortOrder === 'number' ? data.sortOrder : 0,
        };
      });
      items.sort((a, b) => a.sortOrder - b.sortOrder);
      onData(items.map((x) => x.rule));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export async function syncRoutingRulesToCloud(
  uid: string,
  nextRules: SmartRoutingRule[],
  existingCloudIds: Set<string>
): Promise<SmartRoutingRule[]> {
  if (!ID_PATTERN.test(uid)) return nextRules;
  const colPath = 'routingRules';
  try {
    const batch = writeBatch(db);
    const normalized: SmartRoutingRule[] = [];
    const nextIds = new Set<string>();

    nextRules.slice(0, 25).forEach((rule, idx) => {
      const docId = toScopedRoutingRuleId(uid, rule.id);
      nextIds.add(docId);
      const safeName = rule.name.trim().slice(0, LIMITS.routingRuleName) || `Rule ${idx + 1}`;
      const safeDesc = rule.description.trim().slice(0, LIMITS.routingRuleDescription);
      const safeEmail = rule.destinationEmail.trim().slice(0, LIMITS.recipientEmail);
      const rawActionId = (rule.actionId || '').trim();
      const safeActionId = OPTIONAL_ID_PATTERN.test(rawActionId)
        ? rawActionId.slice(0, LIMITS.id)
        : '';

      normalized.push({
        id: docId,
        name: safeName,
        description: safeDesc,
        destinationEmail: safeEmail,
        actionId: safeActionId || undefined,
        enabled: Boolean(rule.enabled),
      });

      const ref = doc(db, colPath, docId);
      if (existingCloudIds.has(docId)) {
        batch.update(ref, {
          name: safeName,
          description: safeDesc,
          destinationEmail: safeEmail,
          actionId: safeActionId,
          enabled: Boolean(rule.enabled),
          sortOrder: Math.min(1000, idx),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          ownerId: uid,
          name: safeName,
          description: safeDesc,
          destinationEmail: safeEmail,
          actionId: safeActionId,
          enabled: Boolean(rule.enabled),
          sortOrder: Math.min(1000, idx),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });

    for (const oldId of existingCloudIds) {
      if (!nextIds.has(oldId) && ID_PATTERN.test(oldId)) {
        batch.delete(doc(db, colPath, oldId));
      }
    }

    await batch.commit();
    return normalized;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, colPath);
  }
}

export function subscribeContextFiles(
  uid: string,
  onData: (files: ContextAttachment[]) => void,
  onError?: (err: Error) => void
): () => void {
  const colPath = 'contextFiles';
  const q = query(collection(db, colPath), where('ownerId', '==', uid), limit(20));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => {
        const data = d.data();
        const kind =
          data.kind === 'pdf' || data.kind === 'image' ? data.kind : ('text' as const);
        return {
          attachment: {
            id: d.id,
            name: String(data.name ?? 'Saved File').slice(0, LIMITS.contextFileName),
            mimeType: String(data.mimeType ?? 'text/plain').slice(0, LIMITS.contextFileMimeType),
            sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : 0,
            kind,
            textContent: String(data.textContent ?? '').slice(0, LIMITS.contextFileText),
          } as ContextAttachment,
          createdAtMs: toMillis(data.createdAt),
        };
      });
      items.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items.map((x) => x.attachment));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export async function createContextFile(
  uid: string,
  file: {
    name: string;
    mimeType: string;
    kind: 'text' | 'pdf' | 'image';
    sizeBytes: number;
    textContent: string;
  }
): Promise<string> {
  const id = generateSafeId('ctx');
  const path = `contextFiles/${id}`;
  try {
    await setDoc(doc(db, 'contextFiles', id), {
      ownerId: uid,
      name: file.name.trim().slice(0, LIMITS.contextFileName) || 'Context File',
      mimeType: file.mimeType.trim().slice(0, LIMITS.contextFileMimeType) || 'text/plain',
      kind: file.kind,
      sizeBytes: Math.min(50000000, Math.max(0, Math.round(file.sizeBytes))),
      textContent: file.textContent.slice(0, LIMITS.contextFileText),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteContextFile(id: string): Promise<void> {
  const path = `contextFiles/${id}`;
  try {
    await deleteDoc(doc(db, 'contextFiles', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeTriggeredActions(
  uid: string,
  onData: (actions: TriggeredAction[]) => void,
  onError?: (err: Error) => void
): () => void {
  const colPath = 'triggeredActions';
  const q = query(collection(db, colPath), where('ownerId', '==', uid), limit(50));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: TriggeredAction[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? uid),
          name: String(data.name ?? ''),
          description: String(data.description ?? ''),
          engine: (data.engine as ActionEngine) === 'antigravity' ? 'antigravity' : 'gemini',
          geminiPrompt: String(data.geminiPrompt ?? ''),
          triggerMode: (data.triggerMode as TriggerMode) || 'auto_after_stop',
          outputFormat: (data.outputFormat as ActionOutputFormat) || 'structured_brief',
          webhookUrl: String(data.webhookUrl ?? ''),
          isDefault: Boolean(data.isDefault),
          runCount: typeof data.runCount === 'number' ? data.runCount : 0,
          createdAtMs: toMillis(data.createdAt),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      items.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export async function createTriggeredAction(
  uid: string,
  input: {
    name: string;
    description: string;
    engine: ActionEngine;
    geminiPrompt: string;
    triggerMode: TriggerMode;
    outputFormat: ActionOutputFormat;
    webhookUrl: string;
    isDefault: boolean;
  }
): Promise<string> {
  const id = generateSafeId('act');
  const path = `triggeredActions/${id}`;
  try {
    await setDoc(doc(db, 'triggeredActions', id), {
      ownerId: uid,
      name: input.name.trim().slice(0, LIMITS.actionName) || 'Untitled Action',
      description: input.description.trim().slice(0, LIMITS.actionDescription),
      engine: input.engine === 'antigravity' ? 'antigravity' : 'gemini',
      geminiPrompt: input.geminiPrompt.trim().slice(0, LIMITS.actionPrompt),
      triggerMode: input.triggerMode,
      outputFormat: input.outputFormat,
      webhookUrl: input.webhookUrl.trim().slice(0, LIMITS.webhookUrl),
      isDefault: Boolean(input.isDefault),
      runCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateTriggeredAction(
  id: string,
  input: {
    name: string;
    description: string;
    engine: ActionEngine;
    geminiPrompt: string;
    triggerMode: TriggerMode;
    outputFormat: ActionOutputFormat;
    webhookUrl: string;
  }
): Promise<void> {
  const path = `triggeredActions/${id}`;
  try {
    await updateDoc(doc(db, 'triggeredActions', id), {
      name: input.name.trim().slice(0, LIMITS.actionName) || 'Untitled Action',
      description: input.description.trim().slice(0, LIMITS.actionDescription),
      engine: input.engine === 'antigravity' ? 'antigravity' : 'gemini',
      geminiPrompt: input.geminiPrompt.trim().slice(0, LIMITS.actionPrompt),
      triggerMode: input.triggerMode,
      outputFormat: input.outputFormat,
      webhookUrl: input.webhookUrl.trim().slice(0, LIMITS.webhookUrl),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setDefaultTriggeredAction(
  uid: string,
  targetId: string,
  allActions: TriggeredAction[]
): Promise<void> {
  const path = `triggeredActions/${targetId}`;
  try {
    const batch = writeBatch(db);
    for (const act of allActions) {
      if (act.isStarter) continue;
      const shouldBeDefault = act.id === targetId;
      if (act.isDefault !== shouldBeDefault) {
        batch.update(doc(db, 'triggeredActions', act.id), {
          isDefault: shouldBeDefault,
          updatedAt: serverTimestamp(),
        });
      }
    }
    batch.update(doc(db, 'users', uid), {
      defaultActionId: OPTIONAL_ID_PATTERN.test(targetId) ? targetId.slice(0, LIMITS.id) : '',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function incrementActionRunCount(id: string, currentCount: number): Promise<void> {
  const path = `triggeredActions/${id}`;
  try {
    await updateDoc(doc(db, 'triggeredActions', id), {
      runCount: Math.min(1000000, Math.max(0, currentCount + 1)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTriggeredAction(id: string): Promise<void> {
  const path = `triggeredActions/${id}`;
  try {
    await deleteDoc(doc(db, 'triggeredActions', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeRecordings(
  uid: string,
  onData: (recordings: RecordingSession[]) => void,
  onError?: (err: Error) => void
): () => void {
  const colPath = 'recordings';
  const q = query(collection(db, colPath), where('ownerId', '==', uid), limit(50));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: RecordingSession[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? uid),
          source: (data.source as TranscriptSource) === 'google_meet' ? 'google_meet' : 'google_recorder',
          title: String(data.title ?? 'Untitled Recording'),
          categoryId:
            typeof data.categoryId === 'string' && data.categoryId.trim()
              ? data.categoryId.trim().slice(0, LIMITS.id)
              : undefined,
          categoryName:
            typeof data.categoryName === 'string' && data.categoryName.trim()
              ? data.categoryName.trim().slice(0, LIMITS.categoryName)
              : undefined,
          durationSec: typeof data.durationSec === 'number' ? data.durationSec : 0,
          transcript: String(data.transcript ?? ''),
          summary: String(data.summary ?? ''),
          keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints.map(String) : [],
          actionItems: Array.isArray(data.actionItems) ? data.actionItems.map(String) : [],
          topics: Array.isArray(data.topics) ? data.topics.map(String) : [],
          bookmarks: Array.isArray(data.bookmarks) ? data.bookmarks.map(String) : [],
          status: (data.status as RecordingStatus) || 'saved',
          triggeredActionId: String(data.triggeredActionId ?? ''),
          triggeredActionName: String(data.triggeredActionName ?? ''),
          actionOutput: String(data.actionOutput ?? ''),
          actionSummaryLine: String(data.actionSummaryLine ?? ''),
          createdAtMs: toMillis(data.createdAt),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      items.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export async function createRecordingSession(
  uid: string,
  input: Omit<RecordingSession, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>
): Promise<string> {
  const id = generateSafeId('rec');
  const path = `recordings/${id}`;
  const safeTriggeredId = OPTIONAL_ID_PATTERN.test(input.triggeredActionId)
    ? input.triggeredActionId.slice(0, LIMITS.id)
    : '';
  const rawCategoryId = (input.categoryId || '').trim();
  const safeCategoryId = OPTIONAL_ID_PATTERN.test(rawCategoryId)
    ? rawCategoryId.slice(0, LIMITS.id)
    : '';
  const safeCategoryName = (input.categoryName || '').trim().slice(0, LIMITS.categoryName);

  try {
    await setDoc(doc(db, 'recordings', id), {
      ownerId: uid,
      source: input.source === 'google_meet' ? 'google_meet' : 'google_recorder',
      title: input.title.trim().slice(0, LIMITS.recordingTitle) || 'Untitled Recording',
      categoryId: safeCategoryId,
      categoryName: safeCategoryName,
      durationSec: Math.min(86400, Math.max(0, Math.round(input.durationSec))),
      transcript: input.transcript.slice(0, LIMITS.transcript),
      summary: input.summary.slice(0, LIMITS.summary),
      keyPoints: sanitizeStringArray(input.keyPoints, LIMITS.maxKeyPoints, LIMITS.maxListItemLen),
      actionItems: sanitizeStringArray(input.actionItems, LIMITS.maxActionItems, LIMITS.maxListItemLen),
      topics: sanitizeStringArray(input.topics, LIMITS.maxTopics, LIMITS.maxTopicLen),
      bookmarks: sanitizeStringArray(input.bookmarks, LIMITS.maxBookmarks, LIMITS.maxBookmarkLen),
      status: input.status,
      triggeredActionId: safeTriggeredId,
      triggeredActionName: input.triggeredActionName.slice(0, LIMITS.actionName),
      actionOutput: input.actionOutput.slice(0, LIMITS.actionOutput),
      actionSummaryLine: input.actionSummaryLine.slice(0, LIMITS.actionSummaryLine),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateRecordingActionDispatch(
  id: string,
  dispatch: {
    triggeredActionId: string;
    triggeredActionName: string;
    actionOutput: string;
    actionSummaryLine: string;
  }
): Promise<void> {
  const path = `recordings/${id}`;
  const safeTriggeredId = OPTIONAL_ID_PATTERN.test(dispatch.triggeredActionId)
    ? dispatch.triggeredActionId.slice(0, LIMITS.id)
    : '';
  try {
    await updateDoc(doc(db, 'recordings', id), {
      status: 'action_dispatched',
      triggeredActionId: safeTriggeredId,
      triggeredActionName: dispatch.triggeredActionName.slice(0, LIMITS.actionName),
      actionOutput: dispatch.actionOutput.slice(0, LIMITS.actionOutput),
      actionSummaryLine: dispatch.actionSummaryLine.slice(0, LIMITS.actionSummaryLine),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function archiveRecordingSession(id: string): Promise<void> {
  const path = `recordings/${id}`;
  try {
    await updateDoc(doc(db, 'recordings', id), {
      status: 'archived',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function clearRecordingTranscript(id: string): Promise<void> {
  const path = `recordings/${id}`;
  try {
    await updateDoc(doc(db, 'recordings', id), {
      transcript: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateRecordingTranscript(id: string, transcript: string): Promise<void> {
  const path = `recordings/${id}`;
  try {
    await updateDoc(doc(db, 'recordings', id), {
      transcript: transcript.slice(0, LIMITS.transcript),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateRecordingCategory(
  id: string,
  categoryId: string,
  categoryName: string
): Promise<void> {
  const path = `recordings/${id}`;
  const cleanId = categoryId.trim();
  const safeCategoryId = OPTIONAL_ID_PATTERN.test(cleanId) ? cleanId.slice(0, LIMITS.id) : '';
  const safeCategoryName = categoryName.trim().slice(0, LIMITS.categoryName);
  try {
    await updateDoc(doc(db, 'recordings', id), {
      categoryId: safeCategoryId,
      categoryName: safeCategoryName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeCategories(
  uid: string,
  onData: (categories: MeetingCategory[]) => void,
  onError?: (err: Error) => void
): () => void {
  const colPath = 'categories';
  const q = query(collection(db, colPath), where('ownerId', '==', uid), limit(40));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: MeetingCategory[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? uid),
          name: String(data.name ?? 'Category').slice(0, LIMITS.categoryName),
          description: String(data.description ?? '').slice(0, LIMITS.categoryDescription),
          regularAttendees: Array.isArray(data.regularAttendees)
            ? data.regularAttendees
                .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
                .map((x) => x.trim().slice(0, LIMITS.attendeeName))
                .slice(0, LIMITS.maxCategoryAttendees)
            : [],
          createdAtMs: toMillis(data.createdAt),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      items.sort((a, b) => a.name.localeCompare(b.name));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export async function createMeetingCategory(
  uid: string,
  input: {
    name: string;
    description: string;
    regularAttendees: string[];
  }
): Promise<string> {
  const id = generateSafeId('cat');
  const path = `categories/${id}`;
  try {
    await setDoc(doc(db, 'categories', id), {
      ownerId: uid,
      name: input.name.trim().slice(0, LIMITS.categoryName) || 'Untitled Category',
      description: input.description.trim().slice(0, LIMITS.categoryDescription),
      regularAttendees: sanitizeStringArray(
        input.regularAttendees,
        LIMITS.maxCategoryAttendees,
        LIMITS.attendeeName
      ),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMeetingCategory(
  id: string,
  input: {
    name: string;
    description: string;
    regularAttendees: string[];
  }
): Promise<void> {
  const path = `categories/${id}`;
  try {
    await updateDoc(doc(db, 'categories', id), {
      name: input.name.trim().slice(0, LIMITS.categoryName) || 'Untitled Category',
      description: input.description.trim().slice(0, LIMITS.categoryDescription),
      regularAttendees: sanitizeStringArray(
        input.regularAttendees,
        LIMITS.maxCategoryAttendees,
        LIMITS.attendeeName
      ),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMeetingCategory(id: string): Promise<void> {
  const path = `categories/${id}`;
  try {
    await deleteDoc(doc(db, 'categories', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeSpeakers(
  uid: string,
  onData: (speakers: SpeakerProfile[]) => void,
  onError?: (err: Error) => void
): () => void {
  const colPath = 'speakers';
  const q = query(collection(db, colPath), where('ownerId', '==', uid), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: SpeakerProfile[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? uid),
          name: String(data.name ?? 'Speaker').slice(0, LIMITS.speakerName),
          role: String(data.role ?? '').slice(0, LIMITS.speakerRole),
          company: String(data.company ?? '').slice(0, LIMITS.speakerCompany),
          email: String(data.email ?? '').slice(0, LIMITS.speakerEmail),
          notes: String(data.notes ?? '').slice(0, LIMITS.speakerNotes),
          aliases: Array.isArray(data.aliases)
            ? data.aliases
                .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
                .map((x) => x.trim().slice(0, LIMITS.speakerAliasLen))
                .slice(0, LIMITS.maxSpeakerAliases)
            : [],
          categoryIds: Array.isArray(data.categoryIds)
            ? data.categoryIds
                .filter((x): x is string => typeof x === 'string' && ID_PATTERN.test(x))
                .slice(0, LIMITS.maxSpeakerCategories)
            : [],
          isSelf: Boolean(data.isSelf),
          createdAtMs: toMillis(data.createdAt),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      items.sort((a, b) => a.name.localeCompare(b.name));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

export async function createSpeakerProfile(
  uid: string,
  input: {
    name: string;
    role: string;
    company: string;
    email: string;
    notes: string;
    aliases: string[];
    categoryIds: string[];
    isSelf?: boolean;
  }
): Promise<string> {
  const id = generateSafeId('spk');
  const path = `speakers/${id}`;
  const safeCategoryIds = Array.from(
    new Set(input.categoryIds.filter((cid) => typeof cid === 'string' && ID_PATTERN.test(cid)))
  ).slice(0, LIMITS.maxSpeakerCategories);

  try {
    await setDoc(doc(db, 'speakers', id), {
      ownerId: uid,
      name: input.name.trim().slice(0, LIMITS.speakerName) || 'Speaker',
      role: input.role.trim().slice(0, LIMITS.speakerRole),
      company: input.company.trim().slice(0, LIMITS.speakerCompany),
      email: input.email.trim().slice(0, LIMITS.speakerEmail),
      notes: input.notes.trim().slice(0, LIMITS.speakerNotes),
      aliases: sanitizeStringArray(input.aliases, LIMITS.maxSpeakerAliases, LIMITS.speakerAliasLen),
      categoryIds: safeCategoryIds,
      isSelf: Boolean(input.isSelf),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSpeakerProfile(
  id: string,
  input: {
    name: string;
    role: string;
    company: string;
    email: string;
    notes: string;
    aliases: string[];
    categoryIds: string[];
    isSelf?: boolean;
  }
): Promise<void> {
  const path = `speakers/${id}`;
  const safeCategoryIds = Array.from(
    new Set(input.categoryIds.filter((cid) => typeof cid === 'string' && ID_PATTERN.test(cid)))
  ).slice(0, LIMITS.maxSpeakerCategories);

  try {
    await updateDoc(doc(db, 'speakers', id), {
      name: input.name.trim().slice(0, LIMITS.speakerName) || 'Speaker',
      role: input.role.trim().slice(0, LIMITS.speakerRole),
      company: input.company.trim().slice(0, LIMITS.speakerCompany),
      email: input.email.trim().slice(0, LIMITS.speakerEmail),
      notes: input.notes.trim().slice(0, LIMITS.speakerNotes),
      aliases: sanitizeStringArray(input.aliases, LIMITS.maxSpeakerAliases, LIMITS.speakerAliasLen),
      categoryIds: safeCategoryIds,
      isSelf: Boolean(input.isSelf),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSpeakerProfile(id: string): Promise<void> {
  const path = `speakers/${id}`;
  try {
    await deleteDoc(doc(db, 'speakers', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteRecordingSession(id: string): Promise<void> {
  const path = `recordings/${id}`;
  try {
    await deleteDoc(doc(db, 'recordings', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteRecordingSessionsBatch(ids: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set(ids.filter((id) => ID_PATTERN.test(id))));
  if (uniqueIds.length === 0) return;
  const path = 'recordings';
  try {
    const chunkSize = 400;
    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const id of uniqueIds.slice(i, i + chunkSize)) {
        batch.delete(doc(db, 'recordings', id));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
