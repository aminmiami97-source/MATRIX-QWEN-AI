import { MLCEngine, prebuiltAppConfig, hasModelInCache } from "@mlc-ai/web-llm";

const MODEL_ID = "Qwen2.5-0.5B-Instruct-q4f16_1-MLC";
const MODEL_REPO = "https://huggingface.co/mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC";
const MODEL_CONFIG_URL = MODEL_REPO + "/resolve/main/mlc-chat-config.json?download=true";
const STORE_KEY = "matrix-qwen-ai-chats-v1";
const SYSTEM_PROMPT = "You are MATRIX LLM, a helpful, clear, friendly AI assistant. Give accurate and useful answers. Be honest about uncertainty. Use concise explanations by default, and provide readable code blocks when useful.";
const NO_PROGRESS_TIMEOUT_MS = 120000;
const MAX_LOAD_TIME_MS = 20 * 60 * 1000;
const $ = id => document.getElementById(id);

const sidebar = $("sidebar");
const overlay = $("overlay");
const input = $("promptInput");
const sendBtn = $("sendBtn");
const conversation = $("conversation");

let engine = null;
let modelPromise = null;
let activeLoad = null;
let generating = false;

function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function readChats() {
  try {
    const value = JSON.parse(localStorage.getItem(STORE_KEY) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

let chats = readChats();
let activeId = chats[0]?.id || makeId();

function saveChats() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(chats));
  } catch (error) {
    console.warn("Chat history could not be saved:", error);
  }
}

function activeChat() {
  return chats.find(chat => chat.id === activeId);
}

function closeSidebar() {
  sidebar.classList.remove("open");
  overlay.classList.remove("show");
}

function createChat() {
  const chat = { id: makeId(), title: "New conversation", updated: Date.now(), messages: [] };
  chats.unshift(chat);
  activeId = chat.id;
  saveChats();
  renderAll();
  closeSidebar();
  input.focus();
}

function showLoadingScreen() {
  const screen = $("loaderScreen");
  screen.classList.add("visible");
  screen.setAttribute("aria-hidden", "false");
  $("loaderError").style.display = "none";
  $("continueBtn").hidden = true;
  $("retryBtn").hidden = true;
}

function hideLoadingScreen() {
  const screen = $("loaderScreen");
  screen.classList.remove("visible");
  screen.setAttribute("aria-hidden", "true");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb >= 100 ? mb.toFixed(0) + " MB" : mb.toFixed(1) + " MB";
}

function formatElapsed(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = String(Math.floor(seconds / 60)).padStart(2, "0");
  const remaining = String(seconds % 60).padStart(2, "0");
  return minutes + ":" + remaining;
}

function setStatus(label, state = "idle") {
  $("statusText").textContent = label;
  $("statusDot").classList.toggle("ready", state === "ready");
  $("statusDot").classList.toggle("loading", state === "loading");
}

function setProgress(percent) {
  const track = $("progressTrack");
  const bar = $("progressBar");
  if (Number.isFinite(percent)) {
    const value = Math.max(0, Math.min(100, percent));
    track.classList.remove("indeterminate");
    bar.style.width = value + "%";
    $("percentLabel").textContent = Math.round(value) + "%";
  } else {
    track.classList.add("indeterminate");
    bar.style.width = "32%";
    $("percentLabel").textContent = "Working";
  }
}

function updateLoadingUi(session) {
  if (activeLoad !== session || session.cancelled) return;

  const elapsed = Date.now() - session.startedAt;
  const idle = Date.now() - session.lastActivityAt;
  $("elapsedLabel").textContent = formatElapsed(elapsed) + " elapsed";
  $("downloadedLabel").textContent = formatBytes(session.bytesReceived) + " received";

  if (session.bytesReceived > 0) {
    $("progressLabel").textContent = "Receiving model files";
    if (session.enginePercent === null) setProgress(null);
    $("loaderDetail").textContent =
      "Received " + formatBytes(session.bytesReceived) +
      " from Hugging Face across " + session.fileRequests +
      " model request(s). MATRIX is caching the files locally.";
    return;
  }

  if (idle < 15000) {
    $("progressLabel").textContent = session.stage || "Preparing model";
    $("loaderDetail").textContent = "MATRIX is preparing the local model runtime.";
  } else if (idle < 45000) {
    $("progressLabel").textContent = "Waiting for model activity";
    $("loaderDetail").textContent = "The model runtime has not reported new activity yet. MATRIX is still monitoring the setup.";
  } else {
    $("progressLabel").textContent = "No recent model activity";
    $("loaderDetail").textContent = "MATRIX is waiting for the next model or download update. This attempt will stop automatically if activity does not resume.";
  }
  if (session.enginePercent === null) setProgress(null);
}

