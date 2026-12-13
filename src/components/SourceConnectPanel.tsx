import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Link2,
  Play,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { SourceBridgeStatus } from '../lib/api';
import { GoogleSignInButton } from './GoogleSignInButton';

interface SourceConnectPanelProps {
  isSignedIn: boolean;
  onSignIn: () => void;
  status: SourceBridgeStatus | null;
  loadingStatus: boolean;
  freshToken: string | null;
  onDismissFreshToken: () => void;
  onGenerateToken: () => Promise<void>;
  onRevokeToken: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onTestConnection: () => Promise<{ toolNames: string[]; recordingsCount: number }>;
  recordingsCount: number;
  contextFilesCount: number;
}

type ClientTab = 'kiro' | 'antigravity' | 'gemini_cli' | 'openapi';

const MCP_TOOL_NAMES = [
  'list_recordings',
  'get_latest_recording',
  'get_recording',
  'search_recordings',
  'list_context_files',
  'get_context_file',
  'list_actions',
  'list_routing_rules',
  'ask_memory',
  'extract_notes',
  'run_action',
  'classify_routing',
  'ingest_transcript',
];

const KIRO_READ_ONLY_AUTO_APPROVE = [
  'list_recordings',
  'get_latest_recording',
  'get_recording',
  'search_recordings',
  'list_context_files',
  'get_context_file',
  'list_actions',
  'list_routing_rules',
  'ask_memory',
];

