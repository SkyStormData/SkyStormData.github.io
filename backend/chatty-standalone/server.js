"use strict";

/*
 SkyStorm Data connected weather website and Chatty-01 research assistant.
 Requires Node.js 18+. Keep OPENAI_API_KEY in the server environment only.
*/

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");

const CONFIG = {
  port: Number(process.env.PORT || 3000),
  openaiKey: process.env.OPENAI_API_KEY || "",
  openaiModel: process.env.OPENAI_MODEL || "gpt-4.1-mini",
  allowedOrigin: process.env.ALLOWED_ORIGIN || "",
  latitude: Number(process.env.SKYSTORM_LAT || 38.5567),
  longitude: Number(process.env.SKYSTORM_LON || -86.4686),
  chattyImage: path.resolve(process.env.CHATTERY_IMAGE || path.join(__dirname, "chatty-01.png")),
  refreshMilliseconds: 5 * 60 * 1000
};

const SOURCES = {
  spc: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/SPC_wx_outlks/FeatureServer",
  cpc610: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/cpc_6_10_day_outlk/MapServer",
  cpc814: "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/cpc_8_14_day_outlk/MapServer",
  nws: "https://api.weather.gov",
  spcHome: "https://www.spc.noaa.gov/",
  cpcHome: "https://www.cpc.ncep.noaa.gov/products/forecasts/extended_range_outlooks.shtml",
  nwsHome: "https://www.weather.gov/"
};
const STATES = ["IN", "KY", "OH", "IL", "MO", "WV", "PA", "TN", "MS", "MD", "DE"];
const USER_AGENT = "SkyStormData/1.0 (contact: " + (process.env.NWS_CONTACT || "update-this@example.com") + ")";
let weatherCache = null;
let lastSuccessfulRefresh = null;
let lastRefreshAttempt = null;
let refreshError = null;
let refreshInProgress = false;
const rateCounts = new Map();
const RATE_WINDOW = 60_000;
const RATE_LIMIT = 12;

