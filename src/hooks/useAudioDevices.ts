import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface AudioDeviceOption {
  deviceId: string;
  label: string;
}

const MIC_STORAGE_KEY = 'recorder_flow_mic_id';
const SPEAKER_STORAGE_KEY = 'recorder_flow_speaker_id';

type SinkableAudioElement = HTMLAudioElement & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

function buildChimeWavBlob(): Blob {
  const sampleRate = 24000;
  const durationSec = 0.55;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const freq = t < 0.22 ? 523.25 : 659.25; // C5 -> E5 pleasant Zoom-style chime
    const env = Math.min(1, t * 40) * Math.exp(-t * 5.2);
    const sample = Math.sin(2 * Math.PI * freq * t) * 0.35 * env;
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export function useAudioDevices() {
  const [microphones, setMicrophones] = useState<AudioDeviceOption[]>([]);
  const [speakers, setSpeakers] = useState<AudioDeviceOption[]>([]);
  const [selectedMicId, setSelectedMicIdState] = useState<string>(() => {
    try {
      return localStorage.getItem(MIC_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [selectedSpeakerId, setSelectedSpeakerIdState] = useState<string>(() => {
    try {
      return localStorage.getItem(SPEAKER_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [supportsSpeakerRouting, setSupportsSpeakerRouting] = useState<boolean>(false);
  const [isTestingSpeaker, setIsTestingSpeaker] = useState<boolean>(false);
  const [isTestingMic, setIsTestingMic] = useState<boolean>(false);
  const [micTestLevel, setMicTestLevel] = useState<number>(0);
  const [deviceError, setDeviceError] = useState<string | null>(null);

  const micTestStreamRef = useRef<MediaStream | null>(null);
  const micTestCtxRef = useRef<AudioContext | null>(null);
  const micTestRafRef = useRef<number | null>(null);

  const refreshDevices = useCallback(async (requestPermission = false) => {
    setDeviceError(null);
    if (!navigator.mediaDevices?.enumerateDevices) return;

    try {
      if (requestPermission && navigator.mediaDevices.getUserMedia) {
        const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        tempStream.getTracks().forEach((t) => t.stop());
      }

      const list = await navigator.mediaDevices.enumerateDevices();
      const mics: AudioDeviceOption[] = [];
      const outs: AudioDeviceOption[] = [];

      list.forEach((d) => {
        if (d.kind === 'audioinput') {
          mics.push({
            deviceId: d.deviceId,
            label: d.label || `Microphone ${mics.length + 1}`,
          });
        } else if (d.kind === 'audiooutput') {
          outs.push({
            deviceId: d.deviceId,
            label: d.label || `Headphones / Speaker ${outs.length + 1}`,
          });
        }
      });

      setMicrophones(mics);
      setSpeakers(outs);

      setSelectedMicIdState((prev) => {
        if (prev && mics.some((m) => m.deviceId === prev)) return prev;
        return mics[0]?.deviceId || '';
      });
      setSelectedSpeakerIdState((prev) => {
        if (prev && outs.some((s) => s.deviceId === prev)) return prev;
        return outs[0]?.deviceId || '';
      });
    } catch (err) {
      setDeviceError(
        err instanceof Error ? err.message : 'Unable to enumerate audio hardware devices.'
      );
    }
  }, []);

  useEffect(() => {
    const testEl = document.createElement('audio') as SinkableAudioElement;
    setSupportsSpeakerRouting(typeof testEl.setSinkId === 'function');

    void refreshDevices(false);
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.addEventListener) return;
    const onChange = () => void refreshDevices(false);
    mediaDevices.addEventListener('devicechange', onChange);
    return () => {
      mediaDevices.removeEventListener('devicechange', onChange);
    };
  }, [refreshDevices]);

  const setSelectedMicId = useCallback((id: string) => {
    setSelectedMicIdState(id);
    try {
      localStorage.setItem(MIC_STORAGE_KEY, id);
    } catch {
      // Ignore storage error
    }
  }, []);

  const setSelectedSpeakerId = useCallback((id: string) => {
    setSelectedSpeakerIdState(id);
    try {
      localStorage.setItem(SPEAKER_STORAGE_KEY, id);
    } catch {
      // Ignore storage error
    }
  }, []);

  const stopMicTest = useCallback(() => {
    if (micTestRafRef.current !== null) {
      cancelAnimationFrame(micTestRafRef.current);
      micTestRafRef.current = null;
    }
    if (micTestCtxRef.current) {
      void micTestCtxRef.current.close().catch(() => undefined);
      micTestCtxRef.current = null;
    }
    if (micTestStreamRef.current) {
      micTestStreamRef.current.getTracks().forEach((t) => t.stop());
      micTestStreamRef.current = null;
    }
    setIsTestingMic(false);
    setMicTestLevel(0);
  }, []);

  useEffect(() => {
    return () => stopMicTest();
  }, [stopMicTest]);

  const toggleMicTest = useCallback(async () => {
    if (isTestingMic) {
      stopMicTest();
      return;
    }
    setDeviceError(null);
    try {
      const constraints: MediaStreamConstraints = {
        audio: selectedMicId ? { deviceId: { exact: selectedMicId } } : true,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      micTestStreamRef.current = stream;

      // Refresh labels now that permission is granted
      void refreshDevices(false);

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      micTestCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const data = new Uint8Array(analyser.fftSize);
      setIsTestingMic(true);

      const tick = () => {
        if (!micTestCtxRef.current) return;
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const n = (data[i] - 128) / 128;
          sum += n * n;
        }
        const rms = Math.sqrt(sum / data.length);
        setMicTestLevel(Math.min(1, rms * 4.5));
        micTestRafRef.current = requestAnimationFrame(tick);
      };
      micTestRafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      stopMicTest();
      setDeviceError(err instanceof Error ? err.message : 'Unable to test selected microphone.');
    }
  }, [isTestingMic, refreshDevices, selectedMicId, stopMicTest]);

  const testSpeaker = useCallback(async () => {
    setDeviceError(null);
    setIsTestingSpeaker(true);
    try {
      const blob = buildChimeWavBlob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url) as SinkableAudioElement;
      if (selectedSpeakerId && typeof audio.setSinkId === 'function') {
        await audio.setSinkId(selectedSpeakerId);
      }
      audio.onended = () => {
        URL.revokeObjectURL(url);
        setIsTestingSpeaker(false);
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        setIsTestingSpeaker(false);
      };
      await audio.play();
    } catch (err) {
      setIsTestingSpeaker(false);
      setDeviceError(
        err instanceof Error ? err.message : 'Unable to play test tone on selected headphones.'
      );
    }
  }, [selectedSpeakerId]);

  const routeAudioElementToSpeaker = useCallback(
    async (el: HTMLAudioElement | null) => {
      if (!el || !selectedSpeakerId) return;
      const sinkEl = el as SinkableAudioElement;
      if (typeof sinkEl.setSinkId === 'function') {
        try {
          await sinkEl.setSinkId(selectedSpeakerId);
        } catch {
          // Fallback to system default output
        }
      }
    },
    [selectedSpeakerId]
  );

  return useMemo(
    () => ({
      microphones,
      speakers,
      selectedMicId,
      selectedSpeakerId,
      setSelectedMicId,
      setSelectedSpeakerId,
      supportsSpeakerRouting,
      isTestingSpeaker,
      isTestingMic,
      micTestLevel,
      deviceError,
      refreshDevices,
      toggleMicTest,
      stopMicTest,
      testSpeaker,
      routeAudioElementToSpeaker,
    }),
    [
      microphones,
      speakers,
      selectedMicId,
      selectedSpeakerId,
      setSelectedMicId,
      setSelectedSpeakerId,
      supportsSpeakerRouting,
      isTestingSpeaker,
      isTestingMic,
      micTestLevel,
      deviceError,
      refreshDevices,
      toggleMicTest,
      stopMicTest,
      testSpeaker,
      routeAudioElementToSpeaker,
    ]
  );
}
