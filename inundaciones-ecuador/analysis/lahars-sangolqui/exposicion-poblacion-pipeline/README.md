# Procesamiento de exposición poblacional a lahares

Los resultados del visor se preparan fuera del navegador. El procesamiento usa el Python local de `D:/codex/geoai-engine/.venv`, NumPy, Shapely, GeoPandas, Rasterio y la dependencia NetCDF4 que ya usa el proyecto. GeoRaga Engine se consultó para orientar el método. El cruce y la asignación se ejecutan como operaciones deterministas.

La variable `LAHAR_PROJECT_ROOT` permite ubicar la carpeta local de Sangolquí cuando el repositorio se extrae fuera de su estructura habitual. El directorio de salida para el visor se resuelve a partir de la ubicación de estos scripts. Las rutas de los ZIP, copias municipales, resultados y estados nativos parten de la carpeta local.

## Reproducción

1. `agregar_poblacion_vivienda.py` verifica el SHA‑256 del ZIP del INEC y agrega residentes, grupos de edad y viviendas particulares por código.
2. `precalcular_poblacion.py` vincula geometrías y códigos, resuelve solapes, verifica los bloques municipales y prepara el índice comprimido para el visor. La opción `--asset-dir` permite reproducir el índice fuera del sitio. El resultado incluye un JSON de auditoría y pruebas de conservación y de inclusión-exclusión por paso.
3. `acabado_flujo.py` coteja las series de espesor y rapidez con los NetCDF nativos antes de codificar los vectores y el depósito visible. Estos archivos complementan el motor gráfico.
4. `exportar_poblacion.py` escribe los GeoTIFF, el GeoPackage y el resumen temporal. Comprueba que los máximos exportados preserven los valores originales y que los totales exportados coincidan con el índice.

## Insumos locales

- `exposicion-censal/fuentes` contiene el ZIP CPV 2022, el control previo del INEC, las manzanas, los 275 sectores y las descargas de vías, educación, universidades y salud del plan municipal.
- El vínculo de usos y pisos usa la consulta del GAD en `revision-edificios-20261128`, la geometría original de `sources/municipal-buildings.geojson` y el inventario corregido que consume el visor.
- Los manifiestos, sus archivos publicados y los NetCDF originales de `study2025-municipal30-v1` y `study2025-cop30-v2` identifican las dos corridas verificadas.
- `exposicion-censal/verificar_visor_poblacion.py` prueba el visor local con Chrome, el reloj, los indicadores, las descargas, el acceso a RA y la selección individual. Las capturas quedan en `exposicion-censal/resultados`.

Las descargas y los índices grandes se sirven desde los archivos del repositorio en el despliegue estático. Las fuentes censales detalladas permanecen en el espacio de trabajo. El informe del visor recoge los supuestos de la interpolación y el alcance territorial.
