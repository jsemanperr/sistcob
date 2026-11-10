"""Genera las ilustraciones SVG de productos usadas por el POS y la tienda.

Uso:  python scripts/generar_ilustraciones.py
Escribe un archivo por ilustración en static/productos/. Las ilustraciones son
vectoriales, ligeras y locales: no dependen de servicios externos y funcionan
sin conexión dentro de la PWA.
"""

from __future__ import annotations

from pathlib import Path
from xml.sax.saxutils import escape

DESTINO = Path(__file__).resolve().parents[1] / "static" / "productos"
FUENTE = "'Arial Rounded MT Bold', 'Helvetica Neue', Arial, sans-serif"


# --------------------------------------------------------------------------- #
# Utilidades
# --------------------------------------------------------------------------- #
def texto(x, y, contenido, ancho, base=28, color="#fff", peso=800, espaciado=1):
    contenido = escape(contenido)
    largo = max(len(contenido), 1)
    tam = min(base, ancho / (largo * 0.66))
    return (
        f'<text x="{x}" y="{y}" text-anchor="middle" font-family="{FUENTE}" '
        f'font-size="{tam:.1f}" font-weight="{peso}" fill="{color}" '
        f'letter-spacing="{espaciado}">{contenido}</text>'
    )


def lienzo(fondo, contenido, adorno="#ffffff"):
    a, b = fondo
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{b}"/>
    </linearGradient>
    <linearGradient id="brillo" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="sombra" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".18"/>
    </linearGradient>
    <radialGradient id="piso" cx=".5" cy=".5" r=".5">
      <stop offset="0" stop-color="#000" stop-opacity=".22"/><stop offset="1" stop-color="#000" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="400" height="400" fill="url(#bg)"/>
  <circle cx="200" cy="215" r="150" fill="{adorno}" opacity=".35"/>
  <circle cx="330" cy="70" r="26" fill="{adorno}" opacity=".35"/>
  <circle cx="62" cy="118" r="12" fill="{adorno}" opacity=".45"/>
  <path d="M74 300 l6 -14 l6 14 l14 6 l-14 6 l-6 14 l-6 -14 l-14 -6 Z" fill="{adorno}" opacity=".7"/>
  <ellipse cx="200" cy="336" rx="118" ry="16" fill="url(#piso)"/>
{contenido}
</svg>
"""


# --------------------------------------------------------------------------- #
# Iconos para etiquetas (centrados en cx, cy)
# --------------------------------------------------------------------------- #
def icono(nombre, cx, cy, color, s=1.0):
    g = f'<g transform="translate({cx} {cy}) scale({s})" fill="{color}">'
    formas = {
        "granos": "".join(
            f'<ellipse cx="{x}" cy="{y}" rx="4" ry="9" transform="rotate({r} {x} {y})"/>'
            for x, y, r in ((-14, 2, -30), (0, -4, 10), (14, 3, 35), (-6, 12, 70), (8, 14, -50))
        ),
        "frijoles": "".join(
            f'<ellipse cx="{x}" cy="{y}" rx="10" ry="7" transform="rotate({r} {x} {y})"/>'
            for x, y, r in ((-12, 0, -20), (10, -4, 25), (0, 12, 5))
        ),
        "gota": '<path d="M0 -20 C10 -6 16 2 16 9 a16 16 0 0 1 -32 0 c0 -7 6 -15 16 -29Z"/>',
        "hoja": '<path d="M-16 14 C-16 -8 2 -20 20 -20 C20 2 6 18 -16 14Z"/><path d="M-16 14 L10 -10" stroke="#fff" stroke-width="2" opacity=".6"/>',
        "naranja": '<circle r="17"/><g stroke="#fff" stroke-width="2.4" opacity=".75"><path d="M0 -15 V15 M-15 0 H15 M-10 -10 L10 10 M10 -10 L-10 10"/></g><circle r="4" fill="#fff" opacity=".8"/>',
        "cafe": '<ellipse rx="12" ry="17" transform="rotate(25)"/><path d="M-6 -14 C4 -4 -4 4 6 14" stroke="#fff" stroke-width="2.6" fill="none" opacity=".7" transform="rotate(25)"/>',
        "flor": "".join(
            f'<ellipse cx="0" cy="-11" rx="5.5" ry="10" transform="rotate({a})" fill="#fff"/>' for a in range(0, 360, 45)
        ) + '<circle r="7" fill="#f6c343"/>',
        "burbujas": '<circle cx="-8" cy="4" r="11" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="11" cy="-8" r="7" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="12" cy="11" r="4"/>',
        "brillo": '<path d="M0 -20 L5 -5 L20 0 L5 5 L0 20 L-5 5 L-20 0 L-5 -5Z"/>',
        "pez": '<path d="M-20 0 C-8 -14 10 -14 18 0 C10 14 -8 14 -20 0Z"/><path d="M14 0 L26 -10 L26 10Z"/><circle cx="-10" cy="-2" r="2.4" fill="#fff"/>',
        "huella": '<ellipse cx="0" cy="8" rx="11" ry="9"/><circle cx="-13" cy="-6" r="5"/><circle cx="-5" cy="-15" r="5"/><circle cx="5" cy="-15" r="5"/><circle cx="13" cy="-6" r="5"/>',
        "cubos": '<rect x="-18" y="-4" width="16" height="16" rx="3"/><rect x="2" y="-4" width="16" height="16" rx="3"/><rect x="-8" y="-20" width="16" height="16" rx="3"/>',
        "diente": '<path d="M-14 -14 C-6 -20 6 -20 14 -14 C18 -6 14 6 10 18 C7 20 5 8 0 8 C-5 8 -7 20 -10 18 C-14 6 -18 -6 -14 -14Z"/>',
        "corazon": '<path d="M0 16 C-24 0 -18 -18 -6 -16 C-2 -15 0 -12 0 -10 C0 -12 2 -15 6 -16 C18 -18 24 0 0 16Z"/>',
        "trigo": '<path d="M0 20 V-20" stroke="currentColor" stroke-width="3"/>' + "".join(
            f'<ellipse cx="{d*6}" cy="{y}" rx="4" ry="8" transform="rotate({d*35} {d*6} {y})"/>'
            for y in (-12, -2, 8) for d in (-1, 1)
        ),
        "estrella": '<path d="M0 -18 L5 -6 L18 -6 L8 2 L12 15 L0 7 L-12 15 L-8 2 L-18 -6 L-5 -6Z"/>',
        "vaso": '<path d="M-12 -16 H12 L8 16 H-8Z"/><rect x="-12" y="-16" width="24" height="6" fill="#fff" opacity=".5"/>',
    }
    forma = formas.get(nombre, formas["brillo"])
    return g.replace(f'fill="{color}"', f'fill="{color}" color="{color}"') + forma + "</g>"


def etiqueta(x1, x2, y1, y2, fondo, titulo, sub, icon, color_icono, color_texto="#fff", rx=14):
    ancho = x2 - x1
    cx = (x1 + x2) / 2
    alto = y2 - y1
    return (
        f'<rect x="{x1}" y="{y1}" width="{ancho}" height="{alto}" rx="{rx}" fill="{fondo}"/>'
        + icono(icon, cx, y1 + alto * 0.27, color_icono, s=min(1.15, alto / 125))
        + texto(cx, y1 + alto * 0.68, titulo, ancho - 18, base=26, color=color_texto)
        + (texto(cx, y1 + alto * 0.88, sub, ancho - 24, base=14, color=color_texto, peso=600, espaciado=0.5) if sub else "")
    )


# --------------------------------------------------------------------------- #
# Empaques
# --------------------------------------------------------------------------- #
def bolsa(color, acento, titulo, sub, icon, color_icono=None, label_fondo="#fff", label_texto=None):
    label_texto = label_texto or acento
    color_icono = color_icono or acento
    zig = "".join(f"L{124 + i * 8} {96 if i % 2 else 102}" for i in range(20))
    return f"""
  <path d="M128 112 L272 112 Q284 112 285 124 L296 312 Q297 330 279 330 L121 330 Q103 330 104 312 L115 124 Q116 112 128 112 Z" fill="{color}"/>
  <path d="M124 102 {zig} L276 102 L276 120 L124 120 Z" fill="{acento}"/>
  <path d="M232 112 L272 112 Q284 112 285 124 L296 312 Q297 330 279 330 L262 330 Z" fill="url(#sombra)"/>
  <path d="M120 126 L134 126 L126 318 L112 318 Z" fill="url(#brillo)" opacity=".8"/>
  {etiqueta(132, 268, 158, 296, label_fondo, titulo, sub, icon, color_icono, label_texto)}
