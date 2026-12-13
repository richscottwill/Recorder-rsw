import type {
  CategoryActionSummaryItem,
  CategoryBriefing,
  CategoryPromiseItem,
  DeterministicSpeakerSummary,
  MeetingCategory,
  RecordingSession,
  SpeakerProfile,
  SpeakerPromiseRecord,
} from '../types';

export const SPEAKER_LINE_REGEX = /^([^:\n]{1,48}):\s+([\s\S]+)$/;

export interface ParsedTranscriptBlock {
  index: number;
  speaker: string | null;
  text: string;
}

export interface TranscriptSpeakerSummary {
  name: string;
  turnCount: number;
}

export interface CategoryInferenceResult {
  categoryId: string;
  categoryName: string;
  score: number;
  reason: string;
}

export function sanitizeSpeakerName(raw: string): string {
  return raw.replace(/[:\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48);
}

export function isGenericSpeakerLabel(name: string): boolean {
  const clean = name.trim().toLowerCase();
  return /^(speaker|participant|person|guest|user|unknown)\s*[a-z0-9#_-]*$/.test(clean);
}

export function parseTranscriptBlocks(transcript: string): ParsedTranscriptBlock[] {
  const clean = transcript.trim();
  if (!clean) return [];
  const rawBlocks = clean.split(/\n{2,}/).filter((b) => b.trim().length > 0);

  return rawBlocks.map((block, index) => {
    const trimmed = block.trim();
    const match = trimmed.match(SPEAKER_LINE_REGEX);
    if (match) {
      return {
        index,
        speaker: match[1].trim(),
        text: match[2].trim(),
      };
    }
    return {
      index,
      speaker: null,
      text: trimmed,
    };
  });
}

export function serializeTranscriptBlocks(
  blocks: Array<{ speaker: string | null; text: string }>
): string {
  return blocks
    .map((block) => {
      const text = block.text.trim();
      if (!text) return '';
      const speaker = block.speaker ? sanitizeSpeakerName(block.speaker) : '';
      return speaker ? `${speaker}: ${text}` : text;
    })
    .filter(Boolean)
    .join('\n\n');
}

export function extractTranscriptSpeakers(transcript: string): TranscriptSpeakerSummary[] {
  const blocks = parseTranscriptBlocks(transcript);
  const counts = new Map<string, { name: string; count: number }>();

  for (const block of blocks) {
    if (!block.speaker) continue;
    const key = block.speaker.toLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, { name: block.speaker, count: 1 });
    }
  }

  return Array.from(counts.values()).map((entry) => ({
    name: entry.name,
    turnCount: entry.count,
  }));
}

export function renameSpeakerInTranscript(
  transcript: string,
  oldName: string,
  newName: string
): string {
  const cleanOld = oldName.trim().toLowerCase();
  const cleanNew = sanitizeSpeakerName(newName);
  if (!cleanOld || !cleanNew) return transcript;

  const blocks = parseTranscriptBlocks(transcript);
  let changed = false;

  const updated = blocks.map((block) => {
    if (block.speaker && block.speaker.toLowerCase() === cleanOld) {
      changed = true;
      return { speaker: cleanNew, text: block.text };
    }
    return { speaker: block.speaker, text: block.text };
  });

  return changed ? serializeTranscriptBlocks(updated) : transcript;
}

export function setBlockSpeakerInTranscript(
  transcript: string,
  blockIndex: number,
  nextSpeaker: string | null
): string {
  const blocks = parseTranscriptBlocks(transcript);
  if (blockIndex < 0 || blockIndex >= blocks.length) return transcript;

  const cleanSpeaker = nextSpeaker ? sanitizeSpeakerName(nextSpeaker) : null;
  const updated = blocks.map((block, idx) =>
    idx === blockIndex
      ? { speaker: cleanSpeaker || null, text: block.text }
      : { speaker: block.speaker, text: block.text }
  );

  return serializeTranscriptBlocks(updated);
}

