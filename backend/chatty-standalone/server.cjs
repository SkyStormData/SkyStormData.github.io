const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT) || 3000;
const API_KEY = process.env.OPENAI_API_KEY;
const MODEL = process.env.OPENAI_MODEL || 'gpt-4.1-mini';
const CHATTY_IMAGE = process.env.CHATTY_IMAGE || '/chatty-01.png';
const CONTACT = process.env.NWS_CONTACT || 'update-this@example.com';
const STATES = ['IN', 'KY', 'OH', 'IL', 'MO', 'WV', 'PA', 'TN', 'MS', 'MD', 'DE'];
const SPC = 'https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/SPC_wx_outlks/FeatureServer';
const SOURCES = [
  ['SPC', 'https://www.spc.noaa.gov/'],
  ['Pivotal Weather', 'https://www.pivotalweather.com/'],
  ['WDRB Louisville', 'https://www.wdrb.com/weather/'],
  ['WAVE Louisville', 'https://www.wave3.com/weather/'],
  ['National Weather Service', 'https://www.weather.gov/']
];
const requestCounts = new Map();
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 12;
const MAX_BODY_BYTES = 8_000;

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#10243d">
<title>Chatty-01 | SkyStorm Data</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f7fa;color:#172c43;font-family:Arial,sans-serif;line-height:1.5}main{max-width:1100px;margin:auto;padding:20px}header{padding:18px;border-bottom:3px solid #d5a63c}header h1{margin:0;color:#12304d}header p{margin:5px 0;color:#607487}.grid{display:grid;grid-template-columns:300px 1fr;gap:18px;margin-top:20px}.card{background:white;border:1px solid #d9e2e9;border-radius:15px;padding:18px}.character{text-align:center}.character img{width:100%;max-height:430px;object-fit:contain}.placeholder{display:none;min-height:180px;place-content:center;font-size:72px}.status{color:#14764b;font-weight:bold}.messages{height:310px;overflow:auto;background:#f7fafc;border:1px solid #dce5ec;border-radius:10px;padding:12px}.msg{padding:10px;margin:7px 0;border-radius:8px;background:white;white-space:pre-wrap;line-height:1.5}form{display:flex;gap:8px;margin-top:12px}input{flex:1;min-width:0;padding:13px;border:1px solid #ccd7e0;border-radius:8px;font-size:15px}button{background:#126ba0;color:white;border:0;padding:12px 16px;border-radius:8px;font-weight:bold;cursor:pointer}button:disabled{opacity:.6;cursor:wait}.tools{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.tools button{background:#e9f0f5;color:#173750}a{color:#0874ad;margin-right:12px}.sources{font-size:13px}.sources a{display:inline-block;margin-bottom:6px}@media(max-width:720px){.grid{grid-template-columns:1fr}main{padding:12px}}
</style>
</head>
<body>
<main><header><h1>SKYSTORM DATA</h1><p>Atmospheric Awareness | Research | Media</p></header>
<div class="grid">
<section class="card character"><img src="${CHATTY_IMAGE}" alt="Chatty-01 weather presenter" onerror="this.hidden=true;this.nextElementSibling.style.display='grid'"><div class="placeholder" aria-hidden="true">🐿️</div><h2>Chatty-01</h2><p>SkyStorm Data 24/7 Weather Bot</p><p class="status">● MONITORING</p></section>
<section class="card"><h2>Chatty Weather Research Desk</h2><p id="status" role="status" aria-live="polite">Connecting to weather data…</p><div class="messages" id="messages" aria-live="polite"><div class="msg"><b>Chatty:</b> Welcome to SkyStorm Data. Ask me about weather conditions, SPC outlooks, or active warnings.</div></div>
<form id="form"><label for="question" class="visually-hidden" style="position:absolute;left:-9999px">Ask Chatty a weather question</label><input id="question" maxlength="1200" placeholder="Ask Chatty about your area…" required><button id="send">Ask</button></form>
<div class="tools"><button type="button" id="alerts">Check Active Alerts</button><button type="button" id="speak">Read Answer</button><button type="button" id="stop">Stop Voice</button></div>
<hr><b>Research sources</b><p class="sources">${SOURCES.map(source => `<a href="${source[1]}" target="_blank" rel="noopener noreferrer">${source[0]}</a>`).join(' ')}</p>
<small>Chatty is an information assistant. Always follow official NWS warnings and local emergency instructions.</small></section></div></main>
<script>
const messages=document.getElementById('messages');
const form=document.getElementById('form');
const input=document.getElementById('question');
const send=document.getElementById('send');
let lastAnswer='';
function addMessage(name,text){const div=document.createElement('div');div.className='msg';const bold=document.createElement('b');bold.textContent=name+': ';div.append(bold,document.createTextNode(text));messages.append(div);messages.scrollTop=messages.scrollHeight;return div;}
async function ask(question){addMessage('You',question);const pending=addMessage('Chatty','Checking current weather information…');send.disabled=true;document.getElementById('status').textContent='Researching weather information…';try{const response=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question})});const data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.error||'Research unavailable');lastAnswer=data.answer||'No readable answer was returned.';pending.textContent='';const label=document.createElement('b');label.textContent='Chatty: ';pending.append(label,document.createTextNode(lastAnswer));document.getElementById('status').textContent='Research complete. Check sources and valid times.';if(data.retrievedAt){const time=document.createElement('small');time.textContent='Sources retrieved '+new Date(data.retrievedAt).toLocaleString();pending.append(document.createElement('br'),time);}}catch(error){pending.textContent='';const label=document.createElement('b');label.textContent='Chatty: ';pending.append(label,document.createTextNode(error.message));document.getElementById('status').textContent='Research service unavailable.';}finally{send.disabled=false;messages.scrollTop=messages.scrollHeight;}}
form.addEventListener('submit',event=>{event.preventDefault();const question=input.value.trim();if(question){input.value='';ask(question);}});
document.getElementById('alerts').addEventListener('click',()=>ask('Summarize current active NWS alerts for the coverage area.'));
document.getElementById('speak').addEventListener('click',()=>{if(!lastAnswer)return;if(!('speechSynthesis'in window)){document.getElementById('status').textContent='Voice playback is not supported in this browser.';return;}speechSynthesis.cancel();const utterance=new SpeechSynthesisUtterance(lastAnswer);utterance.rate=.96;utterance.pitch=.98;const voices=speechSynthesis.getVoices();const voice=voices.find(item=>/^en/i.test(item.lang)&&/male|david|mark|guy|daniel|alex/i.test(item.name));if(voice)utterance.voice=voice;speechSynthesis.speak(utterance);});
document.getElementById('stop').addEventListener('click',()=>{if('speechSynthesis'in window)speechSynthesis.cancel();});
</script></body></html>`;

async function getJSON(url) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': `SkyStormData Chatty-01 (contact: ${CONTACT})`,
      Accept: 'application/geo+json, application/json'
    },
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) throw new Error(`Weather source returned ${response.status}`);
  return response.json();
}

async function getAlerts() {
  const results = await Promise.allSettled(STATES.map(state =>
    getJSON(`https://api.weather.gov/alerts/active?area=${state}`)
  ));
  const found = [];
  for (const result of results) {
    if (result.status === 'fulfilled') found.push(...(result.value.features || []));
  }
  const unique = new Map();
  for (const feature of found) {
    if (feature.id) unique.set(feature.id, feature.properties || {});
  }
  return [...unique.values()].map(properties => ({
    event: properties.event,
    headline: properties.headline,
    area: properties.areaDesc,
    description: (properties.description || '').slice(0, 1800),
    instruction: properties.instruction,
    expires: properties.expires,
    office: properties.senderName
  }));
}

