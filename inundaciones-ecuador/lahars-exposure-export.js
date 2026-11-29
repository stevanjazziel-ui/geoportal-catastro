'use strict';

const TEXT='text';
const FIELDS=[
 ['id',TEXT],['nombre',TEXT],['cubierta_dominio','integer'],['total_m2','real'],
 ['expuesta_m2','real'],['no_expuesta_m2','real'],['porcentaje','real'],
 ['instantanea_pct','real'],['maxima_pct','real'],['acumulada_pct','real'],
 ['espesor_max_m','real'],['velocidad_max_m_s','real'],['llegada_desde_s','integer'],
 ['llegada_hasta_s','integer'],['duracion_aprox_s','real'],['escenario',TEXT],
 ['modo',TEXT],['tiempo_s','integer'],['umbral_cm','integer'],['celda_m','integer'],
 ['intervalo_s','integer'],['crs_area',TEXT],['clasificacion_pct',TEXT]
];

function fields(m,info){
 return [m.id,m.name||null,Number(m.covered),m.totalM2,m.shownM2,m.unexposedM2,m.shownPct,
  m.instantPct,m.maxPct,m.accumulatedPct,m.maxDepthM,m.maxSpeedMS,m.arrival?.[0]??null,
  m.arrival?.[1]??null,m.durationS,info.scenario,info.mode,info.time,info.threshold,
  info.resolution,info.cadence,info.crs,info.cuts.join('/')];
}

function tableText(rows,info){
 const quote=x=>x==null?'':typeof x==='number'?String(x):'"'+String(x).replaceAll('"','""')+'"';
 const header=FIELDS.map(([name])=>name).concat('area_colectiva_unica_m2','metodo','limitaciones','parametros_corridas');
 const input=info.sources.map(s=>s.scenario+' '+s.inputWaterM3+' m³ en '+s.inputDurationS+' s '+s.terrain).join(' | ');
 const explanation='Intersección métrica de huellas y cuadrícula Kestrel. Unión espacial por celda.';
 const caveats='Exposición de huella. Máximo entre corridas. Tiempo y velocidad muestreados. Sin cálculo de daño.';
 return '\ufeff'+[header.join(','),
  ...rows.map(({result})=>fields(result,info).concat(info.collectiveUniqueM2,explanation,caveats,input).map(quote).join(','))].join('\r\n');
}

function featureCollection(rows,info){
 return {type:'FeatureCollection',metadata:info,features:rows.map(({result,geometry})=>{
  const values=fields(result,info);
  return {type:'Feature',id:result.id,geometry,properties:Object.fromEntries(FIELDS.map(([key],i)=>[key,values[i]]))};
 })};
}

// GeoPackage geometry header with a little-endian WKB MultiPolygon in EPSG:4326.
function geometryBytes(geometry){
 const polygons=geometry.type==='MultiPolygon'?geometry.coordinates:[geometry.coordinates];
 const size=17+polygons.reduce((sum,rings)=>sum+9+rings.reduce((n,ring)=>n+4+16*ring.length,0),0);
 const bytes=new Uint8Array(size);
 bytes.set([0x47,0x50,0,1]);
 const view=new DataView(bytes.buffer);
 view.setInt32(4,4326,true);
 let offset=8;
 const u32=x=>{view.setUint32(offset,x,true);offset+=4;};
 const f64=x=>{view.setFloat64(offset,x,true);offset+=8;};
 const start=type=>{bytes[offset++]=1;u32(type);};
 start(6);u32(polygons.length);
 for(const rings of polygons){
  start(3);u32(rings.length);
  for(const ring of rings){
   u32(ring.length);
   for(const [x,y] of ring){f64(x);f64(y);}
  }
 }
 return bytes;
}

