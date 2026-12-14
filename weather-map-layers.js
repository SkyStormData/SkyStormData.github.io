function setupWeatherMapLayers(map, warnings) {
  map.createPane('radarPane');
  map.getPane('radarPane').style.zIndex = '350';
  map.createPane('placesPane');
  map.getPane('placesPane').style.zIndex = '390';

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
