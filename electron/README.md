# Running Recorder Flow as a Native Electron Desktop App

Recorder Flow works both as an installable desktop PWA in Chrome/Edge and as a native Electron app with OS-level desktop features:

- **Automatic System Audio Loopback**: Capture both your microphone and desktop audio (Zoom, Teams, Slack Huddles, browser calls) seamlessly via `desktopCapturer`.
- **Global Keyboard Shortcuts**:
  - `Cmd/Ctrl + Shift + R` — Start or stop recording from any desktop app
  - `Cmd/Ctrl + Shift + B` — Bookmark a moment without switching windows
- **System Tray & Floating Widget**: Toggle Always-on-Top mode from the Recorder widget or the system tray menu.
- **Native Desktop Notifications**: Get OS notifications when Gemini or Antigravity finishes a background action run.

## Local Setup

1. Install Electron as a local dev dependency on your desktop machine:
   ```bash
   npm install -D electron
   ```
2. Start the Recorder Flow server (with `GEMINI_API_KEY` set in `.env`):
   ```bash
   npm run dev
   ```
3. In a second terminal, launch the Electron desktop app:
   ```bash
   npm run electron:dev
   ```
   Or point Electron directly at your deployed Recorder Flow URL:
   ```bash
   RECORDER_FLOW_URL="https://your-recorder-flow-url" npm run electron:dev
   ```