function showFailure(error) {
  const message = error instanceof Error ? error.message : String(error || "Unknown error");
  $("loaderHeading").textContent = "Model setup didn't finish";
  $("loaderCopy").textContent = "MATRIX stopped this attempt instead of leaving a loading screen running forever.";
  $("loaderError").textContent = message;
  $("loaderError").style.display = "block";
  $("retryBtn").hidden = false;
  $("continueBtn").hidden = true;
  $("cancelLoadBtn").hidden = true;
  $("progressLabel").textContent = "Setup stopped";
  $("percentLabel").textContent = "Failed";
  $("progressTrack").classList.remove("indeterminate");
  $("progressBar").style.width = "0%";
  setStatus("Load failed");
  $("loadBtn").disabled = false;
  $("loadBtn").innerHTML = "<span>Try again</span><span class=\"load-arrow\">↻</span>";
}

function isModelHost(urlString) {
  try {
    const host = new URL(urlString, window.location.href).hostname.toLowerCase();
    return host === "huggingface.co" ||
      host.endsWith(".huggingface.co") ||
      host.endsWith(".hf.co") ||
      host.includes("xethub");
  } catch {
    return false;
  }
}

/*
 * Track real response-body bytes from Hugging Face and its file CDN.
 * WebLLM still receives the original stream; a tee branch only observes it.
 */
function installDownloadMonitor() {
  if (window.__matrixDownloadMonitorInstalled) return;
  window.__matrixDownloadMonitorInstalled = true;
  const nativeFetch = window.fetch.bind(window);

  window.fetch = async function matrixFetch(input, init) {
    const response = await nativeFetch(input, init);
    const requestUrl = typeof input === "string" ? input : input?.url;

    if (!activeLoad || !isModelHost(requestUrl) || !response.ok || !response.body || typeof response.body.tee !== "function") {
      return response;
    }

    const session = activeLoad;
    const contentLength = Number(response.headers.get("content-length")) || 0;
    const monitorResponse = response.clone();
    const monitorStream = monitorResponse.body;
    session.fileRequests += 1;
    if (contentLength > 0) session.expectedBytes += contentLength;
    session.lastActivityAt = Date.now();

    void (async () => {
      const reader = monitorStream.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (activeLoad !== session || session.cancelled) continue;
          session.bytesReceived += value?.byteLength || 0;
          session.lastActivityAt = Date.now();
          updateLoadingUi(session);
        }
      } catch (error) {
        if (activeLoad === session && !session.cancelled) {
          session.lastNetworkError = error instanceof Error ? error.message : String(error);
        }
      } finally {
        try { reader.releaseLock(); } catch {}
      }
    })();

    return response;
  };
}

function onModelProgress(report) {
  const session = activeLoad;
  if (!session || session.cancelled || !report || typeof report !== "object") return;

  session.lastActivityAt = Date.now();
  const progressText = typeof report.text === "string" ? report.text.trim() : "";
  const rawProgress = typeof report.progress === "number" ? report.progress : Number.NaN;

  if (progressText) {
    session.stage = progressText;
    $("progressLabel").textContent = progressText;
    $("loaderDetail").textContent = progressText;
  }

  if (Number.isFinite(rawProgress)) {
    const pct = rawProgress <= 1 ? rawProgress * 100 : rawProgress;
    session.enginePercent = Math.max(0, Math.min(100, pct));
    setProgress(session.enginePercent);
  } else if (session.bytesReceived === 0) {
    setProgress(null);
  }

  updateLoadingUi(session);
}

function createWatchdog(session) {
  let rejectWatchdog;
  const promise = new Promise((_, reject) => {
    rejectWatchdog = reject;
  });

  const interval = setInterval(() => {
    if (activeLoad !== session || session.cancelled) {
      rejectWatchdog(new Error("Model setup was cancelled."));
      clearInterval(interval);
      return;
    }

    const now = Date.now();
    const idleMs = now - session.lastActivityAt;
    const elapsedMs = now - session.startedAt;

    updateLoadingUi(session);

    if (elapsedMs > MAX_LOAD_TIME_MS) {
      rejectWatchdog(new Error("Model setup exceeded 20 minutes. Check your connection and device compatibility, then retry."));
      clearInterval(interval);
      return;
    }

    if (idleMs > NO_PROGRESS_TIMEOUT_MS) {
      const reason = session.bytesReceived > 0
        ? "No new model data has arrived for 2 minutes. The download appears to have stalled. Check your connection and try again."
        : "No model data started downloading for 2 minutes. Hugging Face or its download CDN may be blocked by the network. Check your connection and try again.";
      rejectWatchdog(new Error(reason));
      clearInterval(interval);
    }
  }, 1000);

  return {
    promise,
    stop: () => clearInterval(interval),
    reject: rejectWatchdog
  };
}

