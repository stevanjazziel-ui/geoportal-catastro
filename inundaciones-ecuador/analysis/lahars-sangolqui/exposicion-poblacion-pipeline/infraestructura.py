"""Catalogue municipal infrastructure and clip it to the unmodified simulation grid."""
from collections import defaultdict
import json

import numpy as np
import shapely

from rutas import CENSUS

SOURCES = CENSUS / "fuentes"


def read(name):
    return json.loads((SOURCES/f"{name}-fuente.geojson").read_bytes())


def pieces(geom):
    if geom.geom_type == "LineString" and not geom.is_empty:
        return [geom]
    if hasattr(geom, "geoms"):
        return [part for component in geom.geoms for part in pieces(component)]
    return []


def catalog(module, cells, runs):
    grid = shapely.STRtree(cells)
    active = runs[-1][1] >= 5
    sites, source_urls = [], {}
    used = set()
    for name, kind, field, identity in (
        ("educacion", "Educación", "NOM_INSTIT", "COD_AMIE"),
        ("universidades", "Universidad", "Nombre", "OBJECTID"),
        ("salud", "Salud", "UNI_NOMBRE", "UNI_CODIGO"),
    ):
        collection = read(name)
        source_urls[name] = collection["source"]
        for row in collection["features"]:
            prop = row["properties"]
            label = str(prop[field] or "").strip()
            coord = row["geometry"]["coordinates"]
            key = (name, prop[identity])
            if not label or key in used or not (-79 < coord[0] < -78 and -1 < coord[1] < 0):
                raise ValueError(f"Equipamiento sin identificación, duplicado o fuera de rango: {label}")
            used.add(key)
            point = shapely.transform(module.shape(row["geometry"]), module.TO_METRIC, interleaved=False)
            indexes = grid.query(point, predicate="intersects")
            sites.append([label, kind, coord[:2], [int(i) for i in indexes]])

    collection = read("vias")
    source_urls["vias"] = collection["source"]
    geom = np.asarray([module.shape(row["geometry"]) for row in collection["features"]])
    roads = shapely.transform(geom, module.TO_METRIC, interleaved=False)
    # Unary union removes coincident linear parts before intersecting the lattice.
    canonical = np.asarray(pieces(shapely.union_all(roads)))
    parts = grid.query(canonical, predicate="intersects")
    eligible = active[parts[1]]
    lines = shapely.intersection(canonical[parts[0][eligible]], cells[parts[1][eligible]])
    target = parts[1][eligible]
    grouped = defaultdict(list)
    for cell, line in zip(target, lines, strict=True):
        if line.length > 1e-6:
            grouped[cell].extend(pieces(line))
    index = list(sorted(grouped))
    coords, lengths = [], []
    seen_boundaries = {}
    for cell in index:
        unique = shapely.union_all(grouped[cell])
        # Lines exactly on a grid edge can appear in two adjacent cells. Include
        # those pieces only once in the display, but count them wet if either is wet.
        for line in pieces(unique):
            key = shapely.normalize(line).wkb
            if key in seen_boundaries:
                seen_boundaries[key][2].append(int(cell))
            else:
                entry = [line,float(line.length),[int(cell)]]
                seen_boundaries[key] = entry
    for line,length,owners in seen_boundaries.values():
        location = shapely.transform(line,module.TO_MAP,interleaved=False)
        coords.append(([[round(x,7),round(y,7)] for x,y in location.coords], owners))
        lengths.append(length)
    arr = np.asarray(lengths)
    if not len(arr) or float(arr.sum()) > float(shapely.length(canonical).sum()) + .1:
        raise ValueError("La longitud recortada falla el control de soporte vial")
    print("Infraestructura municipal:",len(sites),"puntos y",len(arr),"segmentos candidatos",flush=True)
    return {"sites":sites,"roads":coords,"lengths":arr,"sources":source_urls,
            "roadInventory":len(roads)}


def query(infrastructure, values):
    roads = infrastructure["roads"]
    reached = values >= 5
    points = [i for i,row in enumerate(infrastructure["sites"]) if any(reached[k] for k in row[3])]
    segments = [i for i,(_,cells) in enumerate(roads) if any(reached[cell] for cell in cells)]
    return {"pointIds":points,"roadIds":segments,"roadM":round(float(infrastructure["lengths"][segments].sum()),3)}


def sectors():
    collection = read("sectores")
    rows = {}
    for feature in collection["features"]:
        code = feature["properties"]["sec"]
        if code in rows or len(code)!=12 or not code.startswith("1705"):
            raise ValueError("Código de sector censal inválido")
        geom = shapely.make_valid(shapely.from_geojson(json.dumps(feature["geometry"])))
        rows[code] = json.loads(shapely.to_geojson(shapely.set_precision(geom,.0000001)))
    return rows, collection["source"]
