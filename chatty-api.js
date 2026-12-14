// Use the hosted AI service when configured; otherwise answer from official NWS feeds.
(() => {
  const form = document.querySelector('#chatform');
  if (!form) return;

  const base = String(window.SKYSTORM_CHAT_API_BASE || '').replace(/\/$/, '');
  const endpoint = `${base}/api/chatty/ask`;
  const messages = document.querySelector('#messages');
  const hint = document.querySelector('#hint');
  const question = document.querySelector('#question');
  const submit = form.querySelector('button[type="submit"]');
  const brief = document.querySelector('#brief');
  const coverageAreas = 'IN,KY,OH,IL,MO,WV,PA,TN,MS,MD,DE';

  function addMessage(label, text) {
    const paragraph = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = `${label}: `;
    paragraph.append(strong, document.createTextNode(text));
    messages.append(paragraph);
    return paragraph;
  }

  async function getJson(url) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/geo+json, application/json' },
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`Weather source returned HTTP ${response.status}.`);
      return await response.json();
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function getActiveAlerts() {
    const data = await getJson(`https://api.weather.gov/alerts/active?area=${coverageAreas}`);
    const unique = new Map();
    (data.features || []).forEach(feature => {
      const properties = feature.properties || {};
      const id = feature.id || properties.id || `${properties.event}:${properties.areaDesc}`;
      if (!unique.has(id)) unique.set(id, properties);
    });
    return [...unique.values()];
  }

  async function getLocalForecast() {
    const point = await getJson('https://api.weather.gov/points/38.5567,-86.4686');
    const forecastUrl = point.properties?.forecast;
    if (!forecastUrl) throw new Error('The NWS did not provide a local forecast URL.');
    const url = new URL(forecastUrl);
    if (url.origin !== 'https://api.weather.gov') throw new Error('The NWS returned an unexpected forecast URL.');
    const forecast = await getJson(url.href);
    return forecast.properties?.periods || [];
  }

  function formatExpiry(value) {
    if (!value) return 'expiration not specified';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'expiration not specified' : `expires ${date.toLocaleString()}`;
  }

  async function getSourceOnlyAnswer(text) {
    const lower = text.toLowerCase();
    const asksAlerts = /\b(alerts?|warnings?|watches?|advisories|tornado|flood|storm)\b/.test(lower);
    const asksForecast = /\b(weather|forecast|temperature|temp|rain|snow|wind|conditions|today|tonight|tomorrow|hot|cold)\b/.test(lower);
    const asksOutlook = /\b(spc|outlook|severe risk)\b/.test(lower);
    const needsAlerts = asksAlerts;
    const needsForecast = asksForecast;
    const [alertResult, forecastResult] = await Promise.all([
      needsAlerts ? getActiveAlerts().then(value => ({ value }), error => ({ error })) : null,
      needsForecast ? getLocalForecast().then(value => ({ value }), error => ({ error })) : null
    ]);

    const sections = [
      'My AI service is not connected, so this is a source-only answer from official weather feeds.'
    ];
    const sources = [];

    if (asksAlerts) {
      sources.push({ name: 'NWS active alerts', status: alertResult?.error ? 'unavailable' : 'checked', url: 'https://www.weather.gov/alerts' });
      if (alertResult?.error) {
        sections.push(`I could not retrieve active NWS alerts: ${alertResult.error.message}`);
      } else {
        const alerts = alertResult?.value || [];
        sections.push(alerts.length
          ? `NWS reports ${alerts.length} active alert${alerts.length === 1 ? '' : 's'} across the coverage states:\n${alerts.slice(0, 6).map(alert => `- ${alert.event || 'Weather alert'} for ${alert.areaDesc || 'area not specified'}; ${formatExpiry(alert.expires)}.`).join('\n')}`
          : 'The NWS returned no active alerts for the coverage states at this check. This does not rule out changing conditions or future hazards.');
      }
    }

    if (asksForecast) {
      sources.push({ name: 'NWS forecast near Paoli, Indiana', status: forecastResult?.error ? 'unavailable' : 'checked', url: 'https://www.weather.gov/' });
      if (forecastResult?.error) {
        sections.push(`I could not retrieve the NWS forecast: ${forecastResult.error.message}`);
      } else {
        const periods = forecastResult?.value || [];
        sections.push(periods.length
          ? `NWS forecast near Paoli, Indiana (reference area):\n${periods.slice(0, 3).map(period => `- ${period.name}: ${period.shortForecast || 'forecast details unavailable'}; ${period.temperature ?? 'temperature unavailable'}${period.temperatureUnit || ''}; wind ${period.windSpeed || 'not specified'} ${period.windDirection || ''}.`).join('\n')}`
          : 'The NWS did not return forecast periods for the Paoli, Indiana reference area.');
      }
    }

    if (asksOutlook) {
      sections.push('For current, issued severe-weather outlooks, check the official Storm Prediction Center page. I cannot verify its latest outlook from the static site.');
      sources.push({ name: 'Storm Prediction Center outlooks', status: 'official page', url: 'https://www.spc.noaa.gov/products/outlook/' });
    }

    if (!asksAlerts && !asksForecast && !asksOutlook) {
      sections.push('I can check current NWS alerts for the coverage states, the NWS forecast near Paoli, Indiana, or direct you to the current SPC outlook. Ask about one of those weather topics.');
      sources.push({ name: 'NWS active alerts', status: 'official page', url: 'https://www.weather.gov/alerts' });
      sources.push({ name: 'Storm Prediction Center outlooks', status: 'official page', url: 'https://www.spc.noaa.gov/products/outlook/' });
    }

    if (/\b(in|near|for)\s+[a-z][a-z .'-]+/i.test(text) && !/\b(paoli|indiana|ohio valley|coverage area|coverage states)\b/i.test(text)) {
      sections.push('This source-only mode reports the Paoli, Indiana reference forecast and regional alerts; it cannot look up other locations yet.');
    }

    return {
      answer: sections.join('\n\n'),
      shortBrief: 'Chatty is using source-only answers from official weather feeds.',
      checkedAt: new Date().toISOString(),
      sources,
      sourceOnly: true
    };
  }

  function renderSources(message, sources) {
    if (!Array.isArray(sources) || !sources.length) return;
    const sourceList = document.createElement('ul');
    sourceList.className = 'chat-sources';
    sources.forEach(source => {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = source.url;
      link.textContent = `${source.name} — ${source.status}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      item.append(link);
      sourceList.append(item);
    });
    message.append(sourceList);
  }

  async function askAiBackend(text) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 65000);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text }),
        signal: controller.signal
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Chat service returned ${response.status}.`);
      return data;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    const text = question.value.trim();
    if (!text || submit.disabled) return;

    addMessage('You', text);
    const pending = addMessage('Chatty-01', 'Checking official weather information…');
    question.value = '';
    submit.disabled = true;
    hint.textContent = 'Checking the AI service and official NWS feeds…';

    try {
      let data;
      try {
        data = await askAiBackend(text);
      } catch {
        data = await getSourceOnlyAnswer(text);
      }

      pending.textContent = '';
      const label = document.createElement('strong');
      label.textContent = 'Chatty-01: ';
      pending.append(label, document.createTextNode(data.answer || 'I could not form an answer from the available data.'));
      renderSources(pending, data.sources);
      if (brief && data.shortBrief) brief.textContent = data.shortBrief;
      hint.textContent = data.sourceOnly
        ? 'AI service unavailable; this answer uses official feeds and is limited to the reference area.'
        : `Sources checked ${data.checkedAt ? new Date(data.checkedAt).toLocaleTimeString() : 'just now'}. Confirm urgent details in the official warning.`;
    } catch (error) {
      pending.textContent = '';
      const label = document.createElement('strong');
      label.textContent = 'Chatty-01: ';
      pending.append(label, document.createTextNode(`I could not retrieve an answer: ${error.message}`));
      hint.textContent = 'Chatty could not reach the backend or official NWS feeds. Please try again or check weather.gov.';
    } finally {
      submit.disabled = false;
      messages.scrollTop = messages.scrollHeight;
    }
  }, true);
})();
