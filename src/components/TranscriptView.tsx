import React, { useState } from 'react';
import { Check, Pencil, UserPlus, X } from 'lucide-react';
import { parseTranscriptBlocks, sanitizeSpeakerName } from '../lib/speakerUtils';

interface TranscriptViewProps {
  transcript: string;
  interimTranscript?: string;
  activeSpeaker?: string | null;
  emptyText?: string;
  maxHeightClass?: string;
  editable?: boolean;
  availableSpeakers?: string[];
  onRenameSpeaker?: (oldName: string, newName: string) => void;
  onChangeBlockSpeaker?: (blockIndex: number, nextSpeaker: string | null) => void;
}

export const TranscriptView: React.FC<TranscriptViewProps> = ({
  transcript,
  interimTranscript = '',
  activeSpeaker = null,
  emptyText = 'No transcript yet.',
  maxHeightClass = 'max-h-[360px]',
  editable = false,
  availableSpeakers = [],
  onRenameSpeaker,
  onChangeBlockSpeaker,
}) => {
  const [editingBlockIndex, setEditingBlockIndex] = useState<number | null>(null);
  const [draftSpeaker, setDraftSpeaker] = useState('');

  const cleanTranscript = transcript.trim();
  const cleanInterim = interimTranscript.trim();

  if (!cleanTranscript && !cleanInterim) {
    return (
      <div className="flex flex-col items-center justify-center py-14 text-center">
        <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">{emptyText}</p>
      </div>
    );
  }

  const parsedBlocks = parseTranscriptBlocks(cleanTranscript);
  let lastSpeaker: string | null = null;
  for (const b of parsedBlocks) {
    if (b.speaker) lastSpeaker = b.speaker;
  }

  const showInterimSpeakerHeader =
    Boolean(cleanInterim) && Boolean(activeSpeaker) && activeSpeaker !== lastSpeaker;

  const canEdit = Boolean(editable && (onRenameSpeaker || onChangeBlockSpeaker));

  const openEditor = (blockIndex: number, currentSpeaker: string | null) => {
    setEditingBlockIndex(blockIndex);
    setDraftSpeaker(currentSpeaker || '');
  };

  const closeEditor = () => {
    setEditingBlockIndex(null);
    setDraftSpeaker('');
  };

  const commitRenameAll = (oldSpeaker: string, value: string) => {
    const clean = sanitizeSpeakerName(value);
    if (!clean) return;
    onRenameSpeaker?.(oldSpeaker, clean);
    closeEditor();
  };

  const commitSingleBlock = (blockIndex: number, value: string | null) => {
    const clean = value ? sanitizeSpeakerName(value) : null;
    onChangeBlockSpeaker?.(blockIndex, clean);
    closeEditor();
  };

  return (
    <div
      className={`rounded-2xl bg-[#F8FAFD] dark:bg-[#131314] border border-[#E0E3E7] dark:border-[#282A2C] p-4 text-sm leading-relaxed text-[#1F1F1F] dark:text-[#E3E3E3] ${maxHeightClass} overflow-y-auto space-y-2.5`}
    >
      {parsedBlocks.map((block, idx) => {
        const isEditing = canEdit && editingBlockIndex === block.index;
        const quickOptions = availableSpeakers.filter(
          (name) => !block.speaker || name.toLowerCase() !== block.speaker.toLowerCase()
        );

        return (
          <div key={`${block.index}-${block.speaker || 'none'}`} className="group space-y-1.5">
            <p className="whitespace-pre-wrap">
              {block.speaker ? (
                canEdit ? (
                  <button
                    type="button"
                    onClick={() =>
                      isEditing ? closeEditor() : openEditor(block.index, block.speaker)
                    }
                    title={`Edit or rename ${block.speaker}`}
                    className="inline-flex items-center gap-1 font-display font-semibold text-[#0B57D0] dark:text-[#A8C7FA] hover:underline focus:outline-none mr-1.5 cursor-pointer"
                  >
                    <span>{block.speaker}:</span>
                    <Pencil className="h-3 w-3 opacity-0 group-hover:opacity-80 group-focus-within:opacity-80 transition-opacity" />
                  </button>
                ) : (
                  <span className="font-display font-semibold text-[#0B57D0] dark:text-[#A8C7FA] mr-1.5">
                    {block.speaker}:
                  </span>
                )
              ) : (
                canEdit &&
                !isEditing && (
                  <button
                    type="button"
                    onClick={() => openEditor(block.index, activeSpeaker || '')}
                    className="inline-flex items-center gap-1 mr-1.5 text-[11px] font-medium text-[#747775] dark:text-[#9AA0A6] hover:text-[#0B57D0] dark:hover:text-[#A8C7FA] opacity-70 group-hover:opacity-100 transition-opacity cursor-pointer"
                  >
                    <UserPlus className="h-3 w-3" />
                    <span>Label</span>
                  </button>
                )
              )}

              <span>{block.text}</span>
              {idx === parsedBlocks.length - 1 && cleanInterim && !showInterimSpeakerHeader && (
                <span className="text-[#747775] dark:text-[#8E918F]"> {cleanInterim}</span>
              )}
            </p>

            {isEditing && (
              <div className="rounded-xl border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] p-2.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    value={draftSpeaker}
                    onChange={(e) => setDraftSpeaker(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        closeEditor();
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        if (block.speaker && onRenameSpeaker) {
                          commitRenameAll(block.speaker, draftSpeaker);
                        } else if (onChangeBlockSpeaker) {
                          commitSingleBlock(block.index, draftSpeaker);
                        }
                      }
                    }}
                    placeholder="Speaker name (e.g. John)"
                    aria-label="Speaker name"
                    autoFocus
                    className="min-w-[140px] flex-1 rounded-lg border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-2.5 py-1 text-xs text-[#1F1F1F] dark:text-[#E3E3E3] placeholder:text-[#747775] dark:placeholder:text-[#8E918F] focus:border-[#0B57D0] dark:focus:border-[#A8C7FA] focus:outline-none"
                  />

                  {block.speaker && onRenameSpeaker && (
                    <button
                      type="button"
                      disabled={!sanitizeSpeakerName(draftSpeaker)}
                      onClick={() => commitRenameAll(block.speaker!, draftSpeaker)}
                      className="inline-flex items-center gap-1 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-2.5 py-1 text-[11px] font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                    >
                      <Check className="h-3 w-3" />
                      <span>Rename all</span>
                    </button>
                  )}

                  {onChangeBlockSpeaker && (
                    <button
                      type="button"
                      disabled={!sanitizeSpeakerName(draftSpeaker)}
                      onClick={() => commitSingleBlock(block.index, draftSpeaker)}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium disabled:opacity-45 cursor-pointer whitespace-nowrap ${
                        block.speaker && onRenameSpeaker
                          ? 'border border-[#C4C7C5] dark:border-[#444746] text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C]'
                          : 'bg-[#0B57D0] dark:bg-[#A8C7FA] text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD]'
                      }`}
                    >
                      <span>{block.speaker ? 'This turn only' : 'Assign'}</span>
                    </button>
                  )}

                  {block.speaker && onChangeBlockSpeaker && (
                    <button
                      type="button"
                      onClick={() => commitSingleBlock(block.index, null)}
                      className="rounded-full border border-[#C4C7C5] dark:border-[#444746] px-2 py-1 text-[11px] font-medium text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer whitespace-nowrap"
                    >
                      Remove
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={closeEditor}
                    aria-label="Cancel speaker edit"
                    className="flex h-6 w-6 items-center justify-center rounded-full text-[#747775] dark:text-[#9AA0A6] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {quickOptions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[11px] text-[#747775] dark:text-[#9AA0A6] mr-1">
                      Quick fill:
                    </span>
                    {quickOptions.slice(0, 8).map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setDraftSpeaker(name)}
                        className="rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-[#F8FAFD] dark:bg-[#131314] px-2 py-0.5 text-[11px] font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:border-[#0B57D0] dark:hover:border-[#A8C7FA] hover:text-[#0B57D0] dark:hover:text-[#A8C7FA] cursor-pointer"
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}

      {cleanInterim && (parsedBlocks.length === 0 || showInterimSpeakerHeader) && (
        <p className="whitespace-pre-wrap">
          {activeSpeaker && (
            <span className="font-display font-semibold text-[#0B57D0] dark:text-[#A8C7FA] mr-1.5">
              {activeSpeaker}:
            </span>
          )}
          <span className="text-[#747775] dark:text-[#8E918F]">{cleanInterim}</span>
        </p>
      )}
    </div>
  );
};