async function checkModelHost() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(MODEL_CONFIG_URL, {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error("Hugging Face returned HTTP " + response.status + " while checking the Qwen model files.");
    }
    const config = await response.json();
    if (!config || typeof config !== "object" || !config.model_type) {
      throw new Error("The Qwen model configuration could not be verified.");
    }
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("Timed out while connecting to Hugging Face. Check your internet connection and try again.");
    }
    if (error instanceof TypeError) {
      throw new Error("MATRIX could not reach Hugging Face. Check your internet connection or network restrictions, then retry.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function stopEngine(engineToStop) {
  if (!engineToStop || typeof engineToStop.unload !== "function") return;
  try {
    await Promise.race([
      engineToStop.unload(),
      new Promise(resolve => setTimeout(resolve, 5000))
    ]);
  } catch (error) {
    console.warn("The model engine did not finish shutting down cleanly:", error);
  }
}

async function cancelModelLoad() {
  const session = activeLoad;
  if (!session) {
    hideLoadingScreen();
    return;
  }

  session.cancelled = true;
  session.watchdog?.reject(new Error("Model setup was cancelled."));
  await stopEngine(session.loadingEngine);

  if (activeLoad === session) activeLoad = null;
  engine = null;
  modelPromise = null;
  $("cancelLoadBtn").hidden = false;
  $("loadBtn").disabled = false;
  $("loadBtn").innerHTML = "<span>Load model</span><span class=\"load-arrow\">↗</span>";
  setStatus("Model not loaded");
  hideLoadingScreen();
}

async function loadModel() {
  if (engine) return engine;
  if (modelPromise) {
    showLoadingScreen();
    return modelPromise;
  }

  showLoadingScreen();
  $("loaderHeading").textContent = "Preparing your AI";
  $("loaderCopy").textContent = "MATRIX is checking WebGPU and testing the model host before loading Qwen.";
  $("loaderError").style.display = "none";
  $("retryBtn").hidden = true;
  $("continueBtn").hidden = true;
  $("cancelLoadBtn").hidden = false;
  $("progressLabel").textContent = "Checking device";
  $("percentLabel").textContent = "Starting";
  $("downloadedLabel").textContent = "0 MB received";
  $("elapsedLabel").textContent = "00:00 elapsed";
  $("loaderDetail").textContent = "Checking WebGPU support and available model files.";
  $("progressTrack").classList.add("indeterminate");
  $("progressBar").style.width = "32%";
  $("loadBtn").disabled = false;
  $("loadBtn").innerHTML = "<span>View progress</span><span class=\"load-arrow\">◌</span>";
  setStatus("Preparing model", "loading");

  const session = {
    startedAt: Date.now(),
    lastActivityAt: Date.now(),
    bytesReceived: 0,
    expectedBytes: 0,
    fileRequests: 0,
    enginePercent: null,
    stage: "Checking device",
    loadingEngine: null,
    cancelled: false,
    watchdog: null
  };
  activeLoad = session;

  const operation = (async () => {
    try {
      if (!window.isSecureContext) {
        throw new Error("The app window is not running in a secure context, which is required for WebGPU.");
      }
      if (!("gpu" in navigator)) {
        throw new Error("WebGPU is not available in this Windows WebView. Update Microsoft Edge WebView2 and your graphics driver, then restart MATRIX LLM.");
      }

      const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
      if (!adapter) {
        throw new Error("Windows did not provide a compatible WebGPU graphics adapter. Update your graphics driver or use a device with WebGPU support.");
      }

      const modelRecord = prebuiltAppConfig.model_list.find(record => record.model_id === MODEL_ID);
      if (!modelRecord) {
        throw new Error("This WebLLM package does not contain the configured Qwen model. Update the app before retrying.");
      }

      const appConfig = { ...prebuiltAppConfig, cacheBackend: "indexeddb" };
      let modelIsCached = false;
      try {
        modelIsCached = await hasModelInCache(MODEL_ID, appConfig);
      } catch (cacheError) {
        console.warn("Could not inspect the local model cache; checking the model host instead:", cacheError);
      }

      if (!modelIsCached) {
        session.stage = "Checking model host";
        session.lastActivityAt = Date.now();
        $("loaderHeading").textContent = "Checking model connection";
        $("loaderCopy").textContent = "Testing access to the Qwen model files before starting the full download.";
        $("progressLabel").textContent = session.stage;
        $("loaderDetail").textContent = "Contacting Hugging Face. This quick check prevents a stalled model download.";
        await checkModelHost();

        if (session.cancelled) throw new Error("Model setup was cancelled.");
      } else {
        session.stage = "Restoring local model";
        session.lastActivityAt = Date.now();
        $("loaderHeading").textContent = "Restoring your local model";
        $("loaderCopy").textContent = "MATRIX found the Qwen model in its local cache. No model download is needed.";
        $("progressLabel").textContent = session.stage;
        $("loaderDetail").textContent = "Loading cached Qwen files from this PC.";
      }

      if (session.cancelled) throw new Error("Model setup was cancelled.");

      if (!modelIsCached) {
        session.stage = "Starting local download";
        $("loaderHeading").textContent = "Loading MATRIX LLM";
        $("loaderCopy").textContent = "The model host is reachable. MATRIX is now downloading the Qwen files and caching them on this PC.";
        $("progressLabel").textContent = session.stage;
        $("loaderDetail").textContent = "Model: Qwen2.5 0.5B Instruct · MLC 4-bit · approximately 290 MB.";
      }

      installDownloadMonitor();
      const loadingEngine = new MLCEngine({
        appConfig,
        initProgressCallback: onModelProgress
      });
      session.loadingEngine = loadingEngine;

      await loadingEngine.reload(MODEL_ID);

      if (session.cancelled || activeLoad !== session) {
        await stopEngine(loadingEngine);
        throw new Error("Model setup was cancelled.");
      }

      engine = loadingEngine;
      session.lastActivityAt = Date.now();
      return engine;
    } catch (error) {
      throw error;
    }
  })();

  session.watchdog = createWatchdog(session);
  modelPromise = Promise.race([operation, session.watchdog.promise])
    .then(async loadedEngine => {
      session.watchdog.stop();
      if (session.cancelled) throw new Error("Model setup was cancelled.");

      engine = loadedEngine;
      activeLoad = null;
      $("loaderHeading").textContent = "Your AI is ready";
      $("loaderCopy").textContent = "Qwen is loaded and running locally. Your conversations stay on this PC.";
      $("progressLabel").textContent = "Model loaded successfully";
      $("percentLabel").textContent = "100%";
      $("progressTrack").classList.remove("indeterminate");
      $("progressBar").style.width = "100%";
      $("downloadedLabel").textContent = formatBytes(session.bytesReceived) + " received";
      $("loaderDetail").textContent = "The model is ready. Future sessions can reuse the local model cache.";
      $("cancelLoadBtn").hidden = true;
      $("retryBtn").hidden = true;
      $("continueBtn").hidden = false;
      $("loadBtn").disabled = true;
      $("loadBtn").innerHTML = "<span>Model ready</span><span class=\"load-arrow\">✓</span>";
      setStatus("Model ready", "ready");
      sendBtn.disabled = !input.value.trim();
      return loadedEngine;
    })
    .catch(async error => {
      session.watchdog.stop();
      if (session.cancelled) return null;

      await stopEngine(session.loadingEngine);
      if (activeLoad === session) activeLoad = null;
      engine = null;
      modelPromise = null;

      if (session.bytesReceived > 0 && !/No new model data|exceeded 20 minutes|cancelled/i.test(error?.message || "")) {
        $("loaderDetail").textContent = "MATRIX received " + formatBytes(session.bytesReceived) + " before the model setup stopped.";
      }
      showFailure(error);
      throw error;
    });

  return modelPromise;
}

function renderList() {
  const list = $("chatList");
  list.replaceChildren();
  chats.forEach(chat => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chat-item" + (chat.id === activeId ? " active" : "");
    button.textContent = chat.title || "New conversation";
    button.title = button.textContent;
    button.addEventListener("click", () => {
      activeId = chat.id;
      renderAll();
      closeSidebar();
    });
    list.append(button);
  });
}

