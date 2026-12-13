import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronUp,
  FolderKanban,
  Loader2,
  Mic,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Tag,
  Trash2,
  User,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import type {
  CategoryBriefing,
  MeetingCategory,
  RecordingSession,
  SpeakerProfile,
} from '../types';
import {
  buildLocalCategoryBriefing,
  extractTranscriptSpeakers,
  sanitizeSpeakerName,
} from '../lib/speakerUtils';
import { TranscriptView } from './TranscriptView';

interface CategoriesViewProps {
  categories: MeetingCategory[];
  recordings: RecordingSession[];
  speakerProfiles: SpeakerProfile[];
  briefings: Record<string, CategoryBriefing>;
  loadingBriefingCategoryId: string | null;
  briefingError: string | null;
  initialSelectedCategoryId?: string | null;
  onCreateCategory: (input: {
    name: string;
    description: string;
    regularAttendees: string[];
  }) => Promise<string | null>;
  onUpdateCategory: (
    id: string,
    input: {
      name: string;
      description: string;
      regularAttendees: string[];
    }
  ) => Promise<void>;
  onDeleteCategory: (id: string) => Promise<void>;
  onTagRecordingCategory: (recordingId: string, categoryId: string) => Promise<void>;
  onGenerateBriefing: (category: MeetingCategory) => Promise<void>;
  onStartRecordingInCategory: (categoryId: string) => void;
  onOpenInStudio: (recording: RecordingSession) => void;
  onRenameSpeakerInRecording: (recordingId: string, oldName: string, newName: string) => void;
  onChangeBlockSpeakerInRecording: (
    recordingId: string,
    blockIndex: number,
    nextSpeaker: string | null
  ) => void;
  onNavigateToSpeaker: (speakerName: string) => void;
  onAutoTagUncategorized?: () => Promise<number>;
}

