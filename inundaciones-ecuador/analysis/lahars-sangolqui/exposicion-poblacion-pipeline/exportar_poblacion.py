"""Export validated census tables and the original hydraulic maximums in open formats."""
import gzip
import json
import sqlite3

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
from rasterio.transform import from_origin
import shapely

import precalcular_poblacion as pop

TARGET = pop.SITE/"data/sangolqui-lahars"
DELIVERY = TARGET/"poblacion-descargas"
SCHEMA = ["unit", "people_light", "people_medium", "people_deep", "housing_est",
          "wet_m2", "people_reached_buildings", "weight_share"]
META = ["code", "residents_2022", "under_15", "age_15_64", "age_65_more", "age_unknown",
        "housing_2022", "area_m2", "fallback","kind"]


def tabular(bundle, target):
    rows, totals = [], []
    for scenario, result in bundle["scenarios"].items():
        for mode, steps in result["frames"].items():
            for step, batch in enumerate(steps):
                current = None if mode=="maximum" else bundle["times"][step]//60
                rows.extend([scenario,mode,current,*row] for row in batch)
                people = {k:v for k,v in result["summary"][mode][step].items() if k not in {"pointIds","roadIds","facilities","bands","buildingBins"}}
                totals.append({"scenario":scenario,"mode":mode,"minute":current,**people})
    frame = pd.DataFrame(rows,columns=["scenario","mode","minute",*SCHEMA])
    base = pd.DataFrame(bundle["properties"],columns=META)
    frame["code"] = base.code.to_numpy()[frame.unit.to_numpy(dtype=int)]
    frame["residents_exposed"] = frame[["people_light","people_medium","people_deep"]].sum(axis=1)
    unknown = base.residents_2022.isna().to_numpy()[frame.unit.to_numpy(dtype=int)]
    frame.loc[unknown,"residents_exposed"] = np.nan
    frame.loc[unknown,["people_light","people_medium","people_deep","people_reached_buildings","housing_est"]] = np.nan
    frame=frame.drop(columns=["unit"])
    summary = pd.DataFrame(totals)
    geom = [shapely.from_geojson(json.dumps(g)) for g in bundle["geometries"]]
    units = gpd.GeoDataFrame(base,geometry=geom,crs=4326).to_crs(32717)
    units["source"] = bundle["source"]
    units["method"] = np.where(units.fallback,"Prorrateo por área censal","Área residencial por pisos")
    gpkg = target/"exposicion-censal-sangolqui.gpkg"
    gpkg.unlink(missing_ok=True)
    units[units.kind.eq("block")].to_file(gpkg,layer="manzanas_2022",driver="GPKG",index=False)
    units[units.kind.eq("rural")].to_file(gpkg,layer="sectores_dispersos_2022",driver="GPKG",index=False,mode="a")
    official = gpd.GeoDataFrame({
        "code": list(bundle["sectors"]),
        "geometry": [shapely.from_geojson(json.dumps(g)) for g in bundle["sectors"].values()],
    },crs=4326).to_crs(32717)
    official.to_file(gpkg,layer="sectores_inec",driver="GPKG",index=False,mode="a")
    maxima = units.merge(frame[frame["mode"].eq("maximum")],on="code",how="inner",validate="1:m")
    maxima.to_file(gpkg,layer="unidades_maximo",driver="GPKG",index=False,mode="a")
    inventory = bundle["infrastructure"]["sites"]
    points, roads = [], []
    for scenario, result in bundle["scenarios"].items():
        state = result["summary"]["maximum"][0]
        roads.extend({"scenario":scenario,"geometry":shapely.LineString(bundle["infrastructure"]["roads"][i])}
                     for i in state["roadIds"])
        points.extend({"scenario":scenario,"name":inventory[i][0],"type":inventory[i][1],
                       "geometry":shapely.Point(*inventory[i][2])} for i in state["pointIds"])
    gpd.GeoDataFrame(points,crs=4326).to_crs(32717).to_file(gpkg,layer="equipamientos_maximo",
                                                          driver="GPKG",index=False,mode="a")
    gpd.GeoDataFrame(roads,crs=4326).to_crs(32717).to_file(gpkg,layer="ejes_viales_maximo",
                                                         driver="GPKG",index=False,mode="a")
    with sqlite3.connect(gpkg) as connection:
        frame.to_sql("exposicion_temporal",connection,index=False,if_exists="replace")
        summary.to_sql("resumen_temporal",connection,index=False,if_exists="replace")
        pd.DataFrame({"clave":["censo","sector","metodo","kestrel","infraestructura"],
                      "valor":[bundle["source"],bundle["sectorSource"],
                               "Soporte residencial por área y pisos o prorrateo documentado",
                               json.dumps(bundle["proof"]),json.dumps(bundle["infrastructure"]["sources"])]}).to_sql(
                                   "procedencia",connection,index=False,if_exists="replace")
        for table in ("exposicion_temporal","resumen_temporal","procedencia"):
            temporary=f"{table}_stage"
            connection.execute(f"ALTER TABLE {table} RENAME TO {temporary}")
            columns=connection.execute(f"PRAGMA table_info({temporary})").fetchall()
            names=", ".join(f'"{c[1]}"' for c in columns)
            types=", ".join(f'"{c[1]}" {c[2]}' for c in columns)
            connection.execute(f"CREATE TABLE {table} (fid INTEGER PRIMARY KEY AUTOINCREMENT, {types})")
            connection.execute(f"INSERT INTO {table} ({names}) SELECT {names} FROM {temporary}")
            connection.execute(f"DROP TABLE {temporary}")
            connection.execute("INSERT INTO gpkg_contents(table_name,data_type,identifier,description) VALUES (?, 'attributes', ?, '')",
                               (table,table))
        connection.execute("CREATE INDEX consulta_temporal ON exposicion_temporal (scenario, mode, minute, code)")
        assert connection.execute("PRAGMA integrity_check").fetchone()[0]=="ok"
    summary.to_csv(target/"resumen-temporal-cpv2022.csv",index=False,encoding="utf-8-sig")
    assert len(gpd.read_file(gpkg,layer="manzanas_2022"))==bundle["audit"]["blocks"]
    for name, state in summary[summary["mode"].eq("maximum")].set_index("scenario").iterrows():
        restored = maxima[maxima.scenario.eq(name)].residents_exposed.sum()
        assert abs(state.people-restored)<.05,(name,state.people,restored)


