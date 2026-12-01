"""Rutas del visor y del espacio local de insumos no versionados."""
import os
from pathlib import Path

SITE = Path(__file__).resolve().parents[3]
WORK = Path(os.environ.get("LAHAR_PROJECT_ROOT",SITE.parent.parent)).resolve()
CENSUS = WORK / "exposicion-censal"
