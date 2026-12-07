async function loadAtlasData(path) {
  const response = await fetch(path, {signal: AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error(`Datos no disponibles (${response.status})`);
  if (!path.endsWith('.gz')) return response.json();
  const bytes = new Uint8Array(await response.arrayBuffer());
  const body = new Blob([bytes]).stream();
  const decoded = bytes[0] === 31 && bytes[1] === 139
    ? body.pipeThrough(new DecompressionStream('gzip')) : body;
  return new Response(decoded).json();
}

function connectAtlasForecast(cities, selectCity) {
  const find = id => document.getElementById(`forecast-${id}`);
  const from = find('from'), to = find('to'), refresh = find('refresh');
  const national = find('national'), rows = find('rows'), status = find('status');
  const timeline = find('timeline'), metric = find('metric'), play = find('play');
  const hourly = find('hourly'), hourlyStatus = find('hourly-status'), bars = find('bars');
  const date = new Intl.DateTimeFormat('es-EC', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const timestamp = new Intl.DateTimeFormat('es-EC', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Guayaquil',
  });
  const amount = new Intl.NumberFormat('es-EC', { maximumFractionDigits: 1 });
  const mm = value => Number.isFinite(value) ? `${amount.format(value)} mm` : '—';
  let record, selected, days = [], activeDay, playback, hourRequest = 0;
  const hourlyCache = new Map();
  let coverage = '';

  function stop() {
    clearInterval(playback);
    playback = null;
    play.textContent = '▶ Reproducir lluvia';
  }

  function labelDay(day) {
    return day ? date.format(new Date(day)) : '—';
  }

  function setDay(index) {
    activeDay = days[index];
    timeline.value = index;
    render();
  }

  function setIntervalDays() {
    days = Object.keys(record.series[cities[0].id]).sort()
      .filter(day => day >= from.value && day <= to.value);
    timeline.max = days.length - 1;
    setDay(Math.max(days.indexOf(activeDay), 0));
  }

  function fetchHourly({lat, lon}) {
    const params = new URLSearchParams({
      latitude: lat, longitude: lon, hourly: 'precipitation',
      timezone: 'America/Guayaquil', forecast_days: '16', models: 'gfs_global',
    });
    return fetch(`https://api.open-meteo.com/v1/gfs?${params}`, {signal: AbortSignal.timeout(15000)})
      .then(response => {
        if (!response.ok) throw new Error('Servicio no disponible');
        return response.json();
      }).then(data => {
        const {time, precipitation} = data.hourly;
        if (data.hourly_units?.precipitation !== 'mm' || time.length !== precipitation.length) {
          throw new Error('Serie incompatible');
        }
        return time.map((stamp, index) => [stamp, precipitation[index]]);
      });
  }

  async function renderHourly() {
    if (!hourly.open || !selected || !activeDay) return;
    const ticket = ++hourRequest;
    const {id, name} = selected;
    const day = activeDay;
    bars.replaceChildren();
    hourlyStatus.textContent = `Consultando horas del ${labelDay(day)} en ${name}…`;
    const request = hourlyCache.get(id) ?? fetchHourly(selected);
    hourlyCache.set(id, request);
    try {
      const series = await request;
      if (ticket !== hourRequest) return;
      const values = series.filter(([stamp, value]) => stamp.startsWith(day) && Number.isFinite(value) && value >= 0);
      if (!values.length) {
        hourlyStatus.textContent = `GFS sin datos horarios para el ${labelDay(day)}.`;
        return;
      }
      const [peakTime, peak] = values.reduce((max, row) => row[1] > max[1] ? row : max, values[0]);
      hourlyStatus.textContent = peak > 0
        ? `${labelDay(day)} · Máximo ${mm(peak)}/h en la hora que termina a las ${peakTime.slice(11)}.`
        : `${labelDay(day)} · 0 mm/h en las horas disponibles.`;
      for (const [stamp, value] of values) {
        const time = stamp.slice(11);
        const bar = document.createElement('li');
        bar.title = `Hasta ${time}: ${mm(value)}/h`;
        bar.setAttribute('aria-label', bar.title);
        bar.style.setProperty('--rain-height', `${peak ? 100 * value / peak : 0}%`);
        bar.textContent = time.slice(0, 2);
        bars.append(bar);
      }
    } catch {
      if (hourlyCache.get(id) === request) hourlyCache.delete(id);
      if (ticket === hourRequest) hourlyStatus.textContent = 'El pronóstico por hora no está disponible. El pronóstico diario sigue visible.';
    }
  }

  function render() {
    if (!record || !selected || !activeDay) return;
    const daily = city => Object.entries(record.series[city.id])
      .filter(([day]) => day >= from.value && day <= to.value)
      .sort(([a], [b]) => a.localeCompare(b));
    const summary = city => {
      const values = daily(city).map(([, value]) => value);
      const complete = values.length && values.every(Number.isFinite);
      const peak = complete ? Math.max(...values) : null;
      return [city, peak, complete ? values.reduce((total, value) => total + value, 0) : null,
        complete ? daily(city).find(([, value]) => value === peak)[0] : null];
    };
    const addRow = (label, values) => {
      const row = rows.insertRow();
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.append(label);
      row.append(heading);
      for (const value of values) row.insertCell().textContent = mm(value);
    };
    const ordered = cities.map(summary).sort((a, b) => (b[1] ?? -1) - (a[1] ?? -1));
    const samples = ordered.map(([city, peak, total]) => {
      const value = metric.value === 'daily' ? record.series[city.id][activeDay]
        : metric.value === 'total' ? total : peak;
      return {city, value, label: mm(value)};
    }).filter(({value}) => Number.isFinite(value));
    const interval = `${labelDay(from.value)}–${labelDay(to.value)}`;
    const caption = metric.value === 'daily' ? `Lluvia prevista · ${labelDay(activeDay)}`
      : metric.value === 'total' ? `Acumulado previsto · ${interval}`
      : `Día más lluvioso · ${interval}`;
    document.dispatchEvent(new CustomEvent('atlas-forecast', {detail: {samples, caption, day: activeDay}}));
    find('day').textContent = labelDay(activeDay);
    timeline.setAttribute('aria-valuetext', labelDay(activeDay));
    timeline.disabled = play.disabled = days.length < 2 || metric.value !== 'daily';
    metric.disabled = false;
    const all = national.checked;
    const [, peak, total, peakDay] = summary(selected);
    find('summary').textContent = all ? 'Localidades ordenadas por su máximo diario.'
      : `${labelDay(activeDay)}: ${mm(record.series[selected.id][activeDay])} · Acumulado: ${mm(total)} · Día más lluvioso: ${peakDay ? `${labelDay(peakDay)} (${mm(peak)})` : '—'}`;
    renderHourly();
    find('table').hidden = false;
    find('caption').textContent = all ? 'Pronóstico por localidad' : `Lluvia prevista en ${selected.name}`;
    find('column').textContent = all ? 'Localidad' : 'Fecha';
    find('rain').textContent = all ? 'Máx. diario' : 'Lluvia';
    find('total').hidden = !all;
    rows.replaceChildren();
    if (!all) {
      for (const [day, value] of daily(selected)) addRow(date.format(new Date(day)), [value]);
      return;
    }
    for (const [city, max, sum] of ordered) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = city.name;
      button.addEventListener('click', () => {
        national.checked = false;
        selectCity(city.id);
      });
      addRow(button, [max, sum]);
    }
  }

  function load(data) {
    const forecastDays = Object.keys(data.series?.[cities[0].id] ?? {}).sort();
    const instant = new Date(data.retrieved_at);
    if (!forecastDays.length || !Number.isFinite(+instant) || forecastDays.some(day => !/^\d{4}-\d{2}-\d{2}$/.test(day))
      || cities.some(({ id }) => !data.series[id] || Object.keys(data.series[id]).length !== forecastDays.length
        || forecastDays.some(day => {
          const value = data.series[id][day];
          return value !== null && (!Number.isFinite(value) || value < 0);
        }))) {
      throw new Error('Pronóstico incompleto');
    }
    record = data;
    stop();
    hourlyCache.clear();
    const clamp = (day, fallback) => forecastDays.includes(day) ? day : fallback;
    from.min = to.min = forecastDays[0];
    from.max = to.max = forecastDays.at(-1);
    from.value = clamp(from.value, from.min);
    to.value = clamp(to.value, to.max);
    if (from.value > to.value) to.value = from.value;
    from.disabled = to.disabled = national.disabled = false;
    const stale = Date.now() - +instant > 24 * 60 * 60 * 1000;
    coverage = `${stale ? 'Copia guardada · ' : ''}Consulta del ${timestamp.format(instant)} (Ecuador).`;
    status.textContent = coverage;
    setIntervalDays();
  }

  from.addEventListener('change', () => {
    from.value = [from.min, from.value, from.max].sort()[1];
    if (from.value > to.value) to.value = from.value;
    stop();
    setIntervalDays();
  });
  to.addEventListener('change', () => {
    to.value = [to.min, to.value, to.max].sort()[1];
    if (to.value < from.value) from.value = to.value;
    stop();
    setIntervalDays();
  });
  national.addEventListener('change', render);
  hourly.addEventListener('toggle', renderHourly);
  metric.addEventListener('change', () => {
    stop();
    render();
  });
  timeline.addEventListener('input', () => {
    stop();
    setDay(Number(timeline.value));
  });
  play.addEventListener('click', () => {
    if (playback) {
      stop();
      return;
    }
    if (+timeline.value === days.length - 1) setDay(0);
    play.textContent = '❚❚ Pausar lluvia';
    playback = setInterval(() => {
      setDay(+timeline.value + 1);
      if (+timeline.value === days.length - 1) stop();
    }, 1100);
  });
  document.getElementById('enso-layer').addEventListener('change', stop);

  loadAtlasData('data/pronostico-gfs.json.gz').then(load).catch(() => {
    status.textContent = 'No hay una copia local. Puedes consultar el servicio con Actualizar pronóstico.';
  }).finally(() => { refresh.disabled = false; });

  refresh.addEventListener('click', async () => {
    refresh.disabled = true;
    status.textContent = 'Consultando NOAA GFS…';
    try {
      const batches = [];
      for (let i = 0; i < cities.length; i += 13) batches.push(cities.slice(i, i + 13));
      const forecasts = await Promise.all(batches.map(async batch => {
        const params = new URLSearchParams({
          latitude: batch.map(city => city.lat).join(','),
          longitude: batch.map(city => city.lon).join(','),
          daily: 'precipitation_sum', timezone: 'America/Guayaquil', forecast_days: '16', models: 'gfs_global',
        });
        const response = await fetch(`https://api.open-meteo.com/v1/gfs?${params}`, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error('No respondió GFS');
        const data = await response.json();
        const results = Array.isArray(data) ? data : [data];
        if (results.length !== batch.length) throw new Error('Respuesta incompleta');
        return batch.map((city, index) => {
          const { latitude, longitude, daily, daily_units } = results[index];
          if (Math.abs(latitude - city.lat) > 0.3 || Math.abs(longitude - city.lon) > 0.3
            || daily_units?.precipitation_sum !== 'mm' || daily?.time.length !== 16
            || daily.time.length !== daily.precipitation_sum.length) throw new Error('Respuesta incompatible');
          return [city.id, Object.fromEntries(daily.time.map((day, i) => [day, daily.precipitation_sum[i]]))];
        });
      }));
      load({ series: Object.fromEntries(forecasts.flat()), retrieved_at: new Date().toISOString() });
      document.dispatchEvent(new Event('atlas-forecast-refresh'));
    } catch {
      status.textContent = `No se pudo actualizar el pronóstico. ${coverage}`.trim();
    } finally {
      refresh.disabled = false;
    }
  });

  return city => {
    selected = city;
    render();
  };
}
