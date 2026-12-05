# MATRIX LLM — Windows Desktop

MATRIX LLM is a Windows desktop chat app that runs Qwen locally on the device. It is packaged with Tauri 2 and uses WebLLM for local inference.

## Alpha build

- Product name: MATRIX LLM
- Initial version: 0.1.0
- Default model: Qwen2.5-0.5B-Instruct, 4-bit MLC
- Approximate first model download: 290 MB (model and runtime downloads may vary)
- Runtime: WebLLM
- Installer: Windows NSIS setup executable
- Model prompts are processed locally; there is no MATRIX inference API key or hosted inference route.

## First launch

1. Install and open MATRIX LLM.
2. Press **Load Qwen**.
3. The app downloads the model assets from Hugging Face and caches them locally.
4. When the model status reads **Model ready**, start chatting.

An internet connection is required for the first model download. After the required assets have been cached, generation runs locally. Clearing Windows app data may require downloading the model again.

## Requirements

- Windows 10 or Windows 11 with the Microsoft WebView2 Runtime.
- A compatible graphics adapter and driver exposing WebGPU.
- Internet access for the initial model download.
- Enough free memory for the model, runtime, and context window.

MATRIX LLM checks WebGPU availability before loading the model and displays an actionable error when it is unavailable. This initial release does not silently switch to a hosted service or CPU inference.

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

The installer is created in `src-tauri/target/release/bundle/nsis/`.

## GitHub publishing

The workflow at `.github/workflows/matrix-llm-windows.yml` supports two paths:

- **Actions → MATRIX LLM Windows → Run workflow** builds a preview installer artifact.
- Pushing a tag such as `matrix-llm-v0.1.0-alpha.1` builds the installer and creates a draft prerelease with the installer attached.

The model weights are intentionally excluded from the installer so users do not have to download a large installer before setup.

## Privacy and licensing

Chat history is stored locally in the app's WebView storage. Prompts are sent to the model running on the user's device. Model files are downloaded from Hugging Face.

The app code uses Tauri and WebLLM. The Qwen model is distributed separately by its upstream publisher; review the upstream model's license and notices before redistributing model files.