"""


def botella(color, tapa, titulo, sub, icon, label="#fff", label_texto=None, transparente=False, alta=False):
    label_texto = label_texto or color
    top = 74 if alta else 96
    opac = ' opacity=".55"' if transparente else ""
    return f"""
  <rect x="178" y="{top - 26}" width="44" height="32" rx="7" fill="{tapa}"/>
  <rect x="174" y="{top - 4}" width="52" height="9" rx="4" fill="{tapa}" opacity=".85"/>
  <path d="M182 {top} L218 {top} L218 {top + 22} Q254 {top + 38} 254 {top + 76} L254 312 Q254 330 236 330 L164 330 Q146 330 146 312 L146 {top + 76} Q146 {top + 38} 182 {top + 22} Z" fill="{color}"{opac}/>
  {'<path d="M150 230 Q200 214 250 230 L250 312 Q250 326 236 326 L164 326 Q150 326 150 312 Z" fill="' + color + '" opacity=".55"/>' if transparente else ''}
  <path d="M158 {top + 70} Q160 {top + 46} 176 {top + 34} L176 318 L160 318 Q158 318 158 312 Z" fill="url(#brillo)"/>
  <path d="M226 {top + 30} Q254 {top + 40} 254 {top + 76} L254 312 Q254 330 236 330 L226 330 Z" fill="url(#sombra)"/>
  {etiqueta(146, 254, 196, 296, label, titulo, sub, icon, label_texto, label_texto, rx=6)}
