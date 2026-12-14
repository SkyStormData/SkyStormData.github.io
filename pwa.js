(() => {
  const button = document.querySelector('#install-app');
  const status = document.querySelector('#install-status');
  if (!button || !status) return;

  let installPrompt = null;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) &&
    !window.MSStream;

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    button.hidden = false;
    status.textContent = 'Install SkyStorm Data on this device.';
  });

  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    button.hidden = true;
    status.textContent = 'SkyStorm Data was added to your home screen.';
  });

  button.addEventListener('click', async () => {
    if (!installPrompt) {
      status.textContent = isIOS
        ? 'In Safari, tap Share, then “Add to Home Screen”.'
        : 'Use your browser menu and choose “Install app” or “Add to Home Screen”.';
      return;
    }

    button.disabled = true;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      status.textContent = choice.outcome === 'accepted'
        ? 'SkyStorm Data is being added to your home screen.'
        : 'Installation was cancelled. You can try again from this button.';
      installPrompt = null;
    } catch (error) {
      console.error('Could not show the app installation prompt:', error);
      status.textContent = 'The install prompt could not be opened. Try your browser menu.';
    } finally {
      button.disabled = false;
    }
  });

  if (navigator.serviceWorker && window.isSecureContext) {
    navigator.serviceWorker.register('./service-worker.js')
      .catch(error => {
        console.error('Could not register the SkyStorm service worker:', error);
        status.textContent = 'Home-screen install may be unavailable because offline setup failed.';
      });
  } else {
    console.warn('Service workers require a secure context; the home-screen app may not be available.');
  }
})();
