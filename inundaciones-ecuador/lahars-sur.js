'use strict';
(async () => {
  const $ = id => document.getElementById(id);
  const C = window.Cesium;
  const root = 'data/cotopaxi-sur/';
  const mirror = 'https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/main/inundaciones-ecuador/' + root;
  const palette = [[255,212,123,240], [242,150,76,245], [185,80,46,250]];
  const category = n => n < 50 ? 0 : n < 200 ? 1 : 2;
  const format = (value, digits = 1) => new Intl.NumberFormat('es-EC', {maximumFractionDigits: digits}).format(value);
  const minutes = seconds => seconds == null ? 'Sin detección' : format(seconds / 60, 0) + ' min';
  let frame = 0, timer = null, mesh, selected, buildingLayer, buildingPromise;

  async function asset(file) {
    for (const prefix of location.hostname.endsWith('.github.io') ? [mirror, root] : [root]) {
      try {
        const response = await fetch(prefix + file, {signal: AbortSignal.timeout(15000)});
        if (response.ok) return response;
      } catch (_) { /* A second source may be available on GitHub Pages. */ }
    }
    throw Error('No se pudo cargar ' + file);
  }

  async function binary(descriptor, Type) {
    const bytes = await (await asset(descriptor.file)).arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hex = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
    if (hex !== descriptor.sha256 || bytes.byteLength !== descriptor.bytes) throw Error('Archivo incompleto');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Type(await new Response(stream).arrayBuffer());
  }

  try {
    if (!C) throw Error('No se pudo cargar Cesium');
    const {bounds, rows, cols, cells, seconds, metrics, validation, inputs, assets} =
      await (await asset('scenario.json')).json();
    const [corners, terrain, fields, first] = await Promise.all([
      binary(assets.cells, Float32Array), binary(assets.terrain, Uint16Array),
      binary(assets.fields, Uint16Array), binary(assets.first, Uint16Array)
    ]);
    if (corners.length !== cells * 12 || terrain.length !== rows * cols ||
        fields.length !== seconds.length * cells * 3 || first.length !== cells) throw Error('Malla incompleta');
    const topology = LaharVisual.flowTopology(corners);
    const maxima = new Uint16Array(cells), maxSpeed = new Uint16Array(cells);
    for (let step = 0; step < seconds.length; step++) {
      const offset = step * cells * 3;
      for (let i = 0; i < cells; i++) {
        maxima[i] = Math.max(maxima[i], fields[offset + i]);
        maxSpeed[i] = Math.max(maxSpeed[i], fields[offset + cells + i]);
      }
    }

    const [west, south, east, north] = bounds;
    function elevation(lon, lat) {
      const x = Math.max(0, Math.min(cols - 1, (lon - west) / (east - west) * cols - .5));
      const y = Math.max(0, Math.min(rows - 1, (north - lat) / (north - south) * rows - .5));
      const c = Math.min(cols - 2, Math.floor(x)), r = Math.min(rows - 2, Math.floor(y));
      const i = r * cols + c, fx = x - c, fy = y - r;
      const z = ((terrain[i] * (1 - fx) + terrain[i + 1] * fx) * (1 - fy) +
        (terrain[i + cols] * (1 - fx) + terrain[i + cols + 1] * fx) * fy) / 10;
      const edge = Math.min(lon - west, east - lon, lat - south, north - lat);
      return z * Math.max(0, Math.min(1, 1 + edge / .04));
    }
    const scheme = new C.GeographicTilingScheme();
    const provider = new C.CustomHeightmapTerrainProvider({
      width: 64, height: 64, tilingScheme: scheme,
      credit: 'Copernicus GLO-30 © DLR/Airbus · UE/ESA',
      callback(x, y, level) {
        const rect = scheme.tileXYToRectangle(x, y, level);
        const values = new Float32Array(4096);
        for (let row = 0; row < 64; row++) {
          const lat = C.Math.toDegrees(rect.north - (rect.north - rect.south) * row / 63);
          for (let col = 0; col < 64; col++) {
            const lon = C.Math.toDegrees(rect.west + (rect.east - rect.west) * col / 63);
            values[row * 64 + col] = elevation(lon, lat);
          }
        }
        return values;
      }
    });
    const viewer = new C.Viewer('viewer', {
      baseLayer: new C.ImageryLayer(EcuadorImagery.fallback(C)), terrainProvider: provider,
      baseLayerPicker: false, geocoder: false, timeline: false, animation: false, homeButton: false,
      sceneModePicker: false, navigationHelpButton: false, fullscreenButton: false,
      infoBox: false, selectionIndicator: false, requestRenderMode: true
    });
    viewer.scene.globe.depthTestAgainstTerrain = true;
    viewer.scene.globe.baseColor = C.Color.fromCssColorString('#59604f');
    const relief = LaharVisual.hillshade({rows, cols, bbox:bounds, scale:.1}, terrain);
    const reliefLayer = viewer.imageryLayers.addImageryProvider(
      LaharVisual.canvasProvider(C, relief.canvas, C.Rectangle.fromDegrees(...bounds)));
    void EcuadorImagery.connect(viewer, C).then(() => viewer.imageryLayers.raiseToTop(reliefLayer));
    function focus(lon, lat, range, duration = 1) {
      viewer.camera.flyToBoundingSphere(
        new C.BoundingSphere(C.Cartesian3.fromDegrees(lon, lat, elevation(lon, lat)), range / 8),
        {offset: new C.HeadingPitchRange(0, C.Math.toRadians(-50), range), duration});
    }
    const flyOverview = duration => focus(-78.56, -.827, 48000, duration);
    $('overview').onclick = () => flyOverview();
    $('city').onclick = () => focus(-78.619, -.936, 7200);
    $('volcano').onclick = () => focus(-78.4378, -.6807, 10500);
    flyOverview(0);
    for (const source of inputs.sources) {
      const [lon, lat] = source.lonlat;
      viewer.entities.add({position: C.Cartesian3.fromDegrees(lon, lat, elevation(lon, lat) + 20),
        point: {pixelSize: 8, color: C.Color.ORANGE, outlineColor: C.Color.WHITE, outlineWidth: 2},
        label: {text: source.name, font: '13px Arial', showBackground: true,
          pixelOffset: new C.Cartesian2(0, -17)}});
    }

    const attributes = (kind, count, values, normalize = false) =>
      new C.GeometryAttribute({componentDatatype: kind, componentsPerAttribute: count, values, normalize});
    function draw(depth, directions, all) {
      if (mesh) viewer.scene.primitives.remove(mesh);
      mesh = null;
      const {colors: cornerColors, counts} = LaharVisual.flowCornerColors(topology, depth, palette, category);
      const heights = Float32Array.from(depth, n => n / 100);
      const bank = LaharVisual.flowCornerHeights(topology, depth, heights, counts);
      const xyz = [], colors = [], cellColors = [], uv = [], surface = [], direction = [], edges = [], cuts = [], indices = [];
      const cellUV = [[0,0], [1,0], [1,1], [0,1]];
      for (let i = 0; i < cells; i++) {
        if (depth[i] < 5) continue;
        const rgba = palette[category(depth[i])], offset = xyz.length / 3;
        const dry = LaharVisual.exteriorSides(topology, depth, i);
        const cut = LaharVisual.roundedCorners(topology, counts, i, dry);
        let centerLon = 0, centerLat = 0;
        const push = (lon, lat, h, color, pointUV) => {
          const p = C.Cartesian3.fromDegrees(lon, lat, elevation(lon, lat) + h + .35);
          xyz.push(p.x, p.y, p.z);
          colors.push(...color);
          cellColors.push(rgba[0], rgba[1], rgba[2]);
          uv.push(...pointUV);
          surface.push((lon-west) * 111300, (lat-south) * 111130, all ? 0 : frame * .21);
          direction.push(directions?.[i] || 0);
          edges.push(...dry);
          cuts.push(...cut);
        };
        for (let j = 0; j < 4; j++) {
          const k = i * 12 + j * 3, lon = corners[k], lat = corners[k + 1];
          const vertex = topology.corners[i * 4 + j], c = vertex * 3;
          push(lon, lat, bank[vertex], [cornerColors[c], cornerColors[c + 1], cornerColors[c + 2], rgba[3]], cellUV[j]);
          centerLon += lon / 4;
          centerLat += lat / 4;
        }
        push(centerLon, centerLat, heights[i], rgba, [.5, .5]);
        for (let j = 0; j < 4; j++) indices.push(offset + j, offset + (j + 1) % 4, offset + 4);
      }
      if (indices.length) {
        const p = new Float64Array(xyz), t = C.ComponentDatatype;
        const geometry = new C.Geometry({attributes: {
          position: attributes(t.DOUBLE, 3, p),
          color: attributes(t.UNSIGNED_BYTE, 4, new Uint8Array(colors), true),
          cellColor: attributes(t.UNSIGNED_BYTE, 3, new Uint8Array(cellColors), true),
          cellPosition: attributes(t.FLOAT, 2, new Float32Array(uv)),
          dryEdges: attributes(t.UNSIGNED_BYTE, 4, new Uint8Array(edges)),
          cutCorners: attributes(t.UNSIGNED_BYTE, 4, new Uint8Array(cuts)),
          flowDirection: attributes(t.UNSIGNED_BYTE, 1, new Uint8Array(direction)),
          flowPosition: attributes(t.FLOAT, 3, new Float32Array(surface))
        }, indices: new Uint32Array(indices), primitiveType: C.PrimitiveType.TRIANGLES,
        boundingSphere: C.BoundingSphere.fromVertices(p)});
        mesh = viewer.scene.primitives.add(new C.Primitive({
          geometryInstances: new C.GeometryInstance({geometry}), appearance: LaharVisual.flowAppearance(C),
          asynchronous: false, allowPicking: false
        }));
      }
      viewer.scene.requestRender();
    }

    const series = (step, field) => fields.subarray((step * 3 + field) * cells, (step * 3 + field + 1) * cells);
    const peakByCell = {
      area_km2: validation.wet_km2,
      max_depth_m: Math.max(...metrics.map(m => m.max_depth_m)),
      max_speed_m_s: Math.max(...metrics.map(m => m.max_speed_m_s))
    };
    function update() {
      const all = $('maximum').checked, depths = all ? maxima : series(frame, 0);
      $('time').disabled = all;
      $('time').value = frame;
      $('timeLabel').textContent = all ? 'Máximos de todo el recorrido' : minutes(seconds[frame]) + ' desde los aportes';
      const m = all ? peakByCell : metrics[frame];
      $('area').textContent = format(m.area_km2, 2) + ' km²';
      $('depth').textContent = format(m.max_depth_m) + ' m';
      $('speed').textContent = format(m.max_speed_m_s) + ' m/s';
      draw(depths, all ? null : series(frame, 2), all);
      if (selected != null) {
        const speed = (all ? maxSpeed : series(frame, 1))[selected] / 100;
        $('picked').textContent = 'Espesor ' + format(depths[selected] / 100, 2) + ' m · Velocidad ' +
          format(speed) + ' m/s · Primer registro ' + minutes(first[selected]);
      }
    }
    const click = new C.ScreenSpaceEventHandler(viewer.canvas);
    click.setInputAction(({position}) => {
      const ray = viewer.camera.getPickRay(position);
      const point = ray && viewer.scene.globe.pick(ray, viewer.scene);
      selected = null;
      if (point) {
        const carto = C.Cartographic.fromCartesian(point);
        const lon = C.Math.toDegrees(carto.longitude), lat = C.Math.toDegrees(carto.latitude);
        let nearest = (inputs.resolution_m / 111000 * .75) ** 2;
        for (let i = 0; i < cells; i++) {
          const k = i * 12;
          const d = (lon - (corners[k] + corners[k+6]) / 2) ** 2 + (lat - (corners[k+1] + corners[k+7]) / 2) ** 2;
          if (d < nearest) { selected = i; nearest = d; }
        }
      }
      $('picked').hidden = selected == null;
      if (selected != null) update();
    }, C.ScreenSpaceEventType.LEFT_CLICK);

    function pause() {
      clearInterval(timer);
      timer = null;
      $('play').textContent = '▶';
      $('play').setAttribute('aria-label', 'Reproducir');
    }
    $('play').onclick = () => {
      if (timer) return pause();
      $('maximum').checked = false;
      if (frame === seconds.length - 1) frame = 0;
      update();
      $('play').textContent = 'Ⅱ';
      $('play').setAttribute('aria-label', 'Pausar');
      timer = setInterval(() => {
        if (frame >= seconds.length - 1) return pause();
        frame++;
        update();
      }, 430);
    };
    $('time').oninput = () => { pause(); frame = Number($('time').value); update(); };
    $('maximum').onchange = () => { pause(); update(); };
    $('time').max = seconds.length - 1;
    $('arrival').textContent = minutes(validation.controls.Latacunga.first_wet_s);
    const control = validation.controls.Latacunga;
    $('peak').textContent = control.peak_proxy_s == null && control.largest_proxy_sample_s != null
      ? 'Fuera del intervalo comprobado' : minutes(control.peak_proxy_s);
    $('forcing').textContent = format(inputs.source_volume_m3 / 1e6, 2) + ' millones de m³ de mezcla de entrada · malla de ' +
      inputs.resolution_m + ' m · ' + minutes(inputs.duration_s) + ' simulados.';
    $('studyComparison').textContent = 'El estudio E3 estimó el pico en Latacunga aproximadamente al minuto ' +
      control.reference_peak_min + '. La cifra del visor se basa en un transecto aproximado, con salidas cada 2 minutos.';
    $('buildings').onchange = async () => {
      if (!$('buildings').checked && !buildingLayer) return;
      try {
        if (!buildingLayer) {
          $('buildingStatus').textContent = 'Conectando edificaciones…';
          const accessToken = window.ECUADOR_IMAGERY_CONFIG?.accessToken?.trim();
          if (!accessToken) throw Error('Falta acceso a la capa');
          buildingPromise ??= C.IonResource.fromAssetId(96188, {accessToken})
            .then(resource => C.Cesium3DTileset.fromUrl(resource, {
              maximumScreenSpaceError: 12, shadows: C.ShadowMode.DISABLED, enableShowOutline: false
            }))
            .then(layer => viewer.scene.primitives.add(layer));
          buildingLayer = await buildingPromise;
        }
        buildingLayer.show = $('buildings').checked;
        $('buildingStatus').textContent = buildingLayer.show ? 'La cota de las edificaciones está pendiente de cotejo local.' : '';
        viewer.scene.requestRender();
      } catch (_) {
        buildingPromise = null;
        $('buildings').checked = false;
        $('buildingStatus').textContent = 'La capa de edificios de Cesium no respondió.';
      }
    };
    $('export').onclick = () => {
      const rows = ['segundos,area_km2,espesor_max_m,velocidad_max_m_s,caudal_proxy_latacunga_m3_s,caudal_proxy_alaquez_m3_s'];
      metrics.forEach((m,i) => rows.push([seconds[i], m.area_km2, m.max_depth_m, m.max_speed_m_s,
        validation.controls.Latacunga.peak_proxy_series_m3_s[i], validation.controls['Aláquez'].peak_proxy_series_m3_s[i]].join(',')));
      const url = URL.createObjectURL(new Blob([rows.join('\r\n')], {type:'text/csv;charset=utf-8'}));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'cotopaxi-sur-serie.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    if (location.hostname.endsWith('.github.io')) {
      $('manifest').href = mirror + 'scenario.json';
      $('depthRaster').href = mirror + 'espesor-maximo-m.tif';
      $('arrivalRaster').href = mirror + 'primer-registro-s.tif';
    }
    if (validation.frames !== seconds.length) throw Error('Serie sin comprobación');
    $('loading').hidden = true;
    for (const id of ['overview', 'city', 'volcano', 'play', 'time', 'maximum', 'export', 'buildings']) $(id).disabled = false;
    update();
  } catch (error) {
    $('loading').textContent = 'No se pudo abrir el escenario. ' + error.message;
  }
})();
