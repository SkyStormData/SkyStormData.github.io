function distanceToSegmentMiles(point, first, second) {
  const longitudeScale = 69.172 * Math.cos(point.latitude * Math.PI / 180);
  const firstX = (first[0] - point.longitude) * longitudeScale;
  const firstY = (first[1] - point.latitude) * 69;
  const secondX = (second[0] - point.longitude) * longitudeScale;
  const secondY = (second[1] - point.latitude) * 69;
  const deltaX = secondX - firstX;
  const deltaY = secondY - firstY;
  const lengthSquared = deltaX * deltaX + deltaY * deltaY;
  const fraction = lengthSquared
    ? Math.max(0, Math.min(1, -(firstX * deltaX + firstY * deltaY) / lengthSquared))
    : 0;
  return Math.hypot(firstX + fraction * deltaX, firstY + fraction * deltaY);
}

function ringContainsPoint(point, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let contains = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [longitude, latitude] = ring[index];
    const [previousLongitude, previousLatitude] = ring[previous];
    if ((latitude > point.latitude) !== (previousLatitude > point.latitude)
      && point.longitude < (previousLongitude - longitude)
        * (point.latitude - latitude) / (previousLatitude - latitude) + longitude) {
      contains = !contains;
    }
  }
  return contains;
}

function measureWarningGeometry(point, geometry) {
  let inside = false;
  let distance = Infinity;

  function measureRing(ring) {
    if (!Array.isArray(ring) || ring.length < 2) return;
    for (let index = 0; index < ring.length - 1; index++) {
      distance = Math.min(distance, distanceToSegmentMiles(point, ring[index], ring[index + 1]));
    }
  }

  function measurePolygon(coordinates) {
    if (!Array.isArray(coordinates) || !coordinates.length) return;
    coordinates.forEach(measureRing);
    if (ringContainsPoint(point, coordinates[0])
      && !coordinates.slice(1).some(ring => ringContainsPoint(point, ring))) {
      inside = true;
    }
  }

  function visit(current) {
    if (!current) return;
    if (current.type === 'Polygon') {
      measurePolygon(current.coordinates);
    } else if (current.type === 'MultiPolygon') {
      (current.coordinates || []).forEach(measurePolygon);
    } else if (current.type === 'GeometryCollection') {
      (current.geometries || []).forEach(visit);
    }
  }

  visit(geometry);
  return { inside, distance };
}

function createWarningLocationMonitor(onAnnouncement) {
  const alertStates = new Map();

  return {
    update(point, features) {
      const activeIds = new Set();
      const announcements = [];

      features.forEach(feature => {
        const properties = feature.properties || {};
        const event = properties.event || 'weather warning';
        if (!/warning/i.test(event) || !feature.geometry) return;

        const id = properties.id || `${event}:${properties.areaDesc || ''}`;
        activeIds.add(id);
        const measurement = measureWarningGeometry(point, feature.geometry);
        if (!Number.isFinite(measurement.distance)) return;

        const state = alertStates.get(id) || { phase: 'far', initialized: false };
        const inside = measurement.inside
          || (state.phase === 'inside' && measurement.distance <= 0.15);
        const distance = measurement.inside ? 0 : measurement.distance;
        const area = properties.areaDesc ? ` affecting ${properties.areaDesc}` : '';

        if (!state.initialized) {
          if (inside) {
            state.phase = 'inside';
            announcements.push(`You are currently inside an active ${event}${area}.`);
          } else if (distance <= 10) {
            state.phase = 'near';
            announcements.push(`You are within 10 miles of an active ${event}${area}.`);
          }
          state.initialized = true;
        } else if (state.phase === 'inside') {
          if (!inside) {
            state.phase = distance <= 10 ? 'near' : 'far';
            announcements.push(`You have left the ${event} area${area}.`);
          }
        } else if (inside) {
          state.phase = 'inside';
          announcements.push(`You have entered the ${event} area${area}.`);
        } else if (distance <= 10 && state.phase !== 'near') {
          state.phase = 'near';
          announcements.push(`You are within 10 miles of an active ${event}${area}.`);
        } else if (distance > 10) {
          state.phase = 'far';
        }

        alertStates.set(id, state);
      });

      for (const id of alertStates.keys()) {
        if (!activeIds.has(id)) alertStates.delete(id);
      }

      if (announcements.length === 1) {
        onAnnouncement(announcements[0]);
      } else if (announcements.length > 1) {
        onAnnouncement(`Warning location updates. ${announcements.slice(0, 3).join(' ')}${announcements.length > 3 ? ' Additional warning areas are also nearby.' : ''}`);
      }
    },
    reset() {
      alertStates.clear();
    }
  };
}

function setupLocationFollowing(map, monitor, announce) {
  const button = document.querySelector('#follow-location');
  const status = document.querySelector('#location-status');
  let watchId = null;
  let currentPoint = null;
  let marker = null;
  let accuracyCircle = null;
  let latestWarnings = [];

  function stopFollowing() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    currentPoint = null;
    monitor.reset();
    if (marker) map.removeLayer(marker);
    if (accuracyCircle) map.removeLayer(accuracyCircle);
    marker = null;
    accuracyCircle = null;
    button.textContent = 'Follow my location';
    status.textContent = 'Location follow is off. Your location is not shared with other visitors.';
  }

  function handlePosition(position) {
    const { latitude, longitude, accuracy } = position.coords;
    currentPoint = { latitude, longitude };
    if (!accuracyCircle) {
      accuracyCircle = L.circle([latitude, longitude], {
        color: '#2876b9',
        fillColor: '#2876b9',
        fillOpacity: 0.1,
        weight: 1,
        interactive: false
      }).addTo(map);
      marker = L.circleMarker([latitude, longitude], {
        radius: 8,
        color: '#fff',
        weight: 3,
        fillColor: '#2876b9',
        fillOpacity: 1
      }).bindTooltip('Your location').addTo(map);
    } else {
      accuracyCircle.setLatLng([latitude, longitude]);
      marker.setLatLng([latitude, longitude]);
    }

    accuracyCircle.setRadius(Number.isFinite(accuracy) ? Math.max(0, accuracy) : 0);
    map.setView([latitude, longitude], Math.max(map.getZoom(), 9), { animate: false });
    status.textContent = 'Following your location on this device. It is not shared with other visitors.';
    monitor.update(currentPoint, latestWarnings);
  }

  function handleLocationError(error) {
    console.warn('Could not update the current location:', error);
    if (error.code === 1) {
      stopFollowing();
      status.textContent = 'Location permission was denied. Your location is not shared with other visitors.';
    } else {
      status.textContent = 'Waiting for a location fix. Your location is not shared with other visitors.';
    }
  }

  button.addEventListener('click', () => {
    if (watchId !== null) {
      stopFollowing();
      return;
    }
    if (!navigator.geolocation?.watchPosition) {
      status.textContent = 'Location tracking is not available in this browser.';
      return;
    }

    button.textContent = 'Stop following';
    status.textContent = 'Requesting location permission. Your location is not shared with other visitors.';
    announce('Location follow is starting. Voice warning alerts will be spoken when your location is found.');
    try {
      watchId = navigator.geolocation.watchPosition(
        handlePosition,
        handleLocationError,
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
      );
    } catch (error) {
      console.error('Could not start location tracking:', error);
      stopFollowing();
      status.textContent = 'Could not start location tracking. Check your browser permissions.';
    }
  });

  return {
    setWarnings(features) {
      latestWarnings = features;
      if (currentPoint) monitor.update(currentPoint, latestWarnings);
    }
  };
}
