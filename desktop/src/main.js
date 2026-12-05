
import { CreateMLCEngine, prebuiltAppConfig } from "@mlc-ai/web-llm";

const MODEL_ID = "Qwen2.5-0.5B-Instruct-q4f16_1-MLC";
const STORE_KEY = "matrix-qwen-ai-chats-v1";
const SYSTEM_PROMPT = "You are MATRIX LLM, a helpful, clear, friendly AI assistant. Give accurate and useful answers. Be honest about uncertainty. Use concise explanations by default, and provide readable code blocks when useful.";
const $ = id => document.getElementById(id);
const sidebar = $("sidebar"), overlay = $("overlay"), input = $("promptInput");
const sendBtn = $("sendBtn"), conversation = $("conversation");
let engine = null, modelPromise = null, generating = false;

function makeId(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7)}
function readChats(){try{const value=JSON.parse(localStorage.getItem(STORE_KEY)||"[]");return Array.isArray(value)?value:[]}catch{return []}}
let chats = readChats();
let activeId = chats[0]?.id || makeId();
function saveChats(){try{localStorage.setItem(STORE_KEY,JSON.stringify(chats))}catch(error){console.warn("Chat history could not be saved",error)}}
function activeChat(){return chats.find(chat=>chat.id===activeId)}
function createChat(){const chat={id:makeId(),title:"New chat",updated:Date.now(),messages:[]};chats.unshift(chat);activeId=chat.id;saveChats();renderAll();closeSidebar()}
function closeSidebar(){sidebar.classList.remove("open");overlay.classList.remove("show")}
function showLoadingScreen(){const screen=$("loaderScreen");screen.classList.add("visible");screen.setAttribute("aria-hidden","false");$("loaderError").style.display="none";$("continueBtn").hidden=true;$("retryBtn").hidden=true}
function hideLoadingScreen(){const screen=$("loaderScreen");screen.classList.remove("visible");screen.setAttribute("aria-hidden","true")}
function setLoadingProgress(label,percent,detail){$("progressLabel").textContent=label||"Preparing model…";const track=$("progressTrack");if(Number.isFinite(percent)){const value=Math.max(0,Math.min(100,percent));track.classList.remove("indeterminate");$("progressBar").style.transform="none";$("progressBar").style.width=value+"%";$("percentLabel").textContent=Math.round(value)+"%"}else{track.classList.add("indeterminate");$("progressBar").style.width="36%";$("percentLabel").textContent="In progress"}if(detail)$("loaderDetail").textContent=detail}
function onModelProgress(report){
  if(!report||typeof report!=="object")return;
  const text=typeof report.text==="string"?report.text:(typeof report.status==="string"?report.status:"Downloading model files…");
  const raw=typeof report.progress==="number"?report.progress:Number.NaN;
  const percent=Number.isFinite(raw)&&raw>0?(raw<=1?raw*100:raw):null;
  setLoadingProgress(text,percent,text);
}
function setStatus(text,ready){$("statusText").textContent=text;$("statusDot").classList.toggle("ready",Boolean(ready))}
function renderList(){const list=$("chatList");list.replaceChildren();chats.forEach(chat=>{const button=document.createElement("button");button.className="chat-item"+(chat.id===activeId?" active":"");button.textContent=chat.title||"New chat";button.title=button.textContent;button.addEventListener("click",()=>{activeId=chat.id;renderAll();closeSidebar()});list.append(button)})}
function addMessage(role,content){const wrap=document.createElement("article");wrap.className="message "+role;const avatar=document.createElement("div");avatar.className="avatar";avatar.textContent=role==="user"?"YOU":"M";const body=document.createElement("div");body.className="message-body";const label=document.createElement("div");label.className="role";label.textContent=role==="user"?"You":"MATRIX LLM";const text=document.createElement("div");text.className="message-text";text.textContent=content;body.append(label,text);if(role==="assistant"){const tools=document.createElement("div");tools.className="message-tools";const copy=document.createElement("button");copy.className="copy";copy.textContent="Copy";copy.addEventListener("click",async()=>{try{await navigator.clipboard.writeText(text.textContent);copy.textContent="Copied";setTimeout(()=>copy.textContent="Copy",1200)}catch{copy.textContent="Unavailable"}});tools.append(copy);body.append(tools)}wrap.append(avatar,body);conversation.append(wrap);return text}
function renderMessages(){conversation.replaceChildren();const chat=activeChat();const hasMessages=Boolean(chat&&chat.messages.length);$("welcome").style.display=hasMessages?"none":"flex";conversation.style.display=hasMessages?"flex":"none";if(chat)chat.messages.forEach(message=>addMessage(message.role,message.content))}
function renderAll(){renderList();renderMessages()}
async function loadModel(){
  if(engine)return engine;
  if(modelPromise){showLoadingScreen();return modelPromise;}
  showLoadingScreen();
  $("loaderHeading").textContent="Preparing Qwen";
  $("loaderCopy").textContent="Connecting to the local AI engine and checking WebGPU support.";
  setLoadingProgress("Preparing local AI engine",null,"The model package is approximately 290 MB. Closing this panel does not stop the download.");
  $("loadBtn").disabled=false;$("loadBtn").textContent="Show download";setStatus("Loading model",false);
  modelPromise=(async()=>{
    try{
      if(!("gpu" in navigator))throw new Error("WebGPU is not available on this PC. Please use a recent Chrome or Edge browser on a device with WebGPU support.");
      const adapter=await navigator.gpu.requestAdapter();
      if(!adapter)throw new Error("No compatible WebGPU adapter was found. Try a different browser or device.");
      $("loaderHeading").textContent="Loading MATRIX LLM";
      $("loaderCopy").textContent="Downloading the compact Qwen model and preparing it for local chat. Keep this tab open.";
      setLoadingProgress("Connecting to model files",null,"Model: Qwen2.5 0.5B Instruct · MLC 4-bit · approximately 290 MB.");
      
      // IndexedDB avoids the Cache API path that produced Cache.add() network errors.
      const appConfig={...prebuiltAppConfig,cacheBackend:"indexeddb"};
      let lastError;
      for(let attempt=1;attempt<=2;attempt++){
        try{
          if(attempt===2){
            $("loaderHeading").textContent="Retrying model download";
            $("loaderCopy").textContent="The first download was interrupted. MATRIX is retrying the model initialization once.";
            setLoadingProgress("Retrying download",null,"A temporary network interruption may have caused the previous attempt to fail.");
            await new Promise(resolve=>setTimeout(resolve,1200));
          }
          engine=await CreateMLCEngine(MODEL_ID,{initProgressCallback:onModelProgress,appConfig});
          break;
        }catch(loadError){
          lastError=loadError;
          engine=null;
          if(attempt===2)throw lastError;
        }
      }
      setLoadingProgress("Model ready",100,"Qwen has loaded successfully. MATRIX LLM can reuse the locally cached model on your next session.");
      $("loaderHeading").textContent="MATRIX is ready";
      $("loaderCopy").textContent="Your Qwen model is loaded and ready to chat. Your conversations stay on this PC.";
      $("continueBtn").hidden=false;
      $("loadBtn").textContent="Model ready";$("loadBtn").disabled=true;
      setStatus("Model ready",true);
      sendBtn.disabled=!input.value.trim();
      return engine;
    }catch(error){
      console.error("Model loading failed:",error);
      engine=null;modelPromise=null;
      $("loaderHeading").textContent="Couldn't load the model";
      $("loaderCopy").textContent="MATRIX couldn't initialize Qwen on this device.";
      const rawMessage=error&&error.message?error.message:"Unknown loading error.";
      const networkHint=/network|fetch|cache\.add|timeout|load failed/i.test(rawMessage)
        ?" The model download may have been interrupted or blocked by the network. Check your connection, disable download-blocking extensions for this site, and press Try again."
        :" Check WebGPU support and available device memory, then press Try again.";
      $("loaderError").textContent=rawMessage+networkHint;
      $("loaderError").style.display="block";
      $("retryBtn").hidden=false;
      setLoadingProgress("Loading failed",null,"Check WebGPU support and your connection, then retry.");$("percentLabel").textContent="Failed";$("progressTrack").classList.remove("indeterminate");$("progressBar").style.width="0%";
      $("loadBtn").textContent="Try loading again";$("loadBtn").disabled=false;
      setStatus("Load failed",false);
      throw error;
    }
  })();
  return modelPromise;
}
async function sendMessage(text){
  const clean=text.trim();if(!clean||generating)return;
  if(!engine){try{await loadModel();hideLoadingScreen()}catch{return}}
  let chat=activeChat();if(!chat){createChat();chat=activeChat()}
  chat.messages.push({role:"user",content:clean});
  if(chat.messages.length===1)chat.title=clean.length>34?clean.slice(0,34)+"…":clean;
  chat.updated=Date.now();saveChats();renderAll();input.value="";resizeInput();sendBtn.disabled=true;
  generating=true;const assistantNode=addMessage("assistant","");let streamed="";
  const messages=[{role:"system",content:SYSTEM_PROMPT},...chat.messages.slice(-12).map(message=>({role:message.role,content:message.content}))];
  try{
    const stream=await engine.chat.completions.create({messages,temperature:0.7,top_p:0.9,max_tokens:280,stream:true});
    for await(const chunk of stream){
      const delta=chunk?.choices?.[0]?.delta?.content;
      if(typeof delta==="string"&&delta){streamed+=delta;assistantNode.textContent=streamed}
    }
    if(!streamed.trim())streamed="I couldn't produce a response. Please try again.";
    chat.messages.push({role:"assistant",content:streamed});chat.updated=Date.now();saveChats();renderList();
  }catch(error){
    console.error("Generation failed:",error);
    const message="I ran into a generation error. Please try again with a shorter message.";
    assistantNode.textContent=message;chat.messages.push({role:"assistant",content:message});saveChats();
  }finally{generating=false;sendBtn.disabled=!input.value.trim()}
}
function resizeInput(){input.style.height="auto";input.style.height=Math.min(input.scrollHeight,170)+"px"}
$("newChat").addEventListener("click",createChat);
$("loadBtn").addEventListener("click",()=>loadModel().catch(()=>{}));
$("continueBtn").addEventListener("click",hideLoadingScreen);
$("closeLoaderBtn").addEventListener("click",hideLoadingScreen);
$("retryBtn").addEventListener("click",()=>loadModel().catch(()=>{}));
$("sendBtn").addEventListener("click",()=>sendMessage(input.value));
input.addEventListener("input",()=>{resizeInput();sendBtn.disabled=!input.value.trim()||generating});
input.addEventListener("keydown",event=>{if(event.key==="Enter"&&!event.shiftKey){event.preventDefault();sendMessage(input.value)}});
$("menuBtn").addEventListener("click",()=>{sidebar.classList.add("open");overlay.classList.add("show")});
overlay.addEventListener("click",closeSidebar);
document.querySelectorAll("[data-prompt]").forEach(button=>button.addEventListener("click",()=>{input.value=button.dataset.prompt;resizeInput();sendBtn.disabled=false;input.focus()}));
if(!chats.length){chats=[{id:activeId,title:"New chat",updated:Date.now(),messages:[]}];saveChats()}
renderAll();
