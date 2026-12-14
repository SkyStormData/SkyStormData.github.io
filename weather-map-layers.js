function setupWeatherMapLayers(map, warnings) {
  map.createPane('radarPane');
  map.getPane('radarPane').style.zIndex = '350';
  map.createPane('hrhdrrVelocityPane');
  map.getPane('hrhdrrVelocityPane').style.zIndex = '360';
  map.createPane('hrhdrrCcPane');
  map.getPane('hrhdrrCcPane').style.zIndex = '370';
  map.createPane('placesPane');
  map.getPane('placesPane').style.zIndex = '390';

  setupHRHDRRLens(map);
  setupRadarFullscreen(map);

  const satellite = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    {
      attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
      maxZoom: 19
    }
  );
  const places = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    {
      attribution: 'Boundaries and place names © Esri',
      maxZoom: 19,
      pane: 'placesPane'
    }
  ).addTo(map);
  const satelliteOnly = L.layerGroup([satellite]);
  const baseLayers = { 'Satellite imagery': satelliteOnly };

  let liveRadar;
  try {
    if (L.esri?.imageMapLayer) {
      liveRadar = L.esri.imageMapLayer({
        url: 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity_time/ImageServer',
        opacity: 0.7,
        pane: 'radarPane'
      });
      liveRadar.on('error', error => console.warn('NOAA MRMS radar is unavailable:', error));
      baseLayers['Satellite + live MRMS'] = L.layerGroup([satellite, liveRadar]);
    } else {
      console.warn('Esri Leaflet is unavailable; live radar cannot be displayed.');
    }
  } catch (error) {
    console.warn('NOAA MRMS radar is unavailable:', error);
  }

  const leadSelect = document.querySelector('#hrrr-lead');
  const initialLead = Number(leadSelect.value);
  const hrrr = L.tileLayer.wms(
    'https://mesonet.agron.iastate.edu/cgi-bin/wms/hrrr/refd.cgi',
    {
      layers: `refd_${String(initialLead).padStart(4, '0')}`,
      format: 'image/png',
      transparent: true,
      opacity: 0.75,
      pane: 'radarPane',
      attribution: 'HRRR forecast reflectivity: Iowa Environmental Mesonet'
    }
  );
  hrrr.on('tileerror', error => console.warn('IEM HRRR forecast overlay is unavailable:', error));
  baseLayers['Satellite + HRRR forecast'] = L.layerGroup([satellite, hrrr]);

  const initialLayer = liveRadar ? baseLayers['Satellite + live MRMS'] : satelliteOnly;
  initialLayer.addTo(map);
  L.control.layers(baseLayers, {
    'Borders and place names': places,
    'NWS warning polygons': warnings
  }, {
    collapsed: true,
    position: 'topright'
  }).addTo(map);

  leadSelect.addEventListener('change', () => {
    const lead = Number(leadSelect.value);
    if (!Number.isInteger(lead) || lead < 0 || lead > 1080) return;
    hrrr.setParams({ layers: `refd_${String(lead).padStart(4, '0')}` });
  });
}

function setupRadarFullscreen(map) {
  const section = document.querySelector('#radar');
  const button = document.querySelector('#radar-fullscreen');
  const status = document.querySelector('#radar-fullscreen-status');
  if (!section || !button || !status) return;

  if (!section.requestFullscreen || !document.exitFullscreen) {
    button.disabled = true;
    status.textContent = 'Fullscreen is not supported by this browser.';
    return;
  }

  button.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement === section) {
        await document.exitFullscreen();
      } else {
        if (document.fullscreenElement) await document.exitFullscreen();
        await section.requestFullscreen();
      }
    } catch (error) {
      status.textContent = `Unable to change fullscreen mode: ${error.message}`;
    }
  });

  document.addEventListener('fullscreenchange', () => {
    const isFullscreen = document.fullscreenElement === section;
    button.setAttribute('aria-pressed', String(isFullscreen));
    button.textContent = isFullscreen ? 'Exit full screen' : 'Full screen radar';
    window.setTimeout(() => map.invalidateSize(), 100);
  });
}

