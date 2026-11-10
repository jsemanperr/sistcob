"""Aplicación web (FastAPI) del POS Virtual.

Expone una API REST para productos, clientes, ventas y resumen del día, y sirve
el frontend estático (``frontend/``). Ejecutar con::

    python -m backend.main
    # o bien
    uvicorn backend.main:app --reload
"""
from __future__ import annotations

import os
import sqlite3
from contextlib import asynccontextmanager
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

from . import config
from .database import conexion, init_database
from .pagos import (
    Pago,
    PagoEfectivo,
    PagoPayPal,
    PagoTarjeta,
    PagoTransferencia,
    a_centavos,
    a_decimal,
    desde_centavos,
)

FRONTEND_DIR = config.BASE_DIR / "frontend"
MAX_CANTIDAD = 9999


def dinero(centavos: int | None) -> str | None:
    """Serializa centavos como texto con 2 decimales (exacto, sin float)."""
    return None if centavos is None else f"{desde_centavos(centavos):.2f}"


# --------------------------------------------------------------------------- esquemas
class ProductoIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=120)
    descripcion: str | None = Field(default=None, max_length=500)
    precio: Decimal = Field(ge=0, le=Decimal("1000000"))
    stock: int = Field(default=0, ge=0, le=1_000_000)
    codigo_barras: str | None = Field(default=None, max_length=64)
    categoria: str | None = Field(default=None, max_length=60)

    @field_validator("nombre", "descripcion", "codigo_barras", "categoria", mode="before")
    @classmethod
    def _limpiar(cls, v: Any) -> Any:
        if isinstance(v, str):
            v = v.strip()
            return v or None
        return v


class ClienteIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=120)
    correo: str | None = Field(default=None, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    telefono: str | None = Field(default=None, max_length=30)
    direccion: str | None = Field(default=None, max_length=250)
    rfc: str | None = Field(default=None, max_length=13, pattern=r"^[A-Za-zÑñ&]{3,4}\d{6}[A-Za-z0-9]{3}$")

    @field_validator("nombre", "correo", "telefono", "direccion", "rfc", mode="before")
    @classmethod
    def _limpiar(cls, v: Any) -> Any:
        if isinstance(v, str):
            v = v.strip()
            return v or None
        return v


class ItemIn(BaseModel):
    producto_id: int = Field(gt=0)
    cantidad: int = Field(gt=0, le=MAX_CANTIDAD)


class PagoIn(BaseModel):
    metodo: Literal["efectivo", "tarjeta", "transferencia", "paypal"]
    # Efectivo
    recibido: Decimal | None = None
    # Tarjeta (el número completo y el CVV nunca se almacenan)
    numero: str | None = Field(default=None, max_length=30)
    vencimiento: str | None = Field(default=None, max_length=7)
    cvv: str | None = Field(default=None, max_length=4)
    ultimos_4: str | None = Field(default=None, max_length=4)
    # Transferencia
    banco: str | None = Field(default=None, max_length=60)
    referencia: str | None = Field(default=None, max_length=20)
    clabe: str | None = Field(default=None, max_length=22)
    # PayPal
    email: str | None = Field(default=None, max_length=254)

    def __repr__(self) -> str:  # evita filtrar datos de tarjeta en logs
        return f"PagoIn(metodo={self.metodo!r})"

    __str__ = __repr__


class VentaIn(BaseModel):
    cliente_id: int | None = None
    items: list[ItemIn] = Field(min_length=1, max_length=200)
    pago: PagoIn


# --------------------------------------------------------------------------- helpers
def producto_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "nombre": row["nombre"],
        "descripcion": row["descripcion"],
        "precio": dinero(row["precio_centavos"]),
        "stock": row["stock"],
        "codigo_barras": row["codigo_barras"],
        "categoria": row["categoria"],
        "activo": bool(row["activo"]),
    }


def cliente_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {k: row[k] for k in ("id", "nombre", "correo", "telefono", "direccion", "rfc", "fecha_registro")}


def calcular_iva(subtotal_centavos: int) -> int:
    iva = (Decimal(subtotal_centavos) * config.IVA).to_integral_value(rounding=ROUND_HALF_UP)
    return int(iva)


def crear_pago(total: Decimal, datos: PagoIn) -> Pago:
    if datos.metodo == "efectivo":
        if datos.recibido is None:
            raise HTTPException(422, "Indica el efectivo recibido.")
        return PagoEfectivo(total, datos.recibido)
    if datos.metodo == "tarjeta":
        if datos.numero:
            return PagoTarjeta(total, numero=datos.numero, vencimiento=datos.vencimiento, cvv=datos.cvv)
        return PagoTarjeta(total, datos.ultimos_4 or "")
    if datos.metodo == "transferencia":
        return PagoTransferencia(total, datos.banco or "", datos.referencia or "", datos.clabe)
    return PagoPayPal(total, datos.email or "")


