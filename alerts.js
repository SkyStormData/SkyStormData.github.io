const $ = selector => document.querySelector(selector);

const menu = $('#menu');
const nav = $('#nav');
menu.addEventListener('click', () => {
  const opened = nav.classList.toggle('open');
  menu.setAttribute('aria-expanded', String(opened));
  menu.setAttribute('aria-label', opened ? 'Close navigation' : 'Open navigation');
});
nav.querySelectorAll('a').forEach(link => link.addEventListener('click', () => {
  nav.classList.remove('open');
  menu.setAttribute('aria-expanded', 'false');
  menu.setAttribute('aria-label', 'Open navigation');
}));

const map = L.map('map').setView([38.55, -86.3], 6);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '© OpenStreetMap contributors',
  maxZoom: 18
}).addTo(map);
const warnings = L.geoJSON(null, {
  style: feature => ({
    color: /tornado/i.test(feature.properties?.event || '') ? '#c21f30' : '#d47b25',
    weight: 2,
    fillOpacity: 0.18
  }),
  onEachFeature: (feature, layer) => {
    const properties = feature.properties || {};
    const popup = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = properties.event || 'NWS alert';
    const area = document.createElement('p');
    area.textContent = properties.areaDesc || 'Affected area unavailable';
    const expires = document.createElement('p');
    expires.textContent = `Expires: ${when(properties.expires)}`;
    popup.append(title, area, expires);
    layer.bindPopup(popup);
  }
}).addTo(map);

const areas = 'IN,KY,OH,IL,MO,WV,PA,TN,MS,MD,DE';
let priorAlertIds = new Set();
let requestInProgress = false;

