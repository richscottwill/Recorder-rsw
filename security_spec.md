# Recorder Flow Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every `users/{userId}`, `triggeredActions/{actionId}`, and `recordings/{recordingId}` document belongs exclusively to one authenticated user (`ownerId == request.auth.uid` or `userId == request.auth.uid`). No cross-user reads, lists, updates, or deletes are permitted.
2. **Verified Identity Writes**: All write operations (`create`, `update`, `delete`) require `request.auth != null && request.auth.token.email_verified == true`.
3. **Immutable Ownership & Timestamps**: `ownerId` (or `uid`) and `createdAt` can never be altered after creation. `createdAt` must equal `request.time` on create; `updatedAt` must equal `request.time` on both create and update.
4. **Strict Schema & Bounds**: Every string has an explicit `.size()` ceiling matching `firebase-blueprint.json`; every array (`keyPoints`, `actionItems`, `topics`, `bookmarks`) is bounded in length and type-checked. No shadow/extra fields are allowed on create or update.
5. **Terminal State Locking**: Once a recording session reaches `status == 'archived'`, no subsequent updates are permitted.
6. **Path ID Hardening**: All single-document target operations validate document IDs against `^[a-zA-Z0-9_\-]+$` with max length 128.
7. **Secure List Enforcement**: `allow list` on `triggeredActions` and `recordings` evaluates `resource.data.ownerId == request.auth.uid`; blanket collection listing is denied.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read**: Read `/recordings/rec_1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Cross-User Get (PII/Private Leak)**: User B reads User A's `/users/userA` or `/recordings/rec_1` -> `PERMISSION_DENIED`.
3. **Blanket List Scraping**: User B queries `/recordings` without `where('ownerId', '==', 'userB')` -> `PERMISSION_DENIED`.
4. **Unverified Email Write**: User A with `email_verified: false` creates a `/triggeredActions/act_1` -> `PERMISSION_DENIED`.
5. **Identity Spoofing on Create**: User A creates `/recordings/rec_spoof` with `ownerId: "userB"` -> `PERMISSION_DENIED`.
6. **Shadow / Ghost Field Injection**: User A creates `/triggeredActions/act_ghost` with an extra field `isAdmin: true` -> `PERMISSION_DENIED`.
7. **Resource / ID Poisoning**: User A attempts to create `/recordings/` with a 200-char invalid ID containing spaces/slashes -> `PERMISSION_DENIED`.
8. **Timestamp Forgery**: User A creates `/recordings/rec_time` with client-forged `createdAt` not equal to `request.time` -> `PERMISSION_DENIED`.
9. **Owner Transfer on Update**: User A updates `/triggeredActions/act_1` attempting to mutate `ownerId` -> `PERMISSION_DENIED`.
10. **Value Poisoning on Allowed Key**: User A updates `triggeredActions/act_1` setting `runCount: -50` or `name: ""` -> `PERMISSION_DENIED`.
11. **Terminal State Violation**: User A attempts to update `actionOutput` on `/recordings/rec_archived` whose `status == 'archived'` -> `PERMISSION_DENIED`.
12. **Array Overflow Attack**: User A creates `/recordings/rec_arr` with 26 elements in `keyPoints` or a non-string first element -> `PERMISSION_DENIED`.