export function labelUnlabeledBlocks(transcript: string, speakerName: string): string {
  const cleanSpeaker = sanitizeSpeakerName(speakerName);
  if (!cleanSpeaker) return transcript;

  const blocks = parseTranscriptBlocks(transcript);
  let changed = false;

  const updated = blocks.map((block) => {
    if (!block.speaker) {
      changed = true;
      return { speaker: cleanSpeaker, text: block.text };
    }
    return { speaker: block.speaker, text: block.text };
  });

  return changed ? serializeTranscriptBlocks(updated) : transcript;
}

export function nextGenericSpeakerLabel(existingSpeakers: string[]): string {
  const used = new Set(existingSpeakers.map((s) => s.trim().toLowerCase()));
  for (let i = 1; i <= 30; i += 1) {
    const candidate = `Speaker ${i}`;
    if (!used.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `Speaker ${existingSpeakers.length + 1}`;
}

// ============================================================================
// DETERMINISTIC SPEAKER AUTO-IDENTIFICATION & CATEGORY AUTO-TAGGING
// ============================================================================

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function getProfileLookupKeys(profile: SpeakerProfile): string[] {
  const keys = new Set<string>();
  const add = (val: string) => {
    const trimmed = val.trim().toLowerCase();
    if (trimmed) keys.add(trimmed);
    const norm = normalizeToken(val);
    if (norm) keys.add(norm);
  };
  add(profile.name);
  for (const alias of profile.aliases || []) add(alias);
  if (profile.email && profile.email.includes('@')) {
    const localPart = profile.email.split('@')[0];
    if (localPart && localPart.length >= 3) {
      add(localPart);
      add(localPart.replace(/[._-]+/g, ' '));
    }
  }
  return Array.from(keys);
}

export function resolveDeterministicSpeakerName(
  rawName: string,
  profiles: SpeakerProfile[],
  categoryId?: string
): string {
  const clean = sanitizeSpeakerName(rawName);
  if (!clean || profiles.length === 0) return clean;

  const lower = clean.toLowerCase();
  const norm = normalizeToken(clean);

  // 1. Prefer exact canonical or alias match within active category first
  const categoryProfiles = categoryId
    ? profiles.filter((p) => p.categoryIds.includes(categoryId))
    : [];
  const searchOrder = categoryProfiles.length > 0 ? [categoryProfiles, profiles] : [profiles];

  for (const pool of searchOrder) {
    for (const profile of pool) {
      const keys = getProfileLookupKeys(profile);
      if (keys.includes(lower) || (norm && keys.includes(norm))) {
        return profile.name;
      }
    }
  }

  // 2. Unique first-name match (skip generic labels like "Speaker 1")
  if (!isGenericSpeakerLabel(clean) && !clean.includes(' ') && clean.length >= 2) {
    for (const pool of searchOrder) {
      const firstNameMatches = pool.filter((p) => {
        const firstToken = p.name.trim().split(/\s+/)[0]?.toLowerCase();
        return firstToken === lower;
      });
      if (firstNameMatches.length === 1) {
        return firstNameMatches[0].name;
      }
    }
  }

  return clean;
}

export function autoIdentifyTranscriptSpeakers(
  transcript: string,
  profiles: SpeakerProfile[],
  categoryId?: string
): { transcript: string; replacements: Array<{ from: string; to: string }> } {
  const blocks = parseTranscriptBlocks(transcript);
  if (blocks.length === 0 || profiles.length === 0) {
    return { transcript, replacements: [] };
  }

  const replacementsMap = new Map<string, string>();
  let changed = false;

  const updated = blocks.map((block) => {
    if (!block.speaker) return block;
    const resolved = resolveDeterministicSpeakerName(block.speaker, profiles, categoryId);
    if (resolved && resolved.toLowerCase() !== block.speaker.toLowerCase()) {
      changed = true;
      replacementsMap.set(block.speaker, resolved);
      return { ...block, speaker: resolved };
    }
    return block;
  });

  if (!changed) {
    return { transcript, replacements: [] };
  }

  return {
    transcript: serializeTranscriptBlocks(updated),
    replacements: Array.from(replacementsMap.entries()).map(([from, to]) => ({ from, to })),
  };
}

const CATEGORY_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'about', 'calls', 'call',
  'meeting', 'meetings', 'notes', 'sync', 'weekly', 'daily', 'monthly', 'team', 'updates',
]);

