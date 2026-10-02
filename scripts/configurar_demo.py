"""Prepara productos y compras ficticias sin alterar ventas ni stock real."""

import argparse
import random
import secrets
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from contextlib import nullcontext

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.main import (
    Base,
    Cliente,
    DetallePedido,
    Pedido,
    Producto,
    SIMULACION_PREFIX,
    crear_engine,
    dinero,
    migrar_token_comprobante,
    settings,
)
from scripts.importar_clientes import importar_clientes


PRODUCTOS_DEMO = (
    ("Abarrotes", "Arroz grano largo 1 kg", "Grano de calidad para todos los días", "24.90", 45),
    ("Abarrotes", "Frijol negro 900 g", "Frijol seleccionado, bolsa resellable", "32.50", 40),
    ("Abarrotes", "Aceite vegetal 850 ml", "Aceite para cocinar", "39.90", 36),
    ("Abarrotes", "Pasta de trigo 200 g", "Pasta corta de cocción rápida", "13.50", 60),
    ("Abarrotes", "Atún en agua 140 g", "Lata abre fácil", "21.90", 50),
    ("Abarrotes", "Avena integral 400 g", "Avena para desayunos y licuados", "28.00", 30),
    ("Abarrotes", "Azúcar estándar 1 kg", "Azúcar de uso diario", "31.00", 34),
    ("Abarrotes", "Sal de mesa 1 kg", "Sal yodada", "17.50", 40),
    ("Bebidas", "Agua natural 1 L", "Agua purificada individual", "12.00", 80),
    ("Bebidas", "Agua mineral 600 ml", "Bebida mineral refrescante", "18.50", 48),
    ("Bebidas", "Jugo de naranja 1 L", "Jugo para compartir", "42.00", 24),
    ("Bebidas", "Café molido 250 g", "Tueste medio, aroma intenso", "89.00", 18),
    ("Bebidas", "Té de manzanilla 25 sobres", "Infusión para cualquier momento", "38.50", 22),
    ("Limpieza", "Detergente para ropa 1 kg", "Rendidor para ropa blanca y de color", "56.00", 26),
    ("Limpieza", "Jabón para trastes 750 ml", "Limpieza efectiva para cocina", "34.90", 28),
    ("Limpieza", "Limpiador multiusos 1 L", "Aroma fresco, uso en varias superficies", "29.50", 32),
    ("Limpieza", "Esponja multiusos", "Fibra de limpieza para cocina", "12.50", 55),
    ("Cuidado personal", "Jabón de baño 150 g", "Jabón suave para uso diario", "19.90", 50),
    ("Cuidado personal", "Pasta dental 100 ml", "Cuidado bucal diario", "42.50", 25),
    ("Cuidado personal", "Shampoo 400 ml", "Limpieza diaria para todo tipo de cabello", "74.00", 20),
    ("Cuidado personal", "Papel higiénico 4 rollos", "Suavidad y resistencia", "45.00", 30),
    ("Mascotas", "Alimento para perro 1 kg", "Alimento seco para perro adulto", "64.00", 20),
    ("Mascotas", "Alimento para gato 1 kg", "Alimento seco para gato adulto", "72.00", 18),
    ("Mascotas", "Arena para gato 2 kg", "Arena absorbente para arenero", "58.00", 16),
)

FOTOS_DEMO = {
    "Abarrotes": (
        "photo-1542838132-92c53300491e",
        "photo-1574323347407-f5e1ad6d020b",
        "photo-1509440159596-0249088772ff",
        "photo-1576045057995-568f588f82fb",
        "photo-1604908176997-125f25cc6f3d",
        "photo-1586201375761-83865001e31c",
        "photo-1587049352851-8d4e89133924",
        "photo-1509440159596-0249088772ff",
    ),
    "Bebidas": (
        "photo-1544145945-f90425340c7e",
        "photo-1551024709-8f23befc6f87",
        "photo-1517701604599-bb29b565090c",
        "photo-1551024709-8f23befc6f87",
        "photo-1517701550927-30cf4ba1dba5",
    ),
    "Limpieza": (
        "photo-1585421514738-01798e348b17",
        "photo-1563453392212-326f5e854473",
        "photo-1583947581924-860bda6a26df",
        "photo-1581578731548-c64695cc6952",
    ),
    "Cuidado personal": (
        "photo-1608248543803-ba4f8c70ae0b",
        "photo-1556228720-195a672e8a03",
        "photo-1608571423902-eed4a5ad8108",
        "photo-1601049541289-9b1b7bbbfe19",
    ),
    "Mascotas": (
        "photo-1450778869180-41d0601e046e",
        "photo-1583337130417-3346a1be7dee",
        "photo-1541599540903-216a46ca1dc0",
    ),
}


