# MATRIX LLM — Windows Desktop

MATRIX LLM is a local Windows AI chat application. It uses Tauri 2 for the desktop shell and WebLLM for on-device inference with Qwen2.5-0.5B-Instruct.

## Version 0.1.1 — loader reliability and UI refresh

- Rebuilt the desktop interface with a MATRIX black / graphite / violet visual system.
- Replaced the static-looking loading state with real model-transfer byte monitoring.
- Added a Hugging Face model-host connectivity check before starting the full model setup.
- Added a no-progress timeout so setup cannot remain in an endless loading state.
- Added an explicit Cancel setup action. The loading panel's close button only hides the panel.
- Uses the WebLLM `MLCEngine` class directly so an in-progress load can be unloaded when cancelled or timed out.
- Keeps local IndexedDB caching and Qwen2.5-0.5B-Instruct (4-bit MLC).

## First launch

1. Install and open MATRIX LLM.
2. Select **Load model**.
3. MATRIX checks WebGPU and connectivity to the public model files.
4. The progress panel reports actual bytes received from Hugging Face when the runtime's downloads are visible to the app.
5. When the model is ready, select **Open MATRIX LLM** and start chatting.

The first model download is approximately 290 MB. It is not bundled into the installer. An internet connection is required for the initial download; later launches can reuse cached files.

## Troubleshooting

- **No model data starts:** check that the PC can reach Hugging Face and its file-download host.
- **WebGPU unavailable:** update Windows, Microsoft Edge WebView2, and the graphics driver. The app does not silently switch to cloud inference.
- **Setup becomes idle:** after two minutes without model or runtime activity, MATRIX stops the attempt and displays a retryable error instead of leaving the loading animation running forever.
- **Cancel setup:** stops the current load attempt and returns to the chat screen. Closing the loading panel only hides it; it does not cancel the download.

## Requirements

- Windows 10 or Windows 11 with Microsoft WebView2 Runtime.
- A compatible WebGPU graphics adapter and driver.
- Internet access for the first model download.
- Enough available GPU memory for the Qwen2.5 0.5B model. WebLLM's model catalogue estimates about 945 MB of VRAM for this build.

## Build locally

Install Node.js 22, Rust stable, and the Windows C++ Build Tools.

```powershell
cd desktop
npm install
npx tauri icon src-tauri/icons/app-icon.svg
npm run tauri -- dev
```

Create a Windows installer:

```powershell
npm run tauri -- build --bundles nsis
```

## GitHub Actions

The workflow `.github/workflows/deploy.yml` builds the static website and a Windows NSIS installer when changes are pushed to `main`. The installer is uploaded as the `MATRIX-LLM-Windows-Installer` workflow artifact.

Tagged prereleases can be built through `.github/workflows/matrix-llm-windows.yml` by pushing a tag beginning with `matrix-llm-v`.

## Privacy and licensing

Prompts are passed to the model running locally on the PC. Chat history is stored in the app's local WebView storage. Model files are fetched from Hugging Face. No MATRIX inference API key or hosted chat endpoint is used.

The Qwen model and WebLLM have their own upstream licensing terms; review those notices before redistributing model files.