export function inferCategoryForSession(
  input: {
    title: string;
    transcript: string;
    topics?: string[];
    speakerNames?: string[];
  },
  categories: MeetingCategory[],
  profiles: SpeakerProfile[]
): CategoryInferenceResult | null {
  if (categories.length === 0) return null;

  const titleLower = (input.title || '').toLowerCase();
  const topicText = (input.topics || []).join(' ').toLowerCase();
  const transcriptSpeakers = extractTranscriptSpeakers(input.transcript || '').map((s) =>
    resolveDeterministicSpeakerName(s.name, profiles).toLowerCase()
  );
  const allSpeakerSet = new Set<string>([
    ...transcriptSpeakers,
    ...(input.speakerNames || []).map((s) => resolveDeterministicSpeakerName(s, profiles).toLowerCase()),
  ]);

  let best: CategoryInferenceResult | null = null;
  let runnerUpScore = 0;

  for (const cat of categories) {
    let score = 0;
    const reasons: string[] = [];

    // 1. Exact or token match in meeting title
    const catNameLower = cat.name.trim().toLowerCase();
    if (catNameLower && titleLower.includes(catNameLower)) {
      score += 5;
      reasons.push(`title matched "${cat.name}"`);
    } else {
      const catTokens = normalizeToken(cat.name)
        .split(/\s+/)
        .filter((t) => t.length >= 2 && !CATEGORY_STOP_WORDS.has(t));
      const matchedTokens = catTokens.filter((t) => titleLower.includes(t));
      if (matchedTokens.length > 0) {
        score += matchedTokens.length * 3;
        reasons.push(`title keyword (${matchedTokens.join(', ')})`);
      }
    }

    // 2. Speaker-to-category deterministic link (via category regularAttendees OR speaker profile categoryIds)
    const linkedSpeakers = new Set<string>();
    for (const attendee of cat.regularAttendees || []) {
      linkedSpeakers.add(attendee.trim().toLowerCase());
    }
    for (const profile of profiles) {
      if (profile.categoryIds.includes(cat.id)) {
        linkedSpeakers.add(profile.name.trim().toLowerCase());
        for (const alias of profile.aliases || []) {
          linkedSpeakers.add(alias.trim().toLowerCase());
        }
      }
    }

    const matchedSpeakers: string[] = [];
    for (const sp of allSpeakerSet) {
      if (linkedSpeakers.has(sp)) {
        matchedSpeakers.push(sp);
      }
    }
    if (matchedSpeakers.length > 0) {
      score += matchedSpeakers.length * 4;
      reasons.push(
        `${matchedSpeakers.length} linked speaker${matchedSpeakers.length === 1 ? '' : 's'}`
      );
    }

    // 3. Description / topic keyword overlap
    const descTokens = normalizeToken(cat.description || '')
      .split(/\s+/)
      .filter((t) => t.length >= 4 && !CATEGORY_STOP_WORDS.has(t));
    let topicHits = 0;
    for (const tok of descTokens) {
      if (titleLower.includes(tok) || topicText.includes(tok)) {
        topicHits += 1;
      }
    }
    if (topicHits > 0) {
      score += Math.min(3, topicHits);
    }

    if (score > (best?.score ?? 0)) {
      runnerUpScore = best?.score ?? 0;
      best = {
        categoryId: cat.id,
        categoryName: cat.name,
        score,
        reason: reasons.join(' · ') || 'keyword match',
      };
    } else if (score > runnerUpScore) {
      runnerUpScore = score;
    }
  }

  // Require deterministic confidence threshold and non-tie
  if (!best || best.score < 3 || best.score === runnerUpScore) {
    return null;
  }
  return best;
}

// ============================================================================
// DETERMINISTIC PROMISE & SPEAKER SUMMARY ENGINE (ZERO LLM / ZERO AGENT PROSE)
// ============================================================================

