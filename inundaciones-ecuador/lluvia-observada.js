'use strict';

const gaugeLayer = L.layerGroup().addTo(map);
const gaugeDay = $('gauges-date');
const gaugeStatus = $('gauges-status');
const gaugeTable = $('gauges-table');
const gaugeRows = $('gauges-rows');
const earthRadiusKm = 6371.0088;
const gaugeNumber = new Intl.NumberFormat('es-EC', {maximumFractionDigits: 2});
const gaugeColors = ['#819cab', '#2585a1', '#295bb7', '#602f90'];
let gaugeData, gaugeFetch, gaugeStations = [], gaugePoint, gaugeGlobe;

function gaugeNeighbors(point, stations) {
  const radians = Math.PI / 180;
  const lat = point.lat * radians;
  return stations.map(station => {
    const other = station.lat * radians;
    const dlon = (station.lon - point.lon) * radians;
    const a = Math.sin((other - lat) / 2) ** 2 +
      Math.cos(lat) * Math.cos(other) * Math.sin(dlon / 2) ** 2;
    const km = 2 * earthRadiusKm * Math.asin(Math.sqrt(Math.min(1, a)));
    const angle = (Math.atan2(Math.sin(dlon) * Math.cos(other),
      Math.cos(lat) * Math.sin(other) - Math.sin(lat) * Math.cos(other) * Math.cos(dlon)) + 2 * Math.PI) % (2 * Math.PI);
    return {station, km, angle};
  }).filter(row => row.km <= 60).sort((a, b) => a.km - b.km).slice(0, 8);
}

function estimateGaugeRain(neighbors, exponent = 2) {
  if (neighbors[0]?.km < 0.015) {
    return {value: neighbors[0].station.mm, measured: true, rows: [{...neighbors[0], weight: 1}]};
  }
  if (neighbors.length < 4) return {reason: 'Hay menos de cuatro estaciones válidas a 60 km.'};
  const angles = neighbors.map(row => row.angle).sort((a, b) => a - b);
  const gaps = angles.map((angle, index) => (angles[index + 1] ?? angles[0] + 2 * Math.PI) - angle);
  if (Math.max(...gaps) >= Math.PI) return {reason: 'El punto queda fuera del área rodeada por las estaciones cercanas.'};
  const weights = neighbors.map(({km}) => km ** -exponent);
  const sum = weights.reduce((a, b) => a + b);
  const rows = neighbors.map((row, i) => ({...row, weight: weights[i] / sum}));
  return {value: rows.reduce((total, {station, weight}) => total + station.mm * weight, 0), rows};
}

function validateGaugeRain(stations) {
  const errors = stations.flatMap(station => {
    const test = estimateGaugeRain(gaugeNeighbors(station, stations.filter(other => other !== station)));
    return test.rows && !test.measured ? [test.value - station.mm] : [];
  });
  if (!errors.length) return 'Validación cruzada sin estaciones con vecindad suficiente.';
  const mae = errors.reduce((sum, e) => sum + Math.abs(e), 0) / errors.length;
  const rmse = Math.sqrt(errors.reduce((sum, e) => sum + e ** 2, 0) / errors.length);
  return `Validación por estación retirada · ${errors.length}/${stations.length} estaciones · error medio absoluto ${gaugeNumber.format(mae)} mm · RMSE ${gaugeNumber.format(rmse)} mm.`;
}

function gaugeColor(mm) {
  return gaugeColors[mm < 5 ? 0 : mm < 20 ? 1 : mm < 50 ? 2 : 3];
}

function syncGaugeGlobe(viewer) {
  if (!gaugeGlobe) {
    gaugeGlobe = new Cesium.CustomDataSource('Estaciones de lluvia');
    viewer.dataSources.add(gaugeGlobe);
  }
  gaugeGlobe.entities.removeAll();
  for (const s of gaugeStations) {
    gaugeGlobe.entities.add({
      position: Cesium.Cartesian3.fromDegrees(s.lon, s.lat),
      point: {pixelSize: 8, color: Cesium.Color.fromCssColorString(gaugeColor(s.mm)),
        outlineColor: Cesium.Color.WHITE, outlineWidth: 1, heightReference: Cesium.HeightReference.CLAMP_TO_GROUND},
      label: {text: `${gaugeNumber.format(s.mm)} mm`, font: '12px sans-serif', showBackground: true,
        pixelOffset: new Cesium.Cartesian2(0, -13), heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 130000)},
    });
  }
  viewer.scene.requestRender();
}

