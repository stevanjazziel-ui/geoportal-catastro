# Exposición de edificaciones ante lahares · Sangolquí

## Uso en el visor

Selecciona una construcción para abrir la ficha en el panel derecho. El mini visor comparte el escenario y el tiempo del mapa principal y tiene controles propios de orientación y zoom. El rojo proyecta sobre la cubierta la parte de la huella que coincide con celdas mojadas. Las zonas restantes conservan los materiales del bloque. La vista móvil tiene un panel inferior minimizable. «Volver al escenario» recupera las opciones anteriores.

«Estadísticas de exposición» muestra el inventario analizado, los bloques expuestos, el área única, las categorías, los bloques más expuestos y los equipamientos con huellas cotejadas. Los resultados se pueden seleccionar para centrar el mapa y abrir su ficha. La temática usa cinco intervalos configurables y se puede apagar. Los perfiles, puentes, terreno LiDAR, rutas y reloj conservan sus controles. La capa original «Solo Cesium» mantiene su ficha de origen y carece del índice de huellas necesario para las intersecciones.

La ficha individual y la estadística colectiva exportan CSV, GeoJSON y GeoPackage. La ficha también genera PNG. Los atributos registran escenario, tiempo de consulta, unidades, umbral, resolución y criterios de interpretación. El GeoPackage incluye la huella en EPSG:4326 y una tabla de metodología. El cálculo de áreas se conserva en EPSG:32717.

## Método

- **Inventario.** Se usaron 53.164 huellas que el visor representa, con las revisiones de cubiertas y las supresiones de duplicados ya publicadas. Se comprobó que la geometría del inventario coincide en las tres vistas. Se vinculó el índice a las huellas, correcciones y resultados mediante SHA-256.
- **Intersección.** Se convirtió el inventario a WGS 84 / UTM 17S, se reconstruyó la malla física de 30 m a partir de sus coordenadas originales y se cruzaron las huellas con un índice espacial. Los fragmentos se almacenaron por celda con sus áreas métricas. El porcentaje usa el área horizontal de la huella como denominador. El área colectiva une las huellas expuestas por celda y evita contar dos veces intersecciones entre edificios.
- **Umbral.** Se eligieron 5 cm por omisión porque es el límite inferior de cobertura del paquete público y de la leyenda física del visor. Los espesores se codifican en centímetros. Se puede subir el umbral y configurar los tres cortes intermedios de la escala temática.
- **Tiempo.** La exposición instantánea usa el estado publicado del reloj. La máxima es el mayor porcentaje instantáneo observado en los 51 estados de 0 a 150 min, cada 3 min. La acumulada une las celdas cuyo espesor máximo alcanza el umbral en cualquier momento. Puede incluir pasos entre estados. La gráfica distingue la acumulación alcanzada hasta cada estado guardado. La primera llegada muestra el intervalo de la primera detección muestreada. La duración aproxima la integral de los intervalos expuestos usando trapecios en el indicador binario. La velocidad máxima toma únicamente muestras que alcanzaron simultáneamente el umbral de espesor.
- **Ambos recorridos.** Los estados comparten el mismo reloj. Las celdas coincidentes se cuentan una vez y conservan el mayor espesor de las dos corridas. La velocidad usa el mayor valor muestreado entre las corridas que cumplen el umbral en esa celda y ese estado.
- **Equipamientos.** Se cotejaron espacialmente las huellas del Centro de Salud Capelo y del Centro de Salud Selva Alegre con polígonos de OpenStreetMap y referencias del MSP. El inventario crítico es parcial. Una dirección institucional, por sí sola, no permite atribuir una huella a un establecimiento.

La amenaza se describe con el alcance, espesor y velocidad calculados. La exposición mide la coincidencia espacial de ese flujo con la huella. La vulnerabilidad requiere información sobre la respuesta de la construcción. Una estimación de daño exige un modelo estructural validado, separado de este cruce geométrico. Los edificios siguen sin actuar como obstáculos en la malla hidráulica.

## Resultados de control

Umbral de 5 cm y recorrido completo, con 53.164 huellas analizadas en cada vista.

| Vista | Bloques expuestos | Área única expuesta |
|---|---:|---:|
| Pita · terreno municipal | 2.791 | 405.676,99 m² |
| Santa Clara · corrida inicial | 7.791 | 936.304,22 m² |
| Ambos recorridos | 8.577 | 1.093.088,65 m² |

En 2.003 bloques con exposición en ambos recorridos, la suma independiente sobrestima el área respecto de la unión espacial. Los casos de control incluyen una huella seca (`cat-1`), una parcialmente expuesta (`cat-1121`, 52,49 % acumulado), y una irregular que cruza varias celdas y queda completamente expuesta (`cat-0`).