def preparar_productos(engine) -> int:
    agregados = 0
    with Session(engine) as sesion, sesion.begin():
        existentes = {
            producto.codigo_barras: producto
            for producto in sesion.scalars(select(Producto))
        }
        for indice, (categoria, nombre, descripcion, precio, stock) in enumerate(
            PRODUCTOS_DEMO, start=1
        ):
            codigo = f"DEMO-{indice:04d}"
            fotos_categoria = FOTOS_DEMO[categoria]
            url_foto = (
                "https://images.unsplash.com/"
                f"{fotos_categoria[(indice - 1) % len(fotos_categoria)]}"
                "?auto=format&fit=crop&w=720&q=82"
            )
            if codigo in existentes:
                if (
                    not existentes[codigo].imagen_url
                    or "photo-1604719312566-8912e9c8a213" in existentes[codigo].imagen_url
                    or "photo-1513558161293-cdaf765edfd7" in existentes[codigo].imagen_url
                ):
                    existentes[codigo].imagen_url = url_foto
                continue
            venta = Decimal(precio)
            sesion.add(
                Producto(
                    codigo_barras=codigo,
                    nombre=nombre,
                    descripcion=descripcion,
                    categoria=categoria,
                    precio_compra=dinero(venta * Decimal("0.72")),
                    precio_venta=venta,
                    stock_actual=Decimal(stock),
                    stock_minimo=Decimal("5"),
                    unidad_medida="pieza",
                    proveedor="Catálogo ficticio de demostración",
                    imagen_url=url_foto,
                    activo=True,
                )
            )
            agregados += 1
    return agregados


def preparar_clientes(engine, csv_clientes: Path | None) -> int:
    with Session(engine) as sesion, sesion.begin():
        total_clientes = sesion.scalar(
            select(func.count(Cliente.id)).where(Cliente.es_prueba.is_(True))
        ) or 0

    if csv_clientes and total_clientes < 10_000:
        importar_clientes(csv_clientes, engine.url.render_as_string(hide_password=False))
        with Session(engine) as sesion:
            total_clientes = sesion.scalar(
                select(func.count(Cliente.id)).where(Cliente.es_prueba.is_(True))
            ) or 0
    if total_clientes:
        return total_clientes

    with Session(engine) as sesion, sesion.begin():
        for indice in range(1, 1001):
            sesion.add(
                Cliente(
                    nombre=f"Cliente de prueba {indice:04d}",
                    email=f"cliente{indice:04d}@example.test",
                    direccion=f"Domicilio ficticio {indice:04d}, Ciudad de México",
                    telefono=f"555{indice:07d}"[-10:],
                    es_prueba=True,
                )
            )
    return 1000


def crear_compras(engine, cantidad: int, semilla: int, agregar: bool) -> int:
    aleatorio = random.Random(semilla)
    ahora = datetime.now(timezone.utc).replace(tzinfo=None)
    limite_inferior = ahora - timedelta(days=183)

    with Session(engine) as sesion, sesion.begin():
        existentes = sesion.scalar(
            select(func.count(Pedido.id)).where(
                Pedido.notas.like(f"{SIMULACION_PREFIX}%")
            )
        ) or 0
        if existentes and not agregar:
            print(
                f"Ya existen {existentes:,} compras simuladas; no se duplicaron. "
                "Usa --agregar-compras para anexar otro lote."
            )
            return 0

        clientes = sesion.scalars(
            select(Cliente).where(Cliente.es_prueba.is_(True))
        ).all()
        productos = sesion.scalars(
            select(Producto).where(
                Producto.activo.is_(True),
                Producto.precio_venta > 0,
            )
        ).all()
        if not clientes:
            raise ValueError("No hay clientes de prueba para generar compras.")
        if not productos:
            raise ValueError("No hay productos activos para generar compras.")

        creadas = 0
        for indice in range(1, cantidad + 1):
            comprador = aleatorio.choice(clientes)
            lineas: dict[int, tuple[Producto, int, Decimal]] = {}
            subtotal = Decimal("0")
            total = Decimal("0")

            for intento in range(200):
                seleccion = aleatorio.sample(
                    productos, k=aleatorio.randint(1, min(4, len(productos)))
                )
                lineas = {}
                subtotal = Decimal("0")
                for producto in seleccion:
                    unidades = aleatorio.randint(1, 3)
                    importe = dinero(producto.precio_venta * unidades)
                    lineas[producto.id] = (producto, unidades, importe)
                    subtotal += importe
                total = dinero(subtotal * (Decimal("1") + settings.tienda_iva))
                if Decimal("50") <= total <= Decimal("5000"):
                    break
            else:
                raise ValueError(
                    "No se logró formar una compra entre $50 y $5,000 MXN "
                    "con los precios actuales."
                )

            fecha = limite_inferior + timedelta(
                seconds=aleatorio.randrange(max(1, int((ahora - limite_inferior).total_seconds())))
            )
            folio = f"SD-{fecha:%Y%m%d}-{secrets.token_hex(3).upper()}"
            pedido = Pedido(
                folio=folio,
                ticket_token=secrets.token_urlsafe(32),
                fecha=fecha,
                cliente_nombre=comprador.nombre[:140],
                cliente_telefono=(comprador.telefono or "5550000000")[:30],
                cliente_email=comprador.email,
                entrega_tipo=aleatorio.choice(("entrega", "recoger")),
                direccion=(
                    comprador.direccion[:300]
                    if aleatorio.choice((True, False))
                    else None
                ),
                notas=f"{SIMULACION_PREFIX} Compra ficticia #{indice:04d}",
                subtotal=subtotal,
                iva=dinero(total - subtotal),
                total=total,
                metodo_pago="contra_entrega",
                estado="entregado",
            )
            for producto, unidades, importe in lineas.values():
                pedido.detalles.append(
                    DetallePedido(
                        producto_id=producto.id,
                        cantidad=Decimal(unidades),
                        precio_unitario=producto.precio_venta,
                        subtotal=importe,
                    )
                )
            sesion.add(pedido)
            creadas += 1
            if creadas % 1000 == 0:
                sesion.flush()
                print(f"Compras simuladas preparadas: {creadas:,}/{cantidad:,}")

    return creadas