let library;
async function geopackage(rows,info){
 if(!library){
  importScripts('vendor/sqljs/sql-wasm.js');
  const version='f7d14e74cec313e9f3655e28c4755452fd96c7d8';
  const asset='inundaciones-ecuador/vendor/sqljs/sql-wasm.wasm';
  const local=['localhost','127.0.0.1','[::1]'].includes(self.location.hostname);
  async function read(url){
   const response=await fetch(url);
   if(!response.ok)throw Error('No se pudo descargar la biblioteca GeoPackage.');
   return response.arrayBuffer();
  }
  const bytes=local?await read('vendor/sqljs/sql-wasm.wasm'):
   await read('https://raw.githubusercontent.com/stevanjazziel-ui/geoportal-catastro/'+version+'/'+asset)
    .catch(()=>read('https://cdn.jsdelivr.net/gh/stevanjazziel-ui/geoportal-catastro@'+version+'/'+asset));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  const digest=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
  if(digest!=='0734155c83e493983d1f2ff5b09a4fab6e35a32e9449c7e4e545756439f62d73')
   throw Error('La biblioteca GeoPackage no coincide con la versión verificada.');
  library=await initSqlJs({wasmBinary:new Uint8Array(bytes)});
 }
 const db=new library.Database();
 try{
  db.run([
   'PRAGMA application_id=1196444487',
   'PRAGMA user_version=10400',
   'PRAGMA foreign_keys=ON',
   'CREATE TABLE gpkg_spatial_ref_sys(srs_name TEXT NOT NULL,srs_id INTEGER PRIMARY KEY,organization TEXT NOT NULL,organization_coordsys_id INTEGER NOT NULL,definition TEXT NOT NULL,description TEXT)',
   'CREATE TABLE gpkg_contents(table_name TEXT NOT NULL PRIMARY KEY,data_type TEXT NOT NULL,identifier TEXT UNIQUE,description TEXT DEFAULT \'\',last_change DATETIME NOT NULL DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\')),min_x DOUBLE,min_y DOUBLE,max_x DOUBLE,max_y DOUBLE,srs_id INTEGER REFERENCES gpkg_spatial_ref_sys(srs_id))',
   'CREATE TABLE gpkg_geometry_columns(table_name TEXT NOT NULL REFERENCES gpkg_contents(table_name),column_name TEXT NOT NULL,geometry_type_name TEXT NOT NULL,srs_id INTEGER NOT NULL REFERENCES gpkg_spatial_ref_sys(srs_id),z TINYINT NOT NULL,m TINYINT NOT NULL,PRIMARY KEY(table_name,column_name),UNIQUE(table_name))',
   'CREATE TABLE exposicion (fid INTEGER PRIMARY KEY AUTOINCREMENT,'+FIELDS.map(([name,type])=>name+' '+type).join(',')+', geom MULTIPOLYGON)',
   'CREATE TABLE metodologia (fid INTEGER PRIMARY KEY AUTOINCREMENT,clave TEXT NOT NULL UNIQUE,valor TEXT NOT NULL)'
  ].join(';'));
  const wkt='GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AXIS["Latitude",NORTH],AXIS["Longitude",EAST],AUTHORITY["EPSG","4326"]]';
  for(const parameters of [
   ['Undefined Cartesian',-1,'NONE',-1,'undefined','undefined Cartesian coordinate reference system'],
   ['Undefined geographic',0,'NONE',0,'undefined','undefined geographic coordinate reference system'],
   ['WGS 84',4326,'EPSG',4326,wkt,'longitude/latitude coordinates in decimal degrees']
  ]) db.run('INSERT INTO gpkg_spatial_ref_sys VALUES(?,?,?,?,?,?)',parameters);
  db.run("INSERT INTO gpkg_contents(table_name,data_type,identifier,description,srs_id) VALUES ('exposicion','features','exposicion','Intersección geométrica por edificación',4326),('metodologia','attributes','metodologia','Parámetros y límites del cálculo',NULL)");
  db.run("INSERT INTO gpkg_geometry_columns VALUES ('exposicion','geom','MULTIPOLYGON',4326,0,0)");
  const insert=db.prepare('INSERT INTO exposicion ('+FIELDS.map(([key])=>key).join(',')+',geom) VALUES ('+FIELDS.map(()=>'?').concat('?').join(',')+')');
  db.run('BEGIN');
  try{
   for(const row of rows)insert.run(fields(row.result,info).concat([geometryBytes(row.geometry)]));
  }finally{insert.free();}
  for(const [k,v] of Object.entries(info))db.run('INSERT INTO metodologia(clave,valor) VALUES (?,?)',[k,typeof v==='string'?v:JSON.stringify(v)]);
  db.run('COMMIT');
  return db.export();
 }finally{db.close();}
}

self.onmessage=async({data:{rows,format,info}})=>{
 try{
  const data=format==='csv'?tableText(rows,info):format==='geojson'?JSON.stringify(featureCollection(rows,info)):await geopackage(rows,info);
  self.postMessage({data},data instanceof Uint8Array?[data.buffer]:[]);
 }catch(error){self.postMessage({error:error.message});}
};
