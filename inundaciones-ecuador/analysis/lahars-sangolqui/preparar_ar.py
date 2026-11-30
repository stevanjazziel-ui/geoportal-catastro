"""Empaqueta relieve liviano a partir del visor existente. No ejecuta el modelo físico."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np

SECTORS = {
    "espe": ([-78.465, -.365, -78.413, -.313], 221),
    "rafael": ([-78.479, -.330, -78.419, -.267], 221),
    "caldera": ([-78.455, -.496, -78.372, -.379], 201),
}

def verified(root, asset, dtype):
    packed = (root / asset["file"]).read_bytes()
    if hashlib.sha256(packed).hexdigest() != asset["sha256"]:
        raise ValueError(asset["file"])
    return np.frombuffer(gzip.decompress(packed), dtype=dtype)

def sample(data, asset, lon, lat):
    w, s, e, n = asset["bbox"]
    rows, cols = asset["rows"], asset["cols"]
    post = asset.get("posts", False)
    x = ((lon-w)/(e-w)*(cols-post)-(0 if post else .5)).clip(0, cols-1)
    y = ((n-lat)/(n-s)*(rows-post)-(0 if post else .5)).clip(0, rows-1)
    ix, iy = np.minimum(x.astype(int), cols-2), np.minimum(y.astype(int), rows-2)
    dx, dy = x-ix, y-iy
    a = data.reshape(rows, cols)
    return ((a[iy,ix]*(1-dx)+a[iy,ix+1]*dx)*(1-dy)+(a[iy+1,ix]*(1-dx)+a[iy+1,ix+1]*dx)*dy)*asset["scale"]

def run(source, output):
    docs = [json.loads((source / file).read_bytes()) for file in ["manifest.json", "manifest-cop30.json"]]
    bounds = [verified(source, doc["geometry"], "<f4").reshape(-1, 3) for doc in docs]
    xy = np.concatenate(bounds)[:, :2]
    w,s = xy.min(axis=0)-.005
    e,n = xy.max(axis=0)+.005
    sectors = {"valle": ([float(w),float(s),float(e),float(n)], 171), **SECTORS}
    result = {}
    for doc in docs:
        terrain, regional = doc["terrain"], doc["regional"]
        elev = verified(source, terrain, "<u2")
        bg = verified(source, regional, "<i2")
        result[doc["cases"][0]["id"]] = {}
        tw,ts,te,tn = terrain["bbox"]
        for key, (bbox, side) in sectors.items():
            w,s,e,n = bbox
            lon, lat = np.meshgrid(np.linspace(w,e,side), np.linspace(n,s,side))
            mix = np.clip(np.minimum.reduce([lon-tw,lat-ts,te-lon,tn-lat])*111000/500,0,1)
            z = sample(bg,regional,lon,lat)*(1-mix)+sample(elev,terrain,lon,lat)*mix
            height = np.rint(z*10).astype(int).ravel()
            result[doc["cases"][0]["id"]][key] = {"bbox":bbox,"side":side,"dz":np.diff(height,prepend=0).tolist()}
    for key, value in result.items():
        data = json.dumps(value,separators=(",",":")).encode()
        (output / ("ar-relieve-"+key+".json.gz")).write_bytes(gzip.compress(data,mtime=0))

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source",type=Path)
    parser.add_argument("output",type=Path)
    args = parser.parse_args()
    run(args.source,args.output)
