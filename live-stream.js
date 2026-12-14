const menu = document.querySelector('#menu');
const nav = document.querySelector('#nav');
menu?.addEventListener('click', () => {
  const opened = nav.classList.toggle('open');
  menu.setAttribute('aria-expanded', String(opened));
  menu.setAttribute('aria-label', opened ? 'Close navigation' : 'Open navigation');
});

const goLiveButton = document.querySelector('#go-live');
const endPreviewButton = document.querySelector('#end-preview');
const preview = document.querySelector('#camera-preview');
const placeholder = document.querySelector('#stream-placeholder');
const badge = document.querySelector('#stream-badge');
const status = document.querySelector('#stream-status');
let cameraStream;
let requestId = 0;

function setStatus(message) {
  status.textContent = message;
}

function cameraErrorMessage(error) {
  if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
    return 'Camera access was denied. Allow camera permission in your browser settings, then try again.';
  }
  if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
    return 'No camera was found on this device.';
  }
  if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
    return 'The camera could not start. It may already be in use by another app.';
  }
  if (error.name === 'SecurityError') {
    return 'Camera access is blocked. Open this page over HTTPS and check your browser permissions.';
  }
  return `Camera preview could not start: ${error.message || error.name || 'unknown camera error'}`;
}

function stopCamera(message) {
  requestId += 1;
  const stream = cameraStream;
  cameraStream = null;
  stream?.getTracks().forEach(track => track.stop());
  preview.pause();
  preview.srcObject = null;
  preview.hidden = true;
  placeholder.hidden = false;
  badge.hidden = true;
  goLiveButton.disabled = false;
  goLiveButton.setAttribute('aria-pressed', 'false');
  endPreviewButton.disabled = true;
  if (message) setStatus(message);
}

async function startCamera() {
  if (cameraStream) return;
  if (!window.isSecureContext) {
    setStatus('Camera access requires a secure HTTPS connection.');
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus('This browser does not support camera access. Try a current mobile browser.');
    return;
  }

  const attempt = ++requestId;
  goLiveButton.disabled = true;
  setStatus('Requesting camera access. Approve the browser prompt to continue.');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        height: { ideal: 720 },
        width: { ideal: 1280 }
      }
    });
    if (attempt !== requestId) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }

    cameraStream = stream;
    const videoTrack = stream.getVideoTracks()[0];
    videoTrack?.addEventListener('ended', () => {
      if (cameraStream === stream) stopCamera('The camera stopped. Tap Go Live to try again.');
    }, { once: true });
    preview.srcObject = stream;
    preview.hidden = false;
    placeholder.hidden = true;
    badge.hidden = false;
    await preview.play();
    if (attempt !== requestId || cameraStream !== stream) return;
    goLiveButton.setAttribute('aria-pressed', 'true');
    endPreviewButton.disabled = false;
    setStatus('Camera is on. This private preview is visible only on this device; it is not broadcast or recorded.');
  } catch (error) {
    if (attempt !== requestId) return;
    stopCamera(cameraErrorMessage(error));
  } finally {
    if (attempt === requestId && !cameraStream) goLiveButton.disabled = false;
  }
}

goLiveButton.addEventListener('click', startCamera);
endPreviewButton.addEventListener('click', () => stopCamera('Camera preview ended.'));
window.addEventListener('pagehide', () => stopCamera('Camera preview stopped when you left this page.'));
