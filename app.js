// SkyStorm Data homepage: official NWS alert feed, radar map, and optional speech.
const $ = selector => document.querySelector(selector);

const menu = $('#menu');
const nav = $('#nav');
menu?.addEventListener('click', () => {
  const opened = nav.classList.toggle('open');
  menu.setAttribute('aria-expanded', String(opened));
  menu.setAttribute('aria-label', opened ? 'Close navigation' : 'Open navigation');
});
nav?.querySelectorAll('a').forEach(link => link.addEventListener('click', () => {
  nav.classList.remove('open');
  menu?.setAttribute('aria-expanded', 'false');
  menu?.setAttribute('aria-label', 'Open navigation');
}));

const map = L.map('map').setView([38.55, -86.3], 6);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '© OpenStreetMap contributors', maxZoom: 18
}).addTo(map);
const warnings = L.geoJSON(null, {
  style: feature => ({
    color: /tornado/i.test(feature.properties?.event || '') ? '#c21f30' : '#d47b25',
    weight: 2, fillOpacity: 0.18
  }),
  onEachFeature: (feature, layer) => {
    const properties = feature.properties || {};
    const popup = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = properties.event || 'NWS alert';
    const area = document.createElement('p');
    area.textContent = properties.areaDesc || 'Affected area unavailable';
    const expires = document.createElement('p');
    expires.textContent = `Expires: ${formatWhen(properties.expires)}`;
    popup.append(title, area, expires);
    layer.bindPopup(popup);
  }
}).addTo(map);

// Esri's NOAA MRMS ImageServer is an imagery overlay, not an alert source.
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

const coverageAreas = 'IN,KY,OH,IL,MO,WV,PA,TN,MS,MD,DE';
let previousAlertIds = new Set();
let isUpdating = false;

function formatWhen(value) {
  if (!value) return 'Not specified';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function makeAlertItem(feature) {
  const properties = feature.properties || {};
  const item = document.createElement('article');
  item.className = 'alert-item';
  const title = document.createElement('h4');
  title.textContent = properties.event || 'NWS alert';
  const area = document.createElement('p');
  area.textContent = properties.areaDesc || 'Affected areas unavailable';
  const expiry = document.createElement('p');
  expiry.textContent = `Expires: ${formatWhen(properties.expires)}`;
  const locate = document.createElement('button');
  locate.type = 'button';
  locate.className = 'btn small';
  locate.textContent = 'Locate on map';
  locate.addEventListener('click', () => {
    const layer = warnings.getLayers().find(candidate => candidate.feature?.properties?.id === properties.id);
    if (!layer) return;
    if (typeof layer.getBounds === 'function' && layer.getBounds().isValid()) {
      map.fitBounds(layer.getBounds(), { maxZoom: 9 });
    }
    layer.openPopup();
  });
  item.append(title, area, expiry, locate);
  return item;
}

async function updateAlerts(announceNew = false) {
  if (isUpdating) return;
  isUpdating = true;
  const refresh = $('#refresh');
  const alertBox = $('#alerts');
  refresh.disabled = true;
  try {
    const response = await fetch(`https://api.weather.gov/alerts/active?area=${coverageAreas}`, {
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

    alertBox.replaceChildren();
    if (!features.length) {
      alertBox.textContent = 'No active alerts returned at the latest check.';
      $('#brief').textContent = 'The latest National Weather Service check returned no active alerts for our selected coverage states. Monitoring will continue. Always check weather.gov for official information.';
      previousAlertIds = new Set();
      return;
    }

    const priority = feature => {
      const event = feature.properties?.event || '';
      return /tornado warning/i.test(event) ? 3 : /warning/i.test(event) ? 2 : 1;
    };
    features.sort((first, second) => priority(second) - priority(first));
    features.forEach(feature => alertBox.append(makeAlertItem(feature)));

    const highest = features[0].properties || {};
    $('#brief').textContent = `There are ${features.length} active NWS alerts in our coverage area. The highest-priority alert in this feed is ${highest.event || 'a weather alert'} for ${highest.areaDesc || 'the listed affected area'}. It expires ${formatWhen(highest.expires)}. Follow the complete official warning.`;

    const currentIds = new Set(features.map(feature => feature.properties?.id).filter(Boolean));
    if (announceNew && previousAlertIds.size) {
      const newAlert = features.find(feature => feature.properties?.id && !previousAlertIds.has(feature.properties.id));
      if (newAlert) {
        const properties = newAlert.properties || {};
        speak(`New National Weather Service alert. ${properties.event || 'Weather alert'}. Affected areas: ${properties.areaDesc || 'See the official alert'}. Expires ${formatWhen(properties.expires)}. Follow the full official warning.`);
      }
    }
    previousAlertIds = currentIds;
  } catch (error) {
    console.error('NWS alerts are unavailable:', error);
    alertBox.textContent = 'NWS alerts are temporarily unavailable. Please check weather.gov.';
    $('#ticker').textContent = 'The NWS feed could not be reached. Check weather.gov for current official alerts.';
    $('#updated').textContent = 'Feed unavailable';
  } finally {
    isUpdating = false;
    refresh.disabled = false;
  }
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

function speak(text) {
  if (!('speechSynthesis' in window)) {
    $('#hint').textContent = 'Audio is not supported in this browser.';
    return;
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 0.95;
  utterance.pitch = 0.96;
  const voices = window.speechSynthesis.getVoices();
  let voice = voices.find(item => /male|david|mark|guy|daniel|alex/i.test(item.name) && /^en/i.test(item.lang));
  if ($('#voice').value !== 'auto') voice = voices.find(item => item.name === $('#voice').value) || voice;
  if (voice) utterance.voice = voice;
  window.speechSynthesis.speak(utterance);
}

if ('speechSynthesis' in window) {
  loadVoices();
  window.speechSynthesis.onvoiceschanged = loadVoices;
}
$('#speak').addEventListener('click', () => speak($('#brief').textContent));
$('#readspc').addEventListener('click', () => speak($('#spcbrief').textContent));
$('#stop').addEventListener('click', () => {
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
});
$('#refresh').addEventListener('click', () => updateAlerts());
updateAlerts();
window.setInterval(() => updateAlerts(true), 60_000);

$('#chatform').addEventListener('submit', event => {
  event.preventDefault();
  const question = $('#question');
  const text = question.value.trim();
  if (!text) return;
  const userMessage = document.createElement('p');
  userMessage.textContent = `You: ${text}`;
  const reply = document.createElement('p');
  reply.textContent = 'Chatty-01: I received your question. The secure AI service is not connected yet, so I cannot responsibly generate a live, location-specific answer. Please check NWS alerts and official local guidance.';
  $('#messages').append(userMessage, reply);
  question.value = '';
  $('#hint').textContent = 'Secure AI backend required for live, source-grounded answers.';
});
