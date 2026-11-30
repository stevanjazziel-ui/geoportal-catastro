"""Genera el marcador PNG y su hoja A4 con un QR separado."""
import argparse
from pathlib import Path

from PIL import Image, ImageChops
from reportlab.graphics import renderPDF
from reportlab.graphics.barcode import qr
from reportlab.graphics.shapes import Drawing
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen.canvas import Canvas

URL = "https://stevanjazziel-ui.github.io/geoportal-catastro/inundaciones-ecuador/lahars-ar.html"

def generate(source, out):
    gray = Image.open(source).convert("L").point(lambda v: 0 if v < 100 else 255)
    bounds = ImageChops.invert(gray).getbbox()
    square = gray.crop(bounds).resize((720, 720), Image.Resampling.NEAREST)
    marker = Image.new("L", (840, 840), 255)
    marker.paste(square, (60, 60))
    marker.save(out / "ar-marcador.png", dpi=(152.4, 152.4), optimize=True)
    c = Canvas(str(out / "ar-marcador.pdf"), pagesize=A4)
    c.setTitle("Marcador AR | Lahares de Sangolquí")
    c.setFont("Helvetica-Bold", 21)
    c.drawString(18*mm, 276*mm, "Lahares de Sangolquí")
    c.setFont("Helvetica", 12)
    c.drawString(18*mm, 267*mm, "Marcador para la maqueta de realidad aumentada")
    c.drawImage(str(out / "ar-marcador.png"), 35*mm, 108*mm, 140*mm, 140*mm)
    c.setFont("Helvetica-Bold", 12)
    c.drawString(18*mm, 94*mm, "Cómo usarlo")
    c.setFont("Helvetica", 11)
    for i, line in enumerate([
        "1. Imprime esta página en A4, al 100 % (tamaño real).",
        "2. Abre el módulo desde el QR y pulsa «Usar marcador».",
        "3. Coloca la hoja sobre una mesa bien iluminada.",
        "4. Encuadra con la cámara todo el cuadrado negro.",
    ]):
        c.drawString(18*mm, (86-7*i)*mm, line)
    code = qr.QrCodeWidget(URL)
    x0,y0,x1,y1 = code.getBounds()
    side = 34*mm
    d = Drawing(side, side, transform=[side/(x1-x0),0,0,side/(y1-y0),0,0])
    d.add(code)
    renderPDF.draw(d,c,18*mm,16*mm)
    c.linkURL(URL, (18*mm,16*mm,52*mm,50*mm), relative=0)
    c.setFont("Helvetica-Bold", 10)
    c.drawString(55*mm, 36*mm, "QR de acceso al módulo")
    c.setFont("Helvetica", 9)
    c.drawString(55*mm, 30*mm, "El cuadrado Hiro es el marcador de seguimiento.")
    c.drawString(55*mm, 24*mm, "Marcador Hiro procedente de AR.js 3.4.8.")
    c.showPage()
    c.save()

if __name__=="__main__":
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("source",type=Path)
    ap.add_argument("output",type=Path)
    ns=ap.parse_args()
    generate(ns.source,ns.output)