function selectGaugePoint(lat, lon, popup = true) {
  if (!gaugeStations.length || ensoSelect.value !== 'gauges') return;
  gaugePoint = {lat, lon};
  const neighbors = gaugeNeighbors(gaugePoint, gaugeStations);
  const result = estimateGaugeRain(neighbors);
  const heading = result.reason ?? `${gaugeNumber.format(result.value)} mm · ${result.measured ? 'Medición de estación' : 'Estimación IDW'}`;
  $('gauges-result').textContent = heading;
  $('gauges-location').textContent = `${gaugeDay.value} · ${lat.toFixed(4)}°, ${lon.toFixed(4)}°`;
  gaugeRows.replaceChildren();
  gaugeTable.hidden = !result.rows;
  for (const {station, km, weight} of result.rows ?? []) {
    const row = gaugeRows.insertRow();
    for (const value of [`${station.code} · ${station.name}`, gaugeNumber.format(station.mm),
      gaugeNumber.format(km), gaugeNumber.format(weight * 100)]) {
      row.insertCell().textContent = value;
    }
  }
  if (popup && view === 'map') {
    const content = document.createElement('div');
    content.textContent = heading;
    L.popup().setLatLng([lat, lon]).setContent(content).openOn(map);
  }
}

function drawGaugeDay() {
  if (ensoSelect.value !== 'gauges' || !gaugeData) return;
  const index = gaugeData.dates.indexOf(gaugeDay.value);
  gaugeStations = gaugeData.stations.flatMap(([code, name, lat, lon, elevation, values]) =>
    Number.isFinite(values[index]) ? [{code, name, lat, lon, elevation, mm: values[index]}] : []);
  gaugeLayer.clearLayers();
  for (const s of gaugeStations) {
    const marker = L.circleMarker([s.lat, s.lon], {pane: 'forecastRain', radius: 5, color: '#fff',
      weight: 1, fillColor: gaugeColor(s.mm), fillOpacity: .95, bubblingMouseEvents: false}).addTo(gaugeLayer);
    marker.bindTooltip(`${esc(s.code)} · ${esc(s.name)} · ${gaugeNumber.format(s.mm)} mm`);
    marker.on('click', () => selectGaugePoint(s.lat, s.lon));
  }
  gaugeStatus.textContent = `${gaugeStations.length} estaciones con 24 registros horarios · hora de Ecuador continental`;
  $('enso-rain-legend').hidden = !gaugeStations.length;
  $('gauges-validation').textContent = validateGaugeRain(gaugeStations);
  if (gaugePoint) selectGaugePoint(gaugePoint.lat, gaugePoint.lon, false);
  if (typeof cesiumView !== 'undefined' && cesiumView) syncGaugeGlobe(cesiumView);
}

async function updateGaugeLayer() {
  const active = ensoSelect.value === 'gauges';
  $('gauges-controls').hidden = $('gauges-panel').hidden = !active;
  if (!active) {
    gaugeLayer.clearLayers();
    gaugeGlobe?.entities.removeAll();
    if (gaugeGlobe && typeof cesiumView !== 'undefined') cesiumView.scene.requestRender();
    return;
  }
  if (!gaugeData) {
    gaugeStatus.textContent = 'Cargando observaciones…';
    try {
      gaugeFetch ??= loadAtlasData('data/lluvia-observada.json.gz');
      gaugeData = await gaugeFetch;
      gaugeDay.replaceChildren(...gaugeData.dates.map(day => new Option(day, day)));
      gaugeDay.value = gaugeData.dates.at(-1);
    } catch {
      gaugeFetch = undefined;
      gaugeStatus.textContent = 'Las observaciones no están disponibles.';
      return;
    }
  }
  drawGaugeDay();
}

gaugeDay.addEventListener('change', drawGaugeDay);
$('gauges-city').addEventListener('click', () => {
  if (selected) selectGaugePoint(selected.lat, selected.lon);
});
ensoSelect.addEventListener('change', updateGaugeLayer);
map.on('click', event => selectGaugePoint(event.latlng.lat, event.latlng.lng));
