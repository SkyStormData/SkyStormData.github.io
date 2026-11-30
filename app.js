// SkyStorm Data homepage foundation. Live weather feeds are not connected yet.
const $ = selector => document.querySelector(selector);

const year = $('#year');
if (year) year.textContent = new Date().getFullYear();

const nav = $('#nav');
const menu = $('#menu');
if (nav && menu) {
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
}

// Temporary welcome script. Replace with a live, verified briefing feed after integration.
const welcome = "Hey there, welcome to SkyStorm Data. I'm Chatty-01. We're monitoring the atmosphere across Southern Indiana and the Ohio Valley. Live observations and forecast guidance are being connected now. A possibility in model guidance is not an official alert. Stay weather aware, and follow your local National Weather Service office for warnings.";
const speak = $('#speak');
const stop = $('#stop');

if (speak) {
  speak.addEventListener('click', () => {
    if (!('speechSynthesis' in window)) {
      const chatline = $('#chatline');
      if (chatline) chatline.textContent = 'Audio is not supported in this browser. You can still read the briefing above.';
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(welcome);
    utterance.rate = 0.96;
    utterance.pitch = 1;
    utterance.onstart = () => { speak.textContent = '▶ Chatty is speaking'; };
    utterance.onend = utterance.onerror = () => { speak.textContent = '▶ Hear Chatty'; };
    window.speechSynthesis.speak(utterance);
  });
}

if (stop) {
  stop.addEventListener('click', () => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    if (speak) speak.textContent = '▶ Hear Chatty';
  });
}

// Safety lock: do not turn Chatty's eyes red until a verified SkyStorm Alert is active.
const SKYSTORM_ALERT_ACTIVE = false;
if (SKYSTORM_ALERT_ACTIVE) {
  const eye = $('#eye');
  const pill = $('#pill');
  const alertStatus = $('#alertstatus');
  const alertTitle = $('#alerttitle');
  const alertCopy = $('#alertcopy');

  if (eye) {
    eye.classList.add('alert');
    eye.setAttribute('aria-label', 'Official SkyStorm Alert active');
  }
  if (pill) pill.textContent = 'SKYSTORM ALERT';
  if (alertStatus) alertStatus.textContent = 'Official SkyStorm Alert active';
  if (alertTitle) alertTitle.textContent = 'SkyStorm Alert active';
  if (alertCopy) alertCopy.textContent = 'Verified source, valid time and affected area will be displayed here.';
}