"""


def caja(frente, lado, titulo, sub, icon, label="#fff", label_texto=None, ventana=None):
    label_texto = label_texto or frente
    extra = ""
    if ventana:
        extra = f'<rect x="150" y="214" width="90" height="34" rx="16" fill="#fff" opacity=".9"/>' + "".join(
            f'<rect x="{158 + i * 16}" y="{222 + (i % 2) * 6}" width="12" height="20" rx="4" fill="{ventana}" transform="rotate({(i % 3 - 1) * 25} {164 + i * 16} {232})"/>'
            for i in range(5)
        )
    return f"""
  <polygon points="265,122 302,100 302,308 265,330" fill="{lado}"/>
  <polygon points="122,122 159,100 302,100 265,122" fill="{lado}" opacity=".75"/>
  <rect x="122" y="122" width="143" height="208" fill="{frente}"/>
  <rect x="128" y="128" width="22" height="196" fill="url(#brillo)" opacity=".7"/>
  {etiqueta(134, 253, 140, 302, label, titulo, sub, icon, label_texto, label_texto, rx=10)}
  {extra}
"""


def cilindro(cuerpo, tapa, titulo, sub, icon, y_top=128, label="#fff", label_texto=None, metal=False):
    label_texto = label_texto or cuerpo
    alto = 330 - y_top
    tapa_color = "#d9dee4" if metal else tapa
    return f"""
  <rect x="132" y="{y_top}" width="136" height="{alto}" rx="4" fill="{cuerpo}"/>
  <ellipse cx="200" cy="330" rx="68" ry="12" fill="{cuerpo}"/>
  <rect x="132" y="{y_top}" width="136" height="{alto}" fill="url(#sombra)"/>
  <rect x="142" y="{y_top + 8}" width="20" height="{alto - 10}" fill="url(#brillo)"/>
  <ellipse cx="200" cy="{y_top}" rx="68" ry="13" fill="{tapa_color}"/>
  <ellipse cx="200" cy="{y_top}" rx="56" ry="9" fill="#000" opacity=".08"/>
  {etiqueta(140, 260, y_top + 26 if alto > 150 else y_top + 14, 316, label, titulo, sub, icon, label_texto, label_texto, rx=8)}
"""


def carton(color, titulo, sub, icon, label="#fff", label_texto=None):
    label_texto = label_texto or color
    return f"""
  <polygon points="145,150 255,150 280,136 280,316 255,330 145,330" fill="{color}"/>
  <polygon points="255,150 280,136 280,316 255,330" fill="#000" opacity=".16"/>
  <polygon points="145,150 170,100 230,100 255,150" fill="{color}"/>
  <polygon points="230,100 255,150 280,136 254,90" fill="#000" opacity=".1"/>
  <rect x="166" y="84" width="68" height="18" rx="3" fill="{color}"/>
  <rect x="150" y="160" width="18" height="164" fill="url(#brillo)"/>
  {etiqueta(152, 250, 176, 312, label, titulo, sub, icon, label_texto, label_texto, rx=8)}
