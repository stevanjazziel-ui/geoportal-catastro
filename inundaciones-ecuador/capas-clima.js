'use strict';

const nowcoast = {
  goes: {
    title: 'Vapor de agua · mosaico satelital NOAA nowCOAST',
    service: 'satellite', name: 'global_water_vapor_imagery_mosaic',
  },
  sst: {
    title: 'Temperatura superficial del mar · análisis NOAA GFS/GDAS',
    service: 'sea_surface_temperature', name: 'global_sea_surface_temperature',
  },
};
const cfsScales = {
  pr: {limits: [1, 3, 6, 10], colors: ['#f0e7c3', '#bbdeb8', '#63bbad', '#3b7db7', '#69318b'], unit: 'mm/día'},
  tas: {limits: [12, 18, 24, 28], colors: ['#8ac4dd', '#d6e9d9', '#f2e7b1', '#edb16e', '#ba532f'], unit: '°C'},
};
const windColors = ['#668992', '#318978', '#cc822f', '#934793'];
const windNumber = new Intl.NumberFormat('es-EC', {maximumFractionDigits: 1});
const era5Raster = {
  id: 'era5-202610', bounds: [-100.08, -11.04, -73.92, 7.08],
  local: 'data/era5-sst-202610-mercator.png', globe: 'data/era5-sst-202610-geografico.png',
  credit: 'Contains modified Copernicus Climate Change Service information 2026 · C3S/ECMWF',
};
let cfsData, windData, lastForecastDay;

async function loadAtlasData(path) {
  const response = await fetch(path, {signal: AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error(`Datos no disponibles (${response.status})`);
  return response.json();
}

async function refreshWind(cities) {
  const batches = [];
  for (let i = 0; i < cities.length; i += 13) batches.push(cities.slice(i, i + 13));
  const groups = await Promise.all(batches.map(async batch => {
    const params = new URLSearchParams({
      latitude:batch.map(city => city.lat).join(','), longitude:batch.map(city => city.lon).join(','),
      daily:'wind_speed_10m_max,wind_direction_10m_dominant', timezone:'America/Guayaquil',
      forecast_days:'16', models:'gfs_global', wind_speed_unit:'kmh',
    });
    const data = await loadAtlasData('https://api.open-meteo.com/v1/gfs?' + params);
    const results = Array.isArray(data) ? data : [data];
    if (results.length !== batch.length) throw new Error('Viento incompleto');
    return batch.map((city,index) => {
      const {daily, daily_units, latitude, longitude} = results[index];
      if (Math.abs(latitude-city.lat) > .3 || Math.abs(longitude-city.lon) > .3
        || daily_units?.wind_speed_10m_max !== 'km/h' || daily?.time.length !== 16) {
        throw new Error('Viento incompatible');
      }
      return [city.id, Object.fromEntries(daily.time.map((day,i) =>
        [day,[daily.wind_speed_10m_max[i],daily.wind_direction_10m_dominant[i]]]))];
    });
  }));
  return {retrieved_at:new Date().toISOString(),series:Object.fromEntries(groups.flat())};
}

function colorClass(value, limits) {
  const slot = limits.findIndex(limit => value < limit);
  return slot === -1 ? limits.length : slot;
}

function windPoints() {
  return catalog.flatMap(city => {
    const [value, direction] = windData?.series?.[city.id]?.[lastForecastDay] ?? [];
    if (!Number.isFinite(value) || !Number.isFinite(direction)) return [];
    const cardinals = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
    return [{
      city, value, direction, color: windColors[colorClass(value, [15, 30, 50])],
      label: `${windNumber.format(value)} km/h · desde ${cardinals[Math.round(direction / 45) % 8]}`,
    }];
  });
}

function drawSeasonalRaster(data, month, variable, mercator) {
  const {x, y, months} = data;
  const west = x[0] - .5, east = x.at(-1) + .5;
  const south = y[0] - .5, north = y.at(-1) + .5;
  const project = lat => mercator ? Math.asinh(Math.tan(lat * Math.PI / 180)) : lat;
  const top = project(north), step = top - project(south);
  const scale = cfsScales[variable];
  const canvas = document.createElement('canvas');
  canvas.width = x.length * 16;
  canvas.height = y.length * 16;
  const ctx = canvas.getContext('2d');
  const pixelY = lat => Math.round((top - project(lat)) / step * canvas.height);
  const values = months[month];
  for (const [index, value] of values.entries()) {
    if (!Number.isFinite(value)) continue;
    const lat = y[Math.floor(index / x.length)];
    const a = pixelY(lat + .5), b = pixelY(lat - .5);
    ctx.fillStyle = scale.colors[colorClass(value, scale.limits)];
    ctx.fillRect(index % x.length * 16, a, 16, b - a);
  }
  return {url: canvas.toDataURL(), bounds: [west, south, east, north]};
}

function optionalScale(key) {
  if (key === 'wind') return {colors: windColors, limits: [15, 30, 50], unit: 'km/h'};
  return cfsScales[key];
}
