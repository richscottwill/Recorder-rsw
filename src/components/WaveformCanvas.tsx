import React, { useEffect, useRef } from 'react';

export interface WaveformMarker {
  id: string;
  sampleIndex: number;
  timeLabel: string;
}

interface WaveformCanvasProps {
  levels: number[];
  totalSamples?: number;
  markers?: WaveformMarker[];
  isRecording: boolean;
  isPaused: boolean;
  height?: number;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  levels,
  totalSamples,
  markers = [],
  isRecording,
  isPaused,
  height = 72,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || 360;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.scale(dpr, dpr);

    ctx.clearRect(0, 0, width, height);

    const hasMarkers = markers.length > 0;
    const topBand = hasMarkers ? 18 : 4;
    const waveHeight = Math.max(24, height - topBand - 4);
    const centerY = topBand + waveHeight / 2;

    // Subtle center baseline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, centerY);
    ctx.lineTo(width, centerY);
    ctx.stroke();

    const barWidth = 3;
    const gap = 3;
    const step = barWidth + gap;
    const maxBars = Math.floor(width / step);
    const slice = levels.slice(-maxBars);
    const effectiveTotal = Math.max(levels.length, totalSamples ?? levels.length);
    const windowStart = effectiveTotal - slice.length;
    const leadingEmptyBars = maxBars - slice.length;

    const activeColor = isRecording && !isPaused ? '#EA4335' : isPaused ? '#F59E0B' : '#64748B';

    for (let i = 0; i < maxBars; i++) {
      const sampleIndex = i - leadingEmptyBars;
      const rawLevel = sampleIndex >= 0 ? slice[sampleIndex] : 0.04;
      const clamped = Math.max(0.05, Math.min(1, rawLevel));
      const barHeight = Math.max(4, clamped * (waveHeight - 8));
      const x = i * step;
      const y = centerY - barHeight / 2;

      const isRecent = sampleIndex >= 0;
      ctx.fillStyle = isRecent ? activeColor : 'rgba(255, 255, 255, 0.14)';

      const r = barWidth / 2;
      ctx.beginPath();
      ctx.roundRect(x, y, barWidth, barHeight, r);
      ctx.fill();
    }

    // Draw marked moment vertical pin lines + timestamp tags
    if (hasMarkers) {
      let earlierCount = 0;
      const visibleMarkers: Array<{ x: number; label: string }> = [];

      for (const m of markers) {
        if (m.sampleIndex < windowStart) {
          earlierCount += 1;
          continue;
        }
        const offsetInSlice = m.sampleIndex - windowStart;
        if (offsetInSlice > slice.length) continue;
        const barIdx = Math.min(maxBars - 1, Math.max(0, leadingEmptyBars + offsetInSlice));
        const x = barIdx * step + barWidth / 2;
        visibleMarkers.push({ x, label: m.timeLabel });
      }

      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      ctx.textBaseline = 'middle';

      let minNextTagX = 2;

      if (earlierCount > 0) {
        const overflowText = `+${earlierCount}`;
        const ow = Math.ceil(ctx.measureText(overflowText).width) + 10;
        const oh = 14;
        ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(2, 1, ow, oh, 4);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#FDE68A';
        ctx.fillText(overflowText, 7, 1 + oh / 2);
        minNextTagX = ow + 8;
      }

      for (const vm of visibleMarkers) {
        // Vertical luminous amber pin line across waveform
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(vm.x, topBand - 1);
        ctx.lineTo(vm.x, height - 2);
        ctx.stroke();

        // Top diamond pin head anchored to exact sample x
        ctx.fillStyle = '#FBBF24';
        ctx.beginPath();
        ctx.moveTo(vm.x, topBand - 5);
        ctx.lineTo(vm.x + 3.5, topBand - 1.5);
        ctx.lineTo(vm.x, topBand + 2);
        ctx.lineTo(vm.x - 3.5, topBand - 1.5);
        ctx.closePath();
        ctx.fill();

        // Timestamp tag above pin (clamped & collision-avoidant)
        const textWidth = Math.ceil(ctx.measureText(vm.label).width);
        const tagW = textWidth + 8;
        const tagH = 14;
        const desiredX = vm.x - tagW / 2;
        const tagX = Math.max(minNextTagX, Math.min(width - tagW - 2, desiredX));

        if (tagX + tagW <= width - 1) {
          ctx.fillStyle = 'rgba(19, 19, 20, 0.92)';
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.6)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(tagX, 0.5, tagW, tagH, 4);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#FDE68A';
          ctx.fillText(vm.label, tagX + 4, 0.5 + tagH / 2);
          minNextTagX = tagX + tagW + 4;
        }
      }
    }
  }, [levels, totalSamples, markers, isRecording, isPaused, height]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height: `${height}px` }}
      className="w-full block"
      aria-label="Live audio waveform visualizer"
    />
  );
};