"""


def atomizador(color, titulo, sub, icon, label="#fff"):
    return f"""
  <path d="M166 92 L248 92 L266 112 L242 118 L242 134 L178 134 Z" fill="#34495e"/>
  <rect x="266" y="104" width="16" height="10" rx="3" fill="#34495e"/>
  <path d="M206 134 L226 134 L232 176 L200 176 Z" fill="#2c3e50"/>
  <rect x="182" y="132" width="40" height="34" rx="6" fill="#ecf0f1"/>
  <rect x="148" y="162" width="108" height="168" rx="26" fill="{color}"/>
  <rect x="160" y="176" width="18" height="140" rx="9" fill="url(#brillo)"/>
  <rect x="226" y="166" width="30" height="162" rx="20" fill="url(#sombra)"/>
  {etiqueta(156, 248, 200, 300, label, titulo, sub, icon, color, color, rx=10)}
"""


def tubo(color, acento, titulo, sub, icon):
    return f"""
  <rect x="176" y="296" width="48" height="34" rx="7" fill="{acento}"/>
  <path d="M174 298 L226 298 L262 112 L138 112 Z" fill="{color}"/>
  <rect x="134" y="94" width="132" height="22" rx="4" fill="{color}"/>
  <g stroke="#000" stroke-opacity=".08" stroke-width="2">{''.join(f'<path d="M{140 + i * 10} 96 V114"/>' for i in range(13))}</g>
  <path d="M146 116 L162 116 L184 296 L176 296 Z" fill="url(#brillo)"/>
  <path d="M152 150 L248 150 L236 250 L164 250 Z" fill="{acento}"/>
  {icono(icon, 200, 178, '#fff', 0.95)}
  {texto(200, 228, titulo, 72, base=22)}
  {texto(200, 276, sub, 60, base=13, color=acento, peso=700)}
"""


def esponja():
    agujeros = "".join(
        f'<circle cx="{x}" cy="{y}" r="{r}" fill="#d9a400" opacity=".55"/>'
        for x, y, r in ((136, 268, 5), (168, 290, 4), (204, 266, 6), (238, 292, 4), (264, 270, 5), (186, 300, 3), (150, 300, 3))
    )
    return f"""
  <rect x="108" y="236" width="184" height="86" rx="18" fill="#ffd23f"/>
  <rect x="108" y="296" width="184" height="26" rx="12" fill="#000" opacity=".06"/>
  {agujeros}
  <rect x="108" y="210" width="184" height="36" rx="12" fill="#2ecc71"/>
  <rect x="116" y="214" width="168" height="8" rx="4" fill="#fff" opacity=".35"/>
  {icono('burbujas', 300, 180, '#ffffff', 1.4)}
  {icono('burbujas', 110, 170, '#ffffff', 1.0)}
  {texto(200, 150, 'ESPONJA', 220, base=34, color='#1f6f4a')}
"""


def jabon_barra():
    return f"""
  <rect x="112" y="226" width="176" height="96" rx="44" fill="#f48fb1"/>
  <rect x="112" y="274" width="176" height="48" rx="24" fill="#000" opacity=".07"/>
  <rect x="134" y="234" width="132" height="26" rx="13" fill="#fff" opacity=".35"/>
  {texto(200, 292, 'JABÓN', 110, base=28, color='#c2185b')}
  <circle cx="130" cy="196" r="16" fill="none" stroke="#fff" stroke-width="4"/>
  <circle cx="166" cy="168" r="9" fill="none" stroke="#fff" stroke-width="3.5"/>
  <circle cx="262" cy="190" r="20" fill="none" stroke="#fff" stroke-width="4"/>
  <circle cx="232" cy="150" r="8" fill="none" stroke="#fff" stroke-width="3"/>
  <circle cx="212" cy="196" r="5" fill="#fff"/>
