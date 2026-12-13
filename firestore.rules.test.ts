/**
 * Firestore Security Rules Test Specification (Dirty Dozen Adversarial Suite)
 * Verifies that all 12 adversarial payloads defined in security_spec.md
 * are rejected with PERMISSION_DENIED.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  actor: { uid: string; emailVerified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read on recordings',
    operation: 'get',
    path: 'recordings/rec_1',
    actor: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-user read on private user profile',
    operation: 'get',
    path: 'users/userA',
    actor: { uid: 'userB', emailVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unscoped blanket list query on recordings',
    operation: 'list',
    path: 'recordings',
    actor: { uid: 'userB', emailVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Unverified email write on triggeredActions',
    operation: 'create',
    path: 'triggeredActions/act_unverified',
    actor: { uid: 'userA', emailVerified: false },
    payload: {
      ownerId: 'userA',
      name: 'Unverified Action',
      description: 'Test',
      geminiPrompt: 'Summarize {{transcript}}',
      triggerMode: 'auto_after_stop',
      outputFormat: 'structured_brief',
      webhookUrl: '',
      isDefault: false,
      runCount: 0,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Identity spoofing ownerId on create',
    operation: 'create',
    path: 'recordings/rec_spoof',
    actor: { uid: 'userA', emailVerified: true },
    payload: {
      ownerId: 'userB',
      title: 'Spoofed',
      durationSec: 12,
      transcript: 'Hello',
      summary: 'Summary',
      keyPoints: [],
      actionItems: [],
      topics: [],
      bookmarks: [],
      status: 'saved',
      triggeredActionId: '',
      triggeredActionName: '',
      actionOutput: '',
      actionSummaryLine: '',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Shadow ghost field injection on triggeredActions create',
    operation: 'create',
    path: 'triggeredActions/act_ghost',
    actor: { uid: 'userA', emailVerified: true },
    payload: {
      ownerId: 'userA',
      name: 'Ghost Action',
      description: 'Injected ghost field',
      geminiPrompt: 'Summarize {{transcript}}',
      triggerMode: 'auto_after_stop',
      outputFormat: 'structured_brief',
      webhookUrl: '',
      isDefault: false,
      runCount: 0,
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Resource ID poisoning with oversized invalid document ID',
    operation: 'create',
    path: `recordings/${'a'.repeat(150)}!invalid`,
    actor: { uid: 'userA', emailVerified: true },
    payload: { ownerId: 'userA', title: 'Bad ID' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Client-forged createdAt timestamp mismatch',
    operation: 'create',
    path: 'recordings/rec_forged_time',
    actor: { uid: 'userA', emailVerified: true },
    payload: {
      ownerId: 'userA',
      title: 'Backdated',
      createdAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Immutable ownerId transfer attempt on update',
    operation: 'update',
    path: 'triggeredActions/act_1',
    actor: { uid: 'userA', emailVerified: true },
    payload: { ownerId: 'userB' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Value poisoning with negative runCount on update',
    operation: 'update',
    path: 'triggeredActions/act_1',
    actor: { uid: 'userA', emailVerified: true },
    payload: { runCount: -50 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Terminal state violation updating an archived recording',
    operation: 'update',
    path: 'recordings/rec_archived',
    actor: { uid: 'userA', emailVerified: true },
    payload: { actionOutput: 'Tampered after archive' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Array overflow attack with 26 keyPoints',
    operation: 'create',
    path: 'recordings/rec_overflow',
    actor: { uid: 'userA', emailVerified: true },
    payload: {
      ownerId: 'userA',
      title: 'Overflow',
      keyPoints: Array.from({ length: 26 }, (_, i) => `item ${i}`),
    },
    expected: 'PERMISSION_DENIED',
  },
];