export const SourceConnectPanel: React.FC<SourceConnectPanelProps> = ({
  isSignedIn,
  onSignIn,
  status,
  loadingStatus,
  freshToken,
  onDismissFreshToken,
  onGenerateToken,
  onRevokeToken,
  onSyncNow,
  onTestConnection,
  recordingsCount,
  contextFilesCount,
}) => {
  const [clientTab, setClientTab] = useState<ClientTab>('kiro');
  const [useKiroEnvVar, setUseKiroEnvVar] = useState<boolean>(true);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const baseUrl = useMemo(() => {
    const raw = status?.baseUrl || (typeof window !== 'undefined' ? window.location.origin : '');
    return raw.replace(/\/+$/, '');
  }, [status?.baseUrl]);

  const mcpUrl = `${baseUrl}/api/mcp`;
  const openApiUrl = `${baseUrl}/api/v1/openapi.json`;
  const tokenPlaceholder = freshToken || '<YOUR_SOURCE_TOKEN>';
  const kiroTokenValue = useKiroEnvVar ? '${RECORDER_FLOW_TOKEN}' : tokenPlaceholder;

  const snippets = useMemo<Record<ClientTab, string>>(() => {
    const kiroSnippet = `// Save to .kiro/settings/mcp.json (workspace) or ~/.kiro/settings/mcp.json (user)
{
  "mcpServers": {
    "recorder_flow": {
      "url": "${mcpUrl}",
      "headers": {
        "Authorization": "Bearer ${kiroTokenValue}"
      },
      "disabled": false,
      "autoApprove": ${JSON.stringify(KIRO_READ_ONLY_AUTO_APPROVE, null, 8).replace(/\n]/, '\n      ]')}
    }
  }
}`;

    const antigravitySnippet = `// Gemini Interactions API / Antigravity MCP source
const interaction = await ai.interactions.create({
  agent: "antigravity-preview-09-2026",
  input: "Pull my latest recording from Recorder Flow and run my follow-up action.",
  environment: "remote",
  tools: [
    {
      type: "mcp_server",
      name: "recorder_flow",
      url: "${mcpUrl}",
      headers: {
        Authorization: "Bearer ${tokenPlaceholder}"
      }
    }
  ]
});`;

    const geminiCliSnippet = `// Save to ~/.gemini/settings.json
{
  "mcpServers": {
    "recorder_flow": {
      "httpUrl": "${mcpUrl}",
      "headers": {
        "Authorization": "Bearer ${tokenPlaceholder}"
      }
    }
  }
}`;

    const restSnippet = `# OpenAPI 3.1 schema (v2.0.0)
${openApiUrl}

# 1. Pull latest session (with notes & marked moments)
curl -H "Authorization: Bearer ${tokenPlaceholder}" \\
  "${baseUrl}/api/v1/sessions/latest"

# 2. Query cross-session memory with Gemini
curl -X POST -H "Authorization: Bearer ${tokenPlaceholder}" \\
  -H "Content-Type: application/json" \\
  -d '{"question":"What action items came up this week?"}' \\
  "${baseUrl}/api/v1/memory/query"

# 3. Run a Triggered Action on a session or transcript
curl -X POST -H "Authorization: Bearer ${tokenPlaceholder}" \\
  -H "Content-Type: application/json" \\
  -d '{"sessionId":"latest","actionName":"Follow-Up Email"}' \\
  "${baseUrl}/api/v1/actions/run"

# 4. Run Smart Routing classification
curl -X POST -H "Authorization: Bearer ${tokenPlaceholder}" \\
  -H "Content-Type: application/json" \\
  -d '{"sessionId":"latest"}' \\
  "${baseUrl}/api/v1/routing/classify"

# 5. Ingest a new transcript or base64 audio file
curl -X POST -H "Authorization: Bearer ${tokenPlaceholder}" \\
  -H "Content-Type: application/json" \\
  -d '{"title":"Design Sync","transcript":"Speaker 1: Ship the API Friday.","extractNotes":true}' \\
  "${baseUrl}/api/v1/sessions/ingest"`;

    return {
      kiro: kiroSnippet,
      antigravity: antigravitySnippet,
      gemini_cli: geminiCliSnippet,
      openapi: restSnippet,
    };
  }, [baseUrl, kiroTokenValue, mcpUrl, openApiUrl, tokenPlaceholder]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      setErrorMsg('Clipboard unavailable.');
    }
  };

  const handleGenerate = async () => {
    setBusy(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await onGenerateToken();
      setFeedback('Token ready.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate token.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await onRevokeToken();
      setFeedback('Token revoked.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to revoke token.');
    } finally {
      setBusy(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setErrorMsg(null);
    try {
      await onSyncNow();
      setFeedback('Source index synced.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await onTestConnection();
      setFeedback(
        `MCP live · ${res.toolNames.length} tools · ${res.recordingsCount} session${res.recordingsCount === 1 ? '' : 's'} reachable`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTesting(false);
    }
  };

  const syncedSessions = status?.recordingsCount ?? recordingsCount;
  const syncedFiles = status?.contextFilesCount ?? contextFilesCount;

  return (
    <div className="space-y-4">
      {!isSignedIn ? (
        <div className="flex flex-col gap-3 rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              Sign in to enable Source Access
            </p>
            <p className="mt-0.5 text-xs text-[#444746] dark:text-[#9AA0A6]">
              Generate a private token so Kiro, Gemini, and Antigravity can access your sessions, notes, and actions.
            </p>
          </div>
          <GoogleSignInButton onClick={onSignIn} compact />
        </div>
      ) : (
        <>
          {/* Status & Token Controls */}
          <div className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                    status?.hasToken
                      ? 'bg-[#34A853]'
                      : 'bg-[#C4C7C5] dark:bg-[#5F6368]'
                  }`}
                />
                <div className="min-w-0">
                  <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                    MCP &amp; REST Source
                  </h2>
                  <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                    {status?.hasToken
                      ? `Token ${status.tokenPreview || 'active'}`
                      : loadingStatus
                        ? 'Checking…'
                        : 'No token yet'}
                    {' · '}
                    {syncedSessions} session{syncedSessions === 1 ? '' : 's'}
                    {' · '}
                    {syncedFiles} file{syncedFiles === 1 ? '' : 's'}
                    {typeof status?.actionsCount === 'number'
                      ? ` · ${status.actionsCount} action${status.actionsCount === 1 ? '' : 's'}`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleSync()}
                  disabled={syncing}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  <span>Sync</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleTest()}
                  disabled={testing}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-50 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{testing ? 'Testing…' : 'Test'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleGenerate()}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-50 cursor-pointer"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>{status?.hasToken ? 'Rotate Token' : 'Generate Token'}</span>
                </button>

                {status?.hasToken && (
                  <button
                    type="button"
                    onClick={() => void handleRevoke()}
                    disabled={busy}
                    aria-label="Revoke token"
                    className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1.5 text-xs font-medium text-[#B3261E] dark:text-[#F2B8B5] hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Revoke</span>
                  </button>
                )}
              </div>
            </div>

            {freshToken && (
              <div className="rounded-2xl border border-[#A8C7FA] dark:border-[#004A77] bg-[#F0F4F9] dark:bg-[#131314] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#041E49] dark:text-[#C2E7FF]">
                    Source Token (shown once)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void copyText('token', freshToken)}
                      className="inline-flex items-center gap-1 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-2.5 py-1 text-[11px] font-medium text-white dark:text-[#062E6F] cursor-pointer"
                    >
                      {copiedKey === 'token' ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      <span>{copiedKey === 'token' ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onDismissFreshToken}
                      className="rounded-full px-2 py-1 text-[11px] text-[#444746] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3] cursor-pointer"
                    >
                      Hide
                    </button>
                  </div>
                </div>
                <code className="block break-all rounded-xl bg-white dark:bg-[#1E1F20] px-3 py-2 font-mono text-[11px] text-[#1F1F1F] dark:text-[#E3E3E3]">
                  {freshToken}
                </code>
              </div>
            )}

            {(feedback || errorMsg) && (
              <p
                role="status"
                className={`text-xs font-medium ${
                  errorMsg
                    ? 'text-[#B3261E] dark:text-[#F2B8B5]'
                    : 'text-[#146C2E] dark:text-[#81C995]'
                }`}
              >
                {errorMsg || feedback}
              </p>
            )}

            {/* Quick Endpoint URLs */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
              {[
                { key: 'mcp', label: 'MCP Endpoint', value: mcpUrl },
                { key: 'openapi', label: 'OpenAPI Schema', value: openApiUrl },
              ].map((ep) => (
                <div
                  key={ep.key}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#E0E3E7] dark:border-[#333537] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-2"
                >
                  <div className="min-w-0">
                    <span className="block text-[10px] font-medium uppercase tracking-wide text-[#747775] dark:text-[#9AA0A6]">
                      {ep.label}
                    </span>
                    <code className="block truncate font-mono text-[11px] text-[#1F1F1F] dark:text-[#E3E3E3]">
                      {ep.value}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText(ep.key, ep.value)}
                    aria-label={`Copy ${ep.label}`}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#444746] dark:text-[#C4C7C5] hover:bg-[#E0E3E7] dark:hover:bg-[#282A2C] cursor-pointer"
                  >
                    {copiedKey === ep.key ? (
                      <Check className="h-3.5 w-3.5 text-[#146C2E] dark:text-[#81C995]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Ready-to-Paste Client Configs */}
          <div className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E0E3E7] dark:border-[#333537] px-4 py-2.5">
              <div className="inline-flex flex-wrap items-center rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F0F4F9] dark:bg-[#131314] p-0.5">
                {(
                  [
                    { id: 'kiro', label: 'Kiro' },
                    { id: 'antigravity', label: 'Antigravity' },
                    { id: 'gemini_cli', label: 'Gemini CLI' },
                    { id: 'openapi', label: 'REST / OpenAPI' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setClientTab(t.id)}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      clientTab === t.id
                        ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                        : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {clientTab === 'kiro' && (
                  <button
                    type="button"
                    onClick={() => setUseKiroEnvVar((prev) => !prev)}
                    className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1 text-[11px] font-medium text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
                  >
                    {useKiroEnvVar ? 'Token: $ENV' : 'Token: Direct'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void copyText(`snippet_${clientTab}`, snippets[clientTab])}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
                >
                  {copiedKey === `snippet_${clientTab}` ? (
                    <Check className="h-3.5 w-3.5 text-[#146C2E] dark:text-[#81C995]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedKey === `snippet_${clientTab}` ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>

            <pre className="overflow-x-auto bg-[#F8FAFD] dark:bg-[#131314] p-4 font-mono text-[11px] leading-relaxed text-[#1F1F1F] dark:text-[#E3E3E3]">
              <code>{snippets[clientTab]}</code>
            </pre>

            <div className="flex flex-wrap items-center gap-1.5 border-t border-[#E0E3E7] dark:border-[#333537] px-4 py-2.5 text-[11px] text-[#444746] dark:text-[#9AA0A6]">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
              <span className="font-medium text-[#1F1F1F] dark:text-[#C4C7C5]">Tools:</span>
              {MCP_TOOL_NAMES.map((tool) => (
                <code
                  key={tool}
                  className="rounded-md bg-[#F0F4F9] dark:bg-[#282A2C] px-1.5 py-0.5 font-mono text-[10px] text-[#1F1F1F] dark:text-[#E3E3E3]"
                >
                  {tool}
                </code>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