function isoNow() { return new Date().toISOString(); }
function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}
function html(res, status, value) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(value);
}
async function fetchJSON(url, timeout = 20_000) {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/geo+json, application/json" }, signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error("Source returned HTTP " + response.status);
  return response.json();
}
async function readArcGISLayer(base, layerId, label) {
  try {
    const params = new URLSearchParams({ where: "1=1", outFields: "*", returnGeometry: "false", returnExceededLimitFeatures: "true", f: "json" });
    const data = await fetchJSON(base + "/" + layerId + "/query?" + params);
    if (data.error) throw new Error(data.error.message || "ArcGIS query error");
    const features = (data.features || []).map(feature => feature.attributes || {});
    return { label, layerId, status: "available", featureCount: features.length, exceededTransferLimit: Boolean(data.exceededTransferLimit), features, error: null };
  } catch (error) {
    return { label, layerId, status: "unavailable", featureCount: 0, features: [], error: error.message };
  }
}
async function getSPCOutlooks() {
  const definitions = [[1,"Day 1 categorical"],[3,"Day 1 tornado probability"],[5,"Day 1 hail probability"],[7,"Day 1 wind probability"],[9,"Day 2 categorical"],[11,"Day 2 tornado probability"],[13,"Day 2 hail probability"],[15,"Day 2 wind probability"],[17,"Day 3 categorical"],[19,"Day 3 severe probability"],[21,"Day 4 severe probability"],[22,"Day 5 severe probability"],[23,"Day 6 severe probability"],[24,"Day 7 severe probability"],[25,"Day 8 severe probability"]];
  const layers = await Promise.all(definitions.map(([id,label]) => readArcGISLayer(SOURCES.spc,id,label)));
  return { source:"NOAA Storm Prediction Center", sourceURL:SOURCES.spcHome, serviceURL:SOURCES.spc, retrievedAt:isoNow(), timeEnabled:false, updateSchedule:{day1:"01Z, 06Z, 13Z, 16:30Z, 20Z",day2:"06Z, 17Z",day3:"07:30Z, 19:30Z",days4to8:"09Z"}, layers, note:"This feature service is not time-enabled. Retrieval does not establish that a feature is the latest issued outlook. Verify issue and valid attributes and the official SPC product before publishing." };
}
async function getCPCOutlook(base, period) {
  const layers = await Promise.all([[0,period+" temperature outlook"],[1,period+" precipitation outlook"]].map(([id,label])=>readArcGISLayer(base,id,label)));
  return { source:"NOAA Climate Prediction Center", sourceURL:SOURCES.cpcHome, period, retrievedAt:isoNow(), timeEnabled:false, layers, note:"The CPC map service is not time-enabled. Verify forecast dates and issue information in feature attributes and the official CPC product." };
}
async function getNWSAlerts() {
  const results = await Promise.allSettled(STATES.map(state=>fetchJSON(SOURCES.nws+"/alerts/active?area="+state)));
  const byId = new Map();
  const failedStates = [];
  results.forEach((result,index)=>{
    if(result.status==="rejected"){failedStates.push(STATES[index]);return;}
    for(const feature of result.value.features||[]){
      const p=feature.properties||{}; const id=feature.id||p.id;
      if(!id||byId.has(id))continue;
      byId.set(id,{id,event:p.event||"NWS Alert",headline:p.headline||"",description:p.description||"",instruction:p.instruction||"",severity:p.severity||"Unknown",urgency:p.urgency||"Unknown",certainty:p.certainty||"Unknown",area:p.areaDesc||"Area not provided",sender:p.senderName||"National Weather Service",sent:p.sent||null,effective:p.effective||null,onset:p.onset||null,expires:p.expires||null,status:p.status||null,messageType:p.messageType||null,source:"NWS"});
    }
  });
  return {source:"National Weather Service",sourceURL:SOURCES.nwsHome,retrievedAt:isoNow(),statesQueried:STATES,failedStates,alerts:[...byId.values()]};
}
async function getLocalForecast() {
  try {
    const point=await fetchJSON(SOURCES.nws+"/points/"+CONFIG.latitude+","+CONFIG.longitude);
    const props=point.properties||{};
    if(!props.forecast)throw new Error("NWS forecast URL was not supplied.");
    const [forecast,hourly]=await Promise.all([fetchJSON(props.forecast),props.forecastHourly?fetchJSON(props.forecastHourly):Promise.resolve(null)]);
    return {source:"National Weather Service",location:"Paoli, Indiana reference area",coordinates:{latitude:CONFIG.latitude,longitude:CONFIG.longitude},retrievedAt:isoNow(),forecast:forecast.properties?.periods||[],hourly:hourly?.properties?.periods?.slice(0,24)||[]};
  }catch(error){return {source:"National Weather Service",status:"unavailable",error:error.message,retrievedAt:isoNow()};}
}
async function collectWeather() {
  const [spc,cpc610,cpc814,nws,local]=await Promise.all([getSPCOutlooks(),getCPCOutlook(SOURCES.cpc610,"6-10 day"),getCPCOutlook(SOURCES.cpc814,"8-14 day"),getNWSAlerts(),getLocalForecast()]);
  return {product:"SkyStorm Data Connected Weather Feeds",retrievedAt:isoNow(),spc,cpc610,cpc814,nws,local,sources:SOURCES};
}
async function refreshWeather(force=false) {
  if(refreshInProgress)return weatherCache;
  const age=lastSuccessfulRefresh?Date.now()-Date.parse(lastSuccessfulRefresh):Infinity;
  if(!force&&weatherCache&&age<CONFIG.refreshMilliseconds)return weatherCache;
  refreshInProgress=true;lastRefreshAttempt=isoNow();
  try{weatherCache=await collectWeather();lastSuccessfulRefresh=isoNow();refreshError=null;}catch(error){refreshError=error.message;}finally{refreshInProgress=false;}
  return weatherCache;
}
async function currentWeather() {
  const age=lastSuccessfulRefresh?Date.now()-Date.parse(lastSuccessfulRefresh):Infinity;
  if(!weatherCache||age>=CONFIG.refreshMilliseconds)await refreshWeather();
  return weatherCache;
}
const CHATTY_INSTRUCTIONS=`You are Chatty-01, the atmospheric research assistant for SkyStorm Data. Be friendly, calm, professional, clear, and scientifically responsible. Use only supplied retrieved weather data for claims about current conditions, active alerts, outlooks, and valid periods. Never invent observations, warnings, outlook categories, probabilities, valid times, issue times, or source quotations. Distinguish official SPC, CPC, NWS, model guidance, and SkyStorm discussion. Retrieval time is not product issue or valid time. If a layer is unavailable, say so; an empty layer is not automatically proof of zero risk. Do not infer local risk percentages from regional maps or claim a point is within a polygon without reliable spatial testing. Do not claim to have read Pivotal Weather, WDRB, or WAVE content unless included in supplied data. CPC outlooks are probabilities of above-, near-, or below-normal conditions, not deterministic local forecasts. Explain missing information. Direct users to official NWS warnings and local emergency instructions for safety.`;
async function askChatty(question,weather) {
  if(!CONFIG.openaiKey){const error=new Error("Chatty's AI is not activated. Configure OPENAI_API_KEY on the server.");error.statusCode=503;throw error;}
  const response=await fetch("https://api.openai.com/v1/responses",{method:"POST",headers:{Authorization:"Bearer "+CONFIG.openaiKey,"Content-Type":"application/json"},body:JSON.stringify({model:CONFIG.openaiModel,instructions:CHATTY_INSTRUCTIONS,input:[{role:"user",content:[{type:"input_text",text:"Research question:\n"+question+"\n\nConnected weather data:\n"+JSON.stringify(weather)}]}]}),signal:AbortSignal.timeout(60_000)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok){console.error("OpenAI API error",response.status,result.error?.message||"");throw new Error("The AI service could not complete the request. Please try again later.");}
  const answer=(result.output||[]).flatMap(item=>item.content||[]).filter(item=>item.type==="output_text").map(item=>item.text).join("\n").trim();
  if(!answer)throw new Error("The AI service returned no readable answer.");
  return answer;
}

const PAGE = String.raw`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#10243a"><meta name="description" content="SkyStorm Data Atmospheric Awareness, Research and Media."><title>SkyStorm Data | Atmospheric Awareness</title><style>
:root{--navy:#10243a;--navy2:#183b59;--blue:#087ac2;--gold:#d5a744;--ink:#192a3a;--muted:#667789;--paper:#f3f6f9;--white:#fff;--line:#dce4ec;--red:#bd2833}*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;color:var(--ink);background:var(--paper);font:16px/1.55 Arial,Helvetica,sans-serif}header{position:sticky;top:0;z-index:10;background:#fff;border-bottom:3px solid var(--gold);padding:15px 4%;display:flex;justify-content:space-between;align-items:center;gap:15px;flex-wrap:wrap}.brand{color:var(--navy);font-size:1.35rem;font-weight:900;letter-spacing:.05em}.brand small{display:block;color:var(--muted);font-size:.72rem;font-weight:500;letter-spacing:0}nav{display:flex;flex-wrap:wrap;gap:17px}nav a{text-decoration:none;color:var(--navy);font-size:.9rem;font-weight:700}nav a:hover{color:var(--blue)}main{max-width:1320px;margin:auto;padding:24px}.hero{background:linear-gradient(120deg,var(--navy),#174f76);color:white;padding:36px;border-radius:15px;margin-bottom:22px}.hero h1{font-size:clamp(1.8rem,4vw,2.7rem);margin:0 0 8px}.hero p{max-width:780px;margin:0;color:#e0edf7}.grid{display:grid;grid-template-columns:minmax(240px,.8fr) minmax(0,1.8fr);gap:20px;align-items:start}.card{background:white;border:1px solid var(--line);border-radius:13px;padding:20px;margin-bottom:20px;box-shadow:0 4px 18px #152c400b}.card h2{color:var(--navy);margin:0 0 12px;font-size:1.25rem}.chatty{text-align:center}.chatty img{width:100%;max-width:300px;height:auto;display:block;margin:0 auto 10px;object-fit:contain}.small{color:var(--muted);font-size:.84rem}.status{display:inline-block;border-radius:30px;background:#e6f2fa;color:#075b8d;padding:5px 12px;font-size:.75rem;font-weight:800;letter-spacing:.04em}.status.down{background:#fff0dd;color:#87500c}button{border:0;border-radius:8px;padding:11px 15px;background:var(--blue);color:white;font-weight:700;cursor:pointer}button:disabled{opacity:.55;cursor:wait}button.secondary{background:#e9eff5;color:var(--navy)}textarea{width:100%;min-height:90px;padding:12px;border:1px solid #cbd6e1;border-radius:8px;font:inherit}.chatbox{height:290px;overflow:auto;background:#f8fafc;border:1px solid var(--line);border-radius:9px;padding:13px;margin:12px 0}.message{margin:0 0 13px;white-space:pre-wrap;overflow-wrap:anywhere}.message strong{color:var(--navy)}.chat-form{display:grid;gap:9px}.outlook-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}.feed{min-width:0;border:1px solid var(--line);border-radius:9px;padding:13px;overflow-wrap:anywhere}.feed h3{color:var(--navy);margin:0 0 7px;font-size:.98rem}.feed p{margin:5px 0;font-size:.83rem}.feed-error{color:#a21d27}.alert-item{border-left:4px solid var(--red);background:#fff7f7;padding:12px;border-radius:5px;margin:10px 0}.alert-item strong{color:#a21d27}.alert-item p{margin:5px 0;font-size:.88rem}.source-links{display:flex;flex-wrap:wrap;gap:15px}.source-links a{color:#086ba7;font-weight:700}footer{text-align:center;padding:25px;color:var(--muted);font-size:.83rem}hr{border:0;border-top:1px solid var(--line);margin:15px 0}@media(max-width:800px){header{position:relative}.grid{grid-template-columns:1fr}}@media(max-width:520px){main{padding:12px}.hero{padding:22px}.outlook-grid{grid-template-columns:1fr}nav{gap:11px}}
</style></head><body><header><div class="brand">SKYSTORM DATA<small>Atmospheric Awareness • Research • Media</small></div><nav><a href="#home">Home</a><a href="#outlooks">Outlooks</a><a href="#alerts">Alerts</a><a href="#chatty">Chatty-01</a><a href="#sources">Sources</a></nav></header><main id="home"><section class="hero"><h1>Atmospheric Awareness Starts Here.</h1><p>Official weather information, atmospheric research, and responsible weather discussion across the Ohio Valley and beyond.</p></section><div class="grid"><aside><section class="card chatty" id="chatty"><img src="/chatty-01.png" alt="Chatty-01, SkyStorm Data weather bot" onerror="this.hidden=true;document.getElementById('imageMissing').hidden=false"><p id="imageMissing" class="small" hidden>Install the original Chatty-01 image beside server.js as chatty-01.png.</p><h2>Chatty-01</h2><p>SkyStorm Data 24/7 Weather Bot</p><span class="status" id="chattyStatus">MONITORING</span><p class="small">Weather research • Official-source aware</p></section><section class="card"><h2>Network Status</h2><p id="serverStatus">Connecting to SkyStorm server...</p><p class="small" id="lastUpdate">Waiting for first update.</p><button id="refreshButton" class="secondary">Refresh Weather Feeds</button></section></aside><div><section class="card" id="outlooks"><h2>Connected Outlook Center</h2><p class="small">Official SPC severe outlooks and CPC extended-range guidance. Retrieval time is not issue time or valid time.</p><div class="outlook-grid" id="outlookGrid"><div class="feed">Loading official outlook services...</div></div></section><section class="card" id="alerts"><h2>Active NWS Alerts</h2><div id="alertsList"><p class="small">Retrieving alerts...</p></div></section><section class="card"><h2>Paoli Area NWS Forecast</h2><div id="localForecast"><p class="small">Retrieving local forecast...</p></div></section><section class="card"><h2>Research Desk | Chat with Chatty</h2><p class="small">Ask about retrieved SPC/CPC outlooks, NWS alerts, and the local NWS forecast.</p><div class="chatbox" id="chatBox" aria-live="polite"><p class="message"><strong>Chatty-01:</strong> Monitoring the connected weather feeds. What would you like to research?</p></div><form class="chat-form" id="chatForm"><textarea id="question" maxlength="4000" required placeholder="Ask Chatty about the latest outlooks..."></textarea><button id="sendButton" type="submit">Ask Chatty</button></form><p class="small" id="chatStatus">Checking AI connection...</p></section></div></div><section class="card" id="sources"><h2>Official and Reference Sources</h2><div class="source-links"><a href="https://www.spc.noaa.gov/" target="_blank" rel="noopener">SPC</a><a href="https://www.cpc.ncep.noaa.gov/products/forecasts/extended_range_outlooks.shtml" target="_blank" rel="noopener">CPC</a><a href="https://www.weather.gov/" target="_blank" rel="noopener">NWS</a><a href="https://www.pivotalweather.com/" target="_blank" rel="noopener">Pivotal Weather</a><a href="https://www.wave3.com/weather/" target="_blank" rel="noopener">WAVE Weather</a><a href="https://www.wdrb.com/weather/" target="_blank" rel="noopener">WDRB Weather</a></div><p class="small">Pivotal Weather, WAVE, and WDRB are analyst-reference links. Their page content is not automatically retrieved.</p></section></main><footer>SkyStorm Data Atmospheric Awareness, Research &amp; Media LLC<br>Weather information can change. Follow official NWS warnings and instructions.</footer><script>
const el=id=>document.getElementById(id);function readableTime(value){if(!value)return"Not supplied";const date=new Date(value);return Number.isNaN(date.getTime())?String(value):date.toLocaleString()}function addMessage(who,text){const p=document.createElement("p");p.className="message";const strong=document.createElement("strong");strong.textContent=who+": ";p.append(strong,document.createTextNode(text));el("chatBox").appendChild(p);el("chatBox").scrollTop=el("chatBox").scrollHeight}function addFeedText(parent,label,value){const p=document.createElement("p");p.textContent=label+": "+(value===null||value===undefined||value===""?"Not supplied":String(value));parent.appendChild(p)}function renderLayer(layer){const card=document.createElement("div");card.className="feed";const h=document.createElement("h3");h.textContent=layer.label||"Outlook layer";card.appendChild(h);addFeedText(card,"Status",layer.status);addFeedText(card,"Features retrieved",layer.featureCount);if(layer.error){const p=document.createElement("p");p.className="feed-error";p.textContent=layer.error;card.appendChild(p)}if(layer.features&&layer.features.length){const attrs=layer.features[0];Object.keys(attrs).filter(key=>/issue|valid|expire|forecast|start_date|end_date|fcst_date|category|cat|prob|dn|label/i.test(key)).slice(0,7).forEach(key=>addFeedText(card,key,attrs[key]))}return card}function renderOutlooks(data){const grid=el("outlookGrid");grid.replaceChildren();if(!data){grid.textContent="No weather data is currently available.";return}[["SPC Day 1-8 Outlooks",data.spc],["CPC 6-10 Day",data.cpc610],["CPC 8-14 Day",data.cpc814]].forEach(([name,group])=>{if(!group)return;const header=document.createElement("div");header.className="feed";const h=document.createElement("h3");h.textContent=name;header.appendChild(h);addFeedText(header,"Retrieved",readableTime(group.retrievedAt));if(group.updateSchedule)addFeedText(header,"SPC update schedule",Object.entries(group.updateSchedule).map(([key,value])=>key+": "+value).join(" | "));const note=document.createElement("p");note.className="small";note.textContent=group.note||"";header.appendChild(note);grid.appendChild(header);(group.layers||[]).forEach(layer=>grid.appendChild(renderLayer(layer)))});el("lastUpdate").textContent="Last successful retrieval: "+readableTime(data.retrievedAt)}function renderAlerts(nws){const box=el("alertsList");box.replaceChildren();const alerts=nws?.alerts||[];if(!alerts.length){const p=document.createElement("p");p.textContent=nws?.failedStates?.length?"No alerts returned. Some state queries failed: "+nws.failedStates.join(", "):"No active alerts returned by the NWS query for selected states.";box.appendChild(p);return}alerts.forEach(alert=>{const item=document.createElement("div");item.className="alert-item";const title=document.createElement("strong");title.textContent=alert.event||"NWS Alert";item.appendChild(title);addFeedText(item,"Affected area",alert.area);addFeedText(item,"Severity",alert.severity);addFeedText(item,"Effective",readableTime(alert.effective));addFeedText(item,"Expires",readableTime(alert.expires));if(alert.headline)addFeedText(item,"Headline",alert.headline);if(alert.instruction)addFeedText(item,"Instructions",alert.instruction);box.appendChild(item)})}function renderLocal(local){const box=el("localForecast");box.replaceChildren();if(!local||local.status==="unavailable"){box.textContent=local?.error||"Local forecast unavailable.";return}const periods=local.forecast||[];if(!periods.length){box.textContent="No forecast periods returned.";return}periods.slice(0,6).forEach(period=>{const p=document.createElement("p");p.textContent=period.name+": "+period.temperature+"°"+period.temperatureUnit+", "+period.shortForecast+(period.windSpeed?", wind "+period.windSpeed:"");box.appendChild(p)});const stamp=document.createElement("p");stamp.className="small";stamp.textContent="Retrieved: "+readableTime(local.retrievedAt);box.appendChild(stamp)}async function loadWeather(){el("serverStatus").textContent="Retrieving official feeds...";try{const response=await fetch("/api/outlooks",{cache:"no-store"});const result=await response.json();if(!response.ok)throw Error(result.error||"Weather feed unavailable.");renderOutlooks(result.data);renderAlerts(result.data?.nws);renderLocal(result.data?.local);el("serverStatus").textContent="Weather server connected.";el("chattyStatus").textContent="MONITORING";el("chattyStatus").className="status"}catch(error){el("serverStatus").textContent="Feed connection issue: "+error.message;el("chattyStatus").textContent="FEED CONNECTION ISSUE";el("chattyStatus").className="status down"}}el("refreshButton").addEventListener("click",async()=>{const button=el("refreshButton");button.disabled=true;button.textContent="Refreshing...";try{const response=await fetch("/api/refresh",{method:"POST"});const result=await response.json();if(!response.ok)throw Error(result.error||"Refresh failed.");renderOutlooks(result.data);renderAlerts(result.data?.nws);renderLocal(result.data?.local);el("serverStatus").textContent="Manual refresh completed."}catch(error){el("serverStatus").textContent=error.message}finally{button.disabled=false;button.textContent="Refresh Weather Feeds"}});el("chatForm").addEventListener("submit",async event=>{event.preventDefault();const question=el("question").value.trim();if(!question)return;addMessage("You",question);el("question").value="";el("sendButton").disabled=true;el("chatStatus").textContent="Chatty is researching...";try{const response=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({question})});const result=await response.json();if(!response.ok)throw Error(result.error||"Chat connection failed.");addMessage("Chatty-01",result.answer);el("chatStatus").textContent="Research data retrieved: "+readableTime(result.retrievedAt)}catch(error){addMessage("System",error.message);el("chatStatus").textContent="Chat service unavailable."}finally{el("sendButton").disabled=false}});async function checkHealth(){try{const response=await fetch("/health",{cache:"no-store"});const health=await response.json();el("chatStatus").textContent=health.aiConfigured?"AI connection configured.":"Weather feeds can operate. AI chat needs a server-side API key."}catch{el("chatStatus").textContent="Server health check unavailable."}}loadWeather();checkHealth();setInterval(loadWeather,5*60*1000);
</script></body></html>`;

function originAllowed(req, origin) {
  if (!origin) return true;
  const allowed = CONFIG.allowedOrigin.split(",").map(value => value.trim()).filter(Boolean);
  if (allowed.includes(origin)) return true;
  // Permit same-origin browser requests even if ALLOWED_ORIGIN is unset.
  const host = req.headers.host;
  return Boolean(host && (origin === "http://" + host || origin === "https://" + host));
}
function readBody(req, maxBytes = 12000) {
  return new Promise((resolve, reject) => {
    let body = "";
    let total = 0;
    let settled = false;
    req.on("data", chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        const error = new Error("Request body too large."); error.statusCode = 413; reject(error); req.resume(); return;
      }
      body += chunk.toString("utf8");
    });
    req.on("end", () => { if (!settled) resolve(body); });
    req.on("error", error => { if (!settled) reject(error); });
  });
}
const server = http.createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' https: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self' https://api.weather.gov https://mapservices.weather.noaa.gov https://api.openai.com; base-uri 'none'; frame-ancestors 'none'");
  const origin = req.headers.origin;
  if (!originAllowed(req, origin)) return json(res, 403, { error: "This website origin is not permitted." });
  if (origin) { res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Vary", "Origin"); }
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, "http://" + (req.headers.host || "localhost"));
  if (req.method === "GET" && url.pathname === "/") return html(res, 200, PAGE);
  if (req.method === "GET" && url.pathname === "/chatty-01.png") {
    fs.readFile(CONFIG.chattyImage, (error, image) => {
      if (error) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Original Chatty-01 image not installed."); }
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" }); res.end(image);
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { ok:true, aiConfigured:Boolean(CONFIG.openaiKey), lastSuccessfulRefresh, lastRefreshAttempt, refreshInProgress, refreshError });
  if (req.method === "GET" && url.pathname === "/api/outlooks") {
    const data = await currentWeather();
    return json(res, data ? 200 : 503, { data, lastSuccessfulRefresh, lastRefreshAttempt, refreshError });
  }
  if (req.method === "POST" && url.pathname === "/api/refresh") {
    const data = await refreshWeather(true);
    return json(res, data ? 200 : 503, { data, lastSuccessfulRefresh, lastRefreshAttempt, refreshError });
  }
  if (req.method === "POST" && url.pathname === "/api/chat") {
    const address = req.socket.remoteAddress || "unknown"; const now = Date.now(); const prior = rateCounts.get(address);
    if (prior && now-prior.started < 60_000 && prior.count >= 12) return json(res, 429, { error:"Chatty is receiving many requests. Please try again in a minute." });
    rateCounts.set(address, !prior || now-prior.started >= 60_000 ? {started:now,count:1} : {started:prior.started,count:prior.count+1});
    try {
      const body = await readBody(req);
      let parsed; try { parsed=JSON.parse(body||"{}"); } catch { return json(res,400,{error:"Invalid JSON request."}); }
      const question=parsed.question;
      if(typeof question!=="string"||!question.trim()||question.length>4000) return json(res,400,{error:"Enter a question of 1 to 4000 characters."});
      if(!CONFIG.openaiKey) return json(res,503,{error:"Chatty's AI is not activated. Configure OPENAI_API_KEY on the server."});
      const weather=await currentWeather();
      if(!weather) return json(res,503,{error:"Weather feeds are unavailable. Chatty cannot verify current data."});
      const answer=await askChatty(question.trim(),weather);
      return json(res,200,{answer,retrievedAt:weather.retrievedAt,source:"SkyStorm Data connected weather feeds"});
    } catch(error) { return json(res,error.statusCode||502,{error:error.message||"Chat service error."}); }
  }
  return json(res,404,{error:"Route not found."});
});
server.listen(CONFIG.port,()=>console.log("SkyStorm connected weather server listening on port "+CONFIG.port));
refreshWeather().catch(error=>console.error("Initial weather refresh failed:",error.message));
setInterval(()=>refreshWeather(true).catch(error=>console.error("Scheduled refresh failed:",error.message)),CONFIG.refreshMilliseconds);
process.on("unhandledRejection",error=>console.error("Unhandled promise rejection:",error));
