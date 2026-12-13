import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  FolderKanban,
  Loader2,
  Mail,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserCheck,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import type { MeetingCategory, RecordingSession, SpeakerProfile } from '../types';
import {
  buildDeterministicSpeakerSummary,
  discoverAllSpeakerNames,
  isGenericSpeakerLabel,
  sanitizeSpeakerName,
} from '../lib/speakerUtils';

interface SpeakersViewProps {
  speakerProfiles: SpeakerProfile[];
  categories: MeetingCategory[];
  recordings: RecordingSession[];
  initialSelectedSpeakerName?: string | null;
  onCreateSpeaker: (
    input: Omit<SpeakerProfile, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>
  ) => Promise<string | null>;
  onUpdateSpeaker: (
    id: string,
    input: Omit<SpeakerProfile, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>
  ) => Promise<void>;
  onDeleteSpeaker: (id: string) => Promise<void>;
  onNavigateToCategory: (categoryId: string) => void;
  onOpenInStudio: (recording: RecordingSession) => void;
  onAutoIdentifyAllTranscripts: () => Promise<{ updatedSessions: number; replacements: number }>;
  onRenameSpeakerGlobally: (
    oldName: string,
    newName: string,
    saveAsAlias: boolean
  ) => Promise<number>;
}

export const SpeakersView: React.FC<SpeakersViewProps> = ({
  speakerProfiles,
  categories,
  recordings,
  initialSelectedSpeakerName,
  onCreateSpeaker,
  onUpdateSpeaker,
  onDeleteSpeaker,
  onNavigateToCategory,
  onOpenInStudio,
  onAutoIdentifyAllTranscripts,
  onRenameSpeakerGlobally,
}) => {
  const discoveredSpeakers = useMemo(
    () => discoverAllSpeakerNames(recordings, categories, speakerProfiles),
    [recordings, categories, speakerProfiles]
  );

  const [selectedName, setSelectedName] = useState<string>(
    () => initialSelectedSpeakerName || discoveredSpeakers[0]?.name || ''
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [creatingNew, setCreatingNew] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Profile form fields
  const [formName, setFormName] = useState('');
  const [formRole, setFormRole] = useState('');
  const [formCompany, setFormCompany] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formAliases, setFormAliases] = useState<string[]>([]);
  const [aliasInput, setAliasInput] = useState('');
  const [formCategoryIds, setFormCategoryIds] = useState<string[]>([]);
  const [formIsSelf, setFormIsSelf] = useState(false);

  // Deterministic batch auto-ID & global rename state
  const [autoIdStatus, setAutoIdStatus] = useState<string | null>(null);
  const [runningAutoId, setRunningAutoId] = useState(false);
  const [mergeTargetName, setMergeTargetName] = useState('');
  const [saveMergedAlias, setSaveMergedAlias] = useState(true);
  const [merging, setMerging] = useState(false);
  const [promiseTab, setPromiseTab] = useState<'both' | 'by_speaker' | 'to_speaker'>('both');

  useEffect(() => {
    if (initialSelectedSpeakerName) {
      setSelectedName(initialSelectedSpeakerName);
      setEditingProfile(false);
      setCreatingNew(false);
    }
  }, [initialSelectedSpeakerName]);

  useEffect(() => {
    if (
      !creatingNew &&
      discoveredSpeakers.length > 0 &&
      !discoveredSpeakers.some((s) => s.name.toLowerCase() === selectedName.toLowerCase())
    ) {
      setSelectedName(discoveredSpeakers[0].name);
    }
  }, [creatingNew, discoveredSpeakers, selectedName]);

  const filteredSpeakers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return discoveredSpeakers;
    return discoveredSpeakers.filter(
      (entry) =>
        entry.name.toLowerCase().includes(q) ||
        entry.profile?.role.toLowerCase().includes(q) ||
        entry.profile?.company.toLowerCase().includes(q) ||
        entry.profile?.email.toLowerCase().includes(q) ||
        entry.profile?.aliases.some((a) => a.toLowerCase().includes(q))
    );
  }, [discoveredSpeakers, searchQuery]);

  const selectedEntry = useMemo(
    () =>
      discoveredSpeakers.find((s) => s.name.toLowerCase() === selectedName.toLowerCase()) || null,
    [discoveredSpeakers, selectedName]
  );

  const selectedProfile = selectedEntry?.profile || null;

  const summary = useMemo(() => {
    if (!selectedEntry) return null;
    return buildDeterministicSpeakerSummary(
      selectedEntry.name,
      selectedEntry.profile,
      recordings,
      categories
    );
  }, [categories, recordings, selectedEntry]);

  const recordingMap = useMemo(
    () => new Map<string, RecordingSession>(recordings.map((r) => [r.id, r])),
    [recordings]
  );

  const openNewSpeakerForm = () => {
    setCreatingNew(true);
    setEditingProfile(false);
    setFormName('');
    setFormRole('');
    setFormCompany('');
    setFormEmail('');
    setFormNotes('');
    setFormAliases([]);
    setAliasInput('');
    setFormCategoryIds([]);
    setFormIsSelf(false);
  };

  const openEditProfileForm = () => {
    if (!selectedEntry) return;
    setCreatingNew(false);
    setEditingProfile(true);
    setFormName(selectedProfile?.name || selectedEntry.name);
    setFormRole(selectedProfile?.role || '');
    setFormCompany(selectedProfile?.company || '');
    setFormEmail(selectedProfile?.email || '');
    setFormNotes(selectedProfile?.notes || '');
    setFormAliases(selectedProfile?.aliases || []);
    setAliasInput('');
    setFormCategoryIds(
      selectedProfile ? selectedProfile.categoryIds : selectedEntry.categoryIds
    );
    setFormIsSelf(Boolean(selectedProfile?.isSelf));
  };

  const handleAddAliasToForm = () => {
    const clean = sanitizeSpeakerName(aliasInput);
    if (!clean) return;
    if (!formAliases.some((a) => a.toLowerCase() === clean.toLowerCase())) {
      setFormAliases((prev) => [...prev, clean].slice(0, 20));
    }
    setAliasInput('');
  };

  const handleToggleFormCategory = (catId: string) => {
    setFormCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
  };

  const handleSaveProfileForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = sanitizeSpeakerName(formName);
    if (!cleanName) return;
    setSaving(true);
    try {
      const payload = {
        name: cleanName,
        role: formRole.trim(),
        company: formCompany.trim(),
        email: formEmail.trim(),
        notes: formNotes.trim(),
        aliases: formAliases,
        categoryIds: formCategoryIds,
        isSelf: formIsSelf,
      };
      if (selectedProfile && !creatingNew) {
        const previousName = selectedProfile.name;
        await onUpdateSpeaker(selectedProfile.id, payload);
        if (previousName.toLowerCase() !== cleanName.toLowerCase()) {
          await onRenameSpeakerGlobally(previousName, cleanName, false);
        }
      } else {
        await onCreateSpeaker(payload);
      }
      setSelectedName(cleanName);
      setCreatingNew(false);
      setEditingProfile(false);
    } finally {
      setSaving(false);
    }
  };

  const handleRunAutoIdentify = async () => {
    setRunningAutoId(true);
    setAutoIdStatus(null);
    try {
      const res = await onAutoIdentifyAllTranscripts();
      setAutoIdStatus(
        res.updatedSessions > 0
          ? `Identified ${res.replacements} speaker label${res.replacements === 1 ? '' : 's'} across ${res.updatedSessions} session${res.updatedSessions === 1 ? '' : 's'}.`
          : 'All transcripts already match configured speaker names and aliases.'
      );
    } finally {
      setRunningAutoId(false);
    }
  };

  const handleMergeRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEntry) return;
    const cleanTarget = sanitizeSpeakerName(mergeTargetName);
    if (!cleanTarget || cleanTarget.toLowerCase() === selectedEntry.name.toLowerCase()) return;
    setMerging(true);
    try {
      const count = await onRenameSpeakerGlobally(
        selectedEntry.name,
        cleanTarget,
        saveMergedAlias
      );
      setMergeTargetName('');
      setSelectedName(cleanTarget);
      setAutoIdStatus(
        `Renamed "${selectedEntry.name}" → "${cleanTarget}" across ${count} session${count === 1 ? '' : 's'}${saveMergedAlias ? ' and saved alias for future auto-ID' : ''}.`
      );
    } finally {
      setMerging(false);
    }
  };

  const showForm = creatingNew || editingProfile;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
      {/* LEFT COLUMN: Speakers Roster */}
      <aside className="lg:col-span-4 rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
            <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              Speakers
            </h2>
          </div>
          <button
            type="button"
            onClick={openNewSpeakerForm}
            className="inline-flex items-center gap-1 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3 py-1 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New</span>
          </button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#747775] dark:text-[#9AA0A6]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search speakers or aliases..."
            className="w-full rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] py-1.5 pl-8.5 pr-3 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
          />
        </div>

        {speakerProfiles.length > 0 && recordings.length > 0 && (
          <button
            type="button"
            disabled={runningAutoId}
            onClick={() => void handleRunAutoIdentify()}
            className="flex w-full items-center justify-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-50 cursor-pointer"
          >
            {runningAutoId ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0B57D0] dark:text-[#A8C7FA]" />
            ) : (
              <Wand2 className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
            )}
            <span>Auto-identify aliases across transcripts</span>
          </button>
        )}

        {autoIdStatus && (
          <p className="text-[11px] text-[#0B57D0] dark:text-[#A8C7FA] leading-snug">
            {autoIdStatus}
          </p>
        )}

        {filteredSpeakers.length === 0 ? (
          <p className="py-6 text-center text-xs text-[#444746] dark:text-[#9AA0A6]">
            No speakers yet. Add a speaker profile or label speakers in a transcript.
          </p>
        ) : (
          <ul className="space-y-1 max-h-[520px] overflow-y-auto">
            {filteredSpeakers.map((entry) => {
              const isSelected =
                !creatingNew && entry.name.toLowerCase() === selectedName.toLowerCase();
              return (
                <li key={entry.name}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedName(entry.name);
                      setCreatingNew(false);
                      setEditingProfile(false);
                      setConfirmDeleteId(null);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-2xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                        : 'text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-display text-xs font-semibold truncate">
                        {entry.name}
                        {entry.profile?.isSelf ? ' (You)' : ''}
                      </p>
                      <p
                        className={`mt-0.5 text-[11px] tabular-nums truncate ${
                          isSelected
                            ? 'text-[#041E49]/80 dark:text-[#C2E7FF]/80'
                            : 'text-[#444746] dark:text-[#9AA0A6]'
                        }`}
                      >
                        {entry.sessionCount}{' '}
                        {entry.sessionCount === 1 ? 'meeting' : 'meetings'} ·{' '}
                        {entry.categoryIds.length}{' '}
                        {entry.categoryIds.length === 1 ? 'category' : 'categories'}
                        {entry.profile?.role ? ` · ${entry.profile.role}` : ''}
                      </p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>

      {/* RIGHT COLUMN: Speaker Detail, Two-Sided Promises, Categories, & Transcripts */}
      <div className="lg:col-span-8 space-y-4">
        {showForm ? (
          <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5">
            <form onSubmit={(e) => void handleSaveProfileForm(e)} className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h1 className="font-display text-base font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                  {creatingNew
                    ? 'New Speaker Profile'
                    : selectedProfile
                      ? `Edit ${selectedProfile.name}`
                      : `Save Profile for ${selectedEntry?.name}`}
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingNew(false);
                    setEditingProfile(false);
                  }}
                  className="text-xs text-[#747775] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3] cursor-pointer"
                >
                  Cancel
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-[#444746] dark:text-[#C4C7C5]">
                    Canonical name *
                  </span>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. John Miller"
                    required
                    autoFocus
                    className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <span className="font-medium text-[#444746] dark:text-[#C4C7C5]">Email</span>
                  <input
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="john@company.com"
                    className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <span className="font-medium text-[#444746] dark:text-[#C4C7C5]">
                    Role / Title
                  </span>
                  <input
                    type="text"
                    value={formRole}
                    onChange={(e) => setFormRole(e.target.value)}
                    placeholder="e.g. Engineering Lead"
                    className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <span className="font-medium text-[#444746] dark:text-[#C4C7C5]">
                    Team / Company
                  </span>
                  <input
                    type="text"
                    value={formCompany}
                    onChange={(e) => setFormCompany(e.target.value)}
                    placeholder="e.g. Core Platform"
                    className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                  />
                </label>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] cursor-pointer">
                <input
                  type="checkbox"
                  checked={formIsSelf}
                  onChange={(e) => setFormIsSelf(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[#C4C7C5] dark:border-[#444746] accent-[#0B57D0] dark:accent-[#A8C7FA]"
                />
                <span>This speaker is me</span>
              </label>

              {/* Deterministic Aliases */}
              <div className="space-y-2 border-t border-[#E0E3E7] dark:border-[#333537] pt-3">
                <div>
                  <span className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                    Auto-Identification Aliases
                  </span>
                  <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                    Any transcript label matching these aliases (e.g. &quot;Speaker 1&quot;, &quot;Johnny&quot;, &quot;J. Miller&quot;) deterministically resolves to this speaker.
                  </p>
                </div>

                {formAliases.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {formAliases.map((alias) => (
                      <span
                        key={alias}
                        className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] pl-2.5 pr-1 py-0.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3]"
                      >
                        <span>{alias}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setFormAliases((prev) => prev.filter((a) => a !== alias))
                          }
                          aria-label={`Remove alias ${alias}`}
                          className="flex h-4 w-4 items-center justify-center rounded-full text-[#747775] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3] cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={aliasInput}
                    onChange={(e) => setAliasInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddAliasToForm();
                      }
                    }}
                    placeholder="Add alias (e.g. Speaker 1, Johnny)"
                    className="flex-1 rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddAliasToForm}
                    disabled={!sanitizeSpeakerName(aliasInput)}
                    className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-45 cursor-pointer"
                  >
                    Add alias
                  </button>
                </div>
              </div>

              {/* Connected Categories */}
              <div className="space-y-2 border-t border-[#E0E3E7] dark:border-[#333537] pt-3">
                <div>
                  <span className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                    Connected Categories
                  </span>
                  <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                    Connecting a category adds this speaker as a regular attendee and enables deterministic category auto-tagging.
                  </p>
                </div>

                {categories.length === 0 ? (
                  <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                    Create a category first to link speakers.
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {categories.map((cat) => {
                      const active = formCategoryIds.includes(cat.id);
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => handleToggleFormCategory(cat.id)}
                          className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                              : 'border border-[#C4C7C5] dark:border-[#444746] text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
                          }`}
                        >
                          {active && <Check className="h-3 w-3" />}
                          <span>{cat.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <label className="block space-y-1 text-xs border-t border-[#E0E3E7] dark:border-[#333537] pt-3">
                <span className="font-medium text-[#444746] dark:text-[#C4C7C5]">Notes</span>
                <textarea
                  rows={3}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="Preferences, working style, key context..."
                  className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-2 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                />
              </label>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreatingNew(false);
                    setEditingProfile(false);
                  }}
                  className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3.5 py-1.5 text-xs font-medium text-[#444746] dark:text-[#C4C7C5] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !sanitizeSpeakerName(formName)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] disabled:opacity-45 cursor-pointer"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Save Speaker</span>
                </button>
              </div>
            </form>
          </section>
        ) : selectedEntry && summary ? (
          <>
            {/* Speaker Profile Header & Stats */}
            <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <h1 className="font-display text-lg font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                    {selectedEntry.name}
                    {selectedProfile?.isSelf ? ' (You)' : ''}
                  </h1>
                  {(selectedProfile?.role || selectedProfile?.company || selectedProfile?.email) ? (
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#444746] dark:text-[#C4C7C5]">
                      {[selectedProfile.role, selectedProfile.company]
                        .filter(Boolean)
                        .join(' · ')}
                      {selectedProfile.email && (
                        <span className="inline-flex items-center gap-1 text-[#0B57D0] dark:text-[#A8C7FA]">
                          {(selectedProfile.role || selectedProfile.company) && (
                            <span aria-hidden="true" className="text-[#747775]">
                              ·
                            </span>
                          )}
                          <Mail className="h-3 w-3" />
                          <span>{selectedProfile.email}</span>
                        </span>
                      )}
                    </p>
                  ) : (
                    <p className="mt-0.5 text-xs text-[#444746] dark:text-[#9AA0A6]">
                      {selectedProfile
                        ? 'Saved speaker profile'
                        : 'Auto-detected from transcripts — save a profile to manage aliases and details.'}
                    </p>
                  )}

                  {selectedProfile?.aliases && selectedProfile.aliases.length > 0 && (
                    <p className="mt-1.5 text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                      Auto-ID aliases: {selectedProfile.aliases.join(', ')}
                    </p>
                  )}

                  {selectedProfile?.notes && (
                    <p className="mt-2 text-xs leading-relaxed text-[#444746] dark:text-[#C4C7C5]">
                      {selectedProfile.notes}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={openEditProfileForm}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer whitespace-nowrap"
                  >
                    {selectedProfile ? (
                      <>
                        <Pencil className="h-3 w-3" />
                        <span>Edit details</span>
                      </>
                    ) : (
                      <>
                        <UserCheck className="h-3.5 w-3.5" />
                        <span>Save profile</span>
                      </>
                    )}
                  </button>

                  {selectedProfile &&
                    (confirmDeleteId === selectedProfile.id ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={async () => {
                            setDeleting(true);
                            try {
                              await onDeleteSpeaker(selectedProfile.id);
                              setConfirmDeleteId(null);
                            } finally {
                              setDeleting(false);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-full bg-[#B3261E] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#8C1D18] disabled:opacity-50 cursor-pointer"
                        >
                          {deleting && <Loader2 className="h-3 w-3 animate-spin" />}
                          <span>Confirm</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1.5 text-xs font-medium text-[#444746] dark:text-[#C4C7C5] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(selectedProfile.id)}
                        aria-label={`Delete ${selectedProfile.name}`}
                        className="inline-flex items-center justify-center rounded-full border border-[#C4C7C5] dark:border-[#444746] p-1.5 text-[#B3261E] dark:text-[#F2B8B5] hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ))}
                </div>
              </div>

              {/* Quick Merge/Rename Banner for Generic or Unmanaged Labels */}
              {(!selectedProfile || isGenericSpeakerLabel(selectedEntry.name)) && (
                <form
                  onSubmit={(e) => void handleMergeRename(e)}
                  className="rounded-2xl border border-[#E0E3E7] dark:border-[#333537] bg-[#F8FAFD] dark:bg-[#131314] p-3 space-y-2"
                >
                  <p className="text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">
                    Rename &quot;{selectedEntry.name}&quot; across all transcripts
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={mergeTargetName}
                      onChange={(e) => setMergeTargetName(e.target.value)}
                      placeholder="Real name (e.g. John)"
                      list="known-speaker-names"
                      className="min-w-[160px] flex-1 rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                    />
                    <datalist id="known-speaker-names">
                      {speakerProfiles.map((sp) => (
                        <option key={sp.id} value={sp.name} />
                      ))}
                    </datalist>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-[#444746] dark:text-[#C4C7C5] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={saveMergedAlias}
                        onChange={(e) => setSaveMergedAlias(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#0B57D0] dark:accent-[#A8C7FA]"
                      />
                      <span>Save alias for auto-ID</span>
                    </label>
                    <button
                      type="submit"
                      disabled={merging || !sanitizeSpeakerName(mergeTargetName)}
                      className="inline-flex items-center gap-1 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] disabled:opacity-45 cursor-pointer"
                    >
                      {merging && <Loader2 className="h-3 w-3 animate-spin" />}
                      <span>Rename all</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Deterministic KPI Row */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 border-t border-[#E0E3E7] dark:border-[#333537] pt-3.5">
                <div className="rounded-xl bg-[#F8FAFD] dark:bg-[#131314] px-3 py-2">
                  <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">Meetings</p>
                  <p className="mt-0.5 font-display text-base font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] tabular-nums">
                    {summary.sessionCount}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F8FAFD] dark:bg-[#131314] px-3 py-2">
                  <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                    Promised by them
                  </p>
                  <p className="mt-0.5 font-display text-base font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] tabular-nums">
                    {summary.promisesBySpeaker.length}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F8FAFD] dark:bg-[#131314] px-3 py-2">
                  <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">Promised to them</p>
                  <p className="mt-0.5 font-display text-base font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] tabular-nums">
                    {summary.promisesToSpeaker.length}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F8FAFD] dark:bg-[#131314] px-3 py-2">
                  <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">Spoken turns</p>
                  <p className="mt-0.5 font-display text-base font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] tabular-nums">
                    {summary.totalTurns}
                  </p>
                </div>
              </div>

              {/* Connected Categories & Recurring Topics */}
              <div className="border-t border-[#E0E3E7] dark:border-[#333537] pt-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-[#444746] dark:text-[#9AA0A6] flex items-center gap-1">
                    <FolderKanban className="h-3.5 w-3.5" />
                    <span>Categories:</span>
                  </span>
                  {summary.connectedCategories.length === 0 ? (
                    <span className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                      Not linked to any category yet.
                    </span>
                  ) : (
                    summary.connectedCategories.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => onNavigateToCategory(cat.id)}
                        className="rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-2.5 py-0.5 text-xs font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:border-[#0B57D0] dark:hover:border-[#A8C7FA] cursor-pointer tabular-nums"
                      >
                        {cat.name}
                        {cat.sessionCount > 0 ? ` (${cat.sessionCount})` : ''}
                      </button>
                    ))
                  )}
                </div>

                {summary.recentTopics.length > 0 && (
                  <p className="text-xs text-[#444746] dark:text-[#C4C7C5]">
                    <span className="text-[11px] font-medium text-[#747775] dark:text-[#9AA0A6] mr-1.5">
                      Topics:
                    </span>
                    {summary.recentTopics
                      .map((t) => (t.count > 1 ? `${t.label} (${t.count})` : t.label))
                      .join(' · ')}
                  </p>
                )}
              </div>
            </section>

            {/* Two-Sided Promises (100% Deterministic Extraction) */}
            <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] flex items-center gap-1.5">
                    <ArrowLeftRight className="h-4 w-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
                    <span>Commitments on Both Sides</span>
                  </h2>
                  <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                    Extracted deterministically from verbatim transcript turns — no AI guessing.
                  </p>
                </div>

                <div className="inline-flex items-center gap-0.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F0F4F9] dark:bg-[#131314] p-0.5">
                  {(
                    [
                      { id: 'both', label: 'Both' },
                      {
                        id: 'by_speaker',
                        label: `By ${summary.speakerName.split(' ')[0]} (${summary.promisesBySpeaker.length})`,
                      },
                      {
                        id: 'to_speaker',
                        label: `To ${summary.speakerName.split(' ')[0]} (${summary.promisesToSpeaker.length})`,
                      },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPromiseTab(tab.id)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        promiseTab === tab.id
                          ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                          : 'text-[#444746] dark:text-[#C4C7C5] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                className={`grid grid-cols-1 gap-4 ${
                  promiseTab === 'both' ? 'md:grid-cols-2' : ''
                }`}
              >
                {(promiseTab === 'both' || promiseTab === 'by_speaker') && (
                  <div className="space-y-2">
                    <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] tabular-nums">
                      Promised by {summary.speakerName} ({summary.promisesBySpeaker.length})
                    </h3>
                    {summary.promisesBySpeaker.length === 0 ? (
                      <p className="rounded-xl border border-[#E0E3E7] dark:border-[#333537] bg-[#F8FAFD] dark:bg-[#131314] p-3 text-xs text-[#444746] dark:text-[#9AA0A6]">
                        No commitments spoken by {summary.speakerName} detected yet.
                      </p>
                    ) : (
                      <ul className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C] rounded-xl border border-[#E0E3E7] dark:border-[#333537]">
                        {summary.promisesBySpeaker.map((item) => {
                          const rec = recordingMap.get(item.sourceSessionId);
                          return (
                            <li key={item.id} className="p-3 text-xs space-y-1">
                              <p className="text-[#1F1F1F] dark:text-[#E3E3E3] leading-relaxed">
                                &ldquo;{item.commitment}&rdquo;
                              </p>
                              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                                <span>
                                  {[
                                    item.timeframe,
                                    item.categoryName,
                                    new Date(item.createdAtMs).toLocaleDateString([], {
                                      month: 'short',
                                      day: 'numeric',
                                    }),
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                                {rec && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenInStudio(rec)}
                                    className="font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:underline cursor-pointer"
                                  >
                                    {item.sourceTitle}
                                  </button>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}

                {(promiseTab === 'both' || promiseTab === 'to_speaker') && (
                  <div className="space-y-2">
                    <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] tabular-nums">
                      Promised to {summary.speakerName} ({summary.promisesToSpeaker.length})
                    </h3>
                    {summary.promisesToSpeaker.length === 0 ? (
                      <p className="rounded-xl border border-[#E0E3E7] dark:border-[#333537] bg-[#F8FAFD] dark:bg-[#131314] p-3 text-xs text-[#444746] dark:text-[#9AA0A6]">
                        No commitments made to {summary.speakerName} detected yet.
                      </p>
                    ) : (
                      <ul className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C] rounded-xl border border-[#E0E3E7] dark:border-[#333537]">
                        {summary.promisesToSpeaker.map((item) => {
                          const rec = recordingMap.get(item.sourceSessionId);
                          return (
                            <li key={item.id} className="p-3 text-xs space-y-1">
                              <p className="text-[11px] font-semibold text-[#0B57D0] dark:text-[#A8C7FA]">
                                {item.speakerName}
                              </p>
                              <p className="text-[#1F1F1F] dark:text-[#E3E3E3] leading-relaxed">
                                &ldquo;{item.commitment}&rdquo;
                              </p>
                              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                                <span>
                                  {[
                                    item.timeframe,
                                    item.categoryName,
                                    new Date(item.createdAtMs).toLocaleDateString([], {
                                      month: 'short',
                                      day: 'numeric',
                                    }),
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                                {rec && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenInStudio(rec)}
                                    className="font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:underline cursor-pointer"
                                  >
                                    {item.sourceTitle}
                                  </button>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              {summary.actionItemsMentioningSpeaker.length > 0 && (
                <div className="border-t border-[#E0E3E7] dark:border-[#333537] pt-3 space-y-1.5">
                  <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                    Action Items Mentioning {summary.speakerName}
                  </h3>
                  <ul className="space-y-1 text-xs text-[#444746] dark:text-[#C4C7C5]">
                    {summary.actionItemsMentioningSpeaker.map((act, idx) => (
                      <li key={idx} className="flex items-start justify-between gap-2">
                        <span>• {act.item}</span>
                        <span className="text-[11px] text-[#747775] dark:text-[#9AA0A6] shrink-0">
                          {act.sourceTitle}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* Speaker's Meeting History */}
            <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] tabular-nums">
                Meetings with {summary.speakerName} ({summary.recentSessions.length})
              </h2>

              {summary.recentSessions.length === 0 ? (
                <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                  No labeled turns found for {summary.speakerName} in saved transcripts yet.
                </p>
              ) : (
                <ul className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C] rounded-2xl border border-[#E0E3E7] dark:border-[#333537]">
                  {summary.recentSessions.map((item) => {
                    const rec = recordingMap.get(item.sessionId);
                    return (
                      <li key={item.sessionId} className="p-3.5 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] truncate">
                              {item.title}
                            </p>
                            <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                              {new Date(item.createdAtMs).toLocaleDateString([], {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                              })}{' '}
                              · {item.turnCount} {item.turnCount === 1 ? 'turn' : 'turns'} ·{' '}
                              {item.wordCount} words
                              {item.categoryName ? ` · ${item.categoryName}` : ''}
                            </p>
                          </div>
                          {rec && (
                            <button
                              type="button"
                              onClick={() => onOpenInStudio(rec)}
                              className="rounded-full bg-[#D3E3FD] dark:bg-[#004A77] px-2.5 py-1 text-[11px] font-medium text-[#041E49] dark:text-[#C2E7FF] hover:opacity-90 cursor-pointer shrink-0"
                            >
                              Open
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-[#444746] dark:text-[#C4C7C5] line-clamp-2">
                          &ldquo;{item.keyExcerpt}&rdquo;
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        ) : (
          <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-8 text-center space-y-2">
            <p className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              Manage Speaker Profiles & Two-Sided Commitments
            </p>
            <p className="text-xs text-[#444746] dark:text-[#9AA0A6] max-w-md mx-auto">
              Create speaker profiles with aliases and linked categories so transcripts automatically identify who spoke and track what was promised on both sides.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={openNewSpeakerForm}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add your first speaker</span>
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
