const zoneGeometryCache = new Map();

function getZoneGeometry(zoneUrl) {
  let url;
  try {
    url = new URL(zoneUrl);
  } catch {
    return Promise.resolve(null);
  }

  if (url.origin !== 'https://api.weather.gov' || !/^\/zones\/(?:county|forecast|fire)\/[^/]+\/?$/.test(url.pathname)) {
    return Promise.resolve(null);
  }

  const key = url.href;
  if (!zoneGeometryCache.has(key)) {
    const request = fetch(key, { headers: { Accept: 'application/geo+json' } })
      .then(response => {
        if (!response.ok) throw new Error(`NWS zone response ${response.status}`);
        return response.json();
      })
      .then(zone => zone.geometry || null)
      .catch(error => {
        zoneGeometryCache.delete(key);
        console.warn('NWS warning-area geometry is unavailable:', error);
        return null;
      });
    zoneGeometryCache.set(key, request);
  }

  return zoneGeometryCache.get(key);
}

async function addMissingWarningGeometries(features) {
  const zoneUrls = [...new Set(features
    .filter(feature => !feature.geometry)
    .flatMap(feature => feature.properties?.affectedZones || []))];
  const geometriesByUrl = new Map();
  let nextZone = 0;

  const workers = Array.from({ length: Math.min(6, zoneUrls.length) }, async () => {
    while (nextZone < zoneUrls.length) {
      const zoneUrl = zoneUrls[nextZone++];
      geometriesByUrl.set(zoneUrl, await getZoneGeometry(zoneUrl));
    }
  });
  await Promise.all(workers);

  return features.map(feature => {
    if (feature.geometry) return feature;
    const geometries = (feature.properties?.affectedZones || [])
      .map(zoneUrl => geometriesByUrl.get(zoneUrl))
      .filter(Boolean);
    if (!geometries.length) return feature;
    return {
      ...feature,
      geometry: geometries.length === 1
        ? geometries[0]
        : { type: 'GeometryCollection', geometries }
    };
  });
}