function addMessage(role, content) {
  const wrap = document.createElement("article");
  wrap.className = "message " + role;

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = role === "user" ? "YOU" : "M";

  const body = document.createElement("div");
  body.className = "message-body";

  const label = document.createElement("div");
  label.className = "role";
  label.textContent = role === "user" ? "YOU" : "MATRIX LLM";

  const text = document.createElement("div");
  text.className = "message-text";
  text.textContent = content;
  body.append(label, text);

  if (role === "assistant") {
    const tools = document.createElement("div");
    tools.className = "message-tools";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "copy";
    copy.textContent = "Copy response";
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(text.textContent);
        copy.textContent = "Copied";
        setTimeout(() => copy.textContent = "Copy response", 1200);
      } catch {
        copy.textContent = "Copy unavailable";
      }
    });
    tools.append(copy);
    body.append(tools);
  }

  wrap.append(avatar, body);
  conversation.append(wrap);
  return text;
}

function renderMessages() {
  conversation.replaceChildren();
  const chat = activeChat();
  const hasMessages = Boolean(chat && chat.messages.length);
  $("welcome").style.display = hasMessages ? "none" : "flex";
  conversation.style.display = hasMessages ? "flex" : "none";
  if (chat) chat.messages.forEach(message => addMessage(message.role, message.content));
}

