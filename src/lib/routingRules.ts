import type { ExtractedNotes, SmartRoutingRule, TranscriptSource } from '../types';

const STORAGE_KEY_RULES = 'recorder_flow_smart_routing_rules_v1';
const STORAGE_KEY_ENABLED = 'recorder_flow_smart_routing_enabled_v1';
const STORAGE_KEY_MODE = 'recorder_flow_smart_routing_mode_v1';

export const STARTER_ROUTING_RULES: SmartRoutingRule[] = [
  {
    id: 'work_meeting',
    name: 'Work Meeting',
    description:
      'Work discussions, team standups, project updates, engineering, product roadmaps, budgets, deadlines, or colleague syncs.',
    destinationEmail: '',
    actionId: 'starter_exec_brief',
    enabled: true,
  },
  {
    id: 'client_followup',
    name: 'Client / External Call',
    description:
      'External client meetings, customer feedback, sales demos, vendor calls, or partnership follow-ups.',
    destinationEmail: '',
    actionId: 'starter_followup_email',
    enabled: true,
  },
  {
    id: 'personal_notes',
    name: 'Personal & Ideas',
    description:
      'Personal reminders, errands, family, health, travel, shopping lists, private reflections, or solo brainstorms.',
    destinationEmail: '',
    actionId: 'starter_task_extractor',
    enabled: true,
  },
];

export function loadRoutingRules(): SmartRoutingRule[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_RULES);
    if (!raw) return STARTER_ROUTING_RULES;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return STARTER_ROUTING_RULES;
    const sanitized: SmartRoutingRule[] = parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item, idx) => ({
        id:
          typeof item.id === 'string' && /^[a-zA-Z0-9_-]{2,48}$/.test(item.id)
            ? item.id
            : `rule_${idx + 1}`,
        name: typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 60) : `Rule ${idx + 1}`,
        description:
          typeof item.description === 'string' ? item.description.trim().slice(0, 300) : '',
        destinationEmail:
          typeof item.destinationEmail === 'string' ? item.destinationEmail.trim().slice(0, 254) : '',
        actionId: typeof item.actionId === 'string' ? item.actionId : undefined,
        enabled: item.enabled !== false,
      }));
    return sanitized.length > 0 ? sanitized : STARTER_ROUTING_RULES;
  } catch {
    return STARTER_ROUTING_RULES;
  }
}

export function saveRoutingRules(rules: SmartRoutingRule[]): void {
  try {
    localStorage.setItem(STORAGE_KEY_RULES, JSON.stringify(rules));
  } catch {
    // Ignore storage error
  }
}

export function loadSmartRoutingEnabled(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ENABLED);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function saveSmartRoutingEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY_ENABLED, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage error
  }
}

export function loadRoutingDeliveryMode(): 'auto_send' | 'confirm_one_tap' {
  try {
    return localStorage.getItem(STORAGE_KEY_MODE) === 'auto_send'
      ? 'auto_send'
      : 'confirm_one_tap';
  } catch {
    return 'confirm_one_tap';
  }
}

export function saveRoutingDeliveryMode(mode: 'auto_send' | 'confirm_one_tap'): void {
  try {
    localStorage.setItem(STORAGE_KEY_MODE, mode);
  } catch {
    // Ignore storage error
  }
}

const SALUTATION_LINE_RE =
  /^(?:hi|hello|hey|dear|greetings|good\s+(?:morning|afternoon|evening)|team|everyone|all|folks)\b[^.!?\n]{0,60}[,:]?\s*$/i;

const SIGNOFF_LINE_RE =
  /^(?:best|best\s+regards|kind\s+regards|warm\s+regards|regards|thanks|thank\s+you|many\s+thanks|cheers|sincerely|talk\s+soon|take\s+care|all\s+the\s+best|warmly)[,!]?\s*$/i;

export function stripEmailSalutationsAndSignoffs(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');

  // Remove leading blank lines, optional duplicate "Subject:" header, and leading greeting lines
  while (lines.length > 0) {
    const first = lines[0].trim();
    if (!first || /^subject\s*:/i.test(first) || SALUTATION_LINE_RE.test(first)) {
      lines.shift();
      continue;
    }
    break;
  }

  // Remove trailing blank lines
  while (lines.length > 0 && !lines[lines.length - 1].trim()) {
    lines.pop();
  }

  // Remove trailing sign-off + optional 1-2 line sender name / placeholder signature
  const tailScanStart = Math.max(0, lines.length - 4);
  for (let i = tailScanStart; i < lines.length; i++) {
    const line = lines[i].trim();
    if (SIGNOFF_LINE_RE.test(line)) {
      const remaining = lines
        .slice(i + 1)
        .map((l) => l.trim())
        .filter(Boolean);
      if (remaining.length <= 2 && remaining.every((l) => l.length <= 60)) {
        lines.splice(i);
        break;
      }
    }
  }

  while (lines.length > 0 && !lines[lines.length - 1].trim()) {
    lines.pop();
  }

  return lines.join('\n').trim();
}

export function composeRoutedEmailPayload(params: {
  title: string;
  source: TranscriptSource;
  ruleName: string;
  transcript: string;
  notes: ExtractedNotes | null;
  actionName?: string;
  actionOutput?: string;
}): { subject: string; body: string } {
  const safeTitle = params.title.trim() || params.notes?.suggestedTitle || 'Recording Session';
  const subject = `[${params.ruleName}] ${safeTitle}`.slice(0, 200);

  const sections: string[] = [];

  if (
    params.notes &&
    (params.notes.summary || params.notes.keyPoints.length > 0 || params.notes.actionItems.length > 0)
  ) {
    const notesLines: string[] = [];
    if (params.notes.summary) {
      notesLines.push(`Summary\n${params.notes.summary}`);
    }
    if (params.notes.keyPoints.length > 0) {
      notesLines.push(
        `Key Points\n${params.notes.keyPoints.map((p) => `- ${p}`).join('\n')}`
      );
    }
    if (params.notes.actionItems.length > 0) {
      notesLines.push(
        `Action Items\n${params.notes.actionItems.map((a) => `- [ ] ${a}`).join('\n')}`
      );
    }
    if (notesLines.length > 0) {
      sections.push(notesLines.join('\n\n'));
    }
  }

  if (params.actionOutput && params.actionOutput.trim()) {
    const cleanOutput = stripEmailSalutationsAndSignoffs(params.actionOutput);
    if (cleanOutput) {
      sections.push(
        `${params.actionName || 'Notes & Follow-Up'}\n${cleanOutput}`
      );
    }
  }

  if (params.transcript.trim()) {
    sections.push(`Transcript\n${params.transcript.trim()}`);
  }

  return {
    subject,
    body: sections.join('\n\n---\n\n'),
  };
}