"""


def rollos():
    def rollo(x, y):
        return f"""
    <rect x="{x}" y="{y}" width="72" height="104" fill="#ffffff"/>
    <rect x="{x + 52}" y="{y}" width="20" height="104" fill="#000" opacity=".06"/>
    <ellipse cx="{x + 36}" cy="{y + 104}" rx="36" ry="9" fill="#f2f2f2"/>
    <ellipse cx="{x + 36}" cy="{y}" rx="36" ry="9" fill="#f7f7f7"/>
    <ellipse cx="{x + 36}" cy="{y}" rx="11" ry="3.5" fill="#c9b79c"/>"""
    return f"""
  {rollo(132, 120)}{rollo(198, 120)}
  {rollo(124, 222)}{rollo(204, 222)}
  <rect x="116" y="104" width="168" height="230" rx="18" fill="#7fc8ff" opacity=".28"/>
  <rect x="124" y="114" width="16" height="210" rx="8" fill="url(#brillo)"/>
  <rect x="140" y="252" width="120" height="44" rx="10" fill="#1e88e5"/>
  {texto(200, 282, 'PAPEL', 100, base=24)}
"""


def lata(color, titulo, sub, icon):
    return f"""
  <rect x="146" y="120" width="108" height="206" rx="14" fill="{color}"/>
  <ellipse cx="200" cy="120" rx="54" ry="11" fill="#d9dee4"/>
  <ellipse cx="200" cy="118" rx="16" ry="4" fill="#9aa4ae"/>
  <rect x="146" y="304" width="108" height="22" rx="10" fill="#c3cad2"/>
  <rect x="156" y="132" width="16" height="170" rx="8" fill="url(#brillo)"/>
  <rect x="226" y="126" width="28" height="186" rx="12" fill="url(#sombra)"/>
  {icono(icon, 200, 176, '#fff', 1.1)}
  {texto(200, 236, titulo, 92, base=24)}
  {texto(200, 262, sub, 80, base=13, color='#fff', peso=600)}
"""


def bolsa_compra(color, titulo, sub):
    return f"""
  <path d="M164 150 C164 96 236 96 236 150" fill="none" stroke="{color}" stroke-width="12" stroke-linecap="round"/>
  <path d="M120 146 L280 146 L294 326 L106 326 Z" fill="{color}"/>
  <path d="M244 146 L280 146 L294 326 L264 326 Z" fill="url(#sombra)"/>
  <path d="M126 152 L142 152 L132 318 L114 318 Z" fill="url(#brillo)"/>
  <circle cx="164" cy="168" r="6" fill="#000" opacity=".25"/>
  <circle cx="236" cy="168" r="6" fill="#000" opacity=".25"/>
  {icono('estrella', 200, 218, '#fff', 1.6)}
  {texto(200, 282, titulo, 150, base=26)}
  {texto(200, 306, sub, 140, base=13, color='#fff', peso=600)}