const UNCATEGORIZED_ID = '__uncategorized__';

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const CategoriesView: React.FC<CategoriesViewProps> = ({
  categories,
  recordings,
  speakerProfiles,
  briefings,
  loadingBriefingCategoryId,
  briefingError,
  initialSelectedCategoryId,
  onCreateCategory,
  onUpdateCategory,
  onDeleteCategory,
  onTagRecordingCategory,
  onGenerateBriefing,
  onStartRecordingInCategory,
  onOpenInStudio,
  onRenameSpeakerInRecording,
  onChangeBlockSpeakerInRecording,
  onNavigateToSpeaker,
  onAutoTagUncategorized,
}) => {
  const [selectedId, setSelectedId] = useState<string>(
    () => initialSelectedCategoryId || categories[0]?.id || UNCATEGORIZED_ID
  );
  const [creatingNew, setCreatingNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newAttendeesText, setNewAttendeesText] = useState('');
  const [savingNew, setSavingNew] = useState(false);

  const [editingSettings, setEditingSettings] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [attendeeInput, setAttendeeInput] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [expandedTranscriptId, setExpandedTranscriptId] = useState<string | null>(null);
  const [assignRecordingId, setAssignRecordingId] = useState('');
  const [checkedBriefingActions, setCheckedBriefingActions] = useState<Record<string, boolean>>({});
  const [autoTagStatus, setAutoTagStatus] = useState<string | null>(null);
  const [autoTagging, setAutoTagging] = useState(false);

  useEffect(() => {
    if (initialSelectedCategoryId) {
      setSelectedId(initialSelectedCategoryId);
    }
  }, [initialSelectedCategoryId]);

  useEffect(() => {
    if (
      selectedId !== UNCATEGORIZED_ID &&
      !categories.some((c) => c.id === selectedId)
    ) {
      setSelectedId(categories[0]?.id || UNCATEGORIZED_ID);
    }
  }, [categories, selectedId]);

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === selectedId) || null,
    [categories, selectedId]
  );

  const recordingsByCategory = useMemo(() => {
    const map = new Map<string, RecordingSession[]>();
    const validIds = new Set(categories.map((c) => c.id));
    for (const c of categories) map.set(c.id, []);
    map.set(UNCATEGORIZED_ID, []);

    for (const rec of recordings) {
      const targetId = rec.categoryId && validIds.has(rec.categoryId) ? rec.categoryId : UNCATEGORIZED_ID;
      map.get(targetId)!.push(rec);
    }
    return map;
  }, [categories, recordings]);

  const activeRecordings = useMemo(() => {
    const list = recordingsByCategory.get(selectedId) || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q) ||
        r.transcript.toLowerCase().includes(q) ||
        r.topics.some((t) => t.toLowerCase().includes(q))
    );
  }, [recordingsByCategory, searchQuery, selectedId]);

  const assignableRecordings = useMemo(() => {
    if (!selectedCategory) return [];
    return recordings.filter((r) => r.categoryId !== selectedCategory.id);
  }, [recordings, selectedCategory]);

  // Unified regular attendees = category.regularAttendees + SpeakerProfiles linked to this category
  const mergedAttendees = useMemo(() => {
    if (!selectedCategory) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    const push = (name: string) => {
      const clean = sanitizeSpeakerName(name);
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(clean);
    };
    for (const a of selectedCategory.regularAttendees) push(a);
    for (const sp of speakerProfiles) {
      if (sp.categoryIds.includes(selectedCategory.id)) push(sp.name);
    }
    return list;
  }, [selectedCategory, speakerProfiles]);

  const quickAddSpeakers = useMemo(() => {
    const existingLower = new Set(mergedAttendees.map((a) => a.toLowerCase()));
    return speakerProfiles
      .filter((sp) => !existingLower.has(sp.name.toLowerCase()))
      .slice(0, 8);
  }, [mergedAttendees, speakerProfiles]);

  // Deterministic briefing immediately available even before AI refresh
  const activeBriefing = useMemo<CategoryBriefing | null>(() => {
    if (!selectedCategory) return null;
    const cached = briefings[selectedCategory.id];
    const catSessions = recordingsByCategory.get(selectedCategory.id) || [];
    if (cached && cached.sessionCount === catSessions.length) {
      return cached;
    }
    return buildLocalCategoryBriefing(selectedCategory, catSessions);
  }, [briefings, recordingsByCategory, selectedCategory]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName) return;
    setSavingNew(true);
    try {
      const attendees = newAttendeesText
        .split(',')
        .map((s) => sanitizeSpeakerName(s))
        .filter(Boolean);
      const createdId = await onCreateCategory({
        name: cleanName,
        description: newDescription.trim(),
        regularAttendees: attendees,
      });
      if (createdId) {
        setSelectedId(createdId);
      }
      setNewName('');
      setNewDescription('');
      setNewAttendeesText('');
      setCreatingNew(false);
    } finally {
      setSavingNew(false);
    }
  };

  const handleOpenEditSettings = () => {
    if (!selectedCategory) return;
    setEditName(selectedCategory.name);
    setEditDescription(selectedCategory.description);
    setEditingSettings(true);
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCategory || !editName.trim()) return;
    setSavingSettings(true);
    try {
      await onUpdateCategory(selectedCategory.id, {
        name: editName.trim(),
        description: editDescription.trim(),
        regularAttendees: mergedAttendees,
      });
      setEditingSettings(false);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAddAttendee = async (rawName: string) => {
    if (!selectedCategory) return;
    const clean = sanitizeSpeakerName(rawName);
    if (!clean) return;
    if (mergedAttendees.some((a) => a.toLowerCase() === clean.toLowerCase())) {
      setAttendeeInput('');
      return;
    }
    const nextAttendees = [...mergedAttendees, clean].slice(0, 25);
    setAttendeeInput('');
    await onUpdateCategory(selectedCategory.id, {
      name: selectedCategory.name,
      description: selectedCategory.description,
      regularAttendees: nextAttendees,
    });
  };

  const handleRemoveAttendee = async (nameToRemove: string) => {
    if (!selectedCategory) return;
    const nextAttendees = mergedAttendees.filter(
      (a) => a.toLowerCase() !== nameToRemove.toLowerCase()
    );
    await onUpdateCategory(selectedCategory.id, {
      name: selectedCategory.name,
      description: selectedCategory.description,
      regularAttendees: nextAttendees,
    });
  };

  const handleRunAutoTag = async () => {
    if (!onAutoTagUncategorized) return;
    setAutoTagging(true);
    setAutoTagStatus(null);
    try {
      const count = await onAutoTagUncategorized();
      setAutoTagStatus(
        count > 0
          ? `Auto-tagged ${count} recording${count === 1 ? '' : 's'} using title & speaker rules.`
          : 'No uncategorized sessions matched category rules yet.'
      );
    } finally {
      setAutoTagging(false);
    }
  };

  const isLoadingBriefing = Boolean(
    selectedCategory && loadingBriefingCategoryId === selectedCategory.id
  );
  const uncategorizedCount = (recordingsByCategory.get(UNCATEGORIZED_ID) || []).length;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
      {/* LEFT COLUMN: Categories List */}
      <aside className="lg:col-span-4 rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderKanban className="h-4 w-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
            <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
              Categories
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setCreatingNew((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3 py-1 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New</span>
          </button>
        </div>

        {creatingNew && (
          <form
            onSubmit={(e) => void handleCreateSubmit(e)}
            className="rounded-2xl border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] p-3 space-y-2.5"
          >
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Category name (e.g. Executive 1:1)"
              required
              autoFocus
              className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
            />
            <input
              type="text"
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="Optional description or keywords"
              className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
            />
            <input
              type="text"
              value={newAttendeesText}
              onChange={(e) => setNewAttendeesText(e.target.value)}
              placeholder="Regular attendees (comma-separated, e.g. John, Sarah)"
              className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setCreatingNew(false)}
                className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingNew || !newName.trim()}
                className="inline-flex items-center gap-1 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3 py-1 text-xs font-medium text-white dark:text-[#062E6F] disabled:opacity-45 cursor-pointer"
              >
                {savingNew && <Loader2 className="h-3 w-3 animate-spin" />}
                <span>Create</span>
              </button>
            </div>
          </form>
        )}

        <ul className="space-y-1">
          {categories.map((cat) => {
            const count = (recordingsByCategory.get(cat.id) || []).length;
            const linkedSpeakerCount = new Set([
              ...cat.regularAttendees.map((a) => a.toLowerCase()),
              ...speakerProfiles
                .filter((sp) => sp.categoryIds.includes(cat.id))
                .map((sp) => sp.name.toLowerCase()),
            ]).size;
            const isSelected = selectedId === cat.id;

            return (
              <li key={cat.id}>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(cat.id);
                    setEditingSettings(false);
                    setConfirmDeleteId(null);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-2xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                      : 'text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-display text-xs font-semibold truncate">{cat.name}</p>
                    <p
                      className={`mt-0.5 text-[11px] tabular-nums ${
                        isSelected
                          ? 'text-[#041E49]/80 dark:text-[#C2E7FF]/80'
                          : 'text-[#444746] dark:text-[#9AA0A6]'
                      }`}
                    >
                      {count} {count === 1 ? 'transcript' : 'transcripts'} · {linkedSpeakerCount}{' '}
                      {linkedSpeakerCount === 1 ? 'attendee' : 'attendees'}
                    </p>
                  </div>
                </button>
              </li>
            );
          })}

          <li className="pt-1.5 border-t border-[#E0E3E7] dark:border-[#333537]">
            <button
              type="button"
              onClick={() => {
                setSelectedId(UNCATEGORIZED_ID);
                setEditingSettings(false);
                setConfirmDeleteId(null);
              }}
              className={`flex w-full items-center justify-between gap-2 rounded-2xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                selectedId === UNCATEGORIZED_ID
                  ? 'bg-[#D3E3FD] text-[#041E49] dark:bg-[#004A77] dark:text-[#C2E7FF]'
                  : 'text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
              }`}
            >
              <div className="min-w-0">
                <p className="font-display text-xs font-semibold">Uncategorized</p>
                <p
                  className={`mt-0.5 text-[11px] tabular-nums ${
                    selectedId === UNCATEGORIZED_ID
                      ? 'text-[#041E49]/80 dark:text-[#C2E7FF]/80'
                      : 'text-[#444746] dark:text-[#9AA0A6]'
                  }`}
                >
                  {uncategorizedCount} {uncategorizedCount === 1 ? 'transcript' : 'transcripts'}
                </p>
              </div>
            </button>
          </li>
        </ul>
      </aside>

      {/* RIGHT COLUMN: Selected Category Workspace */}
      <div className="lg:col-span-8 space-y-4">
        {selectedCategory ? (
          <>
            {/* Category Header + Custom Settings & Regular Attendees */}
            <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <h1 className="font-display text-lg font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                    {selectedCategory.name}
                  </h1>
                  {selectedCategory.description && (
                    <p className="mt-1 text-xs leading-relaxed text-[#444746] dark:text-[#C4C7C5]">
                      {selectedCategory.description}
                    </p>
                  )}
                  <p className="mt-1.5 text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                    {(recordingsByCategory.get(selectedCategory.id) || []).length} transcripts ·{' '}
                    {mergedAttendees.length} regular attendees
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onStartRecordingInCategory(selectedCategory.id)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] cursor-pointer whitespace-nowrap"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    <span>Record here</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleOpenEditSettings}
                    className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                  >
                    <Pencil className="h-3 w-3" />
                    <span>Edit</span>
                  </button>

                  {confirmDeleteId === selectedCategory.id ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={async () => {
                          setDeleting(true);
                          try {
                            await onDeleteCategory(selectedCategory.id);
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
                      onClick={() => setConfirmDeleteId(selectedCategory.id)}
                      aria-label={`Delete ${selectedCategory.name}`}
                      className="inline-flex items-center justify-center rounded-full border border-[#C4C7C5] dark:border-[#444746] p-1.5 text-[#B3261E] dark:text-[#F2B8B5] hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {editingSettings && (
                <form
                  onSubmit={(e) => void handleSaveSettings(e)}
                  className="border-t border-[#E0E3E7] dark:border-[#333537] pt-3.5 space-y-2.5"
                >
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="space-y-1 text-xs">
                      <span className="font-medium text-[#444746] dark:text-[#C4C7C5]">
                        Category name
                      </span>
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        required
                        className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="font-medium text-[#444746] dark:text-[#C4C7C5]">
                        Description & auto-tag keywords
                      </span>
                      <input
                        type="text"
                        value={editDescription}
                        onChange={(e) => setEditDescription(e.target.value)}
                        className="w-full rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingSettings(false)}
                      className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-3 py-1 text-xs font-medium text-[#444746] dark:text-[#C4C7C5] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingSettings || !editName.trim()}
                      className="inline-flex items-center gap-1 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3 py-1 text-xs font-medium text-white dark:text-[#062E6F] disabled:opacity-45 cursor-pointer"
                    >
                      {savingSettings && <Loader2 className="h-3 w-3 animate-spin" />}
                      <span>Save</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Regular Attendees Roster */}
              <div className="border-t border-[#E0E3E7] dark:border-[#333537] pt-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] flex items-center gap-1.5">
                      <Users className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
                      <span>Who generally attends</span>
                    </h2>
                    <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                      Used for one-tap live speaker labels and automatic category tagging. Click any person to open their speaker summary.
                    </p>
                  </div>
                </div>

                {mergedAttendees.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {mergedAttendees.map((person) => (
                      <div
                        key={person}
                        className="inline-flex items-center rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] pl-2.5 pr-1 py-0.5 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => onNavigateToSpeaker(person)}
                          className="inline-flex items-center gap-1 font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:underline cursor-pointer"
                        >
                          <User className="h-3 w-3" />
                          <span>{person}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveAttendee(person)}
                          aria-label={`Remove ${person}`}
                          className="ml-1 flex h-5 w-5 items-center justify-center rounded-full text-[#747775] dark:text-[#9AA0A6] hover:bg-[#E0E3E7] dark:hover:bg-[#333537] hover:text-[#1F1F1F] dark:hover:text-[#E3E3E3] cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                    No regular attendees configured yet.
                  </p>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleAddAttendee(attendeeInput);
                  }}
                  className="flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    value={attendeeInput}
                    onChange={(e) => setAttendeeInput(e.target.value)}
                    placeholder="Add attendee name (e.g. John)"
                    aria-label="Add regular attendee"
                    className="min-w-[180px] flex-1 rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-3 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!sanitizeSpeakerName(attendeeInput)}
                    className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add attendee</span>
                  </button>
                </form>

                {quickAddSpeakers.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[#747775] dark:text-[#9AA0A6]">
                      Link existing speaker:
                    </span>
                    {quickAddSpeakers.map((sp) => (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => void handleAddAttendee(sp.name)}
                        className="rounded-full border border-dashed border-[#C4C7C5] dark:border-[#444746] px-2.5 py-0.5 text-[11px] font-medium text-[#444746] dark:text-[#C4C7C5] hover:border-[#0B57D0] dark:hover:border-[#A8C7FA] hover:text-[#0B57D0] dark:hover:text-[#A8C7FA] cursor-pointer"
                      >
                        + {sp.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Category Briefing: Topics, Action Items, & What Was Promised */}
            <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                    Category Summary & Commitments
                  </h2>
                  <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                    {activeBriefing?.model === 'local-offline'
                      ? 'Deterministic summary from transcripts'
                      : `AI synthesis · Updated ${
                          activeBriefing
                            ? new Date(activeBriefing.generatedAtMs).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''
                        }`}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={
                    isLoadingBriefing ||
                    (recordingsByCategory.get(selectedCategory.id) || []).length === 0
                  }
                  onClick={() => void onGenerateBriefing(selectedCategory)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                >
                  {isLoadingBriefing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0B57D0] dark:text-[#A8C7FA]" />
                  ) : activeBriefing?.model === 'local-offline' ? (
                    <Sparkles className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {isLoadingBriefing
                      ? 'Synthesizing...'
                      : activeBriefing?.model === 'local-offline'
                        ? 'AI Deep Summary'
                        : 'Refresh AI Summary'}
                  </span>
                </button>
              </div>

              {briefingError && (
                <p role="alert" className="text-xs text-[#B3261E] dark:text-[#F2B8B5]">
                  {briefingError}
                </p>
              )}

              {activeBriefing && (
                <div className="space-y-4">
                  {/* Overview & Most Recent Topics */}
                  <div className="space-y-2">
                    <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                      Most Recent Topics & Overview
                    </h3>
                    <p className="text-xs leading-relaxed text-[#444746] dark:text-[#C4C7C5]">
                      {activeBriefing.overview}
                    </p>
                    {activeBriefing.recentTopics.length > 0 && (
                      <p className="text-xs text-[#0B57D0] dark:text-[#A8C7FA] font-medium">
                        {activeBriefing.recentTopics.join(' · ')}
                      </p>
                    )}
                  </div>

                  {/* Consolidated Action Items */}
                  <div className="border-t border-[#E0E3E7] dark:border-[#333537] pt-3.5 space-y-2">
                    <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                      Action Items Discussed ({activeBriefing.actionItems.length})
                    </h3>
                    {activeBriefing.actionItems.length === 0 ? (
                      <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                        No action items recorded in this category yet.
                      </p>
                    ) : (
                      <ul className="space-y-1">
                        {activeBriefing.actionItems.map((act, idx) => {
                          const key = `${selectedCategory.id}-${idx}`;
                          const done = Boolean(checkedBriefingActions[key]);
                          return (
                            <li key={key}>
                              <button
                                type="button"
                                onClick={() =>
                                  setCheckedBriefingActions((prev) => ({
                                    ...prev,
                                    [key]: !prev[key],
                                  }))
                                }
                                className="flex w-full items-start gap-2 rounded-lg py-1 text-left text-xs text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
                              >
                                {done ? (
                                  <CheckSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                                ) : (
                                  <Square className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#747775] dark:text-[#8E918F]" />
                                )}
                                <div className="min-w-0 flex-1">
                                  <span
                                    className={
                                      done ? 'line-through text-[#747775] dark:text-[#8E918F]' : ''
                                    }
                                  >
                                    {act.item}
                                  </span>
                                  {(act.owner || act.sourceTitle) && (
                                    <span className="ml-1.5 text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                                      {[act.owner, act.sourceTitle].filter(Boolean).join(' · ')}
                                    </span>
                                  )}
                                </div>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  {/* What Was Promised */}
                  <div className="border-t border-[#E0E3E7] dark:border-[#333537] pt-3.5 space-y-2">
                    <h3 className="font-display text-xs font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                      What Was Promised ({activeBriefing.promises.length})
                    </h3>
                    {activeBriefing.promises.length === 0 ? (
                      <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                        No explicit commitments detected in this category yet.
                      </p>
                    ) : (
                      <ul className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C] rounded-xl border border-[#E0E3E7] dark:border-[#333537]">
                        {activeBriefing.promises.map((p, idx) => (
                          <li key={idx} className="px-3 py-2.5 text-xs space-y-0.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => onNavigateToSpeaker(p.owner)}
                                className="font-display font-semibold text-[#0B57D0] dark:text-[#A8C7FA] hover:underline cursor-pointer"
                              >
                                {p.owner}
                              </button>
                              <span className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                                {[p.sourceTitle, p.timeframe].filter(Boolean).join(' · ')}
                              </span>
                            </div>
                            <p className="text-[#1F1F1F] dark:text-[#E3E3E3] leading-relaxed">
                              {p.commitment}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </section>
          </>
        ) : (
          /* Uncategorized Header */
          <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="font-display text-lg font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                  Uncategorized Transcripts
                </h1>
                <p className="mt-0.5 text-xs text-[#444746] dark:text-[#9AA0A6]">
                  Assign recordings to a category manually or run deterministic rules based on title keywords and regular attendees.
                </p>
              </div>
              {onAutoTagUncategorized && uncategorizedCount > 0 && (
                <button
                  type="button"
                  disabled={autoTagging}
                  onClick={() => void handleRunAutoTag()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                >
                  {autoTagging ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" />
                  )}
                  <span>Auto-tag by rules</span>
                </button>
              )}
            </div>
            {autoTagStatus && (
              <p className="text-xs text-[#0B57D0] dark:text-[#A8C7FA]">{autoTagStatus}</p>
            )}
          </section>
        )}

        {/* Tagged Transcripts Section */}
        <section className="rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 space-y-3.5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] tabular-nums">
              Transcripts ({activeRecordings.length})
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#747775] dark:text-[#9AA0A6]" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter transcripts..."
                  className="w-full sm:w-48 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] py-1 pl-8 pr-3 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                />
              </div>

              {selectedCategory && assignableRecordings.length > 0 && (
                <div className="inline-flex items-center gap-1.5">
                  <select
                    aria-label="Tag existing session into this category"
                    value={assignRecordingId}
                    onChange={(e) => {
                      const recId = e.target.value;
                      setAssignRecordingId('');
                      if (recId) {
                        void onTagRecordingCategory(recId, selectedCategory.id);
                      }
                    }}
                    className="rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#131314] px-3 py-1 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none cursor-pointer"
                  >
                    <option value="" className="bg-white dark:bg-[#1E1F20]">
                      + Tag existing session...
                    </option>
                    {assignableRecordings.slice(0, 30).map((rec) => (
                      <option key={rec.id} value={rec.id} className="bg-white dark:bg-[#1E1F20]">
                        {rec.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          {activeRecordings.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#444746] dark:text-[#9AA0A6]">
              {selectedCategory
                ? `No transcripts tagged in "${selectedCategory.name}" yet. Tag a session before, during, or after recording.`
                : 'All transcripts are categorized.'}
            </p>
          ) : (
            <ul className="divide-y divide-[#E0E3E7] dark:divide-[#282A2C] rounded-2xl border border-[#E0E3E7] dark:border-[#333537]">
              {activeRecordings.map((rec) => {
                const isExpanded = expandedTranscriptId === rec.id;
                const speakers = extractTranscriptSpeakers(rec.transcript);
                const speakerNames = Array.from(
                  new Set([
                    ...mergedAttendees,
                    ...speakers.map((s) => s.name),
                    ...speakerProfiles.map((p) => p.name),
                  ])
                );

                return (
                  <li key={rec.id} className="p-3.5 space-y-2.5">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <p className="font-display text-sm font-semibold text-[#1F1F1F] dark:text-[#E3E3E3] truncate">
                          {rec.title}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                          <span>
                            {new Date(rec.createdAtMs).toLocaleDateString([], {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatDuration(rec.durationSec)}</span>
                          {speakers.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex flex-wrap items-center gap-1">
                                {speakers.map((sp, i) => (
                                  <React.Fragment key={sp.name}>
                                    {i > 0 && <span>,</span>}
                                    <button
                                      type="button"
                                      onClick={() => onNavigateToSpeaker(sp.name)}
                                      className="font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:underline cursor-pointer"
                                    >
                                      {sp.name}
                                    </button>
                                  </React.Fragment>
                                ))}
                              </span>
                            </>
                          )}
                        </div>
                        {rec.summary && (
                          <p className="mt-1.5 text-xs leading-relaxed text-[#444746] dark:text-[#C4C7C5] line-clamp-2">
                            {rec.summary}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <label className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1 text-[11px] text-[#444746] dark:text-[#C4C7C5]">
                          <Tag className="h-3 w-3 text-[#0B57D0] dark:text-[#A8C7FA]" />
                          <select
                            aria-label={`Category for ${rec.title}`}
                            value={rec.categoryId || ''}
                            onChange={(e) => void onTagRecordingCategory(rec.id, e.target.value)}
                            className="bg-transparent font-medium text-[#1F1F1F] dark:text-[#E3E3E3] focus:outline-none cursor-pointer"
                          >
                            <option value="" className="bg-white dark:bg-[#1E1F20]">
                              Uncategorized
                            </option>
                            {categories.map((c) => (
                              <option key={c.id} value={c.id} className="bg-white dark:bg-[#1E1F20]">
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </label>

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTranscriptId((prev) => (prev === rec.id ? null : rec.id))
                          }
                          className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2.5 py-1 text-[11px] font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
                        >
                          <span>Transcript</span>
                          {isExpanded ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => onOpenInStudio(rec)}
                          className="rounded-full bg-[#D3E3FD] dark:bg-[#004A77] px-2.5 py-1 text-[11px] font-medium text-[#041E49] dark:text-[#C2E7FF] hover:opacity-90 cursor-pointer"
                        >
                          Open
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="pt-1">
                        <TranscriptView
                          transcript={rec.transcript}
                          maxHeightClass="max-h-[260px]"
                          editable
                          availableSpeakers={speakerNames}
                          onRenameSpeaker={(oldName, newName) =>
                            onRenameSpeakerInRecording(rec.id, oldName, newName)
                          }
                          onChangeBlockSpeaker={(blockIdx, nextSpeaker) =>
                            onChangeBlockSpeakerInRecording(rec.id, blockIdx, nextSpeaker)
                          }
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};
