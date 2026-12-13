import React, { useEffect, useState } from 'react';
import { Check, Plus, Save, Trash2 } from 'lucide-react';
import type { ActionEngine, ActionOutputFormat, TriggeredAction, TriggerMode } from '../types';
import type { SourceBridgeStatus } from '../lib/api';
import { LIMITS } from '../lib/firestoreService';
import { GoogleSignInButton } from './GoogleSignInButton';
import { SourceConnectPanel } from './SourceConnectPanel';

interface TriggeredActionsViewProps {
  actions: TriggeredAction[];
  selectedActionId: string;
  isSignedIn: boolean;
  onSignIn: () => void;
  onSaveAction: (
    editingId: string | null,
    payload: {
      name: string;
      description: string;
      engine: ActionEngine;
      geminiPrompt: string;
      triggerMode: TriggerMode;
      outputFormat: ActionOutputFormat;
      webhookUrl: string;
      isDefault: boolean;
    }
  ) => Promise<void>;
  onSetDefault: (id: string) => Promise<void>;
  onDeleteAction: (id: string) => Promise<void>;
  sourceStatus: SourceBridgeStatus | null;
  loadingSourceStatus: boolean;
  freshSourceToken: string | null;
  onDismissFreshSourceToken: () => void;
  onGenerateSourceToken: () => Promise<void>;
  onRevokeSourceToken: () => Promise<void>;
  onSyncSourceNow: () => Promise<void>;
  onTestSourceConnection: () => Promise<{ toolNames: string[]; recordingsCount: number }>;
  recordingsCount: number;
  contextFilesCount: number;
}

const FORMAT_LABELS: Record<ActionOutputFormat, string> = {
  structured_brief: 'Markdown Brief',
  email_draft: 'Email Draft',
  task_checklist: 'Task Checklist',
  json_payload: 'JSON',
};