def obtener_venta(conn: sqlite3.Connection, venta_id: int) -> dict[str, Any] | None:
    venta = conn.execute(
        """SELECT v.*, c.nombre AS cliente_nombre FROM ventas v
           LEFT JOIN clientes c ON c.id = v.cliente_id WHERE v.id = ?""",
        (venta_id,),
    ).fetchone()
    if venta is None:
        return None
    items = conn.execute(
        "SELECT * FROM detalle_venta WHERE venta_id = ? ORDER BY id", (venta_id,)
    ).fetchall()
    return {
        "id": venta["id"],
        "fecha": venta["fecha"],
        "cliente_id": venta["cliente_id"],
        "cliente_nombre": venta["cliente_nombre"],
        "subtotal": dinero(venta["subtotal_centavos"]),
        "iva": dinero(venta["iva_centavos"]),
        "total": dinero(venta["total_centavos"]),
        "metodo_pago": venta["metodo_pago"],
        "recibido": dinero(venta["recibido_centavos"]),
        "cambio": dinero(venta["cambio_centavos"]),
        "referencia_pago": venta["referencia_pago"],
        "items": [
            {
                "producto_id": i["producto_id"],
                "nombre": i["nombre_producto"],
                "cantidad": i["cantidad"],
                "precio_unitario": dinero(i["precio_unitario_centavos"]),
                "subtotal": dinero(i["subtotal_centavos"]),
            }
            for i in items
        ],
    }


def sembrar_demo_si_vacia() -> None:
    if os.getenv("SEED_DEMO", "true").strip().lower() in {"0", "false", "no"}:
        return
    from .seed import sembrar

    sembrar(solo_si_vacia=True)


# --------------------------------------------------------------------------- app
@asynccontextmanager
async def lifespan(_: FastAPI):
    init_database()
    sembrar_demo_si_vacia()
    yield


app = FastAPI(title=config.APP_NAME, version="1.0.0", lifespan=lifespan)


