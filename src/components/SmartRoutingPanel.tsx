import React, { useState } from 'react';
import {
  Check,
  Loader2,
  Mail,
  Plus,
  Route,
  Send,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  RoutingDeliveryMode,
  SmartRoutingDecision,
  SmartRoutingRule,
  TriggeredAction,
} from '../types';

export type RoutingEmailStatus =
  | 'idle'
  | 'classifying'
  | 'ready'
  | 'sending'
  | 'sent'
  | 'needs_email'
  | 'needs_auth'
  | 'no_match'
  | 'error';

interface SmartRoutingDrawerProps {
  enabled: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  deliveryMode: RoutingDeliveryMode;
  onChangeDeliveryMode: (mode: RoutingDeliveryMode) => void;
  rules: SmartRoutingRule[];
  onChangeRules: (rules: SmartRoutingRule[]) => void;
  actions: TriggeredAction[];
  disabled?: boolean;
}

export const SmartRoutingStrip: React.FC<SmartRoutingDrawerProps> = ({
  enabled,
  onToggleEnabled,
  deliveryMode,
  onChangeDeliveryMode,
  rules,
  onChangeRules,
  actions,
  disabled,
}) => {
  const [open, setOpen] = useState(false);

  const activeRules = rules.filter((r) => r.enabled);
  const configuredEmailCount = activeRules.filter((r) =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.destinationEmail.trim())
  ).length;

  const updateRule = (id: string, patch: Partial<SmartRoutingRule>) => {
    onChangeRules(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const addRule = () => {
    const newId = `custom_${Date.now().toString(36)}`;
    onChangeRules([
      ...rules,
      {
        id: newId,
        name: 'New Destination',
        description: 'Describe what kind of conversation should route here.',
        destinationEmail: '',
        actionId: '',
        enabled: true,
      },
    ]);
  };

  const removeRule = (id: string) => {
    onChangeRules(rules.filter((r) => r.id !== id));
  };

  const summaryText = !enabled
    ? 'Off'
    : configuredEmailCount > 0
      ? `${configuredEmailCount} email${configuredEmailCount === 1 ? '' : 's'} · ${
          deliveryMode === 'auto_send' ? 'Auto-send' : 'Ask first'
        }`
      : 'Add emails';

  return (
    <div className="mt-2.5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex flex-1 min-w-0 items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#20232A] px-3 py-2 text-left text-xs text-slate-300 hover:bg-[#272B34] transition-colors cursor-pointer"
        >
          <span className="flex min-w-0 items-center gap-2 truncate">
            <Route
              className={`h-3.5 w-3.5 shrink-0 ${enabled ? 'text-[#A8C7FA]' : 'text-slate-500'}`}
            />
            <span className="font-medium text-white shrink-0">Smart Route</span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span className="truncate text-slate-300">{summaryText}</span>
          </span>
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => onToggleEnabled(!enabled)}
          aria-pressed={enabled}
          className={`h-9 shrink-0 rounded-xl border px-2.5 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
            enabled
              ? 'border-[#1A73E8] bg-[#1A73E8]/20 text-[#A8C7FA]'
              : 'border-white/10 bg-[#20232A] text-slate-400 hover:text-white'
          }`}
        >
          {enabled ? 'On' : 'Off'}
        </button>
      </div>

      {open && (
        <div className="mt-2 rounded-2xl border border-white/10 bg-[#13151A] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-xs font-semibold text-white">Smart Routing</h3>
            <button
              type="button"
              onClick={addRule}
              className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#20232A] px-2.5 py-1 text-[11px] font-medium text-[#A8C7FA] hover:bg-[#272B34] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="h-3 w-3" />
              <span>Add</span>
            </button>
          </div>

          {/* Delivery Mode Toggle */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onChangeDeliveryMode('auto_send')}
              className={`rounded-lg border px-2.5 py-1.5 text-center text-xs font-medium transition-colors cursor-pointer ${
                deliveryMode === 'auto_send'
                  ? 'border-[#1A73E8] bg-[#1A73E8]/20 text-white'
                  : 'border-white/10 bg-[#20232A] text-slate-300 hover:bg-[#272B34]'
              }`}
            >
              Auto-send
            </button>
            <button
              type="button"
              onClick={() => onChangeDeliveryMode('confirm_one_tap')}
              className={`rounded-lg border px-2.5 py-1.5 text-center text-xs font-medium transition-colors cursor-pointer ${
                deliveryMode === 'confirm_one_tap'
                  ? 'border-[#1A73E8] bg-[#1A73E8]/20 text-white'
                  : 'border-white/10 bg-[#20232A] text-slate-300 hover:bg-[#272B34]'
              }`}
            >
              Ask first
            </button>
          </div>

          {/* Editable Rules List */}
          <div className="space-y-2.5 max-h-72 overflow-y-auto pr-0.5">
            {rules.map((rule) => (
              <div
                key={rule.id}
                className={`rounded-xl border p-2.5 space-y-2 ${
                  rule.enabled
                    ? 'border-white/12 bg-[#1E1F20]'
                    : 'border-white/5 bg-[#181A1F] opacity-60'
                }`}
              >
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                    aria-label={`Enable ${rule.name} routing rule`}
                    className="h-3.5 w-3.5 rounded accent-[#A8C7FA] cursor-pointer"
                  />
                  <input
                    type="text"
                    value={rule.name}
                    maxLength={60}
                    onChange={(e) => updateRule(rule.id, { name: e.target.value })}
                    placeholder="Label (e.g. Work)"
                    className="flex-1 min-w-0 rounded-lg border border-white/10 bg-[#131314] px-2 py-1 text-xs font-medium text-white placeholder:text-slate-500 focus:border-[#A8C7FA] focus:outline-none"
                  />
                  {rules.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeRule(rule.id)}
                      aria-label={`Delete ${rule.name} rule`}
                      className="flex h-6 w-6 items-center justify-center rounded-full text-slate-400 hover:bg-red-950/50 hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  <input
                    type="email"
                    value={rule.destinationEmail}
                    maxLength={254}
                    onChange={(e) => updateRule(rule.id, { destinationEmail: e.target.value })}
                    placeholder="you@work.com"
                    className="w-full rounded-lg border border-white/10 bg-[#131314] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-[#A8C7FA] focus:outline-none"
                  />
                  <select
                    aria-label={`Paired action for ${rule.name}`}
                    value={rule.actionId || ''}
                    onChange={(e) => updateRule(rule.id, { actionId: e.target.value || undefined })}
                    className="w-full rounded-lg border border-white/10 bg-[#131314] px-2 py-1.5 text-xs text-slate-200 focus:border-[#A8C7FA] focus:outline-none"
                  >
                    <option value="">Default action</option>
                    {actions.map((act) => (
                      <option key={act.id} value={act.id}>
                        {act.name}
                      </option>
                    ))}
                  </select>
                </div>

                <input
                  type="text"
                  value={rule.description}
                  maxLength={280}
                  onChange={(e) => updateRule(rule.id, { description: e.target.value })}
                  placeholder="Route when (e.g. work meetings, standups)"
                  className="w-full rounded-lg border border-white/10 bg-[#131314] px-2.5 py-1.5 text-[11px] text-slate-300 placeholder:text-slate-500 focus:border-[#A8C7FA] focus:outline-none"
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

interface SmartRoutingOutcomeCardProps {
  decision: SmartRoutingDecision | null;
  status: RoutingEmailStatus;
  error: string | null;
  rules: SmartRoutingRule[];
  hasWorkspaceToken: boolean;
  onSendRoutedEmail: (email: string, ruleId: string | null, saveToRule: boolean) => Promise<void>;
  onReconnectGoogle: () => Promise<string | null>;
}

export const SmartRoutingOutcomeCard: React.FC<SmartRoutingOutcomeCardProps> = ({
  decision,
  status,
  error,
  rules,
  hasWorkspaceToken,
  onSendRoutedEmail,
  onReconnectGoogle,
}) => {
  const [inlineEmail, setInlineEmail] = useState('');
  const [overrideRuleId, setOverrideRuleId] = useState<string>('');

  if (status === 'idle' && !decision) return null;

  const selectedRule =
    (overrideRuleId ? rules.find((r) => r.id === overrideRuleId) : null) ||
    (decision?.matchedRuleId ? rules.find((r) => r.id === decision.matchedRuleId) : null) ||
    null;

  const targetEmail = (selectedRule?.destinationEmail || decision?.destinationEmail || inlineEmail).trim();
  const targetLabel = selectedRule?.name || decision?.matchedRuleName || 'Destination';
  const confidencePct = decision ? Math.round(decision.confidence * 100) : 0;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
          <Route className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
          <span>Smart Route</span>
        </div>

        {decision && decision.shouldRoute && (
          <span className="text-[11px] font-medium text-[#0B57D0] dark:text-[#A8C7FA] tabular-nums">
            {targetLabel} · {confidencePct}%
          </span>
        )}
      </div>

      {status === 'classifying' && (
        <div className="flex items-center gap-2 text-xs text-[#444746] dark:text-[#C4C7C5]">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0B57D0] dark:text-[#A8C7FA]" />
          <span>Choosing destination…</span>
        </div>
      )}

      {status === 'sent' && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 px-3 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
          <Check className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            Sent to <strong>{targetEmail}</strong>
          </span>
        </div>
      )}

      {status === 'sending' && (
        <div className="flex items-center gap-2 text-xs text-[#444746] dark:text-[#C4C7C5]">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0B57D0] dark:text-[#A8C7FA]" />
          <span>Sending to {targetEmail}…</span>
        </div>
      )}

      {(status === 'ready' || status === 'needs_auth' || status === 'needs_email' || status === 'no_match') && (
        <div className="rounded-xl bg-[#F8FAFD] dark:bg-[#131314] border border-[#E0E3E7] dark:border-[#282A2C] p-2.5 space-y-2">
          {rules.length > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">Destination</span>
              <select
                aria-label="Override routing destination"
                value={overrideRuleId || decision?.matchedRuleId || ''}
                onChange={(e) => setOverrideRuleId(e.target.value)}
                className="rounded-lg border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-2 py-1 text-[11px] text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
              >
                <option value="">Choose…</option>
                {rules.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.destinationEmail ? ` (${r.destinationEmail})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail) ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inlineEmail.trim())) return;
                void onSendRoutedEmail(
                  inlineEmail.trim(),
                  selectedRule?.id || decision?.matchedRuleId || null,
                  true
                );
              }}
              className="flex flex-col gap-2 sm:flex-row"
            >
              <input
                type="email"
                required
                value={inlineEmail}
                onChange={(e) => setInlineEmail(e.target.value)}
                placeholder={`${targetLabel} email`}
                className="flex-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send</span>
              </button>
            </form>
          ) : !hasWorkspaceToken ? (
            <button
              type="button"
              onClick={async () => {
                const tok = await onReconnectGoogle();
                if (tok) {
                  await onSendRoutedEmail(
                    targetEmail,
                    selectedRule?.id || decision?.matchedRuleId || null,
                    false
                  );
                }
              }}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-2 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer"
            >
              <Mail className="h-3.5 w-3.5" />
              <span>Connect Gmail &amp; Send</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                void onSendRoutedEmail(
                  targetEmail,
                  selectedRule?.id || decision?.matchedRuleId || null,
                  false
                )
              }
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-2 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Send to {targetEmail}</span>
            </button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
};
