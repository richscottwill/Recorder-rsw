import React, { useState } from 'react';
import { Download, Monitor, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#444746] bg-white dark:bg-[#1E1F20] px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E3E3E3] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
      >
        {isInstallable ? (
          <Download className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
        ) : (
          <Monitor className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#A8C7FA]" />
        )}
        <span>{isIOS ? 'Install App' : 'Desktop App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-guide-title"
        >
          <div className="w-full max-w-md rounded-[24px] border border-[#E0E3E7] dark:border-[#333537] bg-white dark:bg-[#1E1F20] p-5 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="install-guide-title" className="font-display text-base font-semibold text-[#1F1F1F] dark:text-[#E3E3E3]">
                  {isIOS ? 'Install on iPhone or iPad' : 'Run Recorder Flow on Desktop'}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-[#444746] dark:text-[#C4C7C5]">
                  Install as a standalone desktop PWA or launch the bundled Electron desktop shell for global hotkeys and system audio loopback.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close installation guide"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#444746] dark:text-[#C4C7C5] hover:bg-[#F0F4F9] dark:hover:bg-[#282A2C] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-3.5 space-y-2 text-xs text-[#444746] dark:text-[#C4C7C5]">
                <li>1. Tap the <strong className="text-[#1F1F1F] dark:text-[#E3E3E3]">Share</strong> icon in Safari&apos;s toolbar.</li>
                <li>2. Scroll down and tap <strong className="text-[#1F1F1F] dark:text-[#E3E3E3]">Add to Home Screen</strong>.</li>
                <li>3. Tap <strong className="text-[#1F1F1F] dark:text-[#E3E3E3]">Add</strong> to launch Recorder Flow standalone.</li>
              </ol>
            ) : (
              <div className="mt-3.5 space-y-3 text-xs text-[#444746] dark:text-[#C4C7C5]">
                <ol className="space-y-1.5">
                  <li>1. Open this app in Chrome, Edge, or Brave on macOS, Windows, or ChromeOS.</li>
                  <li>2. Click the <strong className="text-[#1F1F1F] dark:text-[#E3E3E3]">Install app</strong> icon in the address bar (or menu &gt; <strong className="text-[#1F1F1F] dark:text-[#E3E3E3]">Install page as app</strong>).</li>
                </ol>
                <div className="rounded-2xl bg-[#F0F4F9] dark:bg-[#282A2C] p-3 text-xs text-[#444746] dark:text-[#C4C7C5]">
                  <p className="font-medium text-[#1F1F1F] dark:text-[#E3E3E3]">Native Electron Desktop Shell</p>
                  <p className="mt-1 leading-relaxed">
                    For OS-wide global shortcuts, system tray, floating widget, and automatic desktop audio loopback, run <code className="font-mono text-[#041E49] dark:text-[#A8C7FA]">npm run electron:dev</code> from the project folder.
                  </p>
                </div>
              </div>
            )}

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-5 py-1.5 text-xs font-medium text-white dark:text-[#062E6F] hover:bg-[#0842A0] dark:hover:bg-[#D3E3FD] transition-colors cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>Offline — Cached interface active; Gemini transcription requires connectivity.</span>
    </div>
  );
};
