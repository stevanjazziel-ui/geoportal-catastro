'use strict';

const modisLayers = {
  color: ['MODIS_Terra_CorrectedReflectance_TrueColor', 9, 'jpeg', '2026-12-02'],
  temperature: ['MODIS_Terra_Land_Surface_Temp_Day', 7, 'png', '2026-12-02', 'MODIS_Land_Surface_Temp_H'],
  vegetation: ['MODIS_Terra_NDVI_8Day', 9, 'png', '2026-12-01', 'MODIS_NDVI_H'],
  cloud: ['MODIS_Terra_Cloud_Fraction_Day', 6, 'png', '2026-12-02', 'MODIS_Cloud_Fraction_H'],
};
const ensoSelect = $('enso-layer'), ensoStatus = $('enso-status'), opacity = $('enso-opacity');
const metadata = $('enso-product'), satelliteLegend = $('enso-satellite-legend');
const monthControl = $('enso-month'), extraLegend = $('enso-scale');
map.createPane('forecastRain').style.zIndex = '610';
const rainLayer = L.layerGroup().addTo(map);
let satellite2D, satellite3D, previousCesiumLayer, activeRaster, layerSelection = 0;
let rainSnapshot = {samples: [], caption: ''}, windPending, climatePending;

function modisUrl(key) {
  const [id, zoom, extension, date] = modisLayers[key];
  return 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/' + id + '/default/' + date
    + '/GoogleMapsCompatible_Level' + zoom + '/{z}/{y}/{x}.' + extension;
}
function noaaUrl(service) {
  return 'https://nowcoast.noaa.gov/geoserver/' + service + '/wms';
}
function currentPoints(key) {
  if (key === 'wind') return windPoints();
  if (key !== 'rain') return [];
  const palette = ['#809caa','#238ba3','#2856b6','#55278c'];
  return rainSnapshot.samples.map(row => ({...row,color:palette[colorClass(row.value,[5,20,50])]}));
}
function showExtraLegend(scale) {
  extraLegend.hidden = !scale;
  extraLegend.replaceChildren();
  if (!scale) return;
  scale.colors.forEach((color, index) => {
    const label = document.createElement('span');
    label.style.setProperty('--swatch', color);
    const {limits, unit} = scale;
    label.textContent = index === 0 ? '<' + limits[0] : index === limits.length
      ? '≥' + limits.at(-1) + ' ' + unit : limits[index - 1] + '–<' + limits[index];
    extraLegend.append(label);
  });
}

function syncEnsoCesium(viewer) {
  const key = ensoSelect.value;
  const layerId = activeRaster?.id ?? key;
  if (previousCesiumLayer !== layerId) {
    if (satellite3D) viewer.imageryLayers.remove(satellite3D);
    let provider;
    if (modisLayers[key]) {
      provider = new Cesium.UrlTemplateImageryProvider({
        url: modisUrl(key), maximumLevel: modisLayers[key][1], credit: 'NASA EOSDIS GIBS · MODIS Terra',
      });
    } else if (nowcoast[key]) {
      provider = new Cesium.WebMapServiceImageryProvider({
        url: noaaUrl(nowcoast[key].service), layers: nowcoast[key].name,
        parameters: {transparent:true,format:'image/png',version:'1.1.1'},
        credit: 'NOAA nowCOAST', maximumLevel:9,
      });
    } else if (activeRaster) {
      provider = new Cesium.SingleTileImageryProvider({
        url:activeRaster.globe, rectangle:Cesium.Rectangle.fromDegrees(...activeRaster.bounds), credit:activeRaster.credit,
      });
    }
    satellite3D = provider ? viewer.imageryLayers.addImageryProvider(provider) : undefined;
    if (satellite3D) {
      satellite3D.alpha = +opacity.value / 100;
      provider.errorEvent.addEventListener(() => {
        if (ensoSelect.value === key) ensoStatus.textContent = 'Algunas teselas no se cargaron en 3D.';
      });
    }
    previousCesiumLayer = layerId;
  }
  const current = new Map(currentPoints(key).map(row => [row.city.id, row]));
  for (const entity of viewer.entities.values) {
    const id = entity.cityId?.getValue?.() ?? entity.cityId;
    const city = catalog.find(place => place.id === id);
    if (!city) continue;
    const sample = current.get(id);
    entity.label.text = sample ? city.name + ' · ' + sample.label : city.name;
    entity.point.color = Cesium.Color.fromCssColorString(sample?.color ?? colors[city.priority]);
  }
  viewer.scene.requestRender();
}