function when(value) {
  if (!value) return 'Not specified';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function say(text) {
  if (!('speechSynthesis' in window)) {
    $('#hint').textContent = 'Audio is not supported in this browser.';
    return;
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 0.94;
  utterance.pitch = 0.92;
  const voices = window.speechSynthesis.getVoices();
  let voice = voices.find(item => /male|david|mark|guy|daniel|alex/i.test(item.name) && /^en/i.test(item.lang));
  if ($('#voice').value !== 'auto') voice = voices.find(item => item.name === $('#voice').value) || voice;
  if (voice) utterance.voice = voice;
  window.speechSynthesis.speak(utterance);
}

function loadVoices() {
  if (!('speechSynthesis' in window)) return;
  const select = $('#voice');
  window.speechSynthesis.getVoices().filter(voice => /^en/i.test(voice.lang)).forEach(voice => {
    if (![...select.options].some(option => option.value === voice.name)) {
      const option = document.createElement('option');
      option.value = voice.name;
      option.textContent = voice.name;
      select.append(option);
    }
  });
}
if ('speechSynthesis' in window) {
  loadVoices();
  window.speechSynthesis.onvoiceschanged = loadVoices;
}
$('#speak').addEventListener('click', () => say($('#brief').textContent));
$('#stop').addEventListener('click', () => {
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
});

function makeAlertItem(feature) {
  const properties = feature.properties || {};
  const item = document.createElement('article');
  item.className = 'alert-item';
  const title = document.createElement('h3');
  title.textContent = properties.event || 'NWS alert';
  const area = document.createElement('p');
  area.textContent = properties.areaDesc || 'Affected areas unavailable';
  const expires = document.createElement('p');
  expires.textContent = `Expires: ${when(properties.expires)}`;
  const locate = document.createElement('button');
  locate.type = 'button';
  locate.className = 'button small';
  locate.textContent = 'Locate on map';
  locate.addEventListener('click', () => {
    const layer = warnings.getLayers().find(candidate => candidate.feature?.properties?.id === properties.id);
    if (!layer) return;
    if (typeof layer.getBounds === 'function' && layer.getBounds().isValid()) map.fitBounds(layer.getBounds(), { maxZoom: 9 });
    layer.openPopup();
  });
  item.append(title, area, expires, locate);
  return item;
}

async function updateAlerts(announce = false) {
  if (requestInProgress) return;
  requestInProgress = true;
  const box = $('#alerts');
  $('#refresh').disabled = true;
  try {
    const response = await fetch(`https://api.weather.gov/alerts/active?area=${areas}`, {
      headers: { Accept: 'application/geo+json' }
    });
    if (!response.ok) throw new Error(`NWS feed response ${response.status}`);
    const data = await response.json();
    const features = Array.isArray(data.features) ? data.features : [];
    warnings.clearLayers().addData(data);
    $('#updated').textContent = `Checked ${new Date().toLocaleTimeString()}`;
    $('#ticker').textContent = features.length
      ? `${features.length} active NWS alert${features.length === 1 ? '' : 's'} in selected coverage states. Review affected counties and expiration times.`
      : 'No active NWS alerts returned for the selected states at this check.';

    box.replaceChildren();
    if (!features.length) {
      box.textContent = 'No active alerts returned at the latest check.';
      $('#brief').textContent = 'The latest National Weather Service check returned no active alerts for our selected coverage states. Monitoring will continue. Always check weather.gov for official information.';
      priorAlertIds = new Set();
      return;
    }

    const priority = feature => {
      const event = feature.properties?.event || '';
      return /tornado warning/i.test(event) ? 3 : /warning/i.test(event) ? 2 : 1;
    };
    features.sort((a, b) => priority(b) - priority(a));
    features.forEach(feature => box.append(makeAlertItem(feature)));

    const top = features[0].properties || {};
    $('#brief').textContent = `There are ${features.length} active NWS alerts in our coverage area. The highest-priority alert in this feed is ${top.event || 'a weather alert'} for ${top.areaDesc || 'the listed affected area'}. It expires ${when(top.expires)}. Follow the complete official warning.`;

    const currentIds = new Set(features.map(feature => feature.properties?.id).filter(Boolean));
    if (announce && priorAlertIds.size) {
      const newAlert = features.find(feature => feature.properties?.id && !priorAlertIds.has(feature.properties.id));
      if (newAlert) {
        const properties = newAlert.properties || {};
        say(`New National Weather Service alert. ${properties.event || 'Weather alert'}. Affected areas: ${properties.areaDesc || 'See the official alert'}. Expires ${when(properties.expires)}. Follow the full official warning.`);
      }
    }
    priorAlertIds = currentIds;
  } catch (error) {
    console.error('NWS alerts unavailable:', error);
    box.textContent = 'NWS alerts are temporarily unavailable. Please check weather.gov.';
    $('#ticker').textContent = 'The NWS feed could not be reached. Check weather.gov for current official alerts.';
    $('#updated').textContent = 'Feed unavailable';
  } finally {
    requestInProgress = false;
    $('#refresh').disabled = false;
  }
}

$('#refresh').addEventListener('click', () => updateAlerts());
updateAlerts();
window.setInterval(() => updateAlerts(true), 60_000);

try {
  if (L.esri?.imageMapLayer) {
    L.esri.imageMapLayer({
      url: 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity_time/ImageServer',
      opacity: 0.7
    }).addTo(map);
  }
} catch (error) {
  console.warn('NOAA radar overlay is unavailable:', error);
}

$('#chatform').addEventListener('submit', event => {
  event.preventDefault();
  const input = $('#question');
  const question = input.value.trim();
  if (!question) return;
  const userMessage = document.createElement('p');
  userMessage.textContent = `You: ${question}`;
  const reply = document.createElement('p');
  reply.textContent = 'Chatty-01: I received your question. The secure AI service is not connected, so I cannot responsibly generate a live, location-specific answer. Please check NWS alerts and official local guidance.';
  $('#messages').append(userMessage, reply);
  input.value = '';
  $('#hint').textContent = 'Secure AI backend required for live, source-grounded answers.';
});
