'use strict';

const modisLayers = {
  color: ['MODIS_Terra_CorrectedReflectance_TrueColor', 9, 'jpeg', '2026-12-02'],
  temperature: ['MODIS_Terra_Land_Surface_Temp_Day', 7, 'png', '2026-12-02', 'MODIS_Land_Surface_Temp_H'],
  vegetation: ['MODIS_Terra_NDVI_8Day', 9, 'png', '2026-12-01', 'MODIS_NDVI_H'],
  cloud: ['MODIS_Terra_Cloud_Fraction_Day', 6, 'png', '2026-12-02', 'MODIS_Cloud_Fraction_H'],
};

const ensoSelect = document.getElementById('enso-layer');
const ensoStatus = document.getElementById('enso-status');
const opacity = document.getElementById('enso-opacity');
const metadata = document.getElementById('enso-product');
const satelliteLegend = document.getElementById('enso-satellite-legend');
map.createPane('forecastRain').style.zIndex = '610';
const rainLayer = L.layerGroup().addTo(map);
let satellite2D, satellite3D, previousCesiumLayer, rainSnapshot = {samples: [], caption: ''};

function modisUrl(key, z, y, x) {
  const [id, zoom, extension, date] = modisLayers[key];
  return `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${id}/default/${date}/GoogleMapsCompatible_Level${zoom}/${z}/${y}/${x}.${extension}`;
}

function rainColor(precip) {
  if (precip >= 50) return '#55278c';
  if (precip >= 20) return '#2856b6';
  if (precip >= 5) return '#238ba3';
  return '#809caa';
}

function syncEnsoCesium(viewer) {
  const key = ensoSelect.value;
  if (previousCesiumLayer !== key) {
    if (satellite3D) viewer.imageryLayers.remove(satellite3D);
    satellite3D = modisLayers[key] ? viewer.imageryLayers.addImageryProvider(new Cesium.UrlTemplateImageryProvider({
      url: modisUrl(key, '{z}', '{y}', '{x}'),
      maximumLevel: modisLayers[key][1],
      credit: 'NASA EOSDIS GIBS · MODIS Terra',
    })) : undefined;
    if (satellite3D) {
      satellite3D.alpha = +opacity.value / 100;
      satellite3D.imageryProvider.errorEvent.addEventListener(() => {
        if (ensoSelect.value === key) ensoStatus.textContent = 'NASA GIBS no pudo cargar todas las teselas.';
      });
    }
    previousCesiumLayer = key;
  }
  const current = key === 'rain' ? new Map(rainSnapshot.samples.map(row => [row.city.id, row])) : new Map();
  for (const entity of viewer.entities.values) {
    const id = entity.cityId?.getValue?.() ?? entity.cityId;
    const city = catalog.find(place => place.id === id);
    if (!city) continue;
    const rain = current.get(id);
    entity.label.text = rain ? `${city.name} · ${rain.label}` : city.name;
    entity.point.color = Cesium.Color.fromCssColorString(rain ? rainColor(rain.value) : colors[city.priority]);
  }
  viewer.scene.requestRender();
}

function renderEnsoLayer() {
  const key = ensoSelect.value;
  rainLayer.clearLayers();
  if (satellite2D) map.removeLayer(satellite2D);
  satellite2D = undefined;
  ensoStatus.textContent = '';
  const modis = modisLayers[key];
  opacity.parentElement.hidden = metadata.hidden = !modis;
  satelliteLegend.hidden = !modis?.[4];
  if (modis?.[4]) {
    satelliteLegend.src = `https://gibs.earthdata.nasa.gov/legends/${modis[4]}.png`;
    satelliteLegend.alt = `Escala NASA: ${ensoSelect.selectedOptions[0].textContent}`;
  }
  document.getElementById('forecast-map-controls').hidden = key !== 'rain';
  if (key === 'rain') {
    for (const {city, value, label} of rainSnapshot.samples) {
      const point = L.circleMarker([city.lat, city.lon], {
        pane: 'forecastRain', radius: 9, color: '#fff', weight: 2, fillColor: rainColor(value), fillOpacity: .95,
      }).addTo(rainLayer);
      point.bindTooltip(`${esc(city.name)} · ${esc(label)}`);
      point.on('click', () => selectCity(city.id, true));
    }
    ensoStatus.textContent = rainSnapshot.samples.length ?
      `${rainSnapshot.caption} · ${rainSnapshot.samples.length} localidades`
      : 'Pronóstico sin datos para el intervalo.';
  } else if (modis) {
    metadata.href = `https://gibs.earthdata.nasa.gov/layer-metadata/v1.0/${modis[0]}.json`;
    satellite2D = L.tileLayer(modisUrl(key, '{z}', '{y}', '{x}'), {
      maxNativeZoom: modis[1], opacity: +opacity.value / 100,
      attribution: '<a href="https://www.earthdata.nasa.gov/data/projects/gibs">NASA EOSDIS GIBS</a> · MODIS Terra',
    }).addTo(map);
    satellite2D.on('tileerror', () => {
      if (ensoSelect.value === key) ensoStatus.textContent = 'NASA GIBS no pudo cargar todas las teselas.';
    });
    ensoStatus.textContent = `NASA GIBS · MODIS Terra · ${modis[3]}`;
  }
  document.getElementById('enso-rain-legend').hidden = key !== 'rain' || !rainSnapshot.samples.length;
  if (typeof cesiumView !== 'undefined' && cesiumView) syncEnsoCesium(cesiumView);
}

ensoSelect.addEventListener('change', renderEnsoLayer);
opacity.addEventListener('input', () => {
  const alpha = +opacity.value / 100;
  opacity.setAttribute('aria-valuetext', `${opacity.value} %`);
  satellite2D?.setOpacity(alpha);
  if (satellite3D) {
    satellite3D.alpha = alpha;
    cesiumView.scene.requestRender();
  }
});
document.getElementById('forecast-terrain').addEventListener('click', () => {
  setView('map');
  const scenario = document.getElementById('simMode');
  scenario.value = 'terrain';
  scenario.dispatchEvent(new Event('change'));
  for (const id of ['showRaster', 'showDrainage']) {
    document.getElementById(id).checked = true;
  }
  renderOverlays();
  ensoSelect.value = 'rain';
  ensoSelect.dispatchEvent(new Event('change'));
  ensoSelect.focus({preventScroll: false});
});
document.getElementById('forecast-simulation').addEventListener('click', () => {
  const scenario = document.getElementById('simMode');
  if (!scenario.value.startsWith('rain')) {
    scenario.value = 'rain50';
    scenario.dispatchEvent(new Event('change'));
  }
  ensoSelect.value = '';
  ensoSelect.dispatchEvent(new Event('change'));
  document.getElementById('view3dBtn').click();
  document.getElementById('terrainTab').focus({preventScroll: false});
});
document.addEventListener('atlas-forecast', event => {
  rainSnapshot = event.detail;
  if (ensoSelect.value === 'rain') renderEnsoLayer();
});