def preparar_demo(
    engine,
    clientes_faker: int = 10_000,
    compras: int = 1_000,
    semilla: int = 20261002,
    agregar_compras: bool = False,
    csv_clientes: Path | None = None,
) -> tuple[int, int, int]:
    Base.metadata.create_all(engine)
    migrar_token_comprobante(engine)
    with Session(engine) as sesion:
        total_clientes = sesion.scalar(
            select(func.count(Cliente.id)).where(Cliente.es_prueba.is_(True))
        ) or 0
    faltan_clientes = max(0, clientes_faker - total_clientes)
    contexto_temporal = tempfile.TemporaryDirectory() if faltan_clientes else nullcontext(None)
    with contexto_temporal as directorio_temporal:
        if faltan_clientes:
            from scripts.generar_datos_falsos import generar

            carpeta_temporal = Path(directorio_temporal)
            csv_clientes = carpeta_temporal / "datos_personales.csv"
            generar(
                faltan_clientes,
                csv_clientes,
                carpeta_temporal / "correos_falsos.txt",
            )
        productos_agregados = preparar_productos(engine)
        clientes_listos = preparar_clientes(engine, csv_clientes)
        compras_creadas = crear_compras(
            engine,
            compras,
            semilla,
            agregar_compras,
        )
    return productos_agregados, clientes_listos, compras_creadas


def main() -> None:
    parser = argparse.ArgumentParser(
        description=(
            "Carga productos demo y crea compras simuladas sin modificar "
            "ventas reales ni existencias."
        )
    )
    parser.add_argument(
        "--database-url",
        default=settings.database_url,
        help="Base configurada en DATABASE_URL; PostgreSQL requiere confirmación explícita.",
    )
    parser.add_argument(
        "--require-postgres",
        action="store_true",
        help="Falla si DATABASE_URL no apunta a PostgreSQL, para evitar persistencia efímera.",
    )
    parser.add_argument(
        "--clientes-csv",
        type=Path,
        default=Path("datos_personales.csv"),
        help="CSV Faker opcional; se importa si existe.",
    )
    parser.add_argument("--compras", type=int, default=1000)
    parser.add_argument("--semilla", type=int, default=20261002)
    parser.add_argument(
        "--clientes-faker",
        type=int,
        default=0,
        help="Completa hasta este total de clientes de prueba con perfiles Faker .test.",
    )
    parser.add_argument(
        "--agregar-compras",
        action="store_true",
        help="Añade otro lote aunque ya existan compras simuladas.",
    )
    parser.add_argument(
        "--confirmar-base-remota",
        action="store_true",
        help="Permite usar una base no SQLite; úsalo solo si esa es la intención.",
    )
    argumentos = parser.parse_args()
    if argumentos.compras < 0 or argumentos.clientes_faker < 0:
        parser.error("--compras y --clientes-faker no pueden ser negativos.")
    if argumentos.require_postgres and not argumentos.database_url.startswith(
        ("postgres://", "postgresql://", "postgresql+psycopg://")
    ):
        parser.error(
            "Railway necesita DATABASE_URL de PostgreSQL para guardar datos "
            "permanentemente; conecta una base PostgreSQL y revisa sus variables."
        )
    if not argumentos.database_url.startswith("sqlite") and not argumentos.confirmar_base_remota:
        parser.error(
            "La URL no es SQLite. Añade --confirmar-base-remota si confirmas "
            "que quieres escribir datos demo en esa base."
        )
    csv_clientes = argumentos.clientes_csv if argumentos.clientes_csv.is_file() else None
    if argumentos.clientes_csv != Path("datos_personales.csv") and csv_clientes is None:
        parser.error(f"No se encontró el archivo CSV: {argumentos.clientes_csv}")

    engine = crear_engine(argumentos.database_url)
    try:
        productos_agregados, clientes_listos, compras_creadas = preparar_demo(
            engine,
            clientes_faker=argumentos.clientes_faker,
            compras=argumentos.compras,
            semilla=argumentos.semilla,
            agregar_compras=argumentos.agregar_compras,
            csv_clientes=csv_clientes,
        )
        print(
            f"Demo lista: {productos_agregados} productos nuevos; "
            f"{clientes_listos:,} clientes de prueba disponibles; "
            f"{compras_creadas:,} compras simuladas nuevas."
        )
        print("Las compras simuladas no se suman a ventas ni descuentan inventario.")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
