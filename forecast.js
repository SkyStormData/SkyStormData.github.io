(() => {
  const form = document.querySelector('#forecast-form');
  if (!form) return;

  const query = document.querySelector('#forecast-location');
  const searchButton = form.querySelector('button[type="submit"]');
  const choicePanel = document.querySelector('#forecast-choice');
  const choiceSelect = document.querySelector('#forecast-location-choice');
  const chooseButton = document.querySelector('#use-forecast-location');
  const status = document.querySelector('#forecast-status');
  const currentCard = document.querySelector('#forecast-current');
  const daysContainer = document.querySelector('#forecast-days');
  const directions = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const weatherTypes = {
    0: ['Clear sky', '☀️'],
    1: ['Mainly clear', '🌤️'],
    2: ['Partly cloudy', '⛅'],
    3: ['Overcast', '☁️'],
    45: ['Fog', '🌫️'],
    48: ['Rime fog', '🌫️'],
    51: ['Light drizzle', '🌦️'],
    53: ['Drizzle', '🌦️'],
    55: ['Heavy drizzle', '🌧️'],
    56: ['Freezing drizzle', '🌧️'],
    57: ['Heavy freezing drizzle', '🌧️'],
    61: ['Light rain', '🌦️'],
    63: ['Rain', '🌧️'],
    65: ['Heavy rain', '🌧️'],
    66: ['Freezing rain', '🌧️'],
    67: ['Heavy freezing rain', '🌧️'],
    71: ['Light snow', '🌨️'],
    73: ['Snow', '🌨️'],
    75: ['Heavy snow', '❄️'],
    77: ['Snow grains', '❄️'],
    80: ['Light rain showers', '🌦️'],
    81: ['Rain showers', '🌧️'],
    82: ['Heavy rain showers', '🌧️'],
    85: ['Snow showers', '🌨️'],
    86: ['Heavy snow showers', '❄️'],
    95: ['Thunderstorm', '⛈️'],
    96: ['Thunderstorm with small hail', '⛈️'],
    99: ['Thunderstorm with heavy hail', '⛈️']
  };
  let matches = [];

  async function getJson(url) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
      if (!response.ok) throw new Error(`Weather service returned HTTP ${response.status}.`);
      return await response.json();
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function locationLabel(location) {
    return [location.name, location.admin1, location.country].filter(Boolean).join(', ');
  }

  function saveLocation(location) {
    try {
      localStorage.setItem('skystorm-forecast-location', JSON.stringify(location));
    } catch (error) {
      console.warn('Could not save the selected forecast location:', error);
    }
  }

  function getSavedLocation() {
    try {
      const location = JSON.parse(localStorage.getItem('skystorm-forecast-location') || 'null');
      if (Number.isFinite(location?.latitude) && Number.isFinite(location?.longitude)) return location;
    } catch (error) {
      console.warn('Could not read the saved forecast location:', error);
    }
    return null;
  }

  function weatherFor(code) {
    return weatherTypes[code] || ['Weather conditions unavailable', '🌡️'];
  }

  function formatDay(date, timezone) {
    const parsed = new Date(`${date}T12:00:00Z`);
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      timeZone: timezone || 'UTC'
    }).format(parsed);
  }

  function compassDirection(degrees) {
    return directions[Math.round(degrees / 22.5) % directions.length];
  }

  function displayValue(value, unit, decimals = 0) {
    return Number.isFinite(value) ? `${Number(value).toFixed(decimals)}${unit}` : 'Unavailable';
  }

  function renderDayCard(day, index, forecast) {
    const [description, icon] = weatherFor(forecast.daily.weather_code[index]);
    const article = document.createElement('article');
    article.className = 'forecast-day';

    const title = document.createElement('h3');
    title.textContent = formatDay(day, forecast.timezone);
    const symbol = document.createElement('span');
    symbol.className = 'weather-icon';
    symbol.setAttribute('aria-hidden', 'true');
    symbol.textContent = icon;
    const summary = document.createElement('p');
    summary.textContent = description;
    const highLow = document.createElement('p');
    highLow.className = 'day-high-low';
    highLow.textContent = `${displayValue(forecast.daily.temperature_2m_max[index], '°')} / ${displayValue(forecast.daily.temperature_2m_min[index], '°')}`;
    const precipitation = document.createElement('p');
    precipitation.textContent = `Precipitation chance: ${displayValue(forecast.daily.precipitation_probability_max[index], '%')}`;

    article.append(title, symbol, summary, highLow, precipitation);
    return article;
  }

  async function loadForecast(location) {
    searchButton.disabled = true;
    chooseButton.disabled = true;
    status.textContent = `Loading the four-day forecast for ${locationLabel(location)}…`;
    choicePanel.hidden = true;
    currentCard.hidden = true;
    daysContainer.hidden = true;

    try {
      const url = new URL('https://api.open-meteo.com/v1/forecast');
      url.search = new URLSearchParams({
        latitude: String(location.latitude),
        longitude: String(location.longitude),
        current: 'temperature_2m,relative_humidity_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,weather_code',
        daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
        temperature_unit: 'fahrenheit',
        wind_speed_unit: 'mph',
        timezone: 'auto',
        forecast_days: '4'
      }).toString();
      const forecast = await getJson(url);
      if (!forecast.current || (forecast.daily?.time || []).length < 4) {
        throw new Error('The weather service did not return current conditions and four forecast days.');
      }

      const [description, icon] = weatherFor(forecast.current.weather_code);
      document.querySelector('#forecast-place').textContent = locationLabel(location);
      document.querySelector('#current-weather-icon').textContent = icon;
      document.querySelector('#current-temperature').textContent = displayValue(forecast.current.temperature_2m, '°');
      document.querySelector('#current-weather-description').textContent = description;
      document.querySelector('#today-high-low').textContent = `Today's high ${displayValue(forecast.daily.temperature_2m_max[0], '°')} · low ${displayValue(forecast.daily.temperature_2m_min[0], '°')}`;
      document.querySelector('#current-weather-time').textContent = `Current conditions as of ${forecast.current.time || 'the latest update'}`;
      document.querySelector('#current-humidity').textContent = displayValue(forecast.current.relative_humidity_2m, '%');
      document.querySelector('#current-dew-point').textContent = displayValue(forecast.current.dew_point_2m, '°');
      document.querySelector('#current-wind-speed').textContent = displayValue(forecast.current.wind_speed_10m, ' mph');
      const windDirection = forecast.current.wind_direction_10m;
      document.querySelector('#current-wind-direction').textContent = Number.isFinite(windDirection)
        ? `${compassDirection(windDirection)} (${Math.round(windDirection)}°)`
        : 'Unavailable';

      daysContainer.replaceChildren(
        ...forecast.daily.time.slice(1, 4).map((day, offset) => renderDayCard(day, offset + 1, forecast))
      );
      currentCard.hidden = false;
      daysContainer.hidden = false;
      status.textContent = `Showing current conditions and a four-day forecast for ${locationLabel(location)}.`;
      saveLocation(location);
    } catch (error) {
      status.textContent = error.name === 'AbortError'
        ? 'The forecast service took too long to respond. Please try again.'
        : `Could not load this forecast: ${error.message}`;
    } finally {
      searchButton.disabled = false;
      chooseButton.disabled = false;
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const search = query.value.trim();
    if (search.length < 2) {
      status.textContent = 'Enter a city name or ZIP code.';
      return;
    }

    searchButton.disabled = true;
    choicePanel.hidden = true;
    status.textContent = `Finding ${search}…`;
    try {
      const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
      url.search = new URLSearchParams({
        name: search,
        count: '8',
        language: 'en',
        format: 'json',
        countryCode: 'US'
      }).toString();
      const data = await getJson(url);
      matches = (data.results || []).filter(result => Number.isFinite(result.latitude) && Number.isFinite(result.longitude));
      if (!matches.length) {
        status.textContent = 'No US city or ZIP code matched. Try adding a state, such as "Paoli, Indiana".';
        return;
      }

      if (matches.length === 1) {
        await loadForecast({ ...matches[0], query: search });
        return;
      }

      choiceSelect.replaceChildren(...matches.map((location, index) => {
        const option = document.createElement('option');
        option.value = String(index);
        option.textContent = locationLabel(location);
        return option;
      }));
      choicePanel.hidden = false;
      status.textContent = `Found ${matches.length} matches. Choose the correct location to see its forecast.`;
    } catch (error) {
      status.textContent = error.name === 'AbortError'
        ? 'Location search took too long. Please try again.'
        : `Could not search for this location: ${error.message}`;
    } finally {
      searchButton.disabled = false;
    }
  });

  chooseButton.addEventListener('click', () => {
    const location = matches[Number(choiceSelect.value)];
    if (location) loadForecast({ ...location, query: query.value.trim() });
  });

  const savedLocation = getSavedLocation();
  const initialLocation = savedLocation || {
    name: 'Paoli',
    admin1: 'Indiana',
    country: 'United States',
    latitude: 38.5567,
    longitude: -86.4686
  };
  if (savedLocation?.query) query.value = savedLocation.query;
  loadForecast(initialLocation);
})();