export const TriggeredActionsView: React.FC<TriggeredActionsViewProps> = ({
  actions,
  selectedActionId,
  isSignedIn,
  onSignIn,
  onSaveAction,
  onSetDefault,
  onDeleteAction,
  sourceStatus,
  loadingSourceStatus,
  freshSourceToken,
  onDismissFreshSourceToken,
  onGenerateSourceToken,
  onRevokeSourceToken,
  onSyncSourceNow,
  onTestSourceConnection,
  recordingsCount,
  contextFilesCount,
}) => {
  const [subTab, setSubTab] = useState<'actions' | 'source'>('actions');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [engine, setEngine] = useState<ActionEngine>('gemini');
  const [geminiPrompt, setGeminiPrompt] = useState('');
  const [triggerMode, setTriggerMode] = useState<TriggerMode>('auto_after_stop');
  const [outputFormat, setOutputFormat] = useState<ActionOutputFormat>('structured_brief');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formFeedback, setFormFeedback] = useState<string | null>(null);

  const loadIntoForm = (act: TriggeredAction) => {
    setEditingId(act.isStarter ? null : act.id);
    setName(act.name);
    setDescription(act.description);
    setEngine(act.engine);
    setGeminiPrompt(act.geminiPrompt);
    setTriggerMode(act.triggerMode);
    setOutputFormat(act.outputFormat);
    setWebhookUrl(act.webhookUrl);
    setIsDefault(act.isDefault);
    setFormFeedback(null);
  };

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setEngine('gemini');
    setGeminiPrompt(
      'Summarize this recording and list next steps.\n\nTitle: {{title}}\n\nNotes:\n{{notes}}\n\nTranscript:\n{{transcript}}'
    );
    setTriggerMode('auto_after_stop');
    setOutputFormat('structured_brief');
    setWebhookUrl('');
    setIsDefault(actions.length === 0);
    setFormFeedback(null);
  };

  useEffect(() => {
    if (!name && !geminiPrompt && actions.length > 0) {
      resetForm();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const insertToken = (token: string) => {
    setGeminiPrompt(
      (prev) => `${prev}${prev.endsWith(' ') || prev.endsWith('\n') || !prev ? '' : ' '}${token}`
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !geminiPrompt.trim()) return;
    setSaving(true);
    setFormFeedback(null);
    try {
      await onSaveAction(editingId, {
        name: name.trim().slice(0, LIMITS.actionName),
        description: description.trim().slice(0, LIMITS.actionDescription),
        engine,
        geminiPrompt: geminiPrompt.trim().slice(0, LIMITS.actionPrompt),
        triggerMode,
        outputFormat,
        webhookUrl: webhookUrl.trim().slice(0, LIMITS.webhookUrl),
        isDefault,
      });
      setFormFeedback(editingId ? 'Updated.' : 'Saved.');
      if (!editingId) {
        resetForm();
      }
    } catch (err) {
      setFormFeedback(err instanceof Error ? err.message : 'Unable to save action.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-xl font-semibold tracking-tight text-[#1F1F1F] dark:text-[#E3E3E3]">
            Actions
          </h1>
          <div className="inline-flex items-center rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] p-0.5">
            <button
              type="button"
              onClick={() => setSubTab('actions')}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                subTab === 'actions'
                  ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                  : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
              }`}
            >
              Actions
            </button>
            <button
              type="button"
              onClick={() => setSubTab('source')}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                subTab === 'source'
                  ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                  : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
              }`}
            >
              {sourceStatus?.hasToken && (
                <span className="h-1.5 w-1.5 rounded-full bg-[#34A853]" aria-hidden="true" />
              )}
              <span>Connect Source</span>
            </button>
          </div>
        </div>

        {subTab === 'actions' && (
          <button
            type="button"
            onClick={resetForm}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Action</span>
          </button>
        )}
      </div>

      {subTab === 'source' ? (
        <SourceConnectPanel
          isSignedIn={isSignedIn}
          onSignIn={onSignIn}
          status={sourceStatus}
          loadingStatus={loadingSourceStatus}
          freshToken={freshSourceToken}
          onDismissFreshToken={onDismissFreshSourceToken}
          onGenerateToken={onGenerateSourceToken}
          onRevokeToken={onRevokeSourceToken}
          onSyncNow={onSyncSourceNow}
          onTestConnection={onTestSourceConnection}
          recordingsCount={recordingsCount}
          contextFilesCount={contextFilesCount}
        />
      ) : (
        <>
          {!isSignedIn && (
            <div className="flex flex-col gap-2.5 rounded-[20px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-[#444746] dark:text-[#C4C7C5]">
                Sign in with Google to save custom actions.
              </p>
              <GoogleSignInButton onClick={onSignIn} compact />
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
        {/* Left: Compact Saved Actions List */}
        <div className="lg:col-span-5 rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] overflow-hidden">
          <div className="border-b border-[#E0E3E7] dark:border-[#333537] px-4 py-3">
            <h2 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              Saved ({actions.length})
            </h2>
          </div>

          <ul className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C]">
            {actions.map((act) => {
              const isArmed = act.id === selectedActionId || act.isDefault;
              const isSelectedForEdit = editingId === act.id;
              return (
                <li
                  key={act.id}
                  className={`p-3.5 transition-colors ${
                    isSelectedForEdit
                      ? 'bg-[#F0F4F9] dark:bg-[#282A2C]'
                      : 'hover:bg-[#F8FAFD] dark:hover:bg-[#282A2C]/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => loadIntoForm(act)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <p className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] truncate">
                        {act.name}
                      </p>
                      {act.description && (
                        <p className="mt-0.5 text-xs text-[#444746] dark:text-[#9AA0A6] truncate">
                          {act.description}
                        </p>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                        <span className="font-medium text-[#1F1F1F] dark:text-[#C4C7C5]">
                          {act.engine === 'antigravity' ? 'Antigravity' : 'Gemini'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {act.triggerMode === 'auto_after_stop' ? 'Auto-run' : 'Confirm first'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{act.runCount} runs</span>
                        {act.isStarter && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Template</span>
                          </>
                        )}
                      </div>
                    </button>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between gap-2 pt-2 border-t border-[#E0E3E7] dark:border-[#333537]">
                    <button
                      type="button"
                      onClick={() => void onSetDefault(act.id)}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        isArmed
                          ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                          : 'text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                      }`}
                    >
                      {isArmed && <Check className="h-3 w-3" />}
                      <span>{isArmed ? 'Active' : 'Use'}</span>
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => loadIntoForm(act)}
                        className="rounded-full px-2.5 py-1 text-xs font-medium text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3] cursor-pointer"
                      >
                        {act.isStarter ? 'Customize' : 'Edit'}
                      </button>
                      {!act.isStarter && (
                        <button
                          type="button"
                          onClick={() => void onDeleteAction(act.id)}
                          aria-label={`Delete ${act.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-full text-[#747775] dark:text-[#9AA0A6] hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Right: Compact Action Editor Form */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="lg:col-span-7 rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-4 space-y-3.5"
        >
          <div className="flex items-center justify-between gap-3 border-b border-[#E0E3E7] dark:border-[#333537] pb-3">
            <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              {editingId ? 'Edit Action' : 'New Action'}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs font-medium text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3] cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="action-name" className="block text-xs font-medium text-[#444746] dark:text-[#C4C7C5] mb-1">
                Name
              </label>
              <input
                id="action-name"
                type="text"
                required
                maxLength={LIMITS.actionName}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Daily Standup Recap"
                className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] px-3 py-2 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-[#444746] dark:text-[#C4C7C5] mb-1">
                Engine
              </span>
              <div className="grid grid-cols-2 gap-0.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F0F4F9] dark:bg-[#131314] p-0.5">
                {(
                  [
                    { id: 'gemini', label: 'Gemini' },
                    { id: 'antigravity', label: 'Antigravity' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setEngine(opt.id)}
                    className={`rounded-full py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      engine === opt.id
                        ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                        : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label htmlFor="action-prompt" className="text-xs font-medium text-[#444746] dark:text-[#C4C7C5]">
                Prompt
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {['{{transcript}}', '{{notes}}', '{{title}}', '{{memory}}', '{{files}}'].map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    onClick={() => insertToken(tok)}
                    className="rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#282A2C] px-2 py-0.5 font-mono text-[11px] text-[#444746] dark:text-[#C4C7C5] hover:bg-[#D3E3FD]/50 dark:hover:bg-[#004A77] hover:text-[#041E49] dark:hover:text-[#C2E7FF] cursor-pointer"
                  >
                    + {tok}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              id="action-prompt"
              required
              rows={5}
              maxLength={LIMITS.actionPrompt}
              value={geminiPrompt}
              onChange={(e) => setGeminiPrompt(e.target.value)}
              placeholder="Instructions using {{transcript}} or {{notes}}..."
              className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] px-3 py-2 text-xs leading-relaxed text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="trigger-mode" className="text-xs font-medium text-[#444746] dark:text-[#C4C7C5]">
                Trigger
              </label>
              <select
                id="trigger-mode"
                value={triggerMode}
                onChange={(e) => setTriggerMode(e.target.value as TriggerMode)}
                className="rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
              >
                <option value="auto_after_stop" className="bg-white dark:bg-[#1E1F20]">
                  Auto-run
                </option>
                <option value="manual_confirm" className="bg-white dark:bg-[#1E1F20]">
                  Ask first
                </option>
              </select>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] cursor-pointer">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-[#C4C7C5] dark:border-[#444746] accent-[#0B57D0] dark:accent-[#A8C7FA]"
              />
              <span>Default</span>
            </label>
          </div>

          <details className="rounded-xl border border-[#E0E3E7] dark:border-[#333537] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium text-[#444746] dark:text-[#C4C7C5]">
              More options
            </summary>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="action-desc" className="block text-xs font-medium text-[#444746] dark:text-[#C4C7C5] mb-1">
                  Description
                </label>
                <input
                  id="action-desc"
                  type="text"
                  maxLength={LIMITS.actionDescription}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="action-format" className="block text-xs font-medium text-[#444746] dark:text-[#C4C7C5] mb-1">
                  Format
                </label>
                <select
                  id="action-format"
                  value={outputFormat}
                  onChange={(e) => setOutputFormat(e.target.value as ActionOutputFormat)}
                  className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                >
                  {Object.entries(FORMAT_LABELS).map(([val, label]) => (
                    <option key={val} value={val} className="bg-white dark:bg-[#1E1F20]">
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="webhook-url" className="block text-xs font-medium text-[#444746] dark:text-[#C4C7C5] mb-1">
                  Webhook URL
                </label>
                <input
                  id="webhook-url"
                  type="url"
                  maxLength={LIMITS.webhookUrl}
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://hooks.example.com/..."
                  className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                />
              </div>
            </div>
          </details>

          {formFeedback && (
            <p className="text-xs font-medium text-[#0B57D0] dark:text-[#A8C7FA]" role="status">
              {formFeedback}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-[#E0E3E7] dark:border-[#333537] pt-3">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-45 transition-colors cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving…' : 'Save'}</span>
            </button>
          </div>
        </form>
      </div>
        </>
      )}
    </div>
  );
};