function addPoints(points) {
  for (const {city, direction, color, label} of points) {
    const point = L.circleMarker([city.lat, city.lon], {
      pane:'forecastRain',radius:9,color:'#fff',weight:2,fillColor:color,fillOpacity:.95,
    }).addTo(rainLayer);
    point.bindTooltip(esc(city.name) + ' · ' + esc(label));
    point.on('click', () => selectCity(city.id, true));
    if (Number.isFinite(direction)) {
      const arrow = document.createElement('span');
      arrow.className = 'wind-arrow';
      arrow.textContent = '↑';
      arrow.style.transform = 'rotate(' + (direction + 180) + 'deg)';
      L.marker([city.lat,city.lon], {
        pane:'forecastRain',interactive:false,keyboard:false,
        icon:L.divIcon({html:arrow,className:'wind-icon',iconSize:[14,14],iconAnchor:[7,7]}),
      }).addTo(rainLayer);
    }
  }
}

async function renderEnsoLayer() {
  const key = ensoSelect.value, ticket = ++layerSelection;
  const modis = modisLayers[key], seasonal = Boolean(cfsScales[key]), regional = seasonal || key === 'era5';
  const clock = key === 'rain' || key === 'wind';
  rainLayer.clearLayers();
  if (satellite2D) map.removeLayer(satellite2D);
  satellite2D = undefined;
  activeRaster = undefined;
  ensoStatus.textContent = '';
  opacity.parentElement.hidden = metadata.hidden = !(modis || nowcoast[key] || regional);
  $('enso-coverage').hidden = !(nowcoast[key] || regional);
  monthControl.parentElement.hidden = !seasonal;
  $('forecast-map-controls').hidden = !clock;
  $('forecast-metric').hidden = document.querySelector('label[for=forecast-metric]').hidden = key === 'wind';
  $('enso-rain-legend').hidden = key !== 'rain' || !rainSnapshot.samples.length;
  satelliteLegend.hidden = !modis?.[4];
  showExtraLegend(optionalScale(key));
  if (typeof cesiumView !== 'undefined' && cesiumView) syncEnsoCesium(cesiumView);
  try {
    if (clock) {
      if (key === 'wind' && !windData) {
        ensoStatus.textContent = 'Cargando viento GFS…';
        windPending ??= loadAtlasData('data/viento-gfs.json.gz').then(saved =>
          Date.now() - Date.parse(saved.retrieved_at) < 86400000 ? saved : refreshWind(catalog).catch(() => saved));
        windData = await windPending;
        if (ticket !== layerSelection) return;
      }
      const points = currentPoints(key);
      addPoints(points);
      const caption = key === 'wind' ? 'Viento máximo diario GFS · ' + (lastForecastDay ?? '—') + ' · flechas hacia donde sopla' : rainSnapshot.caption;
      ensoStatus.textContent = points.length ? caption + ' · ' + points.length + ' localidades' : 'Pronóstico sin datos para la fecha.';
    } else if (modis) {
      metadata.href = 'https://gibs.earthdata.nasa.gov/layer-metadata/v1.0/' + modis[0] + '.json';
      metadata.textContent = 'Ficha NASA ↗';
      if (modis[4]) {
        satelliteLegend.src = 'https://gibs.earthdata.nasa.gov/legends/' + modis[4] + '.png';
        satelliteLegend.alt = 'Escala NASA: ' + ensoSelect.selectedOptions[0].textContent;
      }
      satellite2D = L.tileLayer(modisUrl(key), {
        maxNativeZoom:modis[1],opacity:+opacity.value / 100,attribution:'NASA EOSDIS GIBS · MODIS Terra',
      }).addTo(map);
      ensoStatus.textContent = 'NASA GIBS · MODIS Terra · ' + modis[3];
    } else if (nowcoast[key]) {
      const {name, service, title} = nowcoast[key];
      satellite2D = L.tileLayer.wms(noaaUrl(service), {
        layers:name,version:'1.1.1',format:'image/png',transparent:true,
        opacity:+opacity.value / 100,maxNativeZoom:9,attribution:'NOAA nowCOAST',
      }).addTo(map);
      ensoStatus.textContent = title;
      metadata.href = noaaUrl(service) + '?service=WMS&version=1.3.0&request=GetCapabilities';
      metadata.textContent = 'Fuente NOAA ↗';
    } else if (regional) {
      ensoStatus.textContent = 'Cargando capa climática…';
      if (seasonal) {
        climatePending ??= loadAtlasData('data/cfsv2.json.gz');
        cfsData = await climatePending;
        if (ticket !== layerSelection) return;
        const data = cfsData[key];
        const months = Object.keys(data.months).filter(month => month >= '2026-12');
        if (!months.includes(monthControl.value)) monthControl.replaceChildren(...months.map(month => new Option(month, month)));
        const month = monthControl.value;
        const local = drawSeasonalRaster(data, month, key, true);
        const globe = drawSeasonalRaster(data, month, key, false);
        activeRaster = {id:key + month,local:local.url,globe:globe.url,bounds:globe.bounds,credit:'CCSR/IRI · NOAA NCEP CFSv2'};
        ensoStatus.textContent = 'CFSv2 · ' + month + ' · media de ' + data.members + ' miembros · inicio ' + data.initialized;
        metadata.href = 'https://forecast.ccsr.columbia.edu/data/NMME/NOAA-NCEP/CFSv2/early_month_samples/forecast/' + key + '.das';
        metadata.textContent = 'Fuente CCSR/IRI ↗';
      } else {
        activeRaster = era5Raster;
        ensoStatus.textContent = 'ERA5 · anomalía del mar en octubre de 2026 · referencia 1991–2020';
        metadata.href = 'https://climate.copernicus.eu/sites/default/files/2026-11/C3S_Bulletin_PR_202610_map_sst_anomaly_ref1991-2020.pdf';
        metadata.textContent = 'Mapa y escala oficial ERA5 ↗';
      }
      const {local, bounds:[w,s,e,n], credit} = activeRaster;
      satellite2D = L.imageOverlay(local, [[s,w],[n,e]], {opacity:+opacity.value/100,attribution:credit}).addTo(map);
    } else if (key === 'terrain') {
      ensoStatus.textContent = 'Susceptibilidad regional del terreno · ventana de la localidad seleccionada.';
    }
    satellite2D?.on('tileerror error', () => {
      if (ensoSelect.value === key) ensoStatus.textContent = 'Algunas imágenes de la capa no se cargaron.';
    });
    if (typeof cesiumView !== 'undefined' && cesiumView) syncEnsoCesium(cesiumView);
  } catch {
    if (key === 'wind') windPending = undefined;
    if (seasonal) climatePending = undefined;
    if (ticket === layerSelection) ensoStatus.textContent = 'La capa climática no está disponible.';
  }
}