const PROMISE_PATTERN =
  /\b(i'll|i will|i can|i'm going to|i am going to|we'll|we will|promise|promised|commit|committed|deliver|send over|share by|follow up|get back to you|take care of|own this|have it ready|ship by|let me send|let me share|let me check|let me get|count on me)\b/i;

const FIRST_PERSON_PROMISE_PATTERN =
  /\b(i'll|i will|i'm going to|i am going to|i promise|i can send|i can share|i can take|i can handle|let me send|let me share|let me check|let me follow up|let me get|let me put together|we'll|we will|count on me)\b/i;

const TIMEFRAME_PATTERN =
  /\b(today|tomorrow|tonight|this afternoon|this week|next week|end of day|end of week|by (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|eod|eow|noon|next \w+|\d{1,2}(?:am|pm))|within \d+ (?:days|hours|weeks))\b/i;

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 14 && s.length <= 320);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSpeakerMatcherSet(speakerName: string, profile?: SpeakerProfile | null): {
  exactNames: Set<string>;
  mentionPatterns: RegExp[];
} {
  const exactNames = new Set<string>();
  const mentionTokens = new Set<string>();

  const add = (val?: string) => {
    if (!val) return;
    const clean = val.trim();
    if (!clean) return;
    exactNames.add(clean.toLowerCase());
    if (!isGenericSpeakerLabel(clean) && clean.length >= 2) {
      mentionTokens.add(clean);
      const first = clean.split(/\s+/)[0];
      if (first && first.length >= 3) {
        mentionTokens.add(first);
      }
    }
  };

  add(speakerName);
  if (profile) {
    add(profile.name);
    for (const alias of profile.aliases || []) {
      add(alias);
    }
  }

  const mentionPatterns = Array.from(mentionTokens).map(
    (tok) => new RegExp(`\\b${escapeRegExp(tok)}\\b`, 'i')
  );

  return { exactNames, mentionPatterns };
}

export function discoverAllSpeakerNames(
  recordings: RecordingSession[],
  categories: MeetingCategory[],
  profiles: SpeakerProfile[]
): Array<{
  name: string;
  profile: SpeakerProfile | null;
  sessionCount: number;
  turnCount: number;
  categoryIds: string[];
}> {
  const entries = new Map<
    string,
    {
      name: string;
      profile: SpeakerProfile | null;
      sessionIds: Set<string>;
      turnCount: number;
      categoryIds: Set<string>;
    }
  >();

  const ensure = (name: string, profile: SpeakerProfile | null = null) => {
    const clean = sanitizeSpeakerName(name);
    if (!clean) return null;
    const key = clean.toLowerCase();
    let existing = entries.get(key);
    if (!existing) {
      existing = {
        name: profile?.name || clean,
        profile,
        sessionIds: new Set<string>(),
        turnCount: 0,
        categoryIds: new Set<string>(profile?.categoryIds || []),
      };
      entries.set(key, existing);
    } else if (profile && !existing.profile) {
      existing.profile = profile;
      existing.name = profile.name;
      for (const cid of profile.categoryIds) existing.categoryIds.add(cid);
    }
    return existing;
  };

  for (const profile of profiles) {
    ensure(profile.name, profile);
  }

  for (const cat of categories) {
    for (const attendee of cat.regularAttendees || []) {
      const canonical = resolveDeterministicSpeakerName(attendee, profiles, cat.id);
      const matchedProfile =
        profiles.find((p) => p.name.toLowerCase() === canonical.toLowerCase()) || null;
      const entry = ensure(canonical, matchedProfile);
      if (entry) entry.categoryIds.add(cat.id);
    }
  }

  for (const rec of recordings) {
    const speakers = extractTranscriptSpeakers(rec.transcript || '');
    for (const sp of speakers) {
      const canonical = resolveDeterministicSpeakerName(sp.name, profiles, rec.categoryId);
      const matchedProfile =
        profiles.find((p) => p.name.toLowerCase() === canonical.toLowerCase()) || null;
      const entry = ensure(canonical, matchedProfile);
      if (entry) {
        entry.sessionIds.add(rec.id);
        entry.turnCount += sp.turnCount;
        if (rec.categoryId) entry.categoryIds.add(rec.categoryId);
      }
    }
  }

  return Array.from(entries.values())
    .map((e) => ({
      name: e.name,
      profile: e.profile,
      sessionCount: e.sessionIds.size,
      turnCount: e.turnCount,
      categoryIds: Array.from(e.categoryIds),
    }))
    .sort((a, b) => {
      // Managed profiles first, then by session count, then alphabetically
      if (Boolean(a.profile) !== Boolean(b.profile)) return a.profile ? -1 : 1;
      if (b.sessionCount !== a.sessionCount) return b.sessionCount - a.sessionCount;
      return a.name.localeCompare(b.name);
    });
}

export function buildDeterministicSpeakerSummary(
  speakerName: string,
  profile: SpeakerProfile | null,
  recordings: RecordingSession[],
  categories: MeetingCategory[]
): DeterministicSpeakerSummary {
  const canonicalName = profile?.name || speakerName;
  const { exactNames, mentionPatterns } = buildSpeakerMatcherSet(canonicalName, profile);
  const categoryNameById = new Map<string, string>(categories.map((c) => [c.id, c.name]));

  const sorted = [...recordings].sort((a, b) => b.createdAtMs - a.createdAtMs);
  const topicCounts = new Map<string, { label: string; count: number }>();
  const categorySessionCounts = new Map<string, number>();

  const promisesBySpeaker: SpeakerPromiseRecord[] = [];
  const promisesToSpeaker: SpeakerPromiseRecord[] = [];
  const seenByKey = new Set<string>();
  const seenToKey = new Set<string>();
  const actionItemsMentioningSpeaker: DeterministicSpeakerSummary['actionItemsMentioningSpeaker'] = [];
  const recentSessions: DeterministicSpeakerSummary['recentSessions'] = [];

  let totalTurns = 0;
  let totalWords = 0;
  let lastSpokeAtMs: number | null = null;

  const mentionsThisSpeaker = (sentence: string) =>
    mentionPatterns.some((re) => re.test(sentence));

  for (const rec of sorted) {
    const blocks = parseTranscriptBlocks(rec.transcript || '');
    const distinctSpeakersInSession = Array.from(
      new Set(blocks.map((b) => b.speaker).filter((s): s is string => Boolean(s)))
    );

    const isTargetBlock = (sp: string | null) =>
      Boolean(sp && exactNames.has(sp.trim().toLowerCase()));

    const speakerBlocks = blocks.filter((b) => isTargetBlock(b.speaker));
    const otherSpeakersInSession = distinctSpeakersInSession.filter(
      (s) => !exactNames.has(s.trim().toLowerCase())
    );
    const isOneOnOne = speakerBlocks.length > 0 && otherSpeakersInSession.length === 1;
    const defaultCounterparty = isOneOnOne
      ? otherSpeakersInSession[0]
      : otherSpeakersInSession.length > 1
        ? otherSpeakersInSession.slice(0, 2).join(', ')
        : 'Team';

    const resolvedCatName =
      (rec.categoryId ? categoryNameById.get(rec.categoryId) : undefined) || rec.categoryName;

    if (speakerBlocks.length > 0) {
      const sessionWords = speakerBlocks.reduce(
        (sum, b) => sum + b.text.split(/\s+/).filter(Boolean).length,
        0
      );
      totalTurns += speakerBlocks.length;
      totalWords += sessionWords;
      if (lastSpokeAtMs === null || rec.createdAtMs > lastSpokeAtMs) {
        lastSpokeAtMs = rec.createdAtMs;
      }

      if (rec.categoryId) {
        categorySessionCounts.set(
          rec.categoryId,
          (categorySessionCounts.get(rec.categoryId) || 0) + 1
        );
      }

      for (const topic of rec.topics || []) {
        const clean = topic.trim();
        if (!clean) continue;
        const key = clean.toLowerCase();
        const prev = topicCounts.get(key);
        if (prev) prev.count += 1;
        else topicCounts.set(key, { label: clean, count: 1 });
      }

      const firstSubstantive =
        speakerBlocks.find((b) => b.text.length >= 24)?.text || speakerBlocks[0].text;

      recentSessions.push({
        sessionId: rec.id,
        title: rec.title,
        categoryId: rec.categoryId,
        categoryName: resolvedCatName,
        createdAtMs: rec.createdAtMs,
        turnCount: speakerBlocks.length,
        wordCount: sessionWords,
        keyExcerpt: firstSubstantive.slice(0, 200),
      });
    }

    // Scan blocks deterministically for TWO-SIDED promises
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];
      const sentences = splitSentences(block.text);

      if (isTargetBlock(block.speaker)) {
        // SIDE 1: Promises MADE BY this speaker
        for (const sentence of sentences) {
          if (!FIRST_PERSON_PROMISE_PATTERN.test(sentence)) continue;
          const normKey = `${rec.id}::${sentence.toLowerCase().slice(0, 85)}`;
          if (seenByKey.has(normKey)) continue;
          seenByKey.add(normKey);
          const tfMatch = sentence.match(TIMEFRAME_PATTERN);
          promisesBySpeaker.push({
            id: `by_${rec.id}_${i}_${promisesBySpeaker.length}`,
            direction: 'by_speaker',
            speakerName: canonicalName,
            counterparty: defaultCounterparty,
            commitment: sentence,
            timeframe: tfMatch ? tfMatch[0] : undefined,
            sourceSessionId: rec.id,
            sourceTitle: rec.title,
            categoryName: resolvedCatName,
            createdAtMs: rec.createdAtMs,
          });
        }
      } else {
        // SIDE 2: Promises MADE TO this speaker (by you or another participant)
        const prevWasTarget = i > 0 && isTargetBlock(blocks[i - 1].speaker);
        for (const sentence of sentences) {
          if (!FIRST_PERSON_PROMISE_PATTERN.test(sentence)) continue;
          const directlyMentions = mentionsThisSpeaker(sentence);
          const addressesYou = /\b(you|your)\b/i.test(sentence);
          const qualifies =
            directlyMentions ||
            (isOneOnOne && addressesYou) ||
            (prevWasTarget && addressesYou) ||
            (isOneOnOne && speakerBlocks.length > 0);

          if (!qualifies) continue;
          const normKey = `${rec.id}::${sentence.toLowerCase().slice(0, 85)}`;
          if (seenToKey.has(normKey)) continue;
          seenToKey.add(normKey);
          const tfMatch = sentence.match(TIMEFRAME_PATTERN);
          promisesToSpeaker.push({
            id: `to_${rec.id}_${i}_${promisesToSpeaker.length}`,
            direction: 'to_speaker',
            speakerName: block.speaker || 'You / Other',
            counterparty: canonicalName,
            commitment: sentence,
            timeframe: tfMatch ? tfMatch[0] : undefined,
            sourceSessionId: rec.id,
            sourceTitle: rec.title,
            categoryName: resolvedCatName,
            createdAtMs: rec.createdAtMs,
          });
        }
      }
    }

    // Also scan structured actionItems deterministically for speaker mentions
    for (const action of rec.actionItems || []) {
      const clean = action.trim();
      if (!clean) continue;
      if (mentionsThisSpeaker(clean)) {
        actionItemsMentioningSpeaker.push({
          item: clean,
          sourceSessionId: rec.id,
          sourceTitle: rec.title,
          createdAtMs: rec.createdAtMs,
        });
      }
    }
  }

  // Merge connected categories from BOTH profile.categoryIds AND category.regularAttendees AND observed sessions
  const connectedCategoryMap = new Map<
    string,
    { id: string; name: string; sessionCount: number; linkedInProfile: boolean }
  >();

  for (const cat of categories) {
    const inProfile = Boolean(profile?.categoryIds.includes(cat.id));
    const inAttendees = (cat.regularAttendees || []).some((a) =>
      exactNames.has(a.trim().toLowerCase())
    );
    const observedCount = categorySessionCounts.get(cat.id) || 0;
    if (inProfile || inAttendees || observedCount > 0) {
      connectedCategoryMap.set(cat.id, {
        id: cat.id,
        name: cat.name,
        sessionCount: observedCount,
        linkedInProfile: inProfile || inAttendees,
      });
    }
  }

  const connectedCategories = Array.from(connectedCategoryMap.values()).sort(
    (a, b) => b.sessionCount - a.sessionCount || a.name.localeCompare(b.name)
  );

  const recentTopics = Array.from(topicCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  return {
    speakerName: canonicalName,
    sessionCount: recentSessions.length,
    totalTurns,
    totalWords,
    lastSpokeAtMs,
    connectedCategories,
    recentTopics,
    promisesBySpeaker: promisesBySpeaker.slice(0, 25),
    promisesToSpeaker: promisesToSpeaker.slice(0, 25),
    actionItemsMentioningSpeaker: actionItemsMentioningSpeaker.slice(0, 20),
    recentSessions: recentSessions.slice(0, 20),
  };
}

