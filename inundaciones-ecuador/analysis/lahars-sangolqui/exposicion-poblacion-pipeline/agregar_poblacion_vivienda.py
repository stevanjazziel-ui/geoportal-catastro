"""Agrega los registros oficiales por código, sin exportar microdatos."""
from collections import defaultdict
import csv
import hashlib
import io
import json
import zipfile

from rutas import CENSUS

SOURCE = CENSUS / "fuentes"
ARCHIVE = SOURCE / "censo2022-manloc.zip"
CODE = ("I01", "I02", "I03", "I04", "I05", "I06", "I07")
FIELDS = ("residentes", "menores_15", "de_15_a_64", "de_65_y_mas", "edad_no_disponible", "viviendas")


def aggregate():
    expected = json.loads((SOURCE / "censo2022-control.json").read_bytes())
    with ARCHIVE.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != expected["sha256"]:
            raise ValueError("El ZIP del Censo difiere del archivo oficial verificado")
    rows = defaultdict(lambda: [0] * len(FIELDS))
    cantonal = 0
    with zipfile.ZipFile(ARCHIVE) as archive:
        for subject in ("Poblacion", "Vivienda"):
            filename, = (s for s in archive.namelist() if s.endswith(f"/CPV_2022_{subject}_Manloc.csv"))
            with io.TextIOWrapper(archive.open(filename), encoding="utf-8-sig", newline="") as stream:
                headings = next(stream).strip().split(";")
                if tuple(headings[:7]) != CODE:
                    raise ValueError(f"Código geográfico inesperado en {filename}")
                col = headings.index("P03" if subject == "Poblacion" else "V01")
                for line in stream:
                    if not line.startswith("17;05;"):
                        continue
                    if subject == "Poblacion":
                        cantonal += 1
                    if not line.startswith("17;05;50;"):
                        continue
                    fields = next(csv.reader([line], delimiter=";"))
                    code = tuple(fields[:7])
                    value = fields[col].strip()
                    if subject == "Poblacion":
                        age = int(value) if value.isdigit() else -1
                        bucket = 4 if age < 0 or age > 120 else 1 if age < 15 else 2 if age < 65 else 3
                        rows[code][0] += 1
                        rows[code][bucket] += 1
                    elif value.isdigit() and 1 <= int(value) <= 8:
                        rows[code][5] += 1
    if cantonal != expected["residentes_canton_1705"] or sum(v[0] for v in rows.values()) != expected["residentes_cabecera_170550"]:
        raise ValueError("Los registros no reproducen los totales oficiales verificados")
    destination = SOURCE / "censo2022-poblacion-vivienda-sangolqui.csv"
    with destination.open("w", encoding="utf-8", newline="") as output:
        writer = csv.writer(output)
        writer.writerow((*CODE, *FIELDS))
        writer.writerows([(*code, *values) for code, values in sorted(rows.items())])
    print(f"{cantonal} residentes cantón; cabecera: {sum(v[0] for v in rows.values())} residentes y {sum(v[5] for v in rows.values())} viviendas particulares")


if __name__ == "__main__":
    aggregate()