function setupHRHDRRLens(map) {
  const toggle = document.querySelector('#hrhdrr-toggle');
  const status = document.querySelector('#hrhdrr-status');
  const velocityToggle = document.querySelector('#hrhdrr-velocity-toggle');
  const ccToggle = document.querySelector('#hrhdrr-cc-toggle');
  if (!toggle || !status || !velocityToggle || !ccToggle) return;

  const velocityPane = map.getPane('hrhdrrVelocityPane');
  const ccPane = map.getPane('hrhdrrCcPane');
  const radius = 78;
  const emptyMask = 'circle(0px at 0px 0px)';
  let marker;
  let velocityLayer;
  let ccLayer;
  let radarId;
  let selectedProduct = 'N0U';
  let active = false;
  let lookupSequence = 0;

  function setMask(visible = true) {
    let mask = emptyMask;
    if (visible && active && marker) {
      const point = map.latLngToLayerPoint(marker.getLatLng());
      mask = `circle(${radius}px at ${Math.round(point.x)}px ${Math.round(point.y)}px)`;
    }
    [velocityPane, ccPane].forEach(pane => {
      pane.style.clipPath = mask;
      pane.style.webkitClipPath = mask;
    });
  }

  function getLensBounds() {
    const point = map.latLngToContainerPoint(marker.getLatLng());
    const southWest = map.containerPointToLatLng([point.x - radius, point.y + radius]);
    const northEast = map.containerPointToLatLng([point.x + radius, point.y - radius]);
    return L.latLngBounds(southWest, northEast);
  }

  function updateTileBounds() {
    if (!marker) return;
    const bounds = getLensBounds();
    [velocityLayer, ccLayer].filter(Boolean).forEach(layer => {
      layer.options.bounds = bounds;
      layer.redraw();
    });
  }

  function setStatus(message) {
    status.textContent = message;
  }

  async function getIemJson(params) {
    const url = new URL('https://mesonet.agron.iastate.edu/json/radar.py');
    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`IEM returned HTTP ${response.status}`);
      return await response.json();
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function makeProductLayer(site, product, pane, opacity, label) {
    const url = `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::${site}-${product}-0/{z}/{x}/{y}.png`;
    const layer = L.tileLayer(url, {
      attribution: `${label}: Iowa Environmental Mesonet`,
      bounds: getLensBounds(),
      opacity,
      pane
    });
    layer.once('tileerror', () => {
      if (active && radarId === site && product === selectedProduct) {
        setStatus(`HRHDRR ${label.toLowerCase()} tiles are unavailable for ${site}.`);
      }
    });
    return layer;
  }

  function showProduct(site) {
    if (radarId !== site) {
      velocityLayer?.remove();
      ccLayer?.remove();
      radarId = site;
      velocityLayer = undefined;
      ccLayer = undefined;
    }
    if (selectedProduct === 'N0U' && !velocityLayer) {
      velocityLayer = makeProductLayer(site, 'N0U', 'hrhdrrVelocityPane', 0.78, 'Base velocity');
    } else if (selectedProduct === 'N0C' && !ccLayer) {
      ccLayer = makeProductLayer(site, 'N0C', 'hrhdrrCcPane', 0.38, 'Correlation coefficient');
    }
    velocityLayer?.remove();
    ccLayer?.remove();
    const layer = selectedProduct === 'N0U' ? velocityLayer : ccLayer;
    layer.addTo(map);
    updateTileBounds();
    setMask();
    const label = selectedProduct === 'N0U' ? 'base velocity' : 'correlation coefficient';
    setStatus(`HRHDRR showing ${site} ${label} only. Drag the lens to move it.`);
  }

  async function findRadar(latlng) {
    const sequence = ++lookupSequence;
    velocityLayer?.remove();
    ccLayer?.remove();
    setMask(false);
    const label = selectedProduct === 'N0U' ? 'base velocity' : 'correlation coefficient';
    setStatus(`Finding the nearest NEXRAD site with ${label}…`);

    try {
      const start = `${new Date().toISOString().slice(0, 16)}Z`;
      const available = await getIemJson({
        operation: 'available',
        lat: latlng.lat.toFixed(4),
        lon: latlng.lng.toFixed(4),
        start
      });
      if (sequence !== lookupSequence || !active) return;

      const sites = (available.radars || []).filter(site =>
        site.type === 'NEXRAD' && /^[A-Z0-9]{3}$/.test(site.id || '')
      );
      for (const site of sites) {
        const catalog = await getIemJson({
          operation: 'products',
          radar: site.id,
          start
        });
        if (sequence !== lookupSequence || !active) return;
        const products = new Set((catalog.products || []).map(product => String(product.id).toUpperCase()));
        if (products.has(selectedProduct)) {
          showProduct(site.id);
          return;
        }
      }
      throw new Error(`No nearby NEXRAD site has ${label} (${selectedProduct}) available.`);
    } catch (error) {
      if (sequence !== lookupSequence || !active) return;
      const reason = error.name === 'AbortError' ? 'IEM did not respond within 12 seconds.' : error.message;
      setStatus(`HRHDRR radar lookup failed: ${reason}`);
    }
  }

  function placeLens(event) {
    if (!active) return;
    map.off('click', placeLens);
    map.getContainer().classList.remove('hrhdrr-placement');
    if (!marker) {
      marker = L.marker(event.latlng, {
        alt: 'HRHDRR draggable radar magnifier',
        draggable: true,
        icon: L.divIcon({
          className: 'hrhdrr-marker-icon',
          html: '<span class="hrhdrr-glass" aria-hidden="true"></span>',
          iconAnchor: [84, 84],
          iconSize: [168, 168]
        }),
        title: 'Drag the HRHDRR magnifier to another location'
      }).addTo(map);
      marker.on('drag', () => setMask());
      marker.on('dragend', () => {
        updateTileBounds();
        findRadar(marker.getLatLng());
      });
    } else {
      marker.setLatLng(event.latlng).addTo(map);
    }
    setMask();
    findRadar(marker.getLatLng());
  }

  function disable() {
    active = false;
    lookupSequence += 1;
    map.off('click', placeLens);
    map.getContainer().classList.remove('hrhdrr-placement');
    marker?.remove();
    velocityLayer?.remove();
    ccLayer?.remove();
    setMask(false);
    toggle.setAttribute('aria-pressed', 'false');
    setStatus('HRHDRR magnifier is off.');
  }

  function selectProduct(product) {
    if (selectedProduct === product) return;
    selectedProduct = product;
    velocityToggle.setAttribute('aria-pressed', String(product === 'N0U'));
    ccToggle.setAttribute('aria-pressed', String(product === 'N0C'));
    velocityLayer?.remove();
    ccLayer?.remove();
    const label = product === 'N0U' ? 'base velocity' : 'correlation coefficient';
    if (!active) {
      setStatus(`${label} selected. Turn on HRHDRR and click the map to scan.`);
      return;
    }
    if (marker) {
      findRadar(marker.getLatLng());
    } else {
      setStatus(`Click the map to scan with ${label}.`);
    }
  }

  velocityToggle.addEventListener('click', () => selectProduct('N0U'));
  ccToggle.addEventListener('click', () => selectProduct('N0C'));

  toggle.addEventListener('click', () => {
    if (active) {
      disable();
      return;
    }
    active = true;
    toggle.setAttribute('aria-pressed', 'true');
    if (marker) {
      marker.addTo(map);
      if (radarId && (selectedProduct === 'N0U' ? velocityLayer : ccLayer)) {
        showProduct(radarId);
      } else {
        findRadar(marker.getLatLng());
      }
      return;
    }
    map.getContainer().classList.add('hrhdrr-placement');
    setStatus('Click the map to place the HRHDRR magnifier. Drag it to move.');
    map.on('click', placeLens);
  });

  map.on('move zoom resize', () => setMask());
  map.on('zoomend', updateTileBounds);
  setMask(false);
}