@app.middleware("http")
async def cabeceras_seguridad(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    if not request.url.path.startswith(("/docs", "/redoc", "/openapi")):
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; "
            "object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        )
    return response


@app.exception_handler(sqlite3.IntegrityError)
async def integridad(_: Request, exc: sqlite3.IntegrityError):
    msg = str(exc)
    if "UNIQUE" in msg:
        return JSONResponse({"detail": "Ya existe un registro con ese valor único (código o correo)."}, 409)
    return JSONResponse({"detail": "Operación inválida para los datos actuales."}, 409)


@app.get("/api/salud")
def salud() -> dict[str, str]:
    return {"estado": "ok"}


@app.get("/api/config")
def obtener_config() -> dict[str, Any]:
    return {"app_name": config.APP_NAME, "iva": str(config.IVA), "moneda": config.MONEDA}


# ----- productos
@app.get("/api/productos")
def listar_productos(
    q: str | None = Query(default=None, max_length=100),
    categoria: str | None = Query(default=None, max_length=60),
    incluir_inactivos: bool = False,
) -> list[dict[str, Any]]:
    sql = "SELECT * FROM productos WHERE 1=1"
    params: list[Any] = []
    if not incluir_inactivos:
        sql += " AND activo = 1"
    if q:
        sql += " AND (nombre LIKE ? ESCAPE '\\' OR codigo_barras = ?)"
        patron = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        params += [f"%{patron}%", q.strip()]
    if categoria:
        sql += " AND categoria = ?"
        params.append(categoria)
    sql += " ORDER BY categoria, nombre"
    with conexion() as conn:
        return [producto_dict(r) for r in conn.execute(sql, params).fetchall()]


@app.get("/api/productos/{producto_id}")
def ver_producto(producto_id: int) -> dict[str, Any]:
    with conexion() as conn:
        row = conn.execute("SELECT * FROM productos WHERE id = ?", (producto_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Producto no encontrado.")
    return producto_dict(row)


@app.post("/api/productos", status_code=201)
def crear_producto(datos: ProductoIn) -> dict[str, Any]:
    with conexion() as conn:
        cur = conn.execute(
            """INSERT INTO productos (nombre, descripcion, precio_centavos, stock, codigo_barras, categoria)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (datos.nombre, datos.descripcion, a_centavos(a_decimal(datos.precio, "precio")),
             datos.stock, datos.codigo_barras, datos.categoria),
        )
        row = conn.execute("SELECT * FROM productos WHERE id = ?", (cur.lastrowid,)).fetchone()
    return producto_dict(row)


@app.put("/api/productos/{producto_id}")
def actualizar_producto(producto_id: int, datos: ProductoIn) -> dict[str, Any]:
    with conexion() as conn:
        cur = conn.execute(
            """UPDATE productos SET nombre=?, descripcion=?, precio_centavos=?, stock=?,
               codigo_barras=?, categoria=?, activo=1 WHERE id=?""",
            (datos.nombre, datos.descripcion, a_centavos(a_decimal(datos.precio, "precio")),
             datos.stock, datos.codigo_barras, datos.categoria, producto_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(404, "Producto no encontrado.")
        row = conn.execute("SELECT * FROM productos WHERE id = ?", (producto_id,)).fetchone()
    return producto_dict(row)


@app.delete("/api/productos/{producto_id}", status_code=204)
def eliminar_producto(producto_id: int) -> None:
    # Baja lógica: el producto puede estar referenciado por ventas anteriores.
    with conexion() as conn:
        cur = conn.execute("UPDATE productos SET activo = 0 WHERE id = ?", (producto_id,))
        if cur.rowcount == 0:
            raise HTTPException(404, "Producto no encontrado.")


@app.get("/api/categorias")
def listar_categorias() -> list[str]:
    with conexion() as conn:
        rows = conn.execute(
            "SELECT DISTINCT categoria FROM productos WHERE activo = 1 AND categoria IS NOT NULL ORDER BY categoria"
        ).fetchall()
    return [r[0] for r in rows]


# ----- clientes
@app.get("/api/clientes")
def listar_clientes(q: str | None = Query(default=None, max_length=100)) -> list[dict[str, Any]]:
    with conexion() as conn:
        if q:
            rows = conn.execute(
                "SELECT * FROM clientes WHERE nombre LIKE ? OR correo LIKE ? ORDER BY nombre LIMIT 200",
                (f"%{q.strip()}%", f"%{q.strip()}%"),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM clientes ORDER BY nombre LIMIT 500").fetchall()
    return [cliente_dict(r) for r in rows]


@app.post("/api/clientes", status_code=201)
def crear_cliente(datos: ClienteIn) -> dict[str, Any]:
    with conexion() as conn:
        cur = conn.execute(
            "INSERT INTO clientes (nombre, correo, telefono, direccion, rfc) VALUES (?, ?, ?, ?, ?)",
            (datos.nombre, datos.correo and datos.correo.lower(), datos.telefono, datos.direccion,
             datos.rfc and datos.rfc.upper()),
        )
        row = conn.execute("SELECT * FROM clientes WHERE id = ?", (cur.lastrowid,)).fetchone()
    return cliente_dict(row)


# ----- ventas
@app.post("/api/ventas", status_code=201)
def crear_venta(datos: VentaIn) -> dict[str, Any]:
    # Agrupar renglones repetidos del mismo producto.
    cantidades: dict[int, int] = {}
    for item in datos.items:
        cantidades[item.producto_id] = cantidades.get(item.producto_id, 0) + item.cantidad

    rechazo: dict[str, Any] | None = None
    with conexion() as conn:
        conn.execute("BEGIN IMMEDIATE")  # bloquea escritura: evita sobreventa concurrente

        if datos.cliente_id is not None and conn.execute(
            "SELECT 1 FROM clientes WHERE id = ?", (datos.cliente_id,)
        ).fetchone() is None:
            raise HTTPException(404, "Cliente no encontrado.")

        renglones = []
        subtotal = 0
        for producto_id, cantidad in cantidades.items():
            p = conn.execute(
                "SELECT * FROM productos WHERE id = ? AND activo = 1", (producto_id,)
            ).fetchone()
            if p is None:
                raise HTTPException(404, f"Producto {producto_id} no encontrado.")
            if p["stock"] < cantidad:
                raise HTTPException(409, f"Stock insuficiente de «{p['nombre']}» (disponible: {p['stock']}).")
            importe = p["precio_centavos"] * cantidad
            subtotal += importe
            renglones.append((p, cantidad, importe))

        iva = calcular_iva(subtotal)
        total = subtotal + iva
        if total <= 0:
            raise HTTPException(422, "El total de la venta debe ser mayor a cero.")

        try:
            pago = crear_pago(desde_centavos(total), datos.pago)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        resultado = pago.procesar()

        if not resultado["exito"]:
            rechazo = resultado
        else:
            recibido = resultado.get("recibido")
            cambio = resultado.get("cambio", Decimal("0"))
            cur = conn.execute(
                """INSERT INTO ventas (cliente_id, subtotal_centavos, iva_centavos, total_centavos,
                   metodo_pago, recibido_centavos, cambio_centavos, referencia_pago)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (datos.cliente_id, subtotal, iva, total, pago.metodo,
                 a_centavos(recibido) if recibido is not None else None,
                 a_centavos(cambio), resultado.get("referencia")),
            )
            venta_id = cur.lastrowid
            for p, cantidad, importe in renglones:
                conn.execute(
                    """INSERT INTO detalle_venta (venta_id, producto_id, nombre_producto, cantidad,
                       precio_unitario_centavos, subtotal_centavos) VALUES (?, ?, ?, ?, ?, ?)""",
                    (venta_id, p["id"], p["nombre"], cantidad, p["precio_centavos"], importe),
                )
                conn.execute(
                    "UPDATE productos SET stock = stock - ? WHERE id = ?", (cantidad, p["id"])
                )
            conn.execute(
                "INSERT INTO transacciones (venta_id, metodo, monto_centavos, estado, detalle) VALUES (?, ?, ?, ?, ?)",
                (venta_id, pago.metodo, total, "aprobado", resultado["mensaje"]),
            )
            venta = obtener_venta(conn, venta_id)

    if rechazo is not None:
        # Se registra el intento rechazado (sin datos sensibles) y se informa al cajero.
        with conexion() as conn:
            conn.execute(
                "INSERT INTO transacciones (venta_id, metodo, monto_centavos, estado, detalle) VALUES (NULL, ?, ?, ?, ?)",
                (rechazo["metodo"], total, "rechazado", rechazo["mensaje"]),
            )
        raise HTTPException(402, rechazo["mensaje"])

    venta["mensaje"] = resultado["mensaje"]
    return venta


@app.get("/api/ventas")
def listar_ventas(limite: int = Query(default=50, ge=1, le=500)) -> list[dict[str, Any]]:
    with conexion() as conn:
        rows = conn.execute(
            """SELECT v.id, v.fecha, v.total_centavos, v.metodo_pago, c.nombre AS cliente_nombre,
                      (SELECT COALESCE(SUM(cantidad), 0) FROM detalle_venta d WHERE d.venta_id = v.id) AS articulos
               FROM ventas v LEFT JOIN clientes c ON c.id = v.cliente_id
               ORDER BY v.id DESC LIMIT ?""",
            (limite,),
        ).fetchall()
    return [
        {
            "id": r["id"],
            "fecha": r["fecha"],
            "total": dinero(r["total_centavos"]),
            "metodo_pago": r["metodo_pago"],
            "cliente_nombre": r["cliente_nombre"],
            "articulos": r["articulos"],
        }
        for r in rows
    ]


@app.get("/api/ventas/{venta_id}")
def ver_venta(venta_id: int) -> dict[str, Any]:
    with conexion() as conn:
        venta = obtener_venta(conn, venta_id)
    if venta is None:
        raise HTTPException(404, "Venta no encontrada.")
    return venta


@app.get("/api/resumen")
def resumen_dia() -> dict[str, Any]:
    hoy = "date(fecha) = date('now', 'localtime')"
    with conexion() as conn:
        tot = conn.execute(
            f"SELECT COUNT(*) AS n, COALESCE(SUM(total_centavos), 0) AS t FROM ventas WHERE {hoy}"
        ).fetchone()
        por_metodo = conn.execute(
            f"""SELECT metodo_pago, COUNT(*) AS n, SUM(total_centavos) AS t FROM ventas
                WHERE {hoy} GROUP BY metodo_pago ORDER BY t DESC"""
        ).fetchall()
        rechazos = conn.execute(
            f"SELECT COUNT(*) FROM transacciones WHERE estado = 'rechazado' AND {hoy}"
        ).fetchone()[0]
        bajo_stock = conn.execute(
            "SELECT id, nombre, stock FROM productos WHERE activo = 1 AND stock <= 5 ORDER BY stock, nombre LIMIT 10"
        ).fetchall()
    n, t = tot["n"], tot["t"]
    return {
        "ventas": n,
        "total": dinero(t),
        "ticket_promedio": dinero((t + n // 2) // n if n else 0),
        "por_metodo": [
            {"metodo": r["metodo_pago"], "ventas": r["n"], "total": dinero(r["t"])} for r in por_metodo
        ],
        "pagos_rechazados": rechazos,
        "bajo_stock": [dict(r) for r in bajo_stock],
    }


# ----- frontend
if FRONTEND_DIR.is_dir():
    app.mount("/static", StaticFiles(directory=FRONTEND_DIR), name="static")


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(FRONTEND_DIR / "index.html")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "backend.main:app",
        host=os.getenv("HOST", "127.0.0.1"),
        port=int(os.getenv("PORT", "8000")),
        reload=config.DEBUG,
    )