async function getSPC() {
  const layers = [1, 3, 5, 7];
  return Promise.all(layers.map(async layer => {
    try {
      const url = `${SPC}/${layer}/query?where=1%3D1&outFields=*&returnGeometry=false&f=pjson`;
      const data = await getJSON(url);
      return { layer, fields: data.fields?.map(field => field.name) || [], features: (data.features || []).slice(0, 150).map(feature => feature.attributes) };
    } catch (error) {
      return { layer, error: error.message };
    }
  }));
}

function sendJSON(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

function serveChattyImage(response) {
  // Serve an optional PNG placed beside server.cjs. Other paths are never exposed.
  const imagePath = path.join(__dirname, 'chatty-01.png');
  fs.readFile(imagePath, (error, image) => {
    if (error) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Chatty image not installed');
      return;
    }
    response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' });
    response.end(image);
  });
}

const server = http.createServer((request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self' https://api.weather.gov https://mapservices.weather.noaa.gov https://api.openai.com; base-uri 'none'; frame-ancestors 'none'");

  if (request.method === 'GET' && request.url === '/') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(page);
    return;
  }
  if (request.method === 'GET' && request.url === '/chatty-01.png' && CHATTY_IMAGE === '/chatty-01.png') {
    serveChattyImage(response);
    return;
  }
  if (request.method === 'GET' && request.url === '/health') {
    sendJSON(response, 200, { running: true, aiConfigured: Boolean(API_KEY) });
    return;
  }
  if (request.method !== 'POST' || request.url !== '/api/chat') {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
    return;
  }

  const clientAddress = request.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const prior = requestCounts.get(clientAddress);
  if (prior && now - prior.started < RATE_WINDOW_MS && prior.count >= RATE_LIMIT) {
    sendJSON(response, 429, { error: 'Chatty is receiving many requests. Please try again in a minute.' });
    return;
  }
  requestCounts.set(clientAddress, !prior || now - prior.started >= RATE_WINDOW_MS
    ? { started: now, count: 1 }
    : { started: prior.started, count: prior.count + 1 });

  let body = '';
  let bodyTooLarge = false;
  request.on('data', chunk => {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) bodyTooLarge = true;
  });
  request.on('end', async () => {
    if (bodyTooLarge) return sendJSON(response, 413, { error: 'Question is too large.' });
    try {
      if (!API_KEY) return sendJSON(response, 503, { error: 'OpenAI API key is not configured on the server.' });
      const payload = JSON.parse(body || '{}');
      const question = typeof payload.question === 'string' ? payload.question.trim().slice(0, 1200) : '';
      if (!question) return sendJSON(response, 400, { error: 'Please enter a weather question.' });

      const [alertsResult, spcResult] = await Promise.allSettled([getAlerts(), getSPC()]);
      const context = {
        retrievedAt: new Date().toISOString(),
        activeAlerts: alertsResult.status === 'fulfilled' ? alertsResult.value : { error: alertsResult.reason.message },
        spcDay1Layers: spcResult.status === 'fulfilled' ? spcResult.value : { error: spcResult.reason.message },
        researchLinks: SOURCES
      };
      const instructions = `You are Chatty-01, the SkyStorm Data atmospheric research assistant. Be friendly, professional, and scientifically careful. Separate official observations, NWS warnings, SPC outlooks, model guidance, and media reporting. Never invent probabilities, warnings, valid times, storm locations, or observations. Identify the retrieval time of supplied information. SPC layers are categorical/tornado/hail/wind products; report only verified attributes and do not infer a point location without reliable spatial testing. A failed layer is not proof of zero risk. Do not claim to have read Pivotal Weather, WDRB, or WAVE pages; their links are supplied for analysts only. Explain uncertainty. Direct users to official NWS warnings and local emergency instructions for safety. Do not describe this data as a complete live radar feed.`;
      const aiResponse = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: MODEL, instructions, input: JSON.stringify({ question, weatherData: context }) }),
        signal: AbortSignal.timeout(45_000)
      });
      const result = await aiResponse.json().catch(() => ({}));
      if (!aiResponse.ok) {
        console.error('OpenAI API error:', aiResponse.status, result.error?.message || 'Unknown error');
        return sendJSON(response, 502, { error: 'The AI service could not complete the request. Please try again later.' });
      }
      const answer = (result.output || []).flatMap(item => item.content || [])
        .filter(item => item.type === 'output_text').map(item => item.text).join('\n');
      sendJSON(response, 200, { answer: answer || 'No readable answer was returned.', retrievedAt: context.retrievedAt });
    } catch (error) {
      if (error instanceof SyntaxError) return sendJSON(response, 400, { error: 'Request must contain valid JSON.' });
      console.error('Chatty request failed:', error);
      if (!response.headersSent) sendJSON(response, 502, { error: 'Weather research is temporarily unavailable. Please try again shortly.' });
    }
  });
});

server.listen(PORT, () => console.log(`Chatty-01 running on port ${PORT}`));
