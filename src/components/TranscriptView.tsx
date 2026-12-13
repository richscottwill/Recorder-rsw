import React from 'react';

interface TranscriptViewProps {
  transcript: string;
  interimTranscript?: string;
  activeSpeaker?: string | null;
  emptyText?: string;
  maxHeightClass?: string;
}

const SPEAKER_LINE_REGEX = /^([^:\n]{1,48}):\s+([\s\S]+)$/;

export const TranscriptView: React.FC<TranscriptViewProps> = ({
  transcript,
  interimTranscript = '',
  activeSpeaker = null,
  emptyText = 'No transcript yet.',
  maxHeightClass = 'max-h-[360px]',
}) => {
  const cleanTranscript = transcript.trim();
  const cleanInterim = interimTranscript.trim();

  if (!cleanTranscript && !cleanInterim) {
    return (
      <div className="flex flex-col items-center justify-center py-14 text-center">
        <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">{emptyText}</p>
      </div>
    );
  }

  const blocks = cleanTranscript ? cleanTranscript.split(/\n{2,}/).filter(Boolean) : [];
  let lastSpeaker: string | null = null;

  const parsedBlocks = blocks.map((block) => {
    const match = block.match(SPEAKER_LINE_REGEX);
    if (match) {
      const speaker = match[1].trim();
      const text = match[2].trim();
      lastSpeaker = speaker;
      return { speaker, text };
    }
    return { speaker: null, text: block };
  });

  const showInterimSpeakerHeader =
    Boolean(cleanInterim) && Boolean(activeSpeaker) && activeSpeaker !== lastSpeaker;

  return (
    <div
      className={`rounded-2xl bg-[#F8FAFD] dark:bg-[#131314] border border-[#E0E3E7] dark:border-[#282A2C] p-4 text-sm leading-relaxed text-[#1F1F1F] dark:text-[#E3E3E3] ${maxHeightClass} overflow-y-auto space-y-2.5`}
    >
      {parsedBlocks.map((block, idx) => (
        <p key={idx} className="whitespace-pre-wrap">
          {block.speaker && (
            <span className="font-display font-semibold text-[#0B57D0] dark:text-[#A8C7FA] mr-1.5">
              {block.speaker}:
            </span>
          )}
          <span>{block.text}</span>
          {idx === parsedBlocks.length - 1 && cleanInterim && !showInterimSpeakerHeader && (
            <span className="text-[#747775] dark:text-[#8E918F]"> {cleanInterim}</span>
          )}
        </p>
      ))}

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