ensoSelect.addEventListener('change', () => {
  if (ensoSelect.value === 'wind') {
    $('forecast-metric').value = 'daily';
    $('forecast-metric').dispatchEvent(new Event('change'));
  }
  if (ensoSelect.value === 'terrain') {
    $('showRaster').checked = true;
    $('simMode').value = 'terrain';
    $('simMode').dispatchEvent(new Event('change'));
    renderOverlays();
  }
  renderEnsoLayer();
});
monthControl.addEventListener('change', renderEnsoLayer);
$('enso-coverage').addEventListener('click', () => {
  const key = ensoSelect.value;
  const area = key === 'goes' ? [-94,-8,-72,7]
    : key === 'sst' ? [-97,-10,-77,6] : activeRaster?.bounds ?? [-100,-11,-74,7];
  if (view === 'terrain' && typeof cesiumView !== 'undefined' && cesiumView) {
    cesiumView.camera.flyTo({destination:Cesium.Rectangle.fromDegrees(...area),duration:.6});
  } else {
    map.fitBounds([[area[1],area[0]],[area[3],area[2]]], {padding:[30,30]});
  }
});
opacity.addEventListener('input', () => {
  const alpha = +opacity.value / 100;
  opacity.setAttribute('aria-valuetext', opacity.value + ' %');
  satellite2D?.setOpacity(alpha);
  if (satellite3D) {
    satellite3D.alpha = alpha;
    cesiumView.scene.requestRender();
  }
});
$('forecast-terrain').addEventListener('click', () => {
  setView('map');
  $('simMode').value = 'terrain';
  $('simMode').dispatchEvent(new Event('change'));
  $('showRaster').checked = $('showDrainage').checked = true;
  renderOverlays();
  ensoSelect.value = 'rain';
  ensoSelect.dispatchEvent(new Event('change'));
  ensoSelect.focus();
});
$('forecast-simulation').addEventListener('click', () => {
  const scenario = $('simMode');
  if (!scenario.value.startsWith('rain')) {
    scenario.value = 'rain50';
    scenario.dispatchEvent(new Event('change'));
  }
  ensoSelect.value = '';
  ensoSelect.dispatchEvent(new Event('change'));
  $('view3dBtn').click();
  $('terrainTab').focus();
});
document.addEventListener('atlas-forecast', event => {
  rainSnapshot = event.detail;
  lastForecastDay = event.detail.day;
  if (ensoSelect.value === 'rain' || ensoSelect.value === 'wind') renderEnsoLayer();
});
document.addEventListener('atlas-forecast-refresh', () => {
  if (ensoSelect.value !== 'wind') return;
  windData = undefined;
  windPending = refreshWind(catalog);
  renderEnsoLayer();
});
