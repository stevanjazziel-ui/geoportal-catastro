"""Verify native Kestrel fields and prepare visual direction and dry deposition."""
import gzip
import hashlib
import json
import sys

import numpy as np

import precalcular_poblacion as pop

sys.path.insert(0, str(pop.WORK.parent/".deps"))
from netCDF4 import Dataset

TARGET = pop.SITE/"data/sangolqui-lahars"
EVENTS = (
    ("pita","manifest.json","study2025-municipal30-v1"),
    ("santa","manifest-cop30.json","study2025-cop30-v2"),
)


def checked(descriptor):
    path=pop.MODEL/descriptor["file"]
    content=path.read_bytes()
    if hashlib.sha256(content).hexdigest()!=descriptor["sha256"]:
        raise ValueError(f"No coincide el hash de {path.name}")
    return gzip.decompress(content)


def visual_data(name, filename, folder):
    from pyproj import Transformer
    manifest=json.loads((pop.MODEL/filename).read_bytes())
    scenario,=manifest["cases"]
    n=manifest["cell_count"]
    times=manifest["times_s"]
    visual=np.zeros((len(times),2,n),dtype=np.uint8)
    corners=np.frombuffer(checked(manifest["geometry"]),dtype="<f4").reshape(n,4,3)
    tx=Transformer.from_crs(4326,32717,always_xy=True)
    lon=corners[:,:,0].astype("float64").mean(axis=1)
    lat=corners[:,:,1].astype("float64").mean(axis=1)
    east,north=tx.transform(lon,lat)
    raw=np.frombuffer(checked(scenario),dtype="<i4").reshape(len(times),5,n)
    reference=np.cumsum(raw[:,:2,:],axis=0,dtype=np.int32)
    source=pop.WORK/folder/scenario["output"]
    for j,second in enumerate(times):
        with Dataset(source/f"{j:06d}.nc") as ds:
            if abs(float(ds.time)-second)>1e-7:
                raise ValueError(f"Reloj nativo inesperado {name}, estado {j}")
            col=np.rint((east-float(ds["x"][0]))/manifest["dx_m"]).astype(int)
            row=np.rint((north-float(ds["y"][0]))/manifest["dx_m"]).astype(int)
            valid=(col>=0)&(row>=0)&(col<len(ds.dimensions["x"]))&(row<len(ds.dimensions["y"]))
            def extract(key):
                values=np.zeros(n)
                matrix=ds[key][:].filled(0)
                values[valid]=matrix[row[valid],col[valid]]
                return values
            depth, speed = extract("flow_depth"), extract("flow_speed")
            for k, samples in enumerate([depth,speed]):
                if not np.array_equal(np.floor(np.maximum(samples,0)*100),reference[j,k,:]):
                    raise ValueError(f"Fuentes nativas y publicadas difieren {name}, estado {j}, campo {k}")
            dx,dy=extract("x_velocity"),extract("y_velocity")
            change=extract("elevation_change")
            wet=(depth>=.05)&(speed>=.15)&np.isfinite(dx)&np.isfinite(dy)&(np.hypot(dx,dy)>.05)
            angle=np.mod(np.arctan2(dy[wet],dx[wet]),2*np.pi)
            visual[j,0,wet]=np.rint(angle*254/(2*np.pi)).astype("uint8")+1
            settled=(depth<.05)&(change>=.1)&np.isfinite(change)
            visual[j,1,settled]=np.clip(np.floor(change[settled]*20),2,255).astype("uint8")
    payload=gzip.compress(visual.tobytes(),compresslevel=7,mtime=0)
    path=TARGET/f"acabado-lahar-{name}-v1.bin.gz"
    path.write_bytes(payload)
    record={"file":path.name,"sha256":hashlib.sha256(payload).hexdigest(),"geometry":manifest["geometry"]["sha256"],
            "depth":scenario["sha256"],"cells":n,"steps":len(times),"bytes":len(payload),
            "directionSamples":int(np.count_nonzero(visual[:,0,:])),"depositSamples":int(np.count_nonzero(visual[:,1,:]))}
    print(name,record,flush=True)
    return record


def run():
    index={name:visual_data(name,file,folder) for name,file,folder in EVENTS}
    (TARGET/"acabado-lahar-v1.json").write_text(json.dumps(index,separators=(",",":")),encoding="utf8")


if __name__=="__main__":
    run()