def rasters(target):
    module, _, _, cells, _, runs, _ = pop.load_building_index()
    manifests = module.published()
    keys, index, _, _ = module.align_cells(manifests)
    table = {key:i for i,key in enumerate(index)}
    x0,y0,x1,y1 = map(int,module.shapely.total_bounds(cells))
    height,width = ((y1-y0)//module.DX,(x1-x0)//module.DX)
    positions = shapely.get_coordinates(shapely.centroid(cells))
    col = ((positions[:,0]-x0)//module.DX).astype(int)
    row = ((y1-positions[:,1])//module.DX).astype(int)
    maxima = []
    for name, manifest in zip(pop.SCENARIOS,manifests):
        scenario, = manifest["cases"]
        vector = np.frombuffer(module.asset(scenario["max_asset"]),dtype="<f4").reshape(3,manifest["cell_count"])[0]
        peak = np.full(len(cells),-9999,dtype="float32")
        native = [table[key] for key in keys[len(maxima)]]
        peak[native] = vector
        maxima.append(peak)
    maxima.append(np.maximum(*maxima))
    for name, peak, (depth, _) in zip(pop.SCENARIOS,maxima,runs,strict=True):
        valid = peak>=0
        first=np.full(len(cells),-9999,dtype="float32")
        seen=np.any(depth>=5,axis=0)
        first[seen]=module.TIME[np.argmax(depth[:,seen]>=5,axis=0)]/60
        depth_map=np.full((height,width),-9999,dtype="float32")
        arrival_map=depth_map.copy()
        depth_map[row[valid],col[valid]]=peak[valid]
        arrival_map[row,col]=first
        file=target/f"espesor-maximo-{name}.tif"
        with rasterio.open(file,"w",driver="GTiff",width=width,height=height,count=2,dtype="float32",
                           crs="EPSG:32717",transform=from_origin(x0,y1,module.DX,module.DX),
                           compress="deflate",nodata=-9999,tiled=True) as dst:
            dst.write(depth_map,1)
            dst.write(arrival_map,2)
            dst.set_band_description(1,"Espesor máximo publicado (cm)")
            dst.set_band_description(2,"Primera detección muestreada ≥5 cm (min)")
            dst.update_tags(scenario=name, source="Kestrel; celdas originales publicadas en UTM 17S", min_depth_cm=5,
                            combined="maximum de corridas independientes" if name=="both" else "")
        with rasterio.open(file) as check:
            assert np.array_equal(check.read(1)[row[valid],col[valid]],peak[valid])
            assert check.crs.to_epsg()==32717


def run():
    DELIVERY.mkdir(parents=True,exist_ok=True)
    bundle = json.loads(gzip.decompress((TARGET/pop.ASSET).read_bytes()))
    tabular(bundle,DELIVERY)
    rasters(DELIVERY)
    for path in sorted(DELIVERY.glob("*")):
        print(path.name,path.stat().st_size,flush=True)


if __name__=="__main__":
    run()
