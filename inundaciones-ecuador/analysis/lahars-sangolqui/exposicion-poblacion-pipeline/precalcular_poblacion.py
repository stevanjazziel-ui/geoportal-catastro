"""Exposición censal usando las huellas municipales y las celdas UTM publicadas."""
import argparse
from collections import defaultdict
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from agregar_poblacion_vivienda import CODE, FIELDS
import infraestructura
from rutas import CENSUS, SITE, WORK

MODEL = WORK.parent / "shobol-pages-publico/inundaciones-ecuador/data/sangolqui-lahars"
OUT = CENSUS / "resultados"
MANZANAS = CENSUS / "fuentes/manzanas-inec2022.geojson"
CATASTRO = WORK / "revision-edificios-20261128/catastro-consulta.geojson"
CENSO = CENSUS / "fuentes/censo2022-poblacion-vivienda-sangolqui.csv"
ASSET = "exposicion-poblacion-cpv2022-v1.json.gz"
SCENARIOS = ("pita", "santa", "both")
SOURCE_CENSO = "INEC, Censo Ecuador 2022, Manzana/Localidad"


def load_building_index():
    spec = importlib.util.spec_from_file_location("edificios", WORK / "exposicion-edificios/precalcular.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.MODEL = MODEL
    module.REVISION = MODEL / module.REVISION.name
    manifests = module.published()
    entries, _, _ = module.inventory(manifests)
    data = json.loads(CATASTRO.read_bytes())
    if data.get("crs", {}).get("properties", {}).get("name") != "EPSG:32717":
        raise ValueError("La consulta municipal debe estar en EPSG:32717")
    municipal = {f["properties"]["objectid"]: f for f in data["features"]}
    raw = json.loads(module.asset(manifests[0]["buildings"]))["features"]
    original = json.loads((WORK/"sources/municipal-buildings.geojson").read_bytes())["features"]
    if len(raw) != len(municipal) or len(raw) != len(original):
        raise ValueError("El catastro y el inventario tienen tamaños distintos")
    oficial = []
    for i, (view, surveyed) in enumerate(zip(raw, original, strict=True)):
        objectid = surveyed["properties"]["objectid"]
        source = municipal[objectid]
        properties = source["properties"]
        raw_shape = module.shape(surveyed["geometry"])
        left = shapely.transform(raw_shape, module.TO_METRIC, interleaved=False)
        right = module.shape(source["geometry"])
        if (not module.shape(view["geometry"]).equals_exact(raw_shape.simplify(.000005), tolerance=1e-8)
            or abs(left.area-right.area) > max(.2,.004*left.area) or left.distance(right) > .2):
            raise ValueError(f"El bloque {objectid} difiere entre el catastro y el inventario")
        floors = properties["n_pisos"]
        oficial.append((properties["uso_bloq"], int(floors) if isinstance(floors, (int, float)) and 1 <= floors <= 100 else None))
    keys, all_keys, cells, domain = module.align_cells(manifests)
    depth_runs = []
    ids = {key: i for i, key in enumerate(all_keys)}
    for manifest, run_keys in zip(manifests, keys, strict=True):
        scenario, = manifest["cases"]
        n, t = manifest["cell_count"], len(module.TIME)
        positions = [ids[key] for key in run_keys]
        encoded = np.frombuffer(module.asset(scenario), dtype="<i4").reshape(t, 5, n)
        depth = np.zeros((t, len(cells)), dtype="uint16")
        peak = np.zeros(len(cells), dtype="uint16")
        raw_depth = np.cumsum(encoded[:, 0, :], axis=0, dtype="int32")
        maximum = np.frombuffer(module.asset(scenario["max_asset"]), dtype="<f4").reshape(3, n)[0]
        if not np.isfinite(maximum).all() or np.any(raw_depth < 0) or max(float(maximum.max()), int(raw_depth.max())) >= 65535:
            raise ValueError("Resultado de espesor inválido")
        depth[:, positions] = raw_depth
        peak[positions] = np.maximum(maximum, raw_depth.max(axis=0))
        depth_runs.append((depth, peak))
    depth_runs.append(tuple(np.maximum(a, b) for a, b in zip(*depth_runs, strict=True)))
    hashes = {
        name: {"geometry": m["geometry"]["sha256"], "depth": m["cases"][0]["sha256"], "peak": m["cases"][0]["max_asset"]["sha256"]}
        for name, m in zip(SCENARIOS, manifests)
    }
    return module, entries, oficial, cells, domain, depth_runs, hashes


def census():
    table = pd.read_csv(CENSO, dtype={column: str for column in CODE}, keep_default_na=False)
    table["codigo"] = table[list(CODE)].agg("".join, axis=1)
    valid = table.I06.ne("") & table.I07.eq("") & ~table[list(CODE[3:])].eq("888").any(axis=1)
    layer = gpd.read_file(MANZANAS).rename(columns={"man": "codigo"}).to_crs(32717)
    blocks = layer[["codigo", "geometry"]].merge(table.loc[valid, ["codigo", *FIELDS]], how="left", validate="1:1")
    blocks = blocks.sort_values("codigo", ignore_index=True)
    if not blocks.is_valid.all() or not blocks.codigo.str.match(r"170550\d{9}$").all():
        raise ValueError("Cartografía censal inválida")
    blocks["kind"]="block"
    count_blocks=len(blocks)
    blocks_linked=int(blocks.residentes.notna().sum())
    resident_blocks=int(blocks.residentes.sum())
    housing_blocks=int(blocks.viviendas.sum())
    localities=table.loc[table.I06.eq("") & table.I07.ne("") & ~table[list(CODE[3:])].eq("888").any(axis=1)].copy()
    localities["codigo"]=localities[list(CODE[:5])].agg("".join,axis=1)
    grouped=localities.groupby("codigo",as_index=False)[list(FIELDS)].sum()
    official,_=infraestructura.sectors()
    if (not set(grouped.codigo).issubset(official) or set(grouped.codigo)&set(blocks.codigo.str[:12])
        or int(grouped.residentes.sum())!=5249):
        raise ValueError("Las localidades no corresponden exclusivamente a sectores dispersos oficiales")
    rural_shapes=[shapely.from_geojson(json.dumps(official[x])) for x in grouped.codigo]
    rural=gpd.GeoDataFrame(grouped,geometry=rural_shapes,crs=4326).to_crs(32717)
    rural["kind"]="rural"
    blocks=gpd.GeoDataFrame(pd.concat([blocks,rural],ignore_index=True),geometry="geometry",crs=32717)
    geom = np.asarray(blocks.geometry)
    pairs = shapely.STRtree(geom).query(geom, predicate="intersects")
    other = pairs[0] < pairs[1]
    overlap = shapely.area(shapely.intersection(geom[pairs[0][other]], geom[pairs[1][other]]))
    areas = shapely.area(geom)
    priority = np.lexsort((blocks.codigo.to_numpy(), areas,blocks.kind.eq("rural").to_numpy()))
    rank = np.argsort(priority)
    conflicts = defaultdict(list)
    for i, j in pairs[:, other].T[overlap > 1e-8]:
        first, second = (i, j) if rank[i] < rank[j] else (j, i)
        conflicts[second].append(first)
    clean = geom.copy()
    for i, neighbors in conflicts.items():
        clean[i] = geom[i].difference(shapely.union_all(geom[neighbors]))
    if np.any(shapely.area(clean) <= 0) or not shapely.is_valid(clean).all():
        raise ValueError("Al resolver límites compartidos quedó una manzana sin geometría válida")
    blocks = blocks.set_geometry(clean)
    checked = shapely.STRtree(clean).query(clean, predicate="intersects")
    distinct = checked[0] < checked[1]
    if np.any(shapely.area(shapely.intersection(clean[checked[0][distinct]], clean[checked[1][distinct]])) > .001):
        raise ValueError("Persisten solapes en las manzanas procesadas")
    topology = {"overlapPairs": int(np.count_nonzero(overlap > .02)),
                "overlapAreaM2": round(float((areas - shapely.area(clean)).sum()), 3)}
    if not np.array_equal(blocks.residentes.dropna().astype(int), blocks.loc[blocks.residentes.notna(), list(FIELDS[1:5])].sum(axis=1)):
        raise ValueError("Los grupos de edad no conservan el total")
    linked = int(blocks.residentes.sum())
    if resident_blocks != 97562 or linked != 102811 or int(table.residentes.sum()) != 102863:
        raise ValueError("El cruce no reproduce el control censal anterior")
    return blocks, {**topology, "linked": linked, "cabecera": int(table.residentes.sum()),
                    "unlinked": int(table.residentes.sum()) - linked, "housing": int(blocks.viviendas.sum()),
                    "blocks":count_blocks, "blocksLinked":blocks_linked, "blockResidents":resident_blocks,
                    "blockHousing":housing_blocks, "ruralUnits":len(rural), "ruralResidents":int(rural.residentes.sum())}


def weighted_support(blocks, entries, official):
    geom = np.asarray(blocks.geometry)
    tree = shapely.STRtree(geom)
    municipal = [(slot, outline, official[slot][1]) for slot, _, outline, _ in entries
                 if slot < len(official) and official[slot][0] == "RESIDENCIAL"]
    idx = np.asarray([row[0] for row in municipal])
    footprints = np.array([row[1] for row in municipal])
    levels = np.array([row[2] or 1 for row in municipal])
    pair = tree.query(footprints, predicate="intersects")
    raw = shapely.intersection(footprints[pair[0]], geom[pair[1]])
    valid = shapely.area(raw) > .01
    source, owner = pair[:, valid]
    raw = raw[valid]
    by_block = defaultdict(list)
    for i, block in enumerate(owner):
        by_block[block].append(i)
    supports, owners, slots, weights, floors = [], [], [], [], []
    for block in range(len(blocks)):
        candidates = sorted(by_block[block], key=lambda i: int(idx[source[i]]))
        if not candidates:
            supports.append(geom[block])
            owners.append(block)
            slots.append(-1)
            weights.append(geom[block].area)
            floors.append(1)
            continue
        # Resolve municipal footprint overlap once, within each census unit.
        order = np.asarray(candidates)
        pieces = raw[order]
        joins = shapely.STRtree(pieces).query(pieces, predicate="intersects")
        earlier = defaultdict(list)
        for i, j in zip(*joins, strict=True):
            if j < i:
                earlier[i].append(j)
        for i, position in enumerate(order):
            part = pieces[i]
            if i in earlier:
                part = part.difference(shapely.union_all(pieces[earlier[i]]))
            area = part.area
            if area <= 1e-6:
                continue
            local = source[position]
            owners.append(block)
            slots.append(idx[local])
            supports.append(part)
            weights.append(area * levels[local])
            floors.append(levels[local])
    owners, slots, weights, floors = map(np.asarray, (owners, slots, weights, floors))
    denominators = np.bincount(owners, weights, minlength=len(blocks))
    shares = weights / denominators[owners]
    if np.any(denominators <= 0) or not np.allclose(np.bincount(owners, shares, minlength=len(blocks)), 1, atol=1e-10):
        raise ValueError("La distribución no conserva la población por unidad")
    return np.array(supports), owners, slots, shares, floors


def crosses(polygons, cells, tree):
    left, right = tree.query(polygons, predicate="intersects")
    areas = shapely.area(shapely.intersection(polygons[left], cells[right]))
    keep = areas > 1e-6
    return left[keep], right[keep], areas[keep]


def encode_depth(cm):
    return (cm >= 5).astype("uint8") + (cm >= 50) + (cm >= 200)


def calculate(blocks, support, owners, slots, shares, cells, domain, runs, entries, critical, infra):
    n = len(blocks)
    tree = shapely.STRtree(cells)
    si, cell, touched_area = crosses(support, cells, tree)
    bi, bcell, barea = crosses(np.asarray(blocks.geometry), cells, tree)
    building_geoms = np.array([entry[2] for entry in entries])
    ei, ecell, earea = crosses(building_geoms, cells, tree)
    building_area = shapely.area(building_geoms)
    domain_buildings = shapely.covers(domain,building_geoms)
    selection = {slot: i for i, (slot, *_) in enumerate(entries)}
    critical_ids = [([selection[s] for s in f["slots"] if s in selection], f) for f in critical]
    support_area = shapely.area(support)
    covered = np.bincount(si, touched_area, minlength=len(support))
    miss = covered - support_area
    if np.any(miss > .001):
        raise ValueError(f"Las superficies de soporte se duplicaron hasta {miss.max():.6f} m²")
    ratio = touched_area / np.maximum(support_area, covered)[si]
    weight = ratio * shares[si]
    owner = owners[si]
    residential = slots >= 0
    resident = blocks.residentes.fillna(0).to_numpy()
    housing = blocks.viviendas.fillna(0).to_numpy()
    known = blocks.residentes.notna().to_numpy()
    results, feature_values = {}, {}
    for name, (depth, peak) in zip(SCENARIOS, runs, strict=True):
        first = np.full(n, -1, dtype="int16")
        accumulation = np.zeros(depth.shape[1], dtype="uint16")
        histories = {"instant": [], "cumulative": [], "maximum": []}
        summaries = {mode: [] for mode in histories}
        exposed_buildings = {}
        for t in range(len(depth)+1):
            if t < len(depth):
                values = depth[t]
                np.maximum(accumulation, values, out=accumulation)
                active = np.bincount(bi, weights=(values[bcell] >= 5), minlength=n) > 0
                first[(first < 0) & active] = t
                states = (("instant", values), ("cumulative", accumulation))
            else:
                states = (("maximum", peak),)
            for mode, values in states:
                categories = encode_depth(values)
                bands = [
                    np.bincount(owner, weights=weight*(categories[cell] == cat), minlength=n)
                    for cat in (1, 2, 3)
                ]
                fractions = np.sum(bands, axis=0)
                binary = np.zeros(len(support), dtype=bool)
                np.logical_or.at(binary, si, categories[cell] > 0)
                people_in_buildings = np.bincount(owners, weights=shares * residential * binary, minlength=n)
                hectare = np.bincount(bi, barea*(categories[bcell] > 0), minlength=n)
                exposed = np.bincount(ei, earea*(categories[ecell] > 0), minlength=len(entries))
                pct = np.minimum(100, exposed/building_area*100)
                building_class = np.searchsorted([0,30,60,90], pct, side="right")
                building_class[pct <= 1e-9] = 0
                count_by_class = np.bincount(building_class[domain_buildings], minlength=5)
                if np.any(fractions > 1.000001) or np.any(hectare > blocks.area.to_numpy() + .03):
                    raise ValueError(f"Exposición superior al soporte en {name}, {mode}, {t}")
                facilities = [f["name"] for ids,f in critical_ids if np.any(exposed[ids] * domain_buildings[ids] > 0)]
                ranking = np.flatnonzero(hectare > 1e-6)
                residents = resident * fractions
                rows = [[int(i), *[round(float(b[i]*resident[i]), 4) for b in bands],
                         round(float(housing[i]*fractions[i]), 4),
                         round(float(hectare[i]), 3),
                         round(float(resident[i]*people_in_buildings[i]), 4),
                         round(float(fractions[i]), 6)] for i in ranking]
                histories[mode].append(rows)
                summaries[mode].append({
                    "people": round(float(residents.sum()), 5),
                    "ruralPeople": round(float(residents[blocks.kind.eq("rural")].sum()), 5),
                    "ruralHousing": round(float((housing*fractions)[blocks.kind.eq("rural")].sum()), 5),
                    "housing": round(float((housing*fractions).sum()), 5),
                    "area": round(float(hectare.sum()), 3),
                    "total": int(resident[ranking].sum()),
                    "builtPeople": round(float((resident*people_in_buildings).sum()), 5),
                    "bands": [round(float((b*resident).sum()), 5) for b in bands],
                    "unlinked": int(np.count_nonzero(~known[ranking])),
                    "buildingBins": count_by_class.tolist(),
                    "facilities": facilities,
                    **infraestructura.query(infra,values),
                    "first": int(first[ranking][first[ranking] >= 0].min()) if np.any(first[ranking] >= 0) else None,
                })
                if mode == "maximum":
                    exposed_buildings = {str(entries[i][0]): int(building_class[i]) for i in np.flatnonzero(building_class * domain_buildings)}
        results[name] = {"frames": histories, "summary": summaries, "first": first.tolist()}
        feature_values[name] = exposed_buildings
        if not np.all(np.diff([s["people"] for s in summaries["cumulative"]]) >= -1e-5):
            raise ValueError(f"El acumulado disminuye en {name}")
        if summaries["maximum"][0]["people"] + .01 < summaries["cumulative"][-1]["people"]:
            raise ValueError(f"El máximo omite una zona acumulada en {name}")
        print(name, {k:v for k,v in summaries["maximum"][0].items() if k not in {"pointIds","roadIds"}}, flush=True)
    for mode in results["both"]["summary"]:
        for pita, santa, both in zip(*(results[n]["summary"][mode] for n in SCENARIOS), strict=True):
            for key in ("people", "housing", "area", "builtPeople", "roadM"):
                if not max(pita[key], santa[key])-.01 <= both[key] <= pita[key]+santa[key]+.01:
                    raise ValueError(f"La unión {mode} contabiliza mal {key}")
    return results, feature_values


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--asset-dir", type=Path, default=SITE/"data/sangolqui-lahars")
    args = parser.parse_args()
    blocks, audit = census()
    module, entries, official, cells, domain, runs, hashes = load_building_index()
    areas = blocks.area.to_numpy()
    support, owners, slots, shares, floors = weighted_support(blocks, entries, official)
    fallback = np.bincount(owners[slots < 0], minlength=len(blocks)) > 0
    residents = blocks.residentes.fillna(0).to_numpy()
    allocated = np.bincount(owners, weights=shares*residents[owners], minlength=len(blocks))
    assert np.allclose(allocated, residents, atol=1e-8)
    critical = module.critical_facilities(entries)
    infra = infraestructura.catalog(module,cells,runs)
    sectors, sector_source = infraestructura.sectors()
    if not set(blocks.codigo.str.slice(0,12)).issubset(sectors):
        raise ValueError("Hay manzanas sin correspondencia con el sector oficial")
    results, building_classes = calculate(blocks,support,owners,slots,shares,cells,domain,runs,entries,critical,infra)
    audit["officialSectors"] = len(sectors)
    audit["urbanSectors"] = int(blocks.loc[blocks.kind.eq("block"),"codigo"].str.slice(0,12).nunique())
    audit["roadInventory"] = infra["roadInventory"]
    audit.update({"units": len(blocks),
                  "fallbackBlocks": int(fallback.sum()), "fallbackPeople": int(residents[fallback].sum()),
                  "supportedBuildings": int(len(np.unique(slots[slots >= 0]))),
                  "conservationMaxError": float(np.abs(allocated-residents).max()),
                  "unknownFloorParts": int(sum(official[s][1] is None for s in slots if s >= 0))})
    geo = blocks.to_crs(4326).geometry
    def format_geometry(geom):
        return json.loads(shapely.to_geojson(shapely.set_precision(geom, .0000001)))
    def number(value):
        return int(value) if pd.notna(value) else None
    properties = [[r.codigo, *[number(r[k]) for k in FIELDS], round(float(areas[i]), 3), bool(fallback[i]),r.kind]
                  for i,r in blocks.iterrows()]
    records = {str(slot): [usage, level, []] for slot, (usage, level) in enumerate(official)}
    for i, block in enumerate(owners):
        slot = slots[i]
        if slot >= 0:
            records[str(slot)][2].append([int(block), round(float(shares[i]), 9)])
    # Also identify intersected census units for non-residential and complementary blocks.
    block_tree = shapely.STRtree(np.asarray(blocks.geometry))
    for slot, _, outline, _ in entries:
        item = records.setdefault(str(slot), [None, None, []])
        if not item[2]:
            item[2] = [[int(i), None] for i in sorted(block_tree.query(outline, predicate="intersects")) if outline.intersection(blocks.geometry[i]).area > .01]
    bundle = {
        "version": 1, "place": "Cabecera censal Sangolquí · 170550", "source": SOURCE_CENSO, "utm": 32717,
        "resolution": 30, "times": module.TIME.tolist(), "audit": audit, "proof": hashes,
        "critical": critical, "properties": properties, "sectors": sectors, "sectorSource": sector_source,
        "infrastructure": {"sites":[row[:3] for row in infra["sites"]],"roads":[path for path,_ in infra["roads"]],
                           "sources":infra["sources"]},
        "geometries": [format_geometry(g) for g in geo],
        "records": records, "scenarios": results, "maximumBuildingClasses": building_classes,
    }
    args.asset_dir.mkdir(parents=True, exist_ok=True)
    output = args.asset_dir / ASSET
    payload = gzip.compress(json.dumps(bundle, ensure_ascii=False, separators=(",", ":")).encode(), compresslevel=9, mtime=0)
    output.write_bytes(payload)
    OUT.mkdir(exist_ok=True)
    metadata = {"asset": ASSET, "size": len(payload), "sha256": hashlib.sha256(payload).hexdigest(),
                "method": "Área construida residencial y pisos municipales, con prorrateo de manzana en ausencia de soporte"}
    (OUT / "poblacion-v1-auditoria.json").write_text(json.dumps({"audit":audit, "asset":metadata, "proof":hashes}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(metadata, flush=True)


if __name__ == "__main__":
    run()