"""


# --------------------------------------------------------------------------- #
# Catálogo de ilustraciones
# --------------------------------------------------------------------------- #
FONDOS = {
    "abarrotes": (("#fff4dc", "#ffd9a8"), "#ffffff"),
    "bebidas": (("#e0f4ff", "#b7e3ff"), "#ffffff"),
    "limpieza": (("#e9f8ef", "#bdebd0"), "#ffffff"),
    "cuidado": (("#fde9f3", "#f8c9df"), "#ffffff"),
    "mascotas": (("#f1ecff", "#d7caff"), "#ffffff"),
    "general": (("#eef2f7", "#d5dee9"), "#ffffff"),
}

ILUSTRACIONES = {
    "arroz": ("abarrotes", bolsa("#fbf7ee", "#2f8f5b", "ARROZ", "GRANO LARGO", "granos")),
    "frijol": ("abarrotes", bolsa("#2b2f3a", "#c0392b", "FRIJOL", "NEGRO", "frijoles", "#2b2f3a")),
    "aceite": ("abarrotes", botella("#f2b705", "#2e7d32", "ACEITE", "VEGETAL", "gota", label_texto="#2e7d32", transparente=True, alta=True)),
    "pasta": ("abarrotes", caja("#f6c343", "#d9a21b", "PASTA", "DE TRIGO", "trigo", label="#1e4fa3", label_texto="#fff")),
    "atun": ("abarrotes", cilindro("#1e6fb8", "#d9dee4", "ATÚN", "EN AGUA", "pez", y_top=210, metal=True)),
    "avena": ("abarrotes", cilindro("#e9d8b4", "#b5651d", "AVENA", "INTEGRAL", "trigo", label="#8d5524", label_texto="#fff")),
    "azucar": ("abarrotes", bolsa("#ffffff", "#2d6cdf", "AZÚCAR", "ESTÁNDAR", "cubos", label_fondo="#eaf1ff")),
    "sal": ("abarrotes", cilindro("#2b6cb0", "#e53e3e", "SAL", "DE MESA", "brillo", y_top=140)),
    "agua-mineral": ("bebidas", botella("#2f9e6e", "#1b5e20", "MINERAL", "600 ML", "burbujas", transparente=True)),
    "agua": ("bebidas", botella("#5bc0f8", "#1565c0", "AGUA", "NATURAL", "gota", label_texto="#1565c0", transparente=True, alta=True)),
    "jugo": ("bebidas", carton("#f39c12", "JUGO", "DE NARANJA", "naranja")),
    "leche": ("bebidas", carton("#1e88e5", "LECHE", "ENTERA", "vaso")),
    "cafe": ("bebidas", bolsa("#5b3a29", "#d4a24c", "CAFÉ", "MOLIDO", "cafe", "#5b3a29", label_fondo="#f5e6cf", label_texto="#5b3a29")),
    "te": ("bebidas", caja("#7cb342", "#558b2f", "TÉ", "MANZANILLA", "flor", label="#33691e", label_texto="#fff")),
    "refresco": ("bebidas", lata("#e53935", "REFRESCO", "355 ML", "burbujas")),
    "cerveza": ("bebidas", botella("#b26a00", "#f4c430", "CERVEZA", "355 ML", "trigo", label="#f9e7b0", label_texto="#7a4300", alta=True)),
    "detergente": ("limpieza", caja("#1e88e5", "#1565c0", "DETERGENTE", "PARA ROPA", "burbujas", label="#fff", label_texto="#1565c0")),
    "lavatrastes": ("limpieza", botella("#43a047", "#f9a825", "TRASTES", "LAVATRASTES", "gota", label_texto="#2e7d32")),
    "limpiador": ("limpieza", atomizador("#7e57c2", "MULTIUSOS", "LIMPIADOR", "brillo")),
    "esponja": ("limpieza", esponja()),
    "jabon": ("cuidado", jabon_barra()),
    "pasta-dental": ("cuidado", tubo("#ffffff", "#e53935", "DENTAL", "100 ML", "diente")),
    "shampoo": ("cuidado", botella("#26a69a", "#00695c", "SHAMPOO", "400 ML", "hoja", label_texto="#00796b")),
    "papel": ("cuidado", rollos()),
    "perro": ("mascotas", bolsa("#e67e22", "#7b3f00", "PERRO", "ADULTO", "huella", "#e67e22", label_texto="#7b3f00")),
    "gato": ("mascotas", bolsa("#8e44ad", "#f1c40f", "GATO", "ADULTO", "huella", "#8e44ad", label_texto="#6c3483")),
    "arena": ("mascotas", bolsa("#95a5a6", "#2c3e50", "ARENA", "PARA GATO", "huella", label_texto="#2c3e50")),
    "galletas": ("abarrotes", caja("#8d6e63", "#6d4c41", "GALLETAS", "CRUJIENTES", "corazon", label="#ffe0b2", label_texto="#6d4c41")),
    # Respaldo por categoría
    "categoria-abarrotes": ("abarrotes", bolsa("#ffb74d", "#e65100", "ABARROTES", "DESPENSA", "trigo", label_texto="#e65100")),
    "categoria-bebidas": ("bebidas", botella("#29b6f6", "#0277bd", "BEBIDA", "REFRESCANTE", "burbujas", label_texto="#0277bd", transparente=True)),
    "categoria-limpieza": ("limpieza", atomizador("#26a69a", "LIMPIEZA", "HOGAR", "brillo")),
    "categoria-cuidado": ("cuidado", botella("#ec407a", "#ad1457", "CUIDADO", "PERSONAL", "corazon", label_texto="#ad1457")),
    "categoria-mascotas": ("mascotas", bolsa("#7e57c2", "#ffca28", "MASCOTAS", "ALIMENTO", "huella", "#7e57c2", label_texto="#4527a0")),
    "producto": ("general", bolsa_compra("#2e7d6b", "PRODUCTO", "TIENDA LOCAL")),
}


def main() -> None:
    DESTINO.mkdir(parents=True, exist_ok=True)
    for nombre, (familia, contenido) in ILUSTRACIONES.items():
        fondo, adorno = FONDOS[familia]
        (DESTINO / f"{nombre}.svg").write_text(lienzo(fondo, contenido, adorno), encoding="utf-8")
    print(f"{len(ILUSTRACIONES)} ilustraciones escritas en {DESTINO}")


if __name__ == "__main__":
    main()
