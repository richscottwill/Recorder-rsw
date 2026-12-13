import 'dotenv/config';
import express from 'express';
import http from 'http';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  GoogleGenAI,
  type LiveServerMessage,
  Modality,
  ThinkingLevel,
  Type,
} from '@google/genai';
import { registerSourceBridgeRoutes } from './server/sourceBridge.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD =
  process.env.NODE_ENV === 'production' ||
  Boolean(process.env.K_SERVICE) ||
  process.env.npm_lifecycle_event === 'start';

// Standard module-scope Gemini client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta Live API client for real-time audio transcription
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 503,
      message: 'GEMINI_API_KEY is not configured. Please check Settings > Secrets.',
    };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Gemini API key error. Please verify your API key in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message:
        'Gemini API quota exceeded. Please check your billing-enabled API key in Settings > Secrets.',
    };
  }
  return {
    status: 500,
    message: raw || 'Unexpected error communicating with Gemini API.',
  };
}

function isSafeWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host === '169.254.169.254'
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark 198.18.0.0/15
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (family === 6) {
    if (ip === '::' || ip === '::1') return true;
    const mappedV4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
    if (mappedV4) {
      return isPrivateOrReservedIpv4(mappedV4[1]);
    }
    const firstHextet = ip.split(':')[0] || '';
    if (firstHextet.startsWith('fc') || firstHextet.startsWith('fd')) return true; // ULA fc00::/7
    if (/^fe[89ab]/.test(firstHextet)) return true; // link-local fe80::/10
    if (firstHextet.startsWith('ff')) return true; // multicast ff00::/8
    return false;
  }
  return true;
}

async function validatePublicHttpsCalendarUrl(rawUrl: string): Promise<URL> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error('Calendar feed URL must be a valid HTTPS link under 2048 characters.');
  }
  const normalized = trimmed.replace(/^webcal:\/\//i, 'https://');
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('Invalid calendar feed URL format.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only secure https:// (or webcal://) calendar feed URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Calendar feed URLs cannot contain embedded username/password credentials.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Private or local network calendar hosts cannot be fetched through the web proxy.');
  }

  const literalIpFamily = net.isIP(host.replace(/^\[|\]$/g, ''));
  if (literalIpFamily !== 0) {
    if (isPrivateOrReservedIp(host.replace(/^\[|\]$/g, ''))) {
      throw new Error('Private or reserved IP addresses are not permitted.');
    }
    return parsed;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('Could not resolve calendar host. If this is an intranet feed, use the Windows desktop app.');
  }
  if (!addresses || addresses.length === 0) {
    throw new Error('Could not resolve calendar host.');
  }
  for (const entry of addresses) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new Error('Calendar host resolved to a private network address. Use the Windows desktop app for intranet feeds.');
    }
  }
  return parsed;
}

function extractBearerToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  return token.length > 10 ? token : null;
}

interface MemorySessionPayload {
  id: string;
  title: string;
  source?: string;
  createdAtMs?: number;
  summary?: string;
  keyPoints?: string[];
  actionItems?: string[];
  topics?: string[];
  transcriptExcerpt?: string;
}

interface ContextAttachmentPayload {
  name: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'text';
  base64Data?: string;
  textContent?: string;
}

function buildMemoryContextBlock(memorySessions?: MemorySessionPayload[]): string {
  if (!Array.isArray(memorySessions) || memorySessions.length === 0) return '';
  const blocks = memorySessions.slice(0, 6).map((m, idx) => {
    const dateStr = m.createdAtMs
      ? new Date(m.createdAtMs).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      : 'Previous session';
    const sourceLabel = m.source === 'google_meet' ? 'Google Meet' : 'Google Recorder';
    const lines = [
      `[Past Session ${idx + 1}] ${String(m.title || 'Untitled').slice(0, 140)} (${sourceLabel} · ${dateStr})`,
      m.summary ? `Summary: ${String(m.summary).slice(0, 800)}` : '',
      Array.isArray(m.keyPoints) && m.keyPoints.length > 0
        ? `Key Points: ${m.keyPoints.slice(0, 6).join(' | ').slice(0, 900)}`
        : '',
      Array.isArray(m.actionItems) && m.actionItems.length > 0
        ? `Prior Action Items: ${m.actionItems.slice(0, 6).join(' | ').slice(0, 900)}`
        : '',
      m.transcriptExcerpt
        ? `Excerpt: ${String(m.transcriptExcerpt).slice(0, 1200)}`
        : '',
    ].filter(Boolean);
    return lines.join('\n');
  });
  return `--- Cross-Session Memory (Related Past Recordings & Google Meet Notes) ---\n${blocks.join('\n\n')}`;
}

function buildTextFilesBlock(attachments?: ContextAttachmentPayload[]): string {
  if (!Array.isArray(attachments) || attachments.length === 0) return '';
  const textDocs = attachments
    .filter((a) => a && typeof a.textContent === 'string' && a.textContent.trim().length > 0)
    .slice(0, 8)
    .map((a) => {
      const safeName = String(a.name || 'file.txt').slice(0, 120);
      const kindTag =
        a.kind === 'pdf' ? 'PDF' : a.kind === 'image' ? 'IMAGE' : 'FILE';
      return `--- Attached Context File: ${safeName} (${kindTag}) ---\n${a.textContent!.slice(0, 16000)}`;
    });

  const binaryNames = attachments
    .filter(
      (a) =>
        a &&
        (a.kind === 'image' || a.kind === 'pdf') &&
        ((typeof a.base64Data === 'string' && a.base64Data.length > 10) ||
          !a.textContent ||
          !a.textContent.trim())
    )
    .map((a) => `${a.name} (${a.kind.toUpperCase()})`);

  const parts: string[] = [];
  if (binaryNames.length > 0) {
    parts.push(`Attached visual/document files: ${binaryNames.join(', ')}`);
  }
  if (textDocs.length > 0) {
    parts.push(textDocs.join('\n\n'));
  }
  return parts.join('\n\n');
}

function buildGeminiBinaryParts(
  attachments?: ContextAttachmentPayload[]
): Array<{ inlineData: { mimeType: string; data: string } }> {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  const parts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
  for (const att of attachments.slice(0, 6)) {
    if (
      att &&
      (att.kind === 'image' || att.kind === 'pdf') &&
      typeof att.base64Data === 'string' &&
      att.base64Data.length > 10
    ) {
      const safeMime =
        att.kind === 'pdf'
          ? 'application/pdf'
          : att.mimeType.startsWith('image/')
            ? att.mimeType
            : 'image/png';
      parts.push({
        inlineData: {
          mimeType: safeMime,
          data: att.base64Data,
        },
      });
    }
  }
  return parts;
}

async function extractPdfTextForAntigravity(attachments?: ContextAttachmentPayload[]): Promise<string> {
  if (!Array.isArray(attachments)) return '';
  const pdfs = attachments
    .filter((a) => a && a.kind === 'pdf' && typeof a.base64Data === 'string' && a.base64Data.length > 10)
    .slice(0, 3);
  if (pdfs.length === 0) return '';

  const extractedBlocks: string[] = [];
  for (const pdf of pdfs) {
    try {
      const resp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            { inlineData: { mimeType: 'application/pdf', data: pdf.base64Data! } },
            {
              text: 'Extract the key text, tables, figures, and factual details from this PDF concisely so an agent can reference them accurately.',
            },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const content = (resp.text ?? '').trim().slice(0, 12000);
      if (content) {
        extractedBlocks.push(`--- Extracted PDF Context: ${pdf.name} ---\n${content}`);
      }
    } catch {
      extractedBlocks.push(`--- Attached PDF: ${pdf.name} (could not extract text) ---`);
    }
  }
  return extractedBlocks.join('\n\n');
}

