import React, { useMemo, useState } from 'react';
import { Check, Loader2, Mail, Send, X } from 'lucide-react';
import { stripEmailSalutationsAndSignoffs } from '../lib/routingRules';
import { GoogleSignInButton } from './GoogleSignInButton';

interface SendEmailModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultRecipientEmail: string;
  hasWorkspaceToken: boolean;
  onReconnectGoogle: () => Promise<string | null>;
  sessionTitle: string;
  sourceLabel: string;
  transcript: string;
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  actionName: string;
  actionOutput: string;
  onSendConfirmed: (payload: {
    to: string;
    subject: string;
    body: string;
    rememberRecipient: boolean;
  }) => Promise<void>;
}

export const SendEmailModal: React.FC<SendEmailModalProps> = ({
  isOpen,
  onClose,
  defaultRecipientEmail,
  hasWorkspaceToken,
  onReconnectGoogle,
  sessionTitle,
  sourceLabel,
  transcript,
  summary,
  keyPoints,
  actionItems,
  actionName,
  actionOutput,
  onSendConfirmed,
}) => {
  const [recipientEmail, setRecipientEmail] = useState(defaultRecipientEmail);
  const [subject, setSubject] = useState(
    `Transcript & Notes: ${sessionTitle || 'Recording Session'}`
  );
  const [includeNotes, setIncludeNotes] = useState(true);
  const [includeActionOutput, setIncludeActionOutput] = useState(Boolean(actionOutput));
  const [includeTranscript, setIncludeTranscript] = useState(true);
  const [rememberRecipient, setRememberRecipient] = useState(true);
  const [step, setStep] = useState<'compose' | 'confirm' | 'sent'>('compose');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const composedBody = useMemo(() => {
    const sections: string[] = [];

    if (includeNotes && (summary || keyPoints.length > 0 || actionItems.length > 0)) {
      const notesLines: string[] = [];
      if (summary) notesLines.push(`Summary\n${summary}`);
      if (keyPoints.length > 0) {
        notesLines.push(`Key Takeaways\n${keyPoints.map((p) => `- ${p}`).join('\n')}`);
      }
      if (actionItems.length > 0) {
        notesLines.push(`Action Items\n${actionItems.map((a) => `- [ ] ${a}`).join('\n')}`);
      }
      if (notesLines.length > 0) {
        sections.push(notesLines.join('\n\n'));
      }
    }

    if (includeActionOutput && actionOutput) {
      const cleanOutput = stripEmailSalutationsAndSignoffs(actionOutput);
      if (cleanOutput) {
        sections.push(`${actionName || 'Action Output'}\n${cleanOutput}`);
      }
    }

    if (includeTranscript && transcript) {
      sections.push(`Transcript\n${transcript}`);
    }

    return sections.join('\n\n---\n\n');
  }, [
    actionItems,
    actionName,
    actionOutput,
    includeActionOutput,
    includeNotes,
    includeTranscript,
    keyPoints,
    summary,
    transcript,
  ]);

  if (!isOpen) return null;

  const isEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim());
  const hasAnyContent = Boolean(composedBody.trim());

  const handleProceedToConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isEmailValid) {
      setError('Please enter a valid destination email address.');
      return;
    }
    if (!subject.trim() || !hasAnyContent) {
      setError('Please enter a subject and select at least one section to include.');
      return;
    }
    setStep('confirm');
  };

  const handleConfirmSend = async () => {
    setSending(true);
    setError(null);
    try {
      await onSendConfirmed({
        to: recipientEmail.trim(),
        subject: subject.trim(),
        body: composedBody,
        rememberRecipient,
      });
      setStep('sent');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send email via Gmail.');
      setStep('compose');
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="send-email-modal-title"
    >
      <div className="w-full max-w-lg rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2">
            <Mail className="h-4.5 w-4.5 text-[#0B57D0] dark:text-[#A8C7FA] shrink-0" />
            <h3 id="send-email-modal-title" className="font-display text-base font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              {step === 'confirm' ? 'Confirm Send' : step === 'sent' ? 'Sent' : 'Send Email'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close email dialog"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!hasWorkspaceToken && step !== 'sent' ? (
          <div className="mt-4 space-y-3.5">
            <p className="text-xs leading-relaxed text-[#444746] dark:text-[#C4C7C5]">
              Connect Gmail to send this recording.
            </p>
            <div className="flex items-center justify-between gap-3 pt-1">
              <GoogleSignInButton
                onClick={() => void onReconnectGoogle()}
                label="Connect Gmail"
                compact
              />
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-4 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : step === 'compose' ? (
          <form onSubmit={handleProceedToConfirm} className="mt-3.5 space-y-3.5">
            <div>
              <label htmlFor="email-recipient" className="block text-xs font-medium text-[#444746] dark:text-[#C4C7C5] mb-1">
                Recipient email address
              </label>
              <input
                id="email-recipient"
                type="email"
                required
                value={recipientEmail}
                onChange={(e) => setRecipientEmail(e.target.value)}
                placeholder="colleague@company.com"
                className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] px-3 py-2 text-sm text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="email-subject" className="block text-xs font-medium text-[#444746] dark:text-[#C4C7C5] mb-1">
                Subject
              </label>
              <input
                id="email-subject"
                type="text"
                required
                maxLength={200}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] px-3 py-2 text-sm text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5 pt-0.5">
              <span className="block text-xs font-medium text-[#444746] dark:text-[#C4C7C5]">Include in email</span>
              <label className="flex items-center gap-2 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeNotes}
                  onChange={(e) => setIncludeNotes(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[#C4C7C5] dark:border-[#444746] accent-[#0B57D0] dark:accent-[#A8C7FA]"
                />
                <span>AI summary, key points &amp; action items</span>
              </label>
              {actionOutput && (
                <label className="flex items-center gap-2 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeActionOutput}
                    onChange={(e) => setIncludeActionOutput(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[#C4C7C5] dark:border-[#444746] accent-[#0B57D0] dark:accent-[#A8C7FA]"
                  />
                  <span>Triggered action output ({actionName})</span>
                </label>
              )}
              <label className="flex items-center gap-2 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeTranscript}
                  onChange={(e) => setIncludeTranscript(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[#C4C7C5] dark:border-[#444746] accent-[#0B57D0] dark:accent-[#A8C7FA]"
                />
                <span>Full transcript</span>
              </label>
            </div>

            <label className="flex items-center gap-2 border-t border-[#E0E3E7] dark:border-[#333537] pt-3 text-xs text-[#444746] dark:text-[#C4C7C5] cursor-pointer">
              <input
                type="checkbox"
                checked={rememberRecipient}
                onChange={(e) => setRememberRecipient(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-[#C4C7C5] dark:border-[#444746] accent-[#0B57D0] dark:accent-[#A8C7FA]"
              />
              <span>Save as default email</span>
            </label>

            {error && (
              <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-[#E0E3E7] dark:border-[#333537] pt-3.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-4 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer"
              >
                <span>Review &amp; Confirm</span>
              </button>
            </div>
          </form>
        ) : step === 'confirm' ? (
          <div className="mt-3.5 space-y-3.5">
            <p className="text-xs text-[#444746] dark:text-[#C4C7C5]">
              Send this email from your Gmail account to{' '}
              <strong className="text-[#1F1F1F] dark:text-[#E3E3E3]">{recipientEmail.trim()}</strong>?
            </p>
            <div className="rounded-xl border border-[#E0E3E7] dark:border-[#333537] bg-[#F8FAFD] dark:bg-[#131314] p-3 space-y-1 text-xs text-[#444746] dark:text-[#C4C7C5]">
              <p>
                <span className="font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">To:</span> {recipientEmail.trim()}
              </p>
              <p>
                <span className="font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">Subject:</span> {subject.trim()}
              </p>
              <div className="mt-2 max-h-36 overflow-y-auto border-t border-[#E0E3E7] dark:border-[#333537] pt-2 whitespace-pre-wrap text-[#444746] dark:text-[#C4C7C5]">
                {composedBody.slice(0, 1200)}
                {composedBody.length > 1200 ? '\n...' : ''}
              </div>
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-[#E0E3E7] dark:border-[#333537] pt-3.5">
              <button
                type="button"
                disabled={sending}
                onClick={() => setStep('compose')}
                className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-4 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => void handleConfirmSend()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-50 cursor-pointer"
              >
                {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                <span>{sending ? 'Sending...' : 'Confirm & Send Email'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-3.5">
            <div className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
              <Check className="h-4.5 w-4.5 shrink-0" />
              <span>Transcript sent to {recipientEmail.trim()} via Gmail.</span>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