function renderAll() {
  renderList();
  renderMessages();
}

function resizeInput() {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 150) + "px";
}

async function sendMessage(rawText) {
  const clean = rawText.trim();
  if (!clean || generating) return;

  if (!engine) {
    try {
      await loadModel();
      hideLoadingScreen();
    } catch {
      return;
    }
  }

  if (!engine) return;

  let chat = activeChat();
  if (!chat) {
    createChat();
    chat = activeChat();
  }

  chat.messages.push({ role: "user", content: clean });
  if (chat.messages.length === 1) {
    chat.title = clean.length > 34 ? clean.slice(0, 34) + "…" : clean;
  }
  chat.updated = Date.now();
  saveChats();
  renderAll();
  input.value = "";
  resizeInput();
  sendBtn.disabled = true;

  generating = true;
  const assistantNode = addMessage("assistant", "");
  let streamed = "";
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...chat.messages.slice(-12).map(message => ({ role: message.role, content: message.content }))
  ];

  try {
    const stream = await engine.chat.completions.create({
      messages,
      temperature: 0.7,
      top_p: 0.9,
      max_tokens: 320,
      stream: true
    });

    for await (const chunk of stream) {
      const delta = chunk?.choices?.[0]?.delta?.content;
      if (typeof delta === "string" && delta) {
        streamed += delta;
        assistantNode.textContent = streamed;
      }
    }

    if (!streamed.trim()) streamed = "I couldn't produce a response. Please try again.";
    chat.messages.push({ role: "assistant", content: streamed });
    chat.updated = Date.now();
    saveChats();
    renderList();
  } catch (error) {
    console.error("Generation failed:", error);
    const message = "I ran into a generation error. Please try again with a shorter message.";
    assistantNode.textContent = message;
    chat.messages.push({ role: "assistant", content: message });
    saveChats();
  } finally {
    generating = false;
    sendBtn.disabled = !input.value.trim();
  }
}

$("newChat").addEventListener("click", createChat);
$("loadBtn").addEventListener("click", () => loadModel().catch(() => {}));
$("continueBtn").addEventListener("click", hideLoadingScreen);
$("closeLoaderBtn").addEventListener("click", hideLoadingScreen);
$("cancelLoadBtn").addEventListener("click", () => cancelModelLoad().catch(console.error));
$("retryBtn").addEventListener("click", () => {
  modelPromise = null;
  loadModel().catch(() => {});
});
$("sendBtn").addEventListener("click", () => sendMessage(input.value));
input.addEventListener("input", () => {
  resizeInput();
  sendBtn.disabled = !input.value.trim() || generating;
});
input.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    sendMessage(input.value);
  }
});
$("menuBtn").addEventListener("click", () => {
  sidebar.classList.add("open");
  overlay.classList.add("show");
});
overlay.addEventListener("click", closeSidebar);
document.querySelectorAll("[data-prompt]").forEach(button => {
  button.addEventListener("click", () => {
    input.value = button.dataset.prompt;
    resizeInput();
    sendBtn.disabled = false;
    input.focus();
  });
});
document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    createChat();
  }
});

if (!chats.length) {
  chats = [{ id: activeId, title: "New conversation", updated: Date.now(), messages: [] }];
  saveChats();
}
renderAll();