function buildActionPrompt(params: {
  transcript: string;
  title?: string;
  summary?: string;
  keyPoints?: string[];
  actionItems?: string[];
  geminiPrompt: string;
  memorySessions?: MemorySessionPayload[];
  attachments?: ContextAttachmentPayload[];
}): { hydratedPrompt: string; safeTitle: string; clippedTranscript: string } {
  const clippedTranscript = params.transcript.slice(0, 60000);
  const safeTitle = (params.title || 'Recording Session').slice(0, 160);
  const notesBlock = [
    params.summary ? `Summary: ${params.summary}` : '',
    Array.isArray(params.keyPoints) && params.keyPoints.length > 0
      ? `Key Points:\n${params.keyPoints.map((p) => `- ${p}`).join('\n')}`
      : '',
    Array.isArray(params.actionItems) && params.actionItems.length > 0
      ? `Action Items:\n${params.actionItems.map((a) => `- ${a}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const memoryBlock = buildMemoryContextBlock(params.memorySessions);
  const filesBlock = buildTextFilesBlock(params.attachments);

  const hasTranscriptPlaceholder = params.geminiPrompt.includes('{{transcript}}');
  const hasMemoryPlaceholder = params.geminiPrompt.includes('{{memory}}');
  const hasFilesPlaceholder = params.geminiPrompt.includes('{{files}}');

  let hydratedPrompt = params.geminiPrompt
    .replaceAll('{{title}}', safeTitle)
    .replaceAll('{{notes}}', notesBlock || '(No AI notes extracted yet)')
    .replaceAll('{{transcript}}', clippedTranscript)
    .replaceAll('{{memory}}', memoryBlock || '(No past sessions linked)')
    .replaceAll('{{files}}', filesBlock || '(No desktop files attached)');

  if (!hasTranscriptPlaceholder) {
    hydratedPrompt += `\n\n--- Session Context ---\nTitle: ${safeTitle}\n\n${
      notesBlock ? `${notesBlock}\n\n` : ''
    }Full Transcript:\n"""\n${clippedTranscript}\n"""`;
  }

  if (memoryBlock && !hasMemoryPlaceholder) {
    hydratedPrompt += `\n\n${memoryBlock}\n\nWhen relevant, reference past decisions, commitments, or changes compared to these prior sessions.`;
  }

  if (filesBlock && !hasFilesPlaceholder) {
    hydratedPrompt += `\n\n${filesBlock}`;
  }

  return { hydratedPrompt, safeTitle, clippedTranscript };
}

async function maybeSendWebhook(
  webhookUrl: string | undefined,
  payload: Record<string, unknown>
): Promise<{ sent: boolean; statusCode?: number; error?: string } | undefined> {
  if (!webhookUrl || typeof webhookUrl !== 'string' || !webhookUrl.trim()) {
    return undefined;
  }
  const targetUrl = webhookUrl.trim();
  if (!isSafeWebhookUrl(targetUrl)) {
    return {
      sent: false,
      error: 'Webhook URL must use https:// and point to a public host.',
    };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const hookResp = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(payload),
    });
    clearTimeout(timer);
    return {
      sent: hookResp.ok,
      statusCode: hookResp.status,
      error: hookResp.ok ? undefined : `Webhook returned HTTP ${hookResp.status}`,
    };
  } catch (hookErr) {
    return {
      sent: false,
      error: hookErr instanceof Error ? hookErr.message : 'Webhook request failed',
    };
  }
}

interface RawInteractionStep {
  type?: string;
  name?: string;
  arguments?: unknown;
  query?: string;
  queries?: string[];
  summary?: Array<{ type?: string; text?: string }>;
  content?: Array<{ type?: string; text?: string }>;
  result?: unknown;
}