## Implementación y rendimiento

| Archivo | Función |
|---|---|
| `lahars.html`, `lahars-exposure.css` | Ficha, controles, estadísticas y adaptación móvil |
| `lahars.js` | Conexión al reloj y selección, reutilización de cubiertas y materiales, temática opcional |
| `lahars-exposure.js` | Mini visor con Cesium, ficha, gráfica, navegación y descargas |
| `lahars-exposure-worker.js` | Cálculo temporal a partir de las intersecciones y estadísticas sin bloquear la interfaz |
| `lahars-exposure-export.js`, `vendor/sqljs/` | Exportación local, incluido SQLite en WebAssembly |
| `data/sangolqui-lahars/exposicion-edificios-v1.json.gz` | Índice de las intersecciones, estados y máximos usados por el módulo |
| `tools/prepare_pages_site.py` | Separación de la interfaz y los archivos binarios durante la publicación |
| `exposicion-edificios/precalcular.py` | Geoprocesamiento reproducible en el proyecto local |
| `exposicion-edificios/verificar_calculo.cjs`, `verificar_visor.py`, `verificar_archivos.py` | Pruebas numéricas, de interfaz y de exportación |

El índice comprimido pesa 1,87 MB y contiene 17.185 fragmentos en 6.167 celdas. Se solicita al usar la ficha, la temática, los parámetros o las estadísticas. El precálculo local duró 14,74 s. La prueba en Node registró 241–464 ms para preparar los 51 estados y 50–55 ms para un resumen completo con temática. Estas mediciones corresponden al equipo de prueba y no incluyen la red, el tiempo de carga del mapa ni la ejecución de WebGL. El mini visor se crea al seleccionar y libera su escena al salir. En su contexto de WebGL solo se carga la geometría del bloque seleccionado, junto con el terreno y celdas adyacentes.

El índice y el binario WebAssembly se sirven desde una revisión fija de GitHub Raw, con un espejo y control de integridad SHA-256. La interfaz y la documentación se sirven desde GitHub Pages.

## Comprobaciones y límites

Se contrastaron áreas con una intersección geométrica independiente, se verificaron los porcentajes, la suma de categorías, la unión de escenarios y la monotonía cronológica de los 8.577 casos de exposición combinada. Se verificó el cambio de umbral y los límites de color. El punto de restauración local es `codex/restaurar-lahares-antes-exposicion` y corresponde a `c4e78f0`.

En Chrome se comprobó la selección sobre el mapa, la navegación entre las tres vistas, el avance y la pausa, la selección desde el ranking, la capa de color y su apagado. Con un ancho de 393 px se comprobó el panel inferior y que la ficha del Pita conserve el minuto de la selección. Se abrieron los CSV, GeoJSON y GeoPackage generados, se verificaron 53.164 filas en la exportación colectiva y se validaron sus geometrías e integridad SQLite. También se abrió el PNG individual.

La resolución de 30 m limita la precisión de la afectación de edificios individuales y de cauces estrechos. La visualización roja proyecta el cruce medido sobre la cubierta y no cuantifica la altura mojada de fachadas. Las duraciones, llegadas y velocidades dependen del muestreo temporal. Un paso entre estados puede contribuir a la huella acumulada sin proporcionar tiempo exacto ni velocidad verificable. Si la huella queda fuera del dominio, se informa como no disponible. La simulación sigue siendo exploratoria. Quedan pendientes la ampliación del inventario crítico y cualquier evaluación de vulnerabilidad o daño estructural con datos e indicadores validados.

GeoRaga Engine orientó la elección del geoprocesamiento convencional. La intersección se implementó con Shapely y PyProj. La separación entre el índice geométrico, el procesamiento temporal y la ficha permite añadir un modelo de vulnerabilidad por identificador con evidencia independiente.

- [CesiumJS y sus primitivas](https://cesium.com/learn/cesiumjs/ref-doc/Primitive.html)
- [Estándar GeoPackage del OGC](https://www.geopackage.org/spec140/index.html)
- [sql.js v1.13.0](https://github.com/sql-js/sql.js/releases/tag/v1.13.0)
- [Catastro de Rumiñahui](https://geoide.ruminahui.gob.ec/catastro/)
- [Centro de Salud Capelo, directorio MSP](https://www.salud.gob.ec/wp-content/uploads/2026/10/Directorio-de-Fiebre-Amarilla-final.pdf)
- [Centro de Salud Selva Alegre, referencia MSP](https://www.salud.gob.ec/wp-content/uploads/2021/09/ESTABLECIMIENTOS-VACUNACION-COVID19-DE-LA-COORDINACION-ZONAL-2.pdf)
