import type { ContextAttachment, MemorySessionContext, RecordingSession } from '../types';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_PDF_BYTES = 12 * 1024 * 1024;
const MAX_TEXT_BYTES = 512 * 1024;
const MAX_TEXT_CHARS = 24000;

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
  'yaml',
  'yml',
  'xml',
  'html',
  'htm',
  'css',
  'js',
  'jsx',
  'ts',
  'tsx',
  'py',
  'go',
  'rs',
  'java',
  'kt',
  'swift',
  'rb',
  'sh',
  'sql',
  'log',
  'env',
  'toml',
  'ini',
]);

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'from',
  'have',
  'were',
  'will',
  'would',
  'about',
  'there',
  'their',
  'what',
  'when',
  'where',
  'which',
  'while',
  'they',
  'them',
  'been',
  'into',
  'your',
  'just',
  'like',
  'some',
  'more',
  'also',
  'very',
  'then',
  'than',
  'only',
  'over',
  'such',
  'make',
  'made',
  'need',
  'want',
  'know',
  'think',
  'going',
  'should',
  'could',
  'really',
  'actually',
  'meeting',
  'session',
  'recording',
  'notes',
  'transcript',
]);

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function readAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsText(file);
  });
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function parseDesktopFiles(
  files: FileList | File[]
): Promise<{ attachments: ContextAttachment[]; warnings: string[] }> {
  const list = Array.from(files);
  const attachments: ContextAttachment[] = [];
  const warnings: string[] = [];

  for (const file of list) {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const mime = file.type || '';
    const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
      if (file.size > MAX_IMAGE_BYTES) {
        warnings.push(`${file.name} exceeds 8 MB image limit.`);
        continue;
      }
      try {
        const dataUrl = await readAsDataUrl(file);
        const commaIdx = dataUrl.indexOf(',');
        const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
        const resolvedMime =
          mime && mime.startsWith('image/')
            ? mime
            : ext === 'jpg' || ext === 'jpeg'
              ? 'image/jpeg'
              : ext === 'webp'
                ? 'image/webp'
                : ext === 'gif'
                  ? 'image/gif'
                  : 'image/png';
        attachments.push({
          id,
          name: file.name || `Screenshot-${new Date().toLocaleTimeString()}.png`,
          mimeType: resolvedMime,
          sizeBytes: file.size,
          kind: 'image',
          base64Data,
          previewUrl: dataUrl,
        });
      } catch (err) {
        warnings.push(err instanceof Error ? err.message : `Failed to load ${file.name}`);
      }
      continue;
    }

    if (mime === 'application/pdf' || ext === 'pdf') {
      if (file.size > MAX_PDF_BYTES) {
        warnings.push(`${file.name} exceeds 12 MB PDF limit.`);
        continue;
      }
      try {
        const dataUrl = await readAsDataUrl(file);
        const commaIdx = dataUrl.indexOf(',');
        const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
        attachments.push({
          id,
          name: file.name,
          mimeType: 'application/pdf',
          sizeBytes: file.size,
          kind: 'pdf',
          base64Data,
        });
      } catch (err) {
        warnings.push(err instanceof Error ? err.message : `Failed to load ${file.name}`);
      }
      continue;
    }

    if (mime.startsWith('text/') || mime === 'application/json' || TEXT_EXTENSIONS.has(ext)) {
      if (file.size > MAX_TEXT_BYTES) {
        warnings.push(`${file.name} exceeds 512 KB text file limit.`);
        continue;
      }
      try {
        const raw = await readAsText(file);
        attachments.push({
          id,
          name: file.name,
          mimeType: mime || 'text/plain',
          sizeBytes: file.size,
          kind: 'text',
          textContent: raw.slice(0, MAX_TEXT_CHARS),
        });
      } catch (err) {
        warnings.push(err instanceof Error ? err.message : `Failed to read ${file.name}`);
      }
      continue;
    }

    warnings.push(
      `${file.name} is not supported yet. Drop screenshots/images, PDFs, or text/code/markdown/CSV/JSON files.`
    );
  }

  return { attachments, warnings };
}

function extractKeywords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  return new Set(words);
}

export function findRelatedSessions(params: {
  currentTitle: string;
  currentTranscript: string;
  currentTopics: string[];
  allRecordings: RecordingSession[];
  excludeId?: string | null;
  limit?: number;
}): Array<{ session: RecordingSession; score: number; matchedTerms: string[] }> {
  const {
    currentTitle,
    currentTranscript,
    currentTopics,
    allRecordings,
    excludeId,
    limit = 3,
  } = params;

  const candidates = allRecordings.filter((r) => r.id !== excludeId);
  if (candidates.length === 0) return [];

  const queryKeywords = extractKeywords(
    `${currentTitle} ${currentTopics.join(' ')} ${currentTranscript.slice(0, 6000)}`
  );

  // If no current transcript yet, fall back to most recent sessions with score 0
  if (queryKeywords.size === 0) {
    return candidates.slice(0, limit).map((session) => ({
      session,
      score: 0,
      matchedTerms: [],
    }));
  }

  const scored = candidates
    .map((session) => {
      const targetText = `${session.title} ${session.topics.join(' ')} ${session.summary} ${session.keyPoints.join(' ')} ${session.transcript.slice(0, 3000)}`;
      const targetKeywords = extractKeywords(targetText);
      const matched: string[] = [];
      let score = 0;

      for (const kw of queryKeywords) {
        if (targetKeywords.has(kw)) {
          matched.push(kw);
          // Boost topic and title matches
          const inTitleOrTopics =
            session.title.toLowerCase().includes(kw) ||
            session.topics.some((t) => t.toLowerCase().includes(kw));
          score += inTitleOrTopics ? 3 : 1;
        }
      }

      return { session, score, matchedTerms: matched.slice(0, 4) };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.session.createdAtMs - a.session.createdAtMs);

  return scored.slice(0, limit);
}

export function toMemorySessionContext(rec: RecordingSession): MemorySessionContext {
  return {
    id: rec.id,
    title: rec.title,
    source: rec.source,
    createdAtMs: rec.createdAtMs,
    summary: rec.summary.slice(0, 1200),
    keyPoints: rec.keyPoints.slice(0, 10),
    actionItems: rec.actionItems.slice(0, 10),
    topics: rec.topics.slice(0, 6),
    transcriptExcerpt: rec.transcript.slice(0, 2200),
  };
}