function parseInteractionSteps(steps: unknown): {
  fullOutput: string;
  workSteps: Array<{ id: string; type: string; label: string; detail?: string }>;
} {
  if (!Array.isArray(steps)) return { fullOutput: '', workSteps: [] };
  let fullOutput = '';
  const workSteps: Array<{ id: string; type: string; label: string; detail?: string }> = [];

  steps.forEach((raw, idx) => {
    const step = raw as RawInteractionStep;
    const stepType = step?.type || '';
    if (stepType === 'model_output' && Array.isArray(step.content)) {
      for (const part of step.content) {
        if (part?.type === 'text' && typeof part.text === 'string') {
          fullOutput += part.text;
        }
      }
    } else if (stepType === 'thought') {
      const thoughtText = Array.isArray(step.summary)
        ? step.summary
            .map((c) => (typeof c?.text === 'string' ? c.text : ''))
            .join('')
            .trim()
        : '';
      if (thoughtText) {
        workSteps.push({
          id: `thought_${idx}`,
          type: 'thought',
          label: 'Reasoning',
          detail: thoughtText.slice(0, 320),
        });
      }
    } else if (stepType === 'google_search_call') {
      const queries = Array.isArray(step.queries)
        ? step.queries.join(', ')
        : typeof step.query === 'string'
          ? step.query
          : 'Web search';
      workSteps.push({
        id: `search_${idx}`,
        type: 'tool_call',
        label: 'Google Search',
        detail: queries.slice(0, 240),
      });
    } else if (stepType === 'code_execution_call') {
      workSteps.push({
        id: `code_${idx}`,
        type: 'tool_call',
        label: 'Code Execution',
        detail: 'Running script in Antigravity workspace',
      });
    } else if (stepType === 'url_context_call') {
      workSteps.push({
        id: `url_${idx}`,
        type: 'tool_call',
        label: 'URL Context',
        detail: 'Reading referenced web source',
      });
    } else if (stepType === 'function_call') {
      workSteps.push({
        id: `fn_${idx}`,
        type: 'tool_call',
        label: step.name ? `Tool: ${step.name}` : 'Tool Call',
      });
    } else if (stepType === 'code_execution_result') {
      const detail =
        typeof step.result === 'string'
          ? step.result.slice(0, 200)
          : 'Completed execution step';
      workSteps.push({
        id: `code_res_${idx}`,
        type: 'tool_result',
        label: 'Execution Result',
        detail,
      });
    }
  });

  return { fullOutput: fullOutput.trim(), workSteps };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '35mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, hasApiKey: Boolean(process.env.GEMINI_API_KEY) });
  });

  // 1. Transcribe recorded or uploaded audio with gemini-3.5-transcribe
  app.post('/api/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType } = req.body as {
        audioBase64?: string;
        mimeType?: string;
      };

      if (!audioBase64 || typeof audioBase64 !== 'string') {
        res.status(400).json({ error: 'Missing audioBase64 payload.' });
        return;
      }

      const cleanMime =
        typeof mimeType === 'string' && mimeType.startsWith('audio/')
          ? mimeType.split(';')[0]
          : 'audio/webm';

      // gemini-3.5-transcribe is served on v1beta (@google/genai >= 3.0 defaults ai to v1)
      const response = await liveAi.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: audioBase64,
              },
            },
            {
              text: 'Transcribe this audio accurately with clear punctuation and natural paragraph breaks. Do not add commentary or preamble—output only the transcript text.',
            },
          ],
        },
      });

      const transcript = (response.text ?? '').trim();
      res.json({ transcript, model: 'gemini-3.5-transcribe' });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 2. Automatic AI Note-Taking (during live session or post-recording / Meet import)
  app.post('/api/notes/extract', async (req, res) => {
    try {
      const { transcript, bookmarks, isFinal, memorySessions, attachments } = req.body as {
        transcript?: string;
        bookmarks?: string[];
        isFinal?: boolean;
        memorySessions?: MemorySessionPayload[];
        attachments?: ContextAttachmentPayload[];
      };

      if (!transcript || typeof transcript !== 'string' || !transcript.trim()) {
        res.status(400).json({ error: 'Transcript text is required to generate AI notes.' });
        return;
      }

      const clippedTranscript = transcript.slice(0, 60000);
      const bookmarkBlock =
        Array.isArray(bookmarks) && bookmarks.length > 0
          ? `\nUser-marked moments during recording:\n${bookmarks
              .slice(0, 20)
              .map((b) => `- ${b}`)
              .join('\n')}\n`
          : '';
      const memoryBlock = buildMemoryContextBlock(memorySessions);
      const filesBlock = buildTextFilesBlock(attachments);
      const binaryParts = buildGeminiBinaryParts(attachments);

      const promptText = `You are an automatic AI note-taker built into a voice recorder and Google Meet transcript workspace.
Analyze the following ${isFinal ? 'completed' : 'in-progress'} transcript${
        memoryBlock || filesBlock || binaryParts.length > 0
          ? ' along with any linked past-meeting memory and attached desktop files/screenshots'
          : ''
      } and produce crisp, high-signal structured notes.
${bookmarkBlock}
Transcript:
"""
${clippedTranscript}
"""${memoryBlock ? `\n\n${memoryBlock}` : ''}${filesBlock ? `\n\n${filesBlock}` : ''}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents:
          binaryParts.length > 0
            ? { parts: [...binaryParts, { text: promptText }] }
            : promptText,
        config: {
          thinkingConfig: {
            thinkingLevel: isFinal ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
          },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suggestedTitle: {
                type: Type.STRING,
                description: 'A concise, natural 3 to 7 word title summarizing the session.',
              },
              summary: {
                type: Type.STRING,
                description: 'A clear 2 to 3 sentence executive summary of the session.',
              },
              keyPoints: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 to 8 concise bullet points capturing key insights, decisions, and facts.',
              },
              actionItems: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description:
                  'Concrete follow-up tasks mentioned in the transcript (include owner or timeframe if mentioned).',
              },
              topics: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2 to 5 concise topic labels.',
              },
            },
            required: ['suggestedTitle', 'summary', 'keyPoints', 'actionItems', 'topics'],
          },
        },
      });

      const rawJson = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawJson) as {
        suggestedTitle?: string;
        summary?: string;
        keyPoints?: string[];
        actionItems?: string[];
        topics?: string[];
      };

      res.json({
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
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3. Execute Standard Gemini Triggered Action (with cross-session memory & desktop files)
  app.post('/api/actions/run', async (req, res) => {
    try {
      const {
        transcript,
        title,
        summary,
        keyPoints,
        actionItems,
        action,
        memorySessions,
        attachments,
      } = req.body as {
        transcript?: string;
        title?: string;
        summary?: string;
        keyPoints?: string[];
        actionItems?: string[];
        memorySessions?: MemorySessionPayload[];
        attachments?: ContextAttachmentPayload[];
        action?: {
          name?: string;
          geminiPrompt?: string;
          outputFormat?: string;
          webhookUrl?: string;
        };
      };

      if (!transcript || typeof transcript !== 'string' || !transcript.trim()) {
        res.status(400).json({ error: 'Transcript is required to run a Gemini triggered action.' });
        return;
      }
      if (!action || typeof action.geminiPrompt !== 'string' || !action.geminiPrompt.trim()) {
        res.status(400).json({ error: 'Triggered action prompt is required.' });
        return;
      }

      const { hydratedPrompt, safeTitle, clippedTranscript } = buildActionPrompt({
        transcript,
        title,
        summary,
        keyPoints,
        actionItems,
        geminiPrompt: action.geminiPrompt,
        memorySessions,
        attachments,
      });

      const binaryParts = buildGeminiBinaryParts(attachments);

      const formatGuidanceMap: Record<string, string> = {
        structured_brief:
          'Format the output as clean, well-structured Markdown with clear headings and concise bullet points.',
        email_draft:
          'Format the output as clean email body content with NO salutation or greeting (do not start with "Hi", "Hello", "Dear", or "Team,") and NO sign-off or closing (do not end with "Best", "Thanks", "Regards", or a signature). Start directly with the content sections (concise recap, key decisions/points, and clear next steps).',
        task_checklist:
          'Format the output as an actionable task breakdown grouped by priority, using Markdown checkboxes (- [ ]) with clear owners and deliverables.',
        json_payload:
          'Format the output as a clean, valid JSON object suitable for downstream automation webhooks. Output raw JSON only without markdown fences.',
      };

      const formatGuidance =
        formatGuidanceMap[action.outputFormat || 'structured_brief'] ||
        formatGuidanceMap.structured_brief;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents:
          binaryParts.length > 0
            ? { parts: [...binaryParts, { text: hydratedPrompt }] }
            : hydratedPrompt,
        config: {
          systemInstruction: `You are executing a user's pre-configured Gemini Triggered Action named "${(
            action.name || 'Triggered Action'
          ).slice(0, 100)}" triggered from a recording or Google Meet transcript. Ground your answer in any linked cross-session memory and attached desktop files/screenshots provided. ${formatGuidance}`,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.MEDIUM,
          },
        },
      });

      const output = (response.text ?? '').trim().slice(0, 30000);
      const firstMeaningfulLine =
        output
          .split('\n')
          .map((l) => l.replace(/^[#*\-\s{"]+/, '').trim())
          .find((l) => l.length > 6) || 'Triggered action completed.';
      const summaryLine = firstMeaningfulLine.slice(0, 260);
      const executedAt = new Date().toISOString();

      const webhookResult = await maybeSendWebhook(action.webhookUrl, {
        source: 'recorder-flow',
        engine: 'gemini',
        actionName: action.name || 'Triggered Action',
        title: safeTitle,
        summaryLine,
        output,
        transcript: clippedTranscript,
        notes: {
          summary: summary || '',
          keyPoints: keyPoints || [],
          actionItems: actionItems || [],
        },
        executedAt,
      });

      res.json({
        output,
        summaryLine,
        model: 'gemini-4-hydrogen',
        engine: 'gemini',
        executedAt,
        webhookResult,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 4. Execute Antigravity Agent Triggered Action & Multi-Turn Follow-Up (SSE Stream)
  app.post('/api/antigravity/run', async (req, res) => {
    const {
      transcript,
      title,
      summary,
      keyPoints,
      actionItems,
      action,
      memorySessions,
      attachments,
      followUpPrompt,
      previousInteractionId,
      previousEnvironmentId,
    } = req.body as {
      transcript?: string;
      title?: string;
      summary?: string;
      keyPoints?: string[];
      actionItems?: string[];
      memorySessions?: MemorySessionPayload[];
      attachments?: ContextAttachmentPayload[];
      action?: {
        name?: string;
        geminiPrompt?: string;
        outputFormat?: string;
        webhookUrl?: string;
      };
      followUpPrompt?: string;
      previousInteractionId?: string;
      previousEnvironmentId?: string;
    };

    const isFollowUp = Boolean(followUpPrompt && previousInteractionId);

    if (!isFollowUp) {
      if (!transcript || typeof transcript !== 'string' || !transcript.trim()) {
        res.status(400).json({ error: 'Transcript is required to run an Antigravity action.' });
        return;
      }
      if (!action || typeof action.geminiPrompt !== 'string' || !action.geminiPrompt.trim()) {
        res.status(400).json({ error: 'Triggered action prompt is required.' });
        return;
      }
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (eventName: string, payload: Record<string, unknown>) => {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      let promptInput = '';
      let safeTitle = (title || 'Recording Session').slice(0, 160);
      let clippedTranscript = (transcript || '').slice(0, 60000);

      const hasPdfs =
        Array.isArray(attachments) && attachments.some((a) => a && a.kind === 'pdf');
      let pdfContextBlock = '';
      if (hasPdfs && !isFollowUp) {
        sendEvent('step', {
          id: `pdf_ctx_${Date.now()}`,
          type: 'status',
          label: 'Reading attached PDFs',
          detail: 'Preparing PDF context for Antigravity',
        });
        pdfContextBlock = await extractPdfTextForAntigravity(attachments);
      }

      if (isFollowUp && followUpPrompt) {
        promptInput = followUpPrompt.trim().slice(0, 6000);
      } else if (transcript && action?.geminiPrompt) {
        const built = buildActionPrompt({
          transcript,
          title,
          summary,
          keyPoints,
          actionItems,
          geminiPrompt: action.geminiPrompt,
          memorySessions,
          attachments,
        });
        promptInput = pdfContextBlock
          ? `${built.hydratedPrompt}\n\n${pdfContextBlock}`
          : built.hydratedPrompt;
        safeTitle = built.safeTitle;
        clippedTranscript = built.clippedTranscript;
      }

      // Attach inline desktop images/screenshots directly to Antigravity multimodal input
      const imageInputs: Array<{ type: 'image'; data: string; mime_type: string }> = [];
      if (!isFollowUp && Array.isArray(attachments)) {
        for (const att of attachments.slice(0, 4)) {
          if (att && att.kind === 'image' && typeof att.base64Data === 'string' && att.base64Data.length > 10) {
            const safeMime = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(
              att.mimeType
            )
              ? att.mimeType
              : 'image/png';
            imageInputs.push({
              type: 'image',
              data: att.base64Data,
              mime_type: safeMime,
            });
          }
        }
      }

      const interactionInput: unknown =
        imageInputs.length > 0
          ? [{ type: 'text', text: promptInput }, ...imageInputs]
          : promptInput;

      const contextDetailParts: string[] = [action?.name || 'Antigravity'];
      if (!isFollowUp && Array.isArray(memorySessions) && memorySessions.length > 0) {
        contextDetailParts.push(`${memorySessions.length} past sessions`);
      }
      if (!isFollowUp && Array.isArray(attachments) && attachments.length > 0) {
        contextDetailParts.push(`${attachments.length} desktop files`);
      }

      sendEvent('step', {
        id: `init_${Date.now()}`,
        type: 'status',
        label: isFollowUp ? 'Continuing Antigravity session' : 'Starting Antigravity agent',
        detail: contextDetailParts.join(' · '),
      });

      const streamParams: Record<string, unknown> = {
        agent: 'antigravity-preview-09-2026',
        input: interactionInput,
        environment: previousEnvironmentId || 'remote',
        agent_config: {
          type: 'antigravity',
          model: 'gemini-4-hydrogen',
        },
        stream: true,
      };

      if (previousInteractionId) {
        streamParams.previous_interaction_id = previousInteractionId;
      }

      const stream = (await (
        ai.interactions.create as unknown as (
          params: Record<string, unknown>,
          opts?: { timeout?: number }
        ) => Promise<AsyncIterable<Record<string, unknown>>>
      )(streamParams, { timeout: 300000 })) as AsyncIterable<Record<string, unknown>>;

      let streamedText = '';
      let completedInteraction: Record<string, unknown> | null = null;
      let stepCounter = 0;

      for await (const event of stream) {
        const eventType = String(event.event_type || '');
        if (eventType === 'step.delta') {
          const delta = event.delta as Record<string, unknown> | undefined;
          const deltaType = String(delta?.type || '');
          if (deltaType === 'text' && typeof delta?.text === 'string') {
            streamedText += delta.text;
            sendEvent('delta', { text: delta.text });
          } else if (deltaType === 'thought_summary' && typeof delta?.text === 'string') {
            stepCounter += 1;
            sendEvent('step', {
              id: `thought_live_${stepCounter}`,
              type: 'thought',
              label: 'Reasoning',
              detail: delta.text.slice(0, 280),
            });
          } else if (deltaType === 'google_search_call' || deltaType === 'code_execution_call') {
            stepCounter += 1;
            sendEvent('step', {
              id: `tool_live_${stepCounter}`,
              type: 'tool_call',
              label: deltaType === 'google_search_call' ? 'Google Search' : 'Code Execution',
              detail:
                typeof delta?.query === 'string'
                  ? delta.query.slice(0, 200)
                  : 'Executing tool step',
            });
          }
        } else if (eventType === 'step.started') {
          const step = event.step as RawInteractionStep | undefined;
          if (step?.type === 'google_search_call' || step?.type === 'code_execution_call' || step?.type === 'url_context_call') {
            stepCounter += 1;
            const labelMap: Record<string, string> = {
              google_search_call: 'Google Search',
              code_execution_call: 'Code Execution',
              url_context_call: 'Reading Web URL',
            };
            sendEvent('step', {
              id: `step_start_${stepCounter}`,
              type: 'tool_call',
              label: labelMap[step.type] || 'Agent Tool',
              detail: typeof step.query === 'string' ? step.query : undefined,
            });
          }
        } else if (eventType === 'interaction.completed') {
          completedInteraction = (event.interaction as Record<string, unknown>) || null;
        }
      }

      // Combine ALL model_output steps per Interactions API guidance (never rely solely on output_text)
      const parsed = completedInteraction
        ? parseInteractionSteps(completedInteraction.steps)
        : { fullOutput: '', workSteps: [] };

      const finalOutput = (
        parsed.fullOutput ||
        streamedText ||
        (typeof completedInteraction?.output_text === 'string'
          ? completedInteraction.output_text
          : '')
      )
        .trim()
        .slice(0, 30000);

      const firstMeaningfulLine =
        finalOutput
          .split('\n')
          .map((l) => l.replace(/^[#*\-\s{"]+/, '').trim())
          .find((l) => l.length > 6) || 'Antigravity action completed.';
      const summaryLine = firstMeaningfulLine.slice(0, 260);
      const executedAt = new Date().toISOString();

      const webhookResult =
        !isFollowUp && action?.webhookUrl
          ? await maybeSendWebhook(action.webhookUrl, {
              source: 'recorder-flow',
              engine: 'antigravity',
              actionName: action.name || 'Antigravity Action',
              title: safeTitle,
              summaryLine,
              output: finalOutput,
              transcript: clippedTranscript,
              executedAt,
            })
          : undefined;

      sendEvent('done', {
        output: finalOutput,
        summaryLine,
        model: 'antigravity-preview-09-2026',
        engine: 'antigravity',
        executedAt,
        interactionId:
          typeof completedInteraction?.id === 'string' ? completedInteraction.id : undefined,
        environmentId:
          typeof completedInteraction?.environment_id === 'string'
            ? completedInteraction.environment_id
            : previousEnvironmentId || undefined,
        steps: parsed.workSteps,
        webhookResult,
      });
      res.end();
    } catch (err) {
      const formatted = formatApiError(err);
      sendEvent('error', { error: formatted.message });
      res.end();
    }
  });

  // 5. List Google Meet Transcripts & "Take notes for me" Docs (Google Meet v2 + Drive Meet scope)
  app.get('/api/workspace/meet-transcripts', async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Sign in with Google Workspace permissions to sync your Google Meet transcripts.',
      });
      return;
    }

    try {
      const results: Array<{
        id: string;
        title: string;
        createdTime: string;
        kind: 'drive_doc' | 'meet_transcript';
        fileId?: string;
        transcriptName?: string;
        webViewLink?: string;
      }> = [];
      const seenFileIds = new Set<string>();
      const warnings: string[] = [];

      // Source A: Google Drive docs created/edited by Google Meet (notes & transcripts)
      const driveUrl =
        'https://www.googleapis.com/drive/v3/files?' +
        new URLSearchParams({
          q: "mimeType='application/vnd.google-apps.document' and trashed=false and (name contains 'Notes by Gemini' or name contains 'Transcript' or name contains 'Meet')",
          fields: 'files(id,name,createdTime,modifiedTime,webViewLink)',
          orderBy: 'modifiedTime desc',
          pageSize: '25',
        }).toString();

      const driveResp = await fetch(driveUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (driveResp.ok) {
        const driveData = (await driveResp.json()) as {
          files?: Array<{
            id?: string;
            name?: string;
            createdTime?: string;
            modifiedTime?: string;
            webViewLink?: string;
          }>;
        };
        for (const f of driveData.files || []) {
          if (!f.id) continue;
          seenFileIds.add(f.id);
          results.push({
            id: `doc_${f.id}`,
            title: f.name || 'Google Meet Notes',
            createdTime: f.modifiedTime || f.createdTime || new Date().toISOString(),
            kind: 'drive_doc',
            fileId: f.id,
            webViewLink: f.webViewLink,
          });
        }
      } else if (driveResp.status === 401 || driveResp.status === 403) {
        warnings.push('Reconnect Google to grant Google Meet Drive access.');
      }

      // Source B: Google Meet REST API v2 Conference Records & Transcripts (meetings.space.readonly)
      const meetResp = await fetch('https://meet.googleapis.com/v2/conferenceRecords?pageSize=10', {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (meetResp.ok) {
        const meetData = (await meetResp.json()) as {
          conferenceRecords?: Array<{
            name?: string;
            startTime?: string;
            endTime?: string;
          }>;
        };

        for (const rec of (meetData.conferenceRecords || []).slice(0, 8)) {
          if (!rec.name) continue;
          const trResp = await fetch(`https://meet.googleapis.com/v2/${rec.name}/transcripts`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!trResp.ok) continue;
          const trData = (await trResp.json()) as {
            transcripts?: Array<{
              name?: string;
              startTime?: string;
              docsDestination?: { document?: string; exportUri?: string };
            }>;
          };
          for (const tr of trData.transcripts || []) {
            const docId = tr.docsDestination?.document;
            if (docId && seenFileIds.has(docId)) continue;
            if (docId) seenFileIds.add(docId);
            const ts = tr.startTime || rec.startTime || new Date().toISOString();
            results.push({
              id: tr.name || `meet_${ts}`,
              title: `Google Meet Transcript (${new Date(ts).toLocaleDateString([], {
                month: 'short',
                day: 'numeric',
              })})`,
              createdTime: ts,
              kind: docId ? 'drive_doc' : 'meet_transcript',
              fileId: docId,
              transcriptName: tr.name,
              webViewLink: tr.docsDestination?.exportUri,
            });
          }
        }
      } else if (meetResp.status === 401) {
        res.status(401).json({
          error: 'Your Google session expired. Please sign in with Google again.',
        });
        return;
      }

      results.sort(
        (a, b) => new Date(b.createdTime).getTime() - new Date(a.createdTime).getTime()
      );

      res.json({ items: results, warnings });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to fetch Google Meet transcripts.',
      });
    }
  });

  // 6. Import a Specific Google Meet Transcript or Notes Doc
  app.post('/api/workspace/meet-transcripts/import', async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Workspace authorization required.' });
      return;
    }

    const { fileId, transcriptName, title } = req.body as {
      fileId?: string;
      transcriptName?: string;
      title?: string;
    };

    try {
      let transcriptText = '';

      if (fileId && typeof fileId === 'string') {
        const exportResp = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            fileId
          )}/export?mimeType=text/plain`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (exportResp.ok) {
          transcriptText = (await exportResp.text()).trim();
        }
      }

      if (!transcriptText && transcriptName && typeof transcriptName === 'string') {
        if (!/^conferenceRecords\/[a-zA-Z0-9_-]+\/transcripts\/[a-zA-Z0-9_-]+$/.test(transcriptName)) {
          res.status(400).json({ error: 'Invalid Google Meet transcript resource name.' });
          return;
        }
        const entriesResp = await fetch(
          `https://meet.googleapis.com/v2/${transcriptName}/entries?pageSize=100`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (entriesResp.ok) {
          const entriesData = (await entriesResp.json()) as {
            transcriptEntries?: Array<{
              text?: string;
              startTime?: string;
              participant?: string;
            }>;
          };
          transcriptText = (entriesData.transcriptEntries || [])
            .map((entry) => {
              const t = entry.startTime
                ? new Date(entry.startTime).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '';
              return t ? `[${t}] ${entry.text || ''}` : entry.text || '';
            })
            .filter(Boolean)
            .join('\n');
        }
      }

      if (!transcriptText) {
        res.status(404).json({
          error:
            'Could not read text from this Google Meet item. Make sure the transcript has finished generating.',
        });
        return;
      }

      res.json({
        title: (title || 'Google Meet Session').slice(0, 160),
        transcript: transcriptText.slice(0, 60000),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to import Google Meet transcript.',
      });
    }
  });

  // 6a-drive. List Google Drive folders so users can set a default Drive transcripts folder
  app.get('/api/workspace/drive/folders', async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Sign in with Google to browse your Google Drive folders.',
      });
      return;
    }

    try {
      const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
      const queryParts = ["mimeType='application/vnd.google-apps.folder'", 'trashed=false'];
      if (rawQuery) {
        const escaped = rawQuery.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        queryParts.push(`name contains '${escaped}'`);
      }

      const driveUrl =
        'https://www.googleapis.com/drive/v3/files?' +
        new URLSearchParams({
          q: queryParts.join(' and '),
          fields: 'files(id,name,modifiedTime,webViewLink)',
          orderBy: 'modifiedTime desc',
          pageSize: '40',
          includeItemsFromAllDrives: 'true',
          supportsAllDrives: 'true',
        }).toString();

      const driveResp = await fetch(driveUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (driveResp.status === 401 || driveResp.status === 403) {
        res.status(driveResp.status).json({
          error: 'Google Drive access needs a quick reconnect. Sign in with Google again.',
          needsReconnect: true,
        });
        return;
      }

      if (!driveResp.ok) {
        const errBody = (await driveResp.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        res.status(driveResp.status).json({
          error: errBody.error?.message || 'Unable to list Google Drive folders.',
        });
        return;
      }

      const driveData = (await driveResp.json()) as {
        files?: Array<{
          id?: string;
          name?: string;
          modifiedTime?: string;
          webViewLink?: string;
        }>;
      };

      const folders = (driveData.files || [])
        .filter((f) => Boolean(f.id && f.name))
        .map((f) => ({
          id: f.id!,
          name: f.name!,
          modifiedTime: f.modifiedTime || new Date().toISOString(),
          webViewLink: f.webViewLink,
        }));

      res.json({ folders });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to list Google Drive folders.',
      });
    }
  });

  // 6b. List & Search Google Drive Files (Exported Google Recorder Docs, Text Transcripts, & Audio)
  app.get('/api/workspace/drive/recorder-files', async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Sign in with Google to browse your Google Drive transcripts and recordings.',
      });
      return;
    }

    try {
      const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
      const filterType = typeof req.query.filter === 'string' ? req.query.filter : 'all';
      const rawFolderId = typeof req.query.folderId === 'string' ? req.query.folderId.trim() : '';
      const validFolderId = /^[a-zA-Z0-9_-]{4,120}$/.test(rawFolderId) ? rawFolderId : '';

      let mimeClause =
        "(mimeType='application/vnd.google-apps.document' or mimeType='text/plain' or mimeType='text/markdown' or mimeType contains 'audio/')";
      if (filterType === 'docs') {
        mimeClause =
          "(mimeType='application/vnd.google-apps.document' or mimeType='text/plain' or mimeType='text/markdown')";
      } else if (filterType === 'audio') {
        mimeClause = "mimeType contains 'audio/'";
      }

      const queryParts = ['trashed=false', mimeClause];
      if (validFolderId) {
        queryParts.push(`'${validFolderId}' in parents`);
      }
      if (rawQuery) {
        const escaped = rawQuery.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        queryParts.push(`(name contains '${escaped}' or fullText contains '${escaped}')`);
      }

      const driveUrl =
        'https://www.googleapis.com/drive/v3/files?' +
        new URLSearchParams({
          q: queryParts.join(' and '),
          fields: 'files(id,name,mimeType,modifiedTime,createdTime,size,webViewLink)',
          orderBy: 'modifiedTime desc',
          pageSize: '30',
          includeItemsFromAllDrives: 'true',
          supportsAllDrives: 'true',
        }).toString();

      const driveResp = await fetch(driveUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (driveResp.status === 401 || driveResp.status === 403) {
        res.status(driveResp.status).json({
          error:
            'Google Drive access needs a quick reconnect. Sign in with Google again to grant Drive read access.',
          needsReconnect: true,
        });
        return;
      }

      if (!driveResp.ok) {
        const errBody = (await driveResp.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        res.status(driveResp.status).json({
          error: errBody.error?.message || 'Unable to list files from Google Drive.',
        });
        return;
      }

      const driveData = (await driveResp.json()) as {
        files?: Array<{
          id?: string;
          name?: string;
          mimeType?: string;
          modifiedTime?: string;
          createdTime?: string;
          size?: string;
          webViewLink?: string;
        }>;
      };

      const items = (driveData.files || [])
        .filter((f) => Boolean(f.id && f.name))
        .map((f) => {
          const mime = f.mimeType || 'application/octet-stream';
          const kind: 'google_doc' | 'text' | 'audio' =
            mime === 'application/vnd.google-apps.document'
              ? 'google_doc'
              : mime.startsWith('audio/')
                ? 'audio'
                : 'text';
          return {
            id: f.id!,
            name: f.name!,
            mimeType: mime,
            kind,
            modifiedTime: f.modifiedTime || f.createdTime || new Date().toISOString(),
            sizeBytes: f.size ? Number(f.size) : undefined,
            webViewLink: f.webViewLink,
          };
        });

      res.json({ items });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to list Google Drive files.',
      });
    }
  });

  // 6c. Import a Google Drive Doc, Text Transcript, or Audio Recording (transcribed with Gemini)
  app.post('/api/workspace/drive/import', async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Drive authorization required.' });
      return;
    }

    const { fileId, mimeType, name } = req.body as {
      fileId?: string;
      mimeType?: string;
      name?: string;
    };

    if (!fileId || typeof fileId !== 'string' || !/^[a-zA-Z0-9_-]{5,128}$/.test(fileId)) {
      res.status(400).json({ error: 'Invalid Google Drive file ID.' });
      return;
    }

    const cleanName = (typeof name === 'string' && name.trim() ? name.trim() : 'Google Recorder File')
      .replace(/\.[^/.]+$/, '')
      .slice(0, 160);
    const cleanMime = typeof mimeType === 'string' ? mimeType : 'application/vnd.google-apps.document';

    try {
      let transcriptText = '';
      let transcribedFromAudio = false;

      if (cleanMime === 'application/vnd.google-apps.document') {
        const exportResp = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            fileId
          )}/export?mimeType=text/plain`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (exportResp.status === 401 || exportResp.status === 403) {
          res.status(exportResp.status).json({
            error: 'Please reconnect Google to grant Drive read access.',
            needsReconnect: true,
          });
          return;
        }
        if (!exportResp.ok) {
          res.status(exportResp.status).json({
            error: 'Unable to export text from this Google Doc.',
          });
          return;
        }
        transcriptText = (await exportResp.text()).trim();
      } else if (cleanMime.startsWith('audio/')) {
        const mediaResp = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (mediaResp.status === 401 || mediaResp.status === 403) {
          res.status(mediaResp.status).json({
            error: 'Please reconnect Google to grant Drive read access.',
            needsReconnect: true,
          });
          return;
        }
        if (!mediaResp.ok) {
          res.status(mediaResp.status).json({
            error: 'Unable to download this audio file from Google Drive.',
          });
          return;
        }
        const arrayBuf = await mediaResp.arrayBuffer();
        const MAX_AUDIO_BYTES = 22 * 1024 * 1024;
        if (arrayBuf.byteLength > MAX_AUDIO_BYTES) {
          res.status(413).json({
            error: 'This audio file is larger than 22 MB. Export its transcript to Google Docs in Recorder for instant import.',
          });
          return;
        }
        const audioBase64 = Buffer.from(arrayBuf).toString('base64');
        const safeAudioMime = cleanMime.split(';')[0] || 'audio/mp4';
        // gemini-3.5-transcribe is served on v1beta (@google/genai >= 3.0 defaults ai to v1)
        const transcriptionResp = await liveAi.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: safeAudioMime,
                  data: audioBase64,
                },
              },
              {
                text: 'Transcribe this audio accurately with clear punctuation and natural paragraph breaks. Do not add commentary or preamble—output only the transcript text.',
              },
            ],
          },
        });
        transcriptText = (transcriptionResp.text ?? '').trim();
        transcribedFromAudio = true;
      } else {
        const textResp = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (textResp.status === 401 || textResp.status === 403) {
          res.status(textResp.status).json({
            error: 'Please reconnect Google to grant Drive read access.',
            needsReconnect: true,
          });
          return;
        }
        if (!textResp.ok) {
          res.status(textResp.status).json({
            error: 'Unable to read this text file from Google Drive.',
          });
          return;
        }
        transcriptText = (await textResp.text()).trim();
      }

      if (!transcriptText) {
        res.status(404).json({
          error: 'No readable transcript text was found in that Google Drive file.',
        });
        return;
      }

      res.json({
        title: cleanName,
        transcript: transcriptText.slice(0, 60000),
        transcribedFromAudio,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 7. Send Transcript & Notes via Gmail API (requires explicit user confirmation on client)
  app.post('/api/workspace/gmail/send', async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({
        error: 'Please sign in with Google to send transcripts via Gmail.',
      });
      return;
    }

    const { to, subject, body } = req.body as {
      to?: string;
      subject?: string;
      body?: string;
    };

    const cleanTo = typeof to === 'string' ? to.replace(/[\r\n]/g, '').trim() : '';
    const cleanSubject = typeof subject === 'string' ? subject.replace(/[\r\n]/g, '').trim() : '';
    const cleanBody = typeof body === 'string' ? body.trim() : '';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTo)) {
      res.status(400).json({ error: 'Please enter a valid recipient email address.' });
      return;
    }
    if (!cleanSubject || !cleanBody) {
      res.status(400).json({ error: 'Email subject and body are required.' });
      return;
    }

    try {
      const encodedSubject = `=?UTF-8?B?${Buffer.from(cleanSubject.slice(0, 200), 'utf8').toString(
        'base64'
      )}?=`;
      const mimeMessage = [
        `To: ${cleanTo}`,
        `Subject: ${encodedSubject}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset="UTF-8"',
        '',
        cleanBody.slice(0, 50000),
      ].join('\r\n');

      const rawBase64Url = Buffer.from(mimeMessage, 'utf8')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

      const gmailResp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw: rawBase64Url }),
      });

      const gmailData = (await gmailResp.json().catch(() => ({}))) as {
        id?: string;
        error?: { message?: string };
      };

      if (!gmailResp.ok) {
        res.status(gmailResp.status).json({
          error:
            gmailData.error?.message ||
            'Gmail failed to send the email. Try signing in with Google again.',
        });
        return;
      }

      res.json({ sent: true, messageId: gmailData.id || null, to: cleanTo });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to send email via Gmail.',
      });
    }
  });

  // 8. Cross-Session AI Memory Query across Recorder & Google Meet History
  app.post('/api/memory/query', async (req, res) => {
    try {
      const { query, sessions } = req.body as {
        query?: string;
        sessions?: MemorySessionPayload[];
      };

      if (!query || typeof query !== 'string' || !query.trim()) {
        res.status(400).json({ error: 'Enter a question to search across your meeting memory.' });
        return;
      }
      if (!Array.isArray(sessions) || sessions.length === 0) {
        res.status(400).json({ error: 'No saved Recorder or Google Meet sessions to search yet.' });
        return;
      }

      const corpus = sessions
        .slice(0, 20)
        .map((s) => {
          const dateStr = s.createdAtMs
            ? new Date(s.createdAtMs).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })
            : 'Unknown date';
          const sourceLabel = s.source === 'google_meet' ? 'Google Meet' : 'Google Recorder';
          return [
            `SESSION_ID: ${s.id}`,
            `TITLE: ${String(s.title || 'Untitled').slice(0, 140)}`,
            `SOURCE: ${sourceLabel} (${dateStr})`,
            s.summary ? `SUMMARY: ${String(s.summary).slice(0, 600)}` : '',
            Array.isArray(s.keyPoints) && s.keyPoints.length > 0
              ? `KEY_POINTS: ${s.keyPoints.slice(0, 6).join(' ; ').slice(0, 700)}`
              : '',
            Array.isArray(s.actionItems) && s.actionItems.length > 0
              ? `ACTION_ITEMS: ${s.actionItems.slice(0, 6).join(' ; ').slice(0, 700)}`
              : '',
            s.transcriptExcerpt
              ? `EXCERPT: ${String(s.transcriptExcerpt).slice(0, 1200)}`
              : '',
          ]
            .filter(Boolean)
            .join('\n');
        })
        .join('\n\n---\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are the cross-session memory engine for a desktop Google Recorder and Google Meet workspace.
Answer the user's question strictly using the provided past sessions. Cite exact session IDs and titles, highlight any open commitments or decisions that changed across sessions, and recommend which session IDs would be most useful to pin as context.

User Question: ${query.trim().slice(0, 600)}

Saved Sessions Corpus:
${corpus}`,
        config: {
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.MEDIUM,
          },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answer: {
                type: Type.STRING,
                description:
                  'A clear, synthesized answer referencing specific meetings, dates, decisions, and changes.',
              },
              citations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sessionId: { type: Type.STRING },
                    title: { type: Type.STRING },
                    relevance: {
                      type: Type.STRING,
                      description: 'Short 1-sentence reason why this session matched.',
                    },
                  },
                  required: ['sessionId', 'title', 'relevance'],
                },
              },
              openCommitments: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Unresolved follow-ups or commitments spotted across the matched sessions.',
              },
              suggestedSessionIds: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Up to 4 session IDs most relevant to pin into active context.',
              },
            },
            required: ['answer', 'citations', 'openCommitments', 'suggestedSessionIds'],
          },
        },
      });

      const validIds = new Set(sessions.map((s) => s.id));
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

      res.json({
        answer: (parsed.answer || 'No matching details found in your saved sessions.').slice(0, 6000),
        citations: safeCitations,
        openCommitments: Array.isArray(parsed.openCommitments)
          ? parsed.openCommitments.filter((s) => typeof s === 'string' && s.trim()).slice(0, 10)
          : [],
        suggestedSessionIds: safeSuggested,
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 9. Smart One-Touch Conversation Routing via Gemini Decisions API (gemini-decision-1 on v1beta)
  app.post('/api/routing/classify', async (req, res) => {
    try {
      const { transcript, title, summary, topics, rules } = req.body as {
        transcript?: string;
        title?: string;
        summary?: string;
        topics?: string[];
        rules?: Array<{
          id?: string;
          name?: string;
          description?: string;
          destinationEmail?: string;
          actionId?: string;
          enabled?: boolean;
        }>;
      };

      if (!transcript || typeof transcript !== 'string' || !transcript.trim()) {
        res.status(400).json({ error: 'Transcript text is required to classify routing.' });
        return;
      }

      const activeRules = Array.isArray(rules)
        ? rules
            .filter(
              (r) =>
                r &&
                r.enabled !== false &&
                typeof r.id === 'string' &&
                /^[a-zA-Z0-9_-]{2,48}$/.test(r.id) &&
                typeof r.name === 'string' &&
                r.name.trim().length > 0
            )
            .slice(0, 20)
        : [];

      if (activeRules.length === 0) {
        res.json({
          matchedRuleId: null,
          matchedRuleName: 'No routing rules configured',
          destinationEmail: '',
          confidence: 0,
          shouldRoute: false,
          probabilities: {},
          model: 'gemini-decision-1',
        });
        return;
      }

      const criteria: Record<string, string> = {};
      const ruleByKey = new Map<string, (typeof activeRules)[number]>();
      for (const rule of activeRules) {
        const key = `rule_${rule.id!}`;
        ruleByKey.set(key, rule);
        criteria[key] = `${rule.name!.trim()}: ${(rule.description || rule.name || '').trim().slice(0, 280)}`;
      }
      // Catch-all key ("other" avoids alphabetical bias before rule_* keys)
      criteria.other =
        'Does not clearly match any of the configured destinations above, or is too brief/ambiguous to route.';

      const inputParts = [
        title ? `Session Title: ${String(title).slice(0, 160)}` : '',
        summary ? `AI Summary: ${String(summary).slice(0, 1000)}` : '',
        Array.isArray(topics) && topics.length > 0
          ? `Topics: ${topics.slice(0, 8).join(', ').slice(0, 300)}`
          : '',
        `Transcript:\n${transcript.trim().slice(0, 30000)}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      // Decisions API is v1beta-only; liveAi is already configured with apiVersion: "v1beta"
      const decisionResult = await liveAi.decisions.create({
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
        res.status(502).json({ error: 'Gemini Decisions did not return a routing classification.' });
        return;
      }

      const clearProb = clearAnswer?.type === 'noul' ? clearAnswer.noul : destAnswer.confidence;
      const pickedKey = destAnswer.choice;
      const matchedRule = pickedKey !== 'other' ? ruleByKey.get(pickedKey) : undefined;
      const shouldRoute = Boolean(
        matchedRule && destAnswer.confidence >= 0.55 && clearProb >= 0.5
      );

      // Remap probabilities from rule_<id> back to clean rule IDs
      const probabilities: Record<string, number> = {};
      for (const [k, prob] of Object.entries(destAnswer.probabilities || {})) {
        const cleanKey = k.startsWith('rule_') ? k.slice(5) : k;
        probabilities[cleanKey] = prob;
      }

      res.json({
        matchedRuleId: shouldRoute && matchedRule ? matchedRule.id! : null,
        matchedRuleName: shouldRoute && matchedRule ? matchedRule.name!.trim() : 'No clear match',
        destinationEmail:
          shouldRoute && matchedRule && typeof matchedRule.destinationEmail === 'string'
            ? matchedRule.destinationEmail.trim()
            : '',
        actionId:
          shouldRoute && matchedRule && typeof matchedRule.actionId === 'string'
            ? matchedRule.actionId
            : undefined,
        confidence: destAnswer.confidence,
        shouldRoute,
        probabilities,
        model: 'gemini-decision-1',
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 9. Screen & Zoom Vision: identify active speaker & visible participants from a screen/window frame
  app.post('/api/vision/detect-speaker', async (req, res) => {
    try {
      const { imageBase64, mimeType, knownParticipants } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        knownParticipants?: string[];
      };

      if (!imageBase64 || typeof imageBase64 !== 'string' || imageBase64.length < 100) {
        res.status(400).json({ error: 'imageBase64 is required.' });
        return;
      }
      if (imageBase64.length > 5_000_000) {
        res.status(413).json({ error: 'Screen frame is too large.' });
        return;
      }

      const safeMime =
        typeof mimeType === 'string' &&
        (mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp')
          ? mimeType
          : 'image/jpeg';

      const roster = Array.isArray(knownParticipants)
        ? knownParticipants
            .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
            .slice(0, 30)
            .map((n) => n.trim().slice(0, 80))
        : [];

      const rosterHint =
        roster.length > 0
          ? `\nKnown participants seen earlier in this call (prefer exact matching spelling when it is the same person): ${roster.join(', ')}`
          : '';

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: imageBase64,
              },
            },
            {
              text:
                'Inspect this screenshot of a user screen or video meeting window (such as Zoom, Google Meet, Microsoft Teams, Slack Huddle, or Webex). ' +
                'Determine who is currently talking based on visual active-speaker indicators:\n' +
                '- In Zoom: a bright green/yellow/blue border around a video tile, a "Speaking: <Name>" indicator in the top-left, an animated green microphone icon next to a name in the tile or Participants panel, or the featured main speaker tile in Speaker View.\n' +
                '- In Google Meet / Teams / Slack: a highlighted/glowing speaker border, animated sound-wave bars next to a participant name, or active speaker badge.\n' +
                'Rules:\n' +
                '- Return the clean person name (remove prefixes like "Speaking:" and suffixes like "(Host)", "(Co-host)", "(Muted)").\n' +
                '- If nobody is clearly marked as actively speaking right now, return empty string "" for activeSpeaker.\n' +
                '- List all participant names visibly shown in the meeting window in visibleParticipants (max 20).\n' +
                '- Set meetingApp to one of: zoom, google_meet, teams, slack, other, none.' +
                rosterHint,
            },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              activeSpeaker: {
                type: Type.STRING,
                description: 'Display name of the currently speaking person, or empty string if none.',
              },
              visibleParticipants: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'All participant names visible in the call window.',
              },
              meetingApp: {
                type: Type.STRING,
                description: 'Detected call app: zoom, google_meet, teams, slack, other, or none.',
              },
              confidence: {
                type: Type.NUMBER,
                description: 'Confidence score from 0 to 1 for activeSpeaker.',
              },
            },
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      let parsed: {
        activeSpeaker?: string;
        visibleParticipants?: string[];
        meetingApp?: string;
        confidence?: number;
      } = {};
      try {
        parsed = JSON.parse(rawText) as typeof parsed;
      } catch {
        parsed = {};
      }

      const cleanName = (val: unknown): string => {
        if (typeof val !== 'string') return '';
        return val
          .replace(/^speaking\s*:\s*/i, '')
          .replace(/\s*\((host|co-host|guest|external|muted)\)\s*/gi, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80);
      };

      const activeSpeakerRaw = cleanName(parsed.activeSpeaker);
      const validApps = new Set(['zoom', 'google_meet', 'teams', 'slack', 'other', 'none']);
      const meetingApp =
        typeof parsed.meetingApp === 'string' && validApps.has(parsed.meetingApp.toLowerCase())
          ? parsed.meetingApp.toLowerCase()
          : 'none';

      const confidence =
        typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
          ? Math.max(0, Math.min(1, parsed.confidence))
          : activeSpeakerRaw
            ? 0.7
            : 0;

      const visibleParticipants = Array.isArray(parsed.visibleParticipants)
        ? Array.from(
            new Set(parsed.visibleParticipants.map(cleanName).filter((n) => n.length > 0))
          ).slice(0, 20)
        : [];

      res.json({
        activeSpeaker: activeSpeakerRaw && confidence >= 0.45 ? activeSpeakerRaw : null,
        visibleParticipants,
        meetingApp,
        confidence,
        model: 'gemini-4-hydrogen',
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 14. Extract compact searchable text from PDFs or images for persistent cross-device Context memory
  app.post('/api/context/extract', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({
          error: 'GEMINI_API_KEY is not configured. Please check Settings > Secrets.',
        });
      }

      const { name, mimeType, base64Data } = req.body as {
        name?: string;
        mimeType?: string;
        base64Data?: string;
      };

      if (!base64Data || typeof base64Data !== 'string' || base64Data.length < 32) {
        return res.status(400).json({ error: 'base64Data is required.' });
      }

      const safeMime =
        typeof mimeType === 'string' &&
        (mimeType.startsWith('image/') || mimeType === 'application/pdf')
          ? mimeType
          : 'application/octet-stream';
      const safeName = typeof name === 'string' ? name.trim().slice(0, 160) : 'Attachment';

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Extract the full readable text and key facts from this attached file ("${safeName}") so it can be stored as compact searchable reference memory for future voice recordings and meeting notes. Preserve headings, names, dates, numbers, tables, and bullet points faithfully. If it is a screenshot or diagram, also concisely describe what is shown. Return plain text only.`,
              },
              {
                inlineData: {
                  mimeType: safeMime,
                  data: base64Data,
                },
              },
            ],
          },
        ],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const extracted = (response.text ?? '').trim().slice(0, 24000);
      res.json({
        textContent: extracted,
        model: 'gemini-4-hydrogen',
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 15. Zero-OAuth Enterprise Calendar ICS Feed Proxy (stateless, SSRF-hardened, never logs URL)
  app.post('/api/calendar/ics-proxy', async (req, res) => {
    try {
      const { url } = req.body as { url?: string };
      if (!url || typeof url !== 'string') {
        res.status(400).json({ error: 'Calendar ICS feed URL is required.' });
        return;
      }

      let currentUrl = await validatePublicHttpsCalendarUrl(url);
      let resp: globalThis.Response | null = null;

      // Follow up to 3 redirects manually, re-validating every hop against SSRF rules
      for (let hop = 0; hop < 4; hop++) {
        resp = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
          headers: {
            Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1',
            'User-Agent': 'RecorderFlow-CalendarCue/1.0',
          },
        });

        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          if (!location || hop === 3) {
            res.status(502).json({ error: 'Calendar feed returned too many redirects.' });
            return;
          }
          const resolvedNext = new URL(location, currentUrl).toString();
          currentUrl = await validatePublicHttpsCalendarUrl(resolvedNext);
          continue;
        }
        break;
      }

      if (!resp || !resp.ok) {
        res.status(resp?.status === 401 || resp?.status === 403 ? 403 : 502).json({
          error:
            resp?.status === 401 || resp?.status === 403
              ? 'Calendar feed denied access. Make sure you copied a published Free/Busy ICS link.'
              : `Unable to fetch calendar feed (HTTP ${resp?.status || 502}).`,
        });
        return;
      }

      const contentLen = Number(resp.headers.get('content-length') || '0');
      const MAX_BYTES = 2 * 1024 * 1024;
      if (Number.isFinite(contentLen) && contentLen > MAX_BYTES) {
        res.status(413).json({ error: 'Calendar feed exceeds the 2 MB size limit.' });
        return;
      }

      const reader = resp.body?.getReader();
      let icsText = '';
      if (reader) {
        const decoder = new TextDecoder('utf-8');
        let totalBytes = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          totalBytes += value.byteLength;
          if (totalBytes > MAX_BYTES) {
            void reader.cancel().catch(() => undefined);
            res.status(413).json({ error: 'Calendar feed exceeds the 2 MB size limit.' });
            return;
          }
          icsText += decoder.decode(value, { stream: true });
        }
        icsText += decoder.decode();
      } else {
        icsText = (await resp.text()).slice(0, MAX_BYTES);
      }

      if (!icsText.includes('BEGIN:VCALENDAR')) {
        res.status(422).json({
          error:
            'This URL did not return a valid iCalendar (.ics) feed. Use the ICS link from Outlook, Microsoft 365, or Google Calendar.',
        });
        return;
      }

      res.json({
        icsText,
        fetchedAtMs: Date.now(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch calendar ICS feed.';
      const isValidationError =
        msg.includes('https://') ||
        msg.includes('Invalid calendar') ||
        msg.includes('Private') ||
        msg.includes('2048') ||
        msg.includes('credentials') ||
        msg.includes('resolve');
      res.status(isValidationError ? 400 : 502).json({ error: msg });
    }
  });

  // 15. Category Briefing (Overview of recent topics, consolidated action items, and what was promised)
  app.post('/api/categories/briefing', async (req, res) => {
    try {
      const { categoryId, categoryName, description, regularAttendees, sessions } = req.body as {
        categoryId?: string;
        categoryName?: string;
        description?: string;
        regularAttendees?: string[];
        sessions?: Array<{
          id?: string;
          title?: string;
          createdAtMs?: number;
          summary?: string;
          keyPoints?: string[];
          actionItems?: string[];
          topics?: string[];
          transcript?: string;
        }>;
      };

      const safeName = typeof categoryName === 'string' ? categoryName.trim().slice(0, 80) : '';
      if (!safeName) {
        res.status(400).json({ error: 'categoryName is required.' });
        return;
      }

      const list = Array.isArray(sessions) ? sessions.slice(0, 15) : [];
      if (list.length === 0) {
        res.json({
          categoryId: String(categoryId || ''),
          overview: `No recordings have been tagged under "${safeName}" yet.`,
          recentTopics: [],
          actionItems: [],
          promises: [],
          sessionCount: 0,
          generatedAtMs: Date.now(),
          model: 'gemini-4-hydrogen',
        });
        return;
      }

      const attendeesLine =
        Array.isArray(regularAttendees) && regularAttendees.length > 0
          ? regularAttendees
              .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
              .slice(0, 25)
              .map((a) => a.trim().slice(0, 80))
              .join(', ')
          : 'Not specified';

      const corpus = list
        .map((s, idx) => {
          const dateLabel = s.createdAtMs
            ? new Date(s.createdAtMs).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })
            : 'Recent';
          const parts = [
            `[Meeting ${idx + 1}] "${String(s.title || 'Untitled').slice(0, 140)}" (${dateLabel})`,
            s.summary ? `Summary: ${String(s.summary).slice(0, 900)}` : '',
            Array.isArray(s.topics) && s.topics.length > 0
              ? `Topics: ${s.topics.slice(0, 8).join(', ').slice(0, 400)}`
              : '',
            Array.isArray(s.actionItems) && s.actionItems.length > 0
              ? `Action Items: ${s.actionItems.slice(0, 10).join(' | ').slice(0, 1200)}`
              : '',
            s.transcript ? `Transcript:\n${String(s.transcript).slice(0, 4500)}` : '',
          ].filter(Boolean);
          return parts.join('\n');
        })
        .join('\n\n---\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Category: ${safeName}\nCategory Purpose: ${String(description || '').slice(0, 300) || 'General recurring meetings'}\nRegular Attendees: ${attendeesLine}\n\nMeetings (most recent first):\n${corpus}`,
        config: {
          systemInstruction:
            'You are an executive meeting intelligence analyst. Synthesize the meetings in this category into: (1) a concise 2-4 sentence overview of the most recent topics and trajectory, (2) a clean list of the most recent topics, (3) a deduplicated list of action items discussed with owner and meeting title when stated, and (4) an explicit list of commitments and promises made (who promised what, from which meeting, and any timeframe mentioned). Ground every detail strictly in the provided transcripts and notes; never invent names, promises, or dates.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overview: {
                type: Type.STRING,
                description:
                  '2-4 sentence narrative overview of the most recent topics and current status across these meetings.',
              },
              recentTopics: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Up to 10 concise topic labels discussed recently.',
              },
              actionItems: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    item: { type: Type.STRING, description: 'Concrete follow-up action item.' },
                    owner: {
                      type: Type.STRING,
                      description: 'Person responsible if known, otherwise empty string.',
                    },
                    sourceTitle: {
                      type: Type.STRING,
                      description: 'Title of the meeting where this action item came up.',
                    },
                  },
                  required: ['item'],
                },
                description: 'Up to 15 deduplicated action items discussed across the meetings.',
              },
              promises: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    owner: {
                      type: Type.STRING,
                      description: 'Speaker or attendee who made the commitment (or Unassigned).',
                    },
                    commitment: {
                      type: Type.STRING,
                      description: 'Clear statement of what was promised or committed to.',
                    },
                    sourceTitle: {
                      type: Type.STRING,
                      description: 'Meeting title where this promise was made.',
                    },
                    timeframe: {
                      type: Type.STRING,
                      description: 'Deadline or timeframe if stated, otherwise empty string.',
                    },
                  },
                  required: ['owner', 'commitment', 'sourceTitle'],
                },
                description: 'Up to 12 explicit promises or commitments made during these meetings.',
              },
            },
            required: ['overview', 'recentTopics', 'actionItems', 'promises'],
          },
        },
      });

      const rawJson = (response.text || '{}').trim();
      const parsed = JSON.parse(rawJson) as {
        overview?: string;
        recentTopics?: string[];
        actionItems?: Array<{ item?: string; owner?: string; sourceTitle?: string }>;
        promises?: Array<{
          owner?: string;
          commitment?: string;
          sourceTitle?: string;
          timeframe?: string;
        }>;
      };

      res.json({
        categoryId: String(categoryId || ''),
        overview: String(parsed.overview || '').trim(),
        recentTopics: Array.isArray(parsed.recentTopics)
          ? parsed.recentTopics
              .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
              .slice(0, 10)
          : [],
        actionItems: Array.isArray(parsed.actionItems)
          ? parsed.actionItems
              .filter((a) => a && typeof a.item === 'string' && a.item.trim().length > 0)
              .slice(0, 15)
              .map((a) => ({
                item: String(a.item).trim(),
                owner: typeof a.owner === 'string' && a.owner.trim() ? a.owner.trim() : undefined,
                sourceTitle:
                  typeof a.sourceTitle === 'string' && a.sourceTitle.trim()
                    ? a.sourceTitle.trim()
                    : undefined,
              }))
          : [],
        promises: Array.isArray(parsed.promises)
          ? parsed.promises
              .filter((p) => p && typeof p.commitment === 'string' && p.commitment.trim().length > 0)
              .slice(0, 12)
              .map((p) => ({
                owner:
                  typeof p.owner === 'string' && p.owner.trim() ? p.owner.trim() : 'Unassigned',
                commitment: String(p.commitment).trim(),
                sourceTitle:
                  typeof p.sourceTitle === 'string' && p.sourceTitle.trim()
                    ? p.sourceTitle.trim()
                    : safeName,
                timeframe:
                  typeof p.timeframe === 'string' && p.timeframe.trim()
                    ? p.timeframe.trim()
                    : undefined,
              }))
          : [],
        sessionCount: list.length,
        generatedAtMs: Date.now(),
        model: 'gemini-4-hydrogen',
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // External Source & AI Harness Bridge (Remote MCP Server + REST/OpenAPI API for Kiro, Gemini & Antigravity)
  registerSourceBridgeRoutes(app, { ai, liveAi, formatApiError });

  // Frontend static/dev middleware
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const urlPath = request.url ? request.url.split('?')[0] : '';
    if (urlPath === '/ws/transcribe') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  // WebSocket bridge for real-time speech-to-text via gemini-3.5-transcribe-live
  wss.on('connection', async (clientWs: WebSocket) => {
    if (!process.env.GEMINI_API_KEY) {
      clientWs.send(
        JSON.stringify({
          error: 'GEMINI_API_KEY is not configured. Please check Settings > Secrets.',
        })
      );
      clientWs.close();
      return;
    }

    let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let isClosed = false;
    const pendingMessages: Array<{ audio?: string; endOfStream?: boolean }> = [];

    const sendSafe = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const forwardToLive = (msg: { audio?: string; endOfStream?: boolean }) => {
      if (!liveSession || isClosed) return;
      if (msg.audio) {
        liveSession.sendRealtimeInput({
          audio: {
            data: msg.audio,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      }
      if (msg.endOfStream) {
        liveSession.sendRealtimeInput({ audioStreamEnd: true });
      }
    };

    clientWs.on('message', (raw) => {
      if (isClosed) return;
      try {
        const msg = JSON.parse(raw.toString()) as { audio?: string; endOfStream?: boolean };
        if (!liveSession) {
          if (pendingMessages.length < 60) {
            pendingMessages.push(msg);
          }
          return;
        }
        forwardToLive(msg);
      } catch {
        // Ignore malformed frames
      }
    });

    clientWs.on('close', () => {
      isClosed = true;
      pendingMessages.length = 0;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore close errors
        }
        liveSession = null;
      }
    });

    try {
      liveSession = await liveAi.live.connect({
        model: 'gemini-3.5-transcribe-live',
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: {
            languageCodes: [],
          },
        },
        callbacks: {
          onopen: () => {
            sendSafe({ ready: true });
          },
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.interimInputTranscription?.text) {
              sendSafe({ interimTranscript: content.interimInputTranscription.text });
            }
            if (content?.inputTranscription?.text) {
              sendSafe({ transcript: content.inputTranscription.text });
            }
          },
          onerror: (err: unknown) => {
            const msg = err instanceof Error ? err.message : 'Live transcription stream error.';
            sendSafe({ error: msg });
          },
          onclose: () => {
            if (!isClosed) {
              sendSafe({ closed: true });
            }
          },
        },
      });

      if (isClosed) {
        liveSession.close();
        liveSession = null;
        return;
      }

      // Flush any audio frames captured while the Live API handshake was completing
      while (pendingMessages.length > 0 && !isClosed) {
        const queued = pendingMessages.shift();
        if (queued) forwardToLive(queued);
      }
    } catch (err) {
      const formatted = formatApiError(err);
      sendSafe({ error: formatted.message });
      clientWs.close();
      return;
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Recorder Flow server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
