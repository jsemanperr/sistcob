"""Elimina datos de demostración y conserva el historial de ventas reales."""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.main import (
    Cliente,
    DetallePedido,
    DetalleVenta,
    MovimientoInventario,
    Pedido,
    Producto,
    SIMULACION_PREFIX,
    crear_engine,
)


def limpiar_demo(engine) -> dict[str, int]:
    eliminadas = {
        "compras_simuladas": 0,
        "clientes_prueba": 0,
        "productos_eliminados": 0,
        "productos_archivados": 0,
    }
    with Session(engine) as sesion, sesion.begin():
        pedidos = sesion.scalars(
            select(Pedido).where(Pedido.notas.like(f"{SIMULACION_PREFIX}%"))
        ).all()
        for pedido in pedidos:
            sesion.delete(pedido)
        eliminadas["compras_simuladas"] = len(pedidos)
        sesion.flush()

        clientes = sesion.scalars(
            select(Cliente).where(Cliente.es_prueba.is_(True))
        ).all()
        for cliente in clientes:
            sesion.delete(cliente)
        eliminadas["clientes_prueba"] = len(clientes)

        productos_demo = sesion.scalars(
            select(Producto).where(
                Producto.codigo_barras.like("DEMO-%"),
                Producto.proveedor == "Catálogo ficticio de demostración",
            )
        ).all()
        for producto in productos_demo:
            venta_real = sesion.scalar(
                select(func.count(DetalleVenta.id)).where(
                    DetalleVenta.producto_id == producto.id
                )
            ) or 0
            pedido_real = sesion.scalar(
                select(func.count(DetallePedido.id)).where(
                    DetallePedido.producto_id == producto.id
                )
            ) or 0
            if venta_real or pedido_real:
                producto.activo = False
                eliminadas["productos_archivados"] += 1
                continue

            movimientos = sesion.scalars(
                select(MovimientoInventario).where(
                    MovimientoInventario.producto_id == producto.id
                )
            ).all()
            for movimiento in movimientos:
                sesion.delete(movimiento)
            sesion.delete(producto)
            eliminadas["productos_eliminados"] += 1

    return eliminadas


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Elimina solo clientes y compras de prueba identificados."
    )
    parser.add_argument(
        "--database-url",
        default="sqlite:///./pos.db",
        help="Base SQLite local por defecto.",
    )
    parser.add_argument(
        "--confirmar-borrado-demo",
        action="store_true",
        help="Confirma el borrado permanente de los registros de demostración.",
    )
    parser.add_argument(
        "--confirmar-base-remota",
        action="store_true",
        help="Permite apuntar a una base no SQLite.",
    )
    argumentos = parser.parse_args()
    if not argumentos.confirmar_borrado_demo:
        parser.error(
            "No se borró nada. Añade --confirmar-borrado-demo para confirmar."
        )
    if not argumentos.database_url.startswith("sqlite") and not argumentos.confirmar_base_remota:
        parser.error(
            "La URL no es SQLite. Añade --confirmar-base-remota si confirmas "
            "que quieres borrar el demo de esa base."
        )

    engine = crear_engine(argumentos.database_url)
    try:
        resumen = limpiar_demo(engine)
        print("Limpieza de demostración completada:")
        for etiqueta, cantidad in resumen.items():
            print(f"  {etiqueta.replace('_', ' ')}: {cantidad:,}")
        print("No se eliminaron ventas ni pedidos reales.")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
