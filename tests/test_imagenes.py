from pathlib import Path

import pytest

from app.imagenes import es_foto_demo_anterior, ilustracion, imagen_para

STATIC = Path(__file__).resolve().parents[1] / "static" / "productos"


@pytest.mark.parametrize(
    ("nombre", "categoria", "esperado"),
    [
        ("Aceite vegetal 850 ml", "Abarrotes", "aceite"),
        ("Agua mineral 600 ml", "Bebidas", "agua-mineral"),
        ("Agua natural 1 L", "Bebidas", "agua"),
        ("Atún en agua 140 g", "Abarrotes", "atun"),
        ("Jugo de naranja 1 L", "Bebidas", "jugo"),
        ("Pasta dental 100 ml", "Cuidado personal", "pasta-dental"),
        ("Pasta de trigo 200 g", "Abarrotes", "pasta"),
        ("Arena para gato 2 kg", "Mascotas", "arena"),
        ("Alimento para gato 1 kg", "Mascotas", "gato"),
        ("Jabón para trastes 750 ml", "Limpieza", "lavatrastes"),
        ("Jabón de baño 150 g", "Cuidado personal", "jabon"),
        ("Té de manzanilla 25 sobres", "Bebidas", "te"),
        ("Sal de mesa 1 kg", "Abarrotes", "sal"),
        ("Esponja multiusos", "Limpieza", "esponja"),
        ("Limpiador multiusos 1 L", "Limpieza", "limpiador"),
        ("Producto sin pista", "bebida", "categoria-bebidas"),
        ("Cosa rara", None, "producto"),
    ],
)
def test_ilustracion_corresponde_al_producto(nombre, categoria, esperado):
    ruta = ilustracion(nombre, categoria)
    assert ruta == f"/static/productos/{esperado}.svg"
    assert (STATIC / f"{esperado}.svg").is_file()


def test_imagen_propia_tiene_prioridad():
    assert imagen_para("https://cdn.example.com/foto.jpg", "Arroz", "Abarrotes") == "https://cdn.example.com/foto.jpg"


def test_fotos_demo_anteriores_se_reemplazan():
    vieja = "https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=720&q=82"
    assert es_foto_demo_anterior(vieja)
    assert imagen_para(vieja, "Aceite vegetal 850 ml", "Abarrotes") == "/static/productos/aceite.svg"
    assert not es_foto_demo_anterior("https://images.unsplash.com/photo-otra-foto")
