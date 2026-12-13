import type { TriggeredAction } from '../types';

export const STARTER_TRIGGERED_ACTIONS: TriggeredAction[] = [
  {
    id: 'starter_followup_email',
    ownerId: 'starter',
    name: 'Follow-Up Email & Action Recap',
    description:
      'Turns the recording or Google Meet transcript into a crisp follow-up email with owners and next steps.',
    engine: 'gemini',
    geminiPrompt:
      'Based on my session titled "{{title}}", write a concise follow-up email body with NO salutation/greeting and NO sign-off. Start directly with the content sections: a 2-sentence Recap, bulleted Key Decisions, and Next Steps with owners.\n\nAI Notes:\n{{notes}}\n\nTranscript:\n{{transcript}}',
    triggerMode: 'auto_after_stop',
    outputFormat: 'email_draft',
    webhookUrl: '',
    isDefault: true,
    runCount: 0,
    createdAtMs: 1700000005000,
    updatedAtMs: 1700000005000,
    isStarter: true,
  },
  {
    id: 'starter_antigravity_research',
    ownerId: 'starter',
    name: 'Antigravity Deep Follow-Up & Research',
    description:
      'Sends your transcript to the Antigravity agent to verify facts, research open questions on the web, and produce a comprehensive execution brief.',
    engine: 'antigravity',
    geminiPrompt:
      'Review this transcript ("{{title}}") and its AI notes. Identify every open question, referenced product/technology, or decision requiring verification. Use web search and analysis to research each open item and produce a complete, fact-checked execution brief with concrete recommendations.\n\nAI Notes:\n{{notes}}\n\nTranscript:\n{{transcript}}',
    triggerMode: 'manual_confirm',
    outputFormat: 'structured_brief',
    webhookUrl: '',
    isDefault: false,
    runCount: 0,
    createdAtMs: 1700000004000,
    updatedAtMs: 1700000004000,
    isStarter: true,
  },
  {
    id: 'starter_antigravity_spec',
    ownerId: 'starter',
    name: 'Antigravity Engineering Spec & Code Prototype',
    description:
      'Uses Antigravity to convert technical discussions from Recorder or Google Meet into an implementation plan, data schema, and verified code snippets.',
    engine: 'antigravity',
    geminiPrompt:
      'Analyze this technical discussion transcript ("{{title}}"). Extract architecture decisions, edge cases, API contracts, and deliverables. Generate a structured engineering spec and working starter code snippets validated in code execution.\n\nAI Notes:\n{{notes}}\n\nTranscript:\n{{transcript}}',
    triggerMode: 'manual_confirm',
    outputFormat: 'structured_brief',
    webhookUrl: '',
    isDefault: false,
    runCount: 0,
    createdAtMs: 1700000003000,
    updatedAtMs: 1700000003000,
    isStarter: true,
  },
  {
    id: 'starter_task_tickets',
    ownerId: 'starter',
    name: 'Project Task & Priority Breakdown',
    description:
      'Extracts every commitment, blocker, and deliverable from the transcript into a prioritized checklist.',
    engine: 'gemini',
    geminiPrompt:
      'Review the following transcript ("{{title}}") and extract every actionable task, owner, deadline, and open question. Group tasks into Urgent, This Week, and Backlog checklists.\n\nTranscript:\n{{transcript}}\n\nExtracted Notes:\n{{notes}}',
    triggerMode: 'auto_after_stop',
    outputFormat: 'task_checklist',
    webhookUrl: '',
    isDefault: false,
    runCount: 0,
    createdAtMs: 1700000002000,
    updatedAtMs: 1700000002000,
    isStarter: true,
  },
  {
    id: 'starter_automation_json',
    ownerId: 'starter',
    name: 'Automation Webhook JSON Payload',
    description:
      'Converts the transcript into a structured JSON object ready for downstream automations.',
    engine: 'gemini',
    geminiPrompt:
      'Convert the following transcript ("{{title}}") into a clean JSON object with keys: title, category, urgency (low|medium|high), summary, decisions (array of strings), tasks (array of {task, owner, dueHint}), and sentiment.\n\nTranscript:\n{{transcript}}',
    triggerMode: 'auto_after_stop',
    outputFormat: 'json_payload',
    webhookUrl: '',
    isDefault: false,
    runCount: 0,
    createdAtMs: 1700000001000,
    updatedAtMs: 1700000001000,
    isStarter: true,
  },
];