export function buildLocalCategoryBriefing(
  category: MeetingCategory,
  sessions: RecordingSession[]
): CategoryBriefing {
  const sorted = [...sessions].sort((a, b) => b.createdAtMs - a.createdAtMs);
  const recent = sorted.slice(0, 12);

  if (recent.length === 0) {
    return {
      categoryId: category.id,
      overview: `No transcripts have been tagged under "${category.name}" yet. Tag an upcoming or past recording to build an ongoing overview of topics, action items, and promises.`,
      recentTopics: [],
      actionItems: [],
      promises: [],
      sessionCount: 0,
      generatedAtMs: Date.now(),
      model: 'local-offline',
    };
  }

  const topicCounts = new Map<string, { label: string; count: number }>();
  const actionItems: CategoryActionSummaryItem[] = [];
  const seenActions = new Set<string>();
  const promises: CategoryPromiseItem[] = [];
  const seenPromises = new Set<string>();
  const overviewParts: string[] = [];

  for (const session of recent) {
    if (session.summary?.trim() && overviewParts.length < 3) {
      overviewParts.push(`${session.title}: ${session.summary.trim()}`);
    }

    for (const topic of session.topics || []) {
      const clean = topic.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      const prev = topicCounts.get(key);
      if (prev) prev.count += 1;
      else topicCounts.set(key, { label: clean, count: 1 });
    }

    for (const action of session.actionItems || []) {
      const clean = action.trim();
      const key = clean.toLowerCase();
      if (!clean || seenActions.has(key)) continue;
      seenActions.add(key);
      actionItems.push({
        item: clean,
        sourceTitle: session.title,
      });
    }

    const blocks = parseTranscriptBlocks(session.transcript || '');
    for (const block of blocks) {
      const sentences = splitSentences(block.text);

      for (const sentence of sentences) {
        if (!PROMISE_PATTERN.test(sentence)) continue;
        const normKey = sentence.toLowerCase().slice(0, 90);
        if (seenPromises.has(normKey)) continue;
        seenPromises.add(normKey);
        const tfMatch = sentence.match(TIMEFRAME_PATTERN);
        promises.push({
          owner: block.speaker || 'Unassigned',
          commitment: sentence,
          sourceTitle: session.title,
          timeframe: tfMatch ? tfMatch[0] : undefined,
        });
        if (promises.length >= 12) break;
      }
      if (promises.length >= 12) break;
    }
  }

  const recentTopics = Array.from(topicCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)
    .map((t) => t.label);

  const overview =
    overviewParts.length > 0
      ? overviewParts.join(' ')
      : `${recent.length} session${recent.length === 1 ? '' : 's'} recorded in ${category.name}. Most recent: "${recent[0].title}".`;

  return {
    categoryId: category.id,
    overview: overview.slice(0, 1200),
    recentTopics,
    actionItems: actionItems.slice(0, 15),
    promises: promises.slice(0, 12),
    sessionCount: sorted.length,
    generatedAtMs: Date.now(),
    model: 'local-offline',
  };
}
