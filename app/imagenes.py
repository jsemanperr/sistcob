"""Elige la imagen que se muestra para cada producto en el POS y la tienda.

Prioridad:
1. La imagen que el usuario registró en el producto (URL http(s) o /static/).
2. Una ilustración local que coincide con el nombre del producto.
3. Una ilustración local de su categoría.
4. Una ilustración genérica.

Las fotos de Unsplash que usaba el catálogo demo no correspondían a cada
producto (p. ej. pan para el aceite), así que se tratan como si no hubiera
imagen y se reemplazan por la ilustración correcta.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Optional

RUTA = "/static/productos/{}.svg"

# Fotos usadas por versiones anteriores del catálogo demo.
FOTOS_DEMO_ANTERIORES = frozenset({
    "photo-1542838132-92c53300491e", "photo-1574323347407-f5e1ad6d020b",
    "photo-1509440159596-0249088772ff", "photo-1576045057995-568f588f82fb",
    "photo-1604908176997-125f25cc6f3d", "photo-1586201375761-83865001e31c",
    "photo-1587049352851-8d4e89133924", "photo-1544145945-f90425340c7e",
    "photo-1551024709-8f23befc6f87", "photo-1517701604599-bb29b565090c",
    "photo-1517701550927-30cf4ba1dba5", "photo-1585421514738-01798e348b17",
    "photo-1563453392212-326f5e854473", "photo-1583947581924-860bda6a26df",
    "photo-1581578731548-c64695cc6952", "photo-1608248543803-ba4f8c70ae0b",
    "photo-1556228720-195a672e8a03", "photo-1608571423902-eed4a5ad8108",
    "photo-1601049541289-9b1b7bbbfe19", "photo-1450778869180-41d0601e046e",
    "photo-1583337130417-3346a1be7dee", "photo-1541599540903-216a46ca1dc0",
    "photo-1604719312566-8912e9c8a213", "photo-1513558161293-cdaf765edfd7",
})

# El orden importa: las reglas más específicas van primero.
REGLAS_NOMBRE: tuple[tuple[str, str], ...] = (
    (r"arena", "arena"),
    (r"perro|canin", "perro"),
    (r"gato|felin", "gato"),
    (r"pasta dental|dental|dientes|crema dental", "pasta-dental"),
    (r"trastes|lavatrastes|lavaplatos", "lavatrastes"),
    (r"detergente|suavizante", "detergente"),
    (r"esponja|fibra", "esponja"),
    (r"limpiador|multiusos|desinfectante|cloro|pinol", "limpiador"),
    (r"shampoo|champu|acondicionador", "shampoo"),
    (r"papel|servilleta", "papel"),
    (r"jabon", "jabon"),
    (r"atun|sardina", "atun"),
    (r"agua mineral|mineral|topo chico", "agua-mineral"),
    (r"\bagua\b|garrafon", "agua"),
    (r"jugo|nectar", "jugo"),
    (r"leche|yogur", "leche"),
    (r"cafe", "cafe"),
    (r"\bte\b|manzanilla|infusion", "te"),
    (r"refresco|coca|soda|pepsi|sprite", "refresco"),
    (r"cerveza|modelo|corona|tecate|victoria", "cerveza"),
    (r"aceite", "aceite"),
    (r"avena|cereal|granola", "avena"),
    (r"azucar", "azucar"),
    (r"\bsal\b", "sal"),
    (r"arroz", "arroz"),
    (r"frijol|lenteja|garbanzo", "frijol"),
    (r"pasta|espagueti|spaghetti|sopa|fideo|macarron", "pasta"),
    (r"galleta|pan\b|pan dulce|cracker", "galletas"),
)

REGLAS_CATEGORIA: tuple[tuple[str, str], ...] = (
    (r"abarrote|despensa|alimento|comida|botana", "categoria-abarrotes"),
    (r"bebida|refresco|licor|jugo", "categoria-bebidas"),
    (r"limpieza|hogar", "categoria-limpieza"),
    (r"cuidado|personal|higiene|belleza|farmacia", "categoria-cuidado"),
    (r"mascota", "categoria-mascotas"),
)


def normalizar(valor: Optional[str]) -> str:
    sin_acentos = unicodedata.normalize("NFD", valor or "")
    sin_acentos = "".join(c for c in sin_acentos if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", sin_acentos.lower()).strip()


def es_foto_demo_anterior(url: Optional[str]) -> bool:
    if not url or "images.unsplash.com" not in url:
        return False
    return any(foto in url for foto in FOTOS_DEMO_ANTERIORES)


def ilustracion(nombre: Optional[str], categoria: Optional[str]) -> str:
    texto_nombre = normalizar(nombre)
    for patron, archivo in REGLAS_NOMBRE:
        if re.search(patron, texto_nombre):
            return RUTA.format(archivo)
    texto_categoria = normalizar(categoria)
    for patron, archivo in REGLAS_CATEGORIA:
        if re.search(patron, texto_categoria):
            return RUTA.format(archivo)
    return RUTA.format("producto")


def imagen_para(imagen_url: Optional[str], nombre: Optional[str], categoria: Optional[str]) -> str:
    if imagen_url and not es_foto_demo_anterior(imagen_url):
        return imagen_url
    return ilustracion(nombre, categoria)
