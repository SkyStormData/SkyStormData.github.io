// Optional same-origin Chatty API adapter for the static homepage.
// For a separately hosted API, define window.SKYSTORM_CHAT_API_BASE before loading this file.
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

  function addMessage(label, text) {
    const paragraph = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = `${label}: `;
    paragraph.append(strong, document.createTextNode(text));
    messages.append(paragraph);
    return paragraph;
  }

  // Capture before the legacy placeholder handler in app.js, preventing its canned reply.
  form.addEventListener('submit', async event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    const text = question.value.trim();
    if (!text || submit.disabled) return;

    addMessage('You', text);
    const pending = addMessage('Chatty-01', 'Checking the latest available NWS and SPC information…');
    question.value = '';
    submit.disabled = true;
    hint.textContent = 'Checking live source feeds…';

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Chat service returned ${response.status}.`);

      pending.textContent = '';
      const label = document.createElement('strong');
      label.textContent = 'Chatty-01: ';
      pending.append(label, document.createTextNode(data.answer || 'I could not form an answer from the available data.'));
      if (brief && data.shortBrief) brief.textContent = data.shortBrief;

      if (Array.isArray(data.sources) && data.sources.length) {
        const sourceList = document.createElement('ul');
        sourceList.className = 'chat-sources';
        data.sources.forEach(source => {
          const item = document.createElement('li');
          const link = document.createElement('a');
          link.href = source.url;
          link.textContent = `${source.name} — ${source.status}`;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          item.append(link);
          sourceList.append(item);
        });
        pending.append(sourceList);
      }
      hint.textContent = `Sources checked ${data.checkedAt ? new Date(data.checkedAt).toLocaleTimeString() : 'just now'}. Confirm urgent details in the official warning.`;
    } catch (error) {
      pending.textContent = '';
      const label = document.createElement('strong');
      label.textContent = 'Chatty-01: ';
      pending.append(label, document.createTextNode(error.message || 'The secure weather service is unavailable. Please try again later.'));
      hint.textContent = 'If this persists, check the secure backend connection and its health endpoint.';
    } finally {
      submit.disabled = false;
      messages.scrollTop = messages.scrollHeight;
    }
  }, true);
})();
