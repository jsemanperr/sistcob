import asyncio
import csv
import base64
import html
import io
import ipaddress
import json
import logging
import os
import random as aleatorio
import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Optional
from urllib.parse import quote, urlsplit
from zoneinfo import ZoneInfo

import qrcode
from qrcode.image.svg import SvgPathImage
from py_vapid import Vapid
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from fastapi import Depends, FastAPI, File, Header, HTTPException, Request, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, RedirectResponse, Response, StreamingResponse
from fastapi.security import OAuth2PasswordBearer, OAuth2PasswordRequestForm
from fastapi.staticfiles import StaticFiles
from jose import JWTError, jwt
from passlib.context import CryptContext
from pydantic import BaseModel, ConfigDict, Field, ValidationError, computed_field, field_validator
from pydantic_settings import BaseSettings
from sqlalchemy import Boolean, Date, DateTime, ForeignKey, TypeDecorator, Integer, Numeric, String, Text, create_engine, event, func, inspect as sqlalchemy_inspect, or_, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, sessionmaker
from pywebpush import WebPushException, webpush
from cryptography.hazmat.primitives import serialization
from app.faker_tool import router as faker_router
from app.imagenes import imagen_para
try:
    from weasyprint import HTML
except (ImportError, OSError):
    HTML = None


class Configuracion(BaseSettings):
    tienda_nombre: str = "Súper Central"
    tienda_direccion: str = "Av. Juarez 123, CDMX"
    tienda_telefono: str = "+52 55 1234 5678"
    tienda_rfc: str = "XAXX010101000"
    tienda_moneda: str = "MXN"
    tienda_iva: Decimal = Decimal("0.16")
    database_url: str = "sqlite:///./pos.db"
    jwt_secret_key: str = "cambia-esta-clave"
    jwt_algorithm: str = "HS256"
    jwt_expiration_minutes: int = 10_080
    ticket_logo_url: str = ""
    public_url: str = ""
    admin_email: str = "admin@mitienda.mx"
    admin_password: str = "Admin123!"
    push_vapid_public_key: str = ""
    push_vapid_private_key: str = ""
    push_vapid_subject: str = "mailto:admin@mitienda.mx"
    pos_api_key: str = ""
    dominios_base: str = "jsemanper.win,jose.win"
    login_max_intentos: int = 5
    login_ventana_minutos: int = 15
    # Tope del descuento manual que un cajero puede dar por su cuenta (% del subtotal).
    descuento_max_cajero: Decimal = Decimal("10")

    model_config = {"env_file": ".env", "extra": "ignore"}


settings = Configuracion()


def crear_engine(database_url: str):
    if database_url.startswith("postgres://"):
        database_url = "postgresql+psycopg://" + database_url.removeprefix("postgres://")
    elif database_url.startswith("postgresql://"):
        database_url = "postgresql+psycopg://" + database_url.removeprefix("postgresql://")
    connect_args = {"check_same_thread": False} if database_url.startswith("sqlite") else {}
    return create_engine(database_url, connect_args=connect_args)


engine = crear_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
# PBKDF2 evita la incompatibilidad de passlib/bcrypt que aparece en Python 3.14.
pwd_context = CryptContext(schemes=["pbkdf2_sha256"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")


ZONA_TIENDA = ZoneInfo("America/Mexico_City")


class FechaUTC(TypeDecorator):
    """Guarda fechas como UTC sin zona y las devuelve con zona UTC.

    Así la API serializa ``+00:00`` y el navegador muestra la hora local correcta,
    y las comparaciones funcionan igual en SQLite y PostgreSQL.
    """

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if isinstance(value, datetime) and value.tzinfo is not None:
            value = value.astimezone(timezone.utc).replace(tzinfo=None)
        return value

    def process_result_value(self, value, dialect):
        if isinstance(value, datetime) and value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value


def a_hora_local(fecha: datetime) -> datetime:
    if fecha.tzinfo is None:
        fecha = fecha.replace(tzinfo=timezone.utc)
    return fecha.astimezone(ZONA_TIENDA)


def hoy_local() -> date:
    return datetime.now(ZONA_TIENDA).date()


def inicio_dia_local(dia: date) -> datetime:
    """Medianoche local de ``dia`` expresada en UTC."""
    return datetime.combine(dia, datetime.min.time(), tzinfo=ZONA_TIENDA).astimezone(timezone.utc)


class Base(DeclarativeBase):
    pass


class Usuario(Base):
    __tablename__ = "usuarios"
    id: Mapped[int] = mapped_column(primary_key=True)
    nombre: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(180), unique=True, index=True)
    telefono: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    rol: Mapped[str] = mapped_column(String(20), default="cajero")
    password_hash: Mapped[str] = mapped_column(String(255))
    activo: Mapped[bool] = mapped_column(Boolean, default=True)


class Cliente(Base):
    __tablename__ = "clientes"
    id: Mapped[int] = mapped_column(primary_key=True)
    nombre: Mapped[str] = mapped_column(String(180))
    email: Mapped[str] = mapped_column(String(180), unique=True, index=True)
    direccion: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    telefono: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    rfc: Mapped[Optional[str]] = mapped_column(String(13), nullable=True)
    curp: Mapped[Optional[str]] = mapped_column(String(18), nullable=True)
    fecha_nacimiento: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    es_prueba: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    puntos: Mapped[Optional[int]] = mapped_column(Integer, default=0, nullable=True)


class ClienteApiIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=180)
    email: str = Field(min_length=3, max_length=180)
    direccion: Optional[str] = Field(default=None, max_length=300)
    telefono: Optional[str] = Field(default=None, max_length=30)
    rfc: Optional[str] = Field(default=None, max_length=13)
    curp: Optional[str] = Field(default=None, max_length=18)
    fecha_nacimiento: Optional[date] = None

    @field_validator("email")
    @classmethod
    def normalizar_correo(cls, valor: str) -> str:
        return correo_valido(valor)

    @field_validator("nombre")
    @classmethod
    def normalizar_nombre(cls, valor: str) -> str:
        return valor.strip()


class Notificacion(Base):
    __tablename__ = "notificaciones"
    id: Mapped[int] = mapped_column(primary_key=True)
    tipo: Mapped[str] = mapped_column(String(30), index=True)
    mensaje: Mapped[str] = mapped_column(String(300))
    fecha: Mapped[datetime] = mapped_column(FechaUTC, default=lambda: datetime.now(timezone.utc), index=True)


class SuscripcionPush(Base):
    __tablename__ = "suscripciones_push"
    id: Mapped[int] = mapped_column(primary_key=True)
    endpoint: Mapped[str] = mapped_column(String(2048), unique=True)
    p256dh: Mapped[str] = mapped_column(String(255))
    auth: Mapped[str] = mapped_column(String(255))
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), index=True)
    fecha_creacion: Mapped[datetime] = mapped_column(FechaUTC, default=lambda: datetime.now(timezone.utc))


class ClavesPush(Base):
    __tablename__ = "claves_push"
    id: Mapped[int] = mapped_column(primary_key=True)
    publica: Mapped[str] = mapped_column(String(150))
    privada: Mapped[str] = mapped_column(String(150))


class Producto(Base):
    __tablename__ = "productos"
    id: Mapped[int] = mapped_column(primary_key=True)
    codigo_barras: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    nombre: Mapped[str] = mapped_column(String(180), index=True)
    descripcion: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    categoria: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    precio_compra: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)
    precio_venta: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    stock_actual: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=0)
    stock_minimo: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=0)
    unidad_medida: Mapped[str] = mapped_column(String(20), default="pieza")
    proveedor: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    imagen_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    fecha_creacion: Mapped[datetime] = mapped_column(FechaUTC, default=lambda: datetime.now(timezone.utc))
    precio_oferta: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2), nullable=True)
    oferta_inicio: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    oferta_fin: Mapped[Optional[date]] = mapped_column(Date, nullable=True)


class Venta(Base):
    __tablename__ = "ventas"
    id: Mapped[int] = mapped_column(primary_key=True)
    folio: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    fecha: Mapped[datetime] = mapped_column(FechaUTC, default=lambda: datetime.now(timezone.utc), index=True)
    cajero_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"))
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    iva: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    descuento: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)
    total: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    metodo_pago: Mapped[str] = mapped_column(String(30))
    efectivo_recibido: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)
    cambio: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)
    estado: Mapped[str] = mapped_column(String(20), default="completada")
    notas: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    cliente_id: Mapped[Optional[int]] = mapped_column(ForeignKey("clientes.id"), nullable=True)
    puntos_ganados: Mapped[Optional[int]] = mapped_column(Integer, default=0, nullable=True)
    puntos_usados: Mapped[Optional[int]] = mapped_column(Integer, default=0, nullable=True)
    detalles: Mapped[list["DetalleVenta"]] = relationship(cascade="all, delete-orphan")
    cajero: Mapped[Usuario] = relationship()
    cliente: Mapped[Optional[Cliente]] = relationship()


class DetalleVenta(Base):
    __tablename__ = "detalle_venta"
    id: Mapped[int] = mapped_column(primary_key=True)
    venta_id: Mapped[int] = mapped_column(ForeignKey("ventas.id"))
    producto_id: Mapped[int] = mapped_column(ForeignKey("productos.id"))
    cantidad: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    precio_unitario: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    producto: Mapped[Producto] = relationship()


class MovimientoInventario(Base):
    __tablename__ = "movimientos_inventario"
    id: Mapped[int] = mapped_column(primary_key=True)
    producto_id: Mapped[int] = mapped_column(ForeignKey("productos.id"))
    tipo: Mapped[str] = mapped_column(String(20))
    cantidad: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    motivo: Mapped[Optional[str]] = mapped_column(String(250), nullable=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"))
    fecha: Mapped[datetime] = mapped_column(FechaUTC, default=lambda: datetime.now(timezone.utc))
    producto: Mapped[Producto] = relationship()
    usuario: Mapped[Usuario] = relationship()


class Gasto(Base):
    __tablename__ = "gastos"
    id: Mapped[int] = mapped_column(primary_key=True)
    concepto: Mapped[str] = mapped_column(String(180))
    categoria: Mapped[str] = mapped_column(String(80), index=True)
    monto: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    metodo_pago: Mapped[str] = mapped_column(String(30), default="efectivo")
    fecha: Mapped[datetime] = mapped_column(FechaUTC, default=lambda: datetime.now(timezone.utc), index=True)
    notas: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"), index=True)
    usuario: Mapped[Usuario] = relationship()


class Pedido(Base):
    __tablename__ = "pedidos"
    id: Mapped[int] = mapped_column(primary_key=True)
    folio: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    ticket_token: Mapped[Optional[str]] = mapped_column(String(64), unique=True, nullable=True, index=True)
    fecha: Mapped[datetime] = mapped_column(FechaUTC, default=lambda: datetime.now(timezone.utc), index=True)
    cliente_nombre: Mapped[str] = mapped_column(String(140))
    cliente_telefono: Mapped[str] = mapped_column(String(30))
    cliente_email: Mapped[Optional[str]] = mapped_column(String(180), nullable=True)
    entrega_tipo: Mapped[str] = mapped_column(String(20), default="entrega")
    direccion: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    notas: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    iva: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    total: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    metodo_pago: Mapped[str] = mapped_column(String(30), default="contra_entrega")
    estado: Mapped[str] = mapped_column(String(20), default="pendiente")
    detalles: Mapped[list["DetallePedido"]] = relationship(cascade="all, delete-orphan")


class DetallePedido(Base):
    __tablename__ = "detalle_pedido"
    id: Mapped[int] = mapped_column(primary_key=True)
    pedido_id: Mapped[int] = mapped_column(ForeignKey("pedidos.id"))
    producto_id: Mapped[int] = mapped_column(ForeignKey("productos.id"))
    cantidad: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    precio_unitario: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    producto: Mapped[Producto] = relationship()


class Caja(Base):
    __tablename__ = "cajas"
    id: Mapped[int] = mapped_column(primary_key=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"))
    fecha_apertura: Mapped[datetime] = mapped_column(FechaUTC, default=lambda: datetime.now(timezone.utc))
    fecha_cierre: Mapped[Optional[datetime]] = mapped_column(FechaUTC, nullable=True)
    efectivo_inicial: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)
    efectivo_final: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2), nullable=True)
    estado: Mapped[str] = mapped_column(String(20), default="abierta")
    usuario: Mapped[Usuario] = relationship()


class ConteoCaja(Base):
    __tablename__ = "conteos_caja"
    id: Mapped[int] = mapped_column(primary_key=True)
    caja_id: Mapped[int] = mapped_column(ForeignKey("cajas.id"), unique=True)
    apertura: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    cierre: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    caja: Mapped[Caja] = relationship()


class Ajuste(Base):
    """Configuración del negocio editable desde el panel (clave/valor)."""

    __tablename__ = "ajustes"
    clave: Mapped[str] = mapped_column(String(60), primary_key=True)
    valor: Mapped[str] = mapped_column(String(500), default="")


class Auditoria(Base):
    """Bitácora de acciones sensibles del sistema."""

    __tablename__ = "auditoria"
    id: Mapped[int] = mapped_column(primary_key=True)
    fecha: Mapped[datetime] = mapped_column(FechaUTC, default=lambda: datetime.now(timezone.utc), index=True)
    usuario_id: Mapped[Optional[int]] = mapped_column(ForeignKey("usuarios.id"), nullable=True)
    usuario_nombre: Mapped[str] = mapped_column(String(120), default="Sistema")
    accion: Mapped[str] = mapped_column(String(40), index=True)
    detalle: Mapped[str] = mapped_column(String(400))


class Proveedor(Base):
    __tablename__ = "proveedores"
    id: Mapped[int] = mapped_column(primary_key=True)
    nombre: Mapped[str] = mapped_column(String(150), index=True)
    contacto: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    telefono: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    email: Mapped[Optional[str]] = mapped_column(String(180), nullable=True)
    notas: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    activo: Mapped[bool] = mapped_column(Boolean, default=True)
    fecha_creacion: Mapped[datetime] = mapped_column(FechaUTC, default=lambda: datetime.now(timezone.utc))


class OrdenCompra(Base):
    __tablename__ = "ordenes_compra"
    id: Mapped[int] = mapped_column(primary_key=True)
    folio: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    proveedor_id: Mapped[int] = mapped_column(ForeignKey("proveedores.id"))
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"))
    fecha: Mapped[datetime] = mapped_column(FechaUTC, default=lambda: datetime.now(timezone.utc), index=True)
    fecha_recepcion: Mapped[Optional[datetime]] = mapped_column(FechaUTC, nullable=True)
    estado: Mapped[str] = mapped_column(String(20), default="pendiente")
    notas: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    total: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=0)
    detalles: Mapped[list["DetalleOrdenCompra"]] = relationship(cascade="all, delete-orphan")
    proveedor: Mapped[Proveedor] = relationship()
    usuario: Mapped[Usuario] = relationship()


class DetalleOrdenCompra(Base):
    __tablename__ = "detalle_orden_compra"
    id: Mapped[int] = mapped_column(primary_key=True)
    orden_id: Mapped[int] = mapped_column(ForeignKey("ordenes_compra.id"))
    producto_id: Mapped[int] = mapped_column(ForeignKey("productos.id"))
    cantidad: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    costo_unitario: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    producto: Mapped[Producto] = relationship()


class Devolucion(Base):
    __tablename__ = "devoluciones"
    id: Mapped[int] = mapped_column(primary_key=True)
    folio: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    venta_id: Mapped[int] = mapped_column(ForeignKey("ventas.id"), index=True)
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"))
    fecha: Mapped[datetime] = mapped_column(FechaUTC, default=lambda: datetime.now(timezone.utc), index=True)
    motivo: Mapped[str] = mapped_column(String(250))
    monto: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    metodo_reembolso: Mapped[str] = mapped_column(String(30), default="efectivo")
    detalles: Mapped[list["DetalleDevolucion"]] = relationship(cascade="all, delete-orphan")
    venta: Mapped[Venta] = relationship()
    usuario: Mapped[Usuario] = relationship()


class DetalleDevolucion(Base):
    __tablename__ = "detalle_devolucion"
    id: Mapped[int] = mapped_column(primary_key=True)
    devolucion_id: Mapped[int] = mapped_column(ForeignKey("devoluciones.id"))
    producto_id: Mapped[int] = mapped_column(ForeignKey("productos.id"))
    cantidad: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    monto: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    producto: Mapped[Producto] = relationship()


def correo_valido(valor: str) -> str:
    correo = valor.strip().lower()
    if (
        correo.count("@") != 1
        or any(caracter.isspace() for caracter in correo)
        or not correo.split("@", 1)[0]
        or "." not in correo.rsplit("@", 1)[1]
    ):
        raise ValueError("El correo no tiene un formato válido")
    return correo


ROLES_VALIDOS = {"admin", "supervisor", "cajero"}
METODOS_PAGO_VENTA = {"efectivo", "tarjeta", "transferencia", "mixto"}
CANTIDAD_MAXIMA_LINEA = Decimal("100000")
UNIDADES_GRANEL = {"kg", "kilo", "kilogramo", "kilogramos", "g", "gramo", "gramos", "litro", "litros", "l", "lt", "ml"}


def es_unidad_granel(unidad: Optional[str]) -> bool:
    return (unidad or "").strip().lower() in UNIDADES_GRANEL
# Programa de lealtad: se gana 1 punto por cada PESOS_POR_PUNTO del total pagado
# y cada punto vale VALOR_PUNTO pesos de descuento al redimirlo.
PESOS_POR_PUNTO = Decimal("20")
VALOR_PUNTO = Decimal("1")


class ProductoIn(BaseModel):
    codigo_barras: str = Field(min_length=1, max_length=80)
    nombre: str = Field(min_length=1, max_length=180)
    descripcion: Optional[str] = Field(default=None, max_length=2000)
    categoria: Optional[str] = Field(default=None, max_length=100)
    precio_compra: Decimal = Field(default=0, ge=0, max_digits=12, decimal_places=2)
    precio_venta: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    stock_actual: Decimal = Field(default=0, ge=0, max_digits=12, decimal_places=3)
    stock_minimo: Decimal = Field(default=0, ge=0, max_digits=12, decimal_places=3)
    unidad_medida: str = Field(default="pieza", min_length=1, max_length=20)
    proveedor: Optional[str] = Field(default=None, max_length=150)
    imagen_url: Optional[str] = Field(default=None, max_length=500)
    activo: bool = True
    precio_oferta: Optional[Decimal] = Field(default=None, gt=0, max_digits=12, decimal_places=2)
    oferta_inicio: Optional[date] = None
    oferta_fin: Optional[date] = None

    @field_validator("precio_oferta")
    @classmethod
    def validar_precio_oferta(cls, valor: Optional[Decimal], info) -> Optional[Decimal]:
        precio_venta = info.data.get("precio_venta")
        if valor is not None and precio_venta is not None and valor >= precio_venta:
            raise ValueError("El precio de oferta debe ser menor al precio normal")
        return valor

    @field_validator("oferta_fin")
    @classmethod
    def validar_vigencia(cls, valor: Optional[date], info) -> Optional[date]:
        inicio = info.data.get("oferta_inicio")
        if valor and inicio and valor < inicio:
            raise ValueError("La oferta no puede terminar antes de empezar")
        return valor

    @field_validator("codigo_barras", "nombre", "unidad_medida")
    @classmethod
    def limpiar_obligatorio(cls, valor: str) -> str:
        valor = valor.strip()
        if not valor:
            raise ValueError("El campo no puede estar vacío")
        return valor

    @field_validator("descripcion", "categoria", "proveedor", "imagen_url")
    @classmethod
    def limpiar_opcional(cls, valor: Optional[str]) -> Optional[str]:
        if valor is None:
            return None
        return valor.strip() or None

    @field_validator("imagen_url")
    @classmethod
    def validar_imagen(cls, valor: Optional[str]) -> Optional[str]:
        if valor and not (valor.startswith(("https://", "http://")) or valor.startswith("/static/")):
            raise ValueError("La imagen debe ser una URL http(s) o una ruta /static/")
        return valor


def oferta_activa(precio_oferta: Optional[Decimal], inicio: Optional[date], fin: Optional[date]) -> bool:
    if precio_oferta is None or precio_oferta <= 0:
        return False
    hoy = hoy_local()
    if inicio and hoy < inicio:
        return False
    if fin and hoy > fin:
        return False
    return True


def precio_vigente(producto: "Producto") -> Decimal:
    """Precio al que se vende hoy: el de oferta si está activa, si no el normal."""
    if oferta_activa(producto.precio_oferta, producto.oferta_inicio, producto.oferta_fin):
        return Decimal(producto.precio_oferta)
    return Decimal(producto.precio_venta)


class ProductoOut(BaseModel):
    # Respuesta sin restricciones de entrada para no fallar con registros históricos.
    id: int
    codigo_barras: str
    nombre: str
    descripcion: Optional[str] = None
    categoria: Optional[str] = None
    precio_compra: Decimal = Decimal("0")
    precio_venta: Decimal
    stock_actual: Decimal = Decimal("0")
    stock_minimo: Decimal = Decimal("0")
    unidad_medida: str = "pieza"
    proveedor: Optional[str] = None
    imagen_url: Optional[str] = None
    activo: bool = True
    precio_oferta: Optional[Decimal] = None
    oferta_inicio: Optional[date] = None
    oferta_fin: Optional[date] = None
    model_config = ConfigDict(from_attributes=True)

    @computed_field
    @property
    def imagen(self) -> str:
        """Imagen lista para mostrar: la registrada o una ilustración acorde."""
        return imagen_para(self.imagen_url, self.nombre, self.categoria)

    @computed_field
    @property
    def en_oferta(self) -> bool:
        return oferta_activa(self.precio_oferta, self.oferta_inicio, self.oferta_fin)

    @computed_field
    @property
    def precio_actual(self) -> Decimal:
        return Decimal(self.precio_oferta) if self.en_oferta else Decimal(self.precio_venta)


class ItemVenta(BaseModel):
    producto_id: int = Field(gt=0)
    cantidad: Decimal = Field(gt=0, le=CANTIDAD_MAXIMA_LINEA, max_digits=12, decimal_places=3)


class VentaIn(BaseModel):
    items: list[ItemVenta] = Field(min_length=1, max_length=500)
    descuento: Decimal = Field(default=0, ge=0, max_digits=12, decimal_places=2)
    metodo_pago: str = "efectivo"
    efectivo_recibido: Decimal = Field(default=0, ge=0, max_digits=12)
    notas: Optional[str] = Field(default=None, max_length=500)
    cliente_id: Optional[int] = Field(default=None, gt=0)
    puntos_usados: int = Field(default=0, ge=0, le=1_000_000)


class UsuarioIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=3, max_length=180)
    password: str = Field(min_length=6, max_length=128)
    rol: str = "cajero"

    @field_validator("email")
    @classmethod
    def normalizar_correo(cls, valor: str) -> str:
        return correo_valido(valor)

    @field_validator("nombre")
    @classmethod
    def limpiar_nombre(cls, valor: str) -> str:
        valor = valor.strip()
        if len(valor) < 2:
            raise ValueError("El nombre es obligatorio")
        return valor


class UsuarioUpdate(BaseModel):
    nombre: Optional[str] = Field(default=None, min_length=2, max_length=120)
    telefono: Optional[str] = Field(default=None, max_length=30)
    rol: Optional[str] = None
    activo: Optional[bool] = None
    password: Optional[str] = Field(default=None, min_length=6, max_length=128)


class MovimientoIn(BaseModel):
    tipo: str = "entrada"
    cantidad: Decimal = Field(gt=0, le=Decimal("999999999"), max_digits=12, decimal_places=3)
    motivo: str = Field(min_length=3, max_length=250)


class GastoIn(BaseModel):
    concepto: str = Field(min_length=2, max_length=180)
    categoria: str = Field(min_length=2, max_length=80)
    monto: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    metodo_pago: str = Field(default="efectivo", min_length=2, max_length=30)
    fecha: date = Field(default_factory=lambda: datetime.now(ZoneInfo("America/Mexico_City")).date())
    notas: Optional[str] = Field(default=None, max_length=500)


class ItemPedido(BaseModel):
    producto_id: int = Field(gt=0)
    # La tienda pública vende piezas enteras y limita cantidades para evitar reservas abusivas.
    cantidad: int = Field(gt=0, le=99)


class PedidoIn(BaseModel):
    cliente_nombre: str = Field(min_length=2, max_length=140)
    cliente_telefono: str = Field(min_length=7, max_length=30)
    cliente_email: Optional[str] = Field(default=None, max_length=180)
    entrega_tipo: str = "entrega"
    direccion: Optional[str] = Field(default=None, max_length=300)
    notas: Optional[str] = Field(default=None, max_length=500)
    items: list[ItemPedido] = Field(min_length=1, max_length=50)

    @field_validator("cliente_nombre", "cliente_telefono")
    @classmethod
    def limpiar_texto(cls, valor: str) -> str:
        valor = valor.strip()
        if len(valor) < 2:
            raise ValueError("El campo es obligatorio")
        return valor

    @field_validator("cliente_email")
    @classmethod
    def validar_correo_opcional(cls, valor: Optional[str]) -> Optional[str]:
        if valor is None or not valor.strip():
            return None
        return correo_valido(valor)

    @field_validator("direccion", "notas")
    @classmethod
    def limpiar_opcional(cls, valor: Optional[str]) -> Optional[str]:
        if valor is None:
            return None
        return valor.strip() or None


class EstadoPedidoIn(BaseModel):
    estado: str


class LlavesSuscripcionPush(BaseModel):
    p256dh: str = Field(min_length=16, max_length=255)
    auth: str = Field(min_length=8, max_length=255)


class SuscripcionPushIn(BaseModel):
    endpoint: str = Field(min_length=20, max_length=2048)
    keys: LlavesSuscripcionPush

    @field_validator("endpoint")
    @classmethod
    def validar_endpoint_push(cls, endpoint: str) -> str:
        partes = urlsplit(endpoint)
        dominios_push = (
            "fcm.googleapis.com",
            "updates.push.services.mozilla.com",
            "push.services.mozilla.com",
            "web.push.apple.com",
            "notify.windows.com",
        )
        if (
            partes.scheme != "https"
            or not partes.hostname
            or not any(
                partes.hostname == dominio or partes.hostname.endswith(f".{dominio}")
                for dominio in dominios_push
            )
        ):
            raise ValueError("El endpoint no pertenece a un servicio push compatible")
        return endpoint


SIMULACION_PREFIX = "[SIMULACION]"
logger = logging.getLogger(__name__)
_PUSH_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="pos-push")
class CajaAbrirIn(BaseModel):
    efectivo_inicial: Decimal = Field(default=0, ge=0)
    denominaciones: dict[str, int] = Field(default_factory=dict)


class CajaCerrarIn(BaseModel):
    efectivo_final: Decimal = Field(ge=0)
    denominaciones: dict[str, int] = Field(default_factory=dict)


class ProveedorIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=150)
    contacto: Optional[str] = Field(default=None, max_length=120)
    telefono: Optional[str] = Field(default=None, max_length=30)
    email: Optional[str] = Field(default=None, max_length=180)
    notas: Optional[str] = Field(default=None, max_length=300)
    activo: bool = True

    @field_validator("nombre")
    @classmethod
    def limpiar_nombre(cls, valor: str) -> str:
        valor = valor.strip()
        if len(valor) < 2:
            raise ValueError("El nombre del proveedor es obligatorio")
        return valor

    @field_validator("contacto", "telefono", "email", "notas")
    @classmethod
    def limpiar_opcionales(cls, valor: Optional[str]) -> Optional[str]:
        if valor is None:
            return None
        return valor.strip() or None


class ItemOrdenCompra(BaseModel):
    producto_id: int = Field(gt=0)
    cantidad: Decimal = Field(gt=0, le=CANTIDAD_MAXIMA_LINEA, max_digits=12, decimal_places=3)
    costo_unitario: Decimal = Field(ge=0, max_digits=12, decimal_places=2)


class OrdenCompraIn(BaseModel):
    proveedor_id: int = Field(gt=0)
    notas: Optional[str] = Field(default=None, max_length=500)
    items: list[ItemOrdenCompra] = Field(min_length=1, max_length=500)


class ItemDevolucion(BaseModel):
    producto_id: int = Field(gt=0)
    cantidad: Decimal = Field(gt=0, le=CANTIDAD_MAXIMA_LINEA, max_digits=12, decimal_places=3)


class DevolucionIn(BaseModel):
    items: list[ItemDevolucion] = Field(min_length=1, max_length=500)
    motivo: str = Field(min_length=3, max_length=250)


class AjustesIn(BaseModel):
    nombre: str = Field(min_length=2, max_length=120)
    direccion: str = Field(default="", max_length=250)
    telefono: str = Field(default="", max_length=30)
    rfc: str = Field(default="", max_length=20)
    leyenda_ticket: str = Field(default="¡Gracias por su compra!", max_length=200)

    @field_validator("nombre", "direccion", "telefono", "rfc", "leyenda_ticket")
    @classmethod
    def limpiar(cls, valor: str) -> str:
        return valor.strip()


def db():
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


def dinero(valor: Decimal) -> Decimal:
    return Decimal(valor).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def registrar_notificacion(session: Session, tipo: str, mensaje: str) -> None:
    mensaje = mensaje[:300]
    session.add(Notificacion(tipo=tipo, mensaje=mensaje))
    session.info.setdefault("notificaciones_push_pendientes", []).append(mensaje)


def registrar_auditoria(session: Session, usuario: Optional[Usuario], accion: str, detalle: str) -> None:
    """Agrega una entrada a la bitácora; se confirma junto con la transacción en curso."""
    session.add(Auditoria(
        usuario_id=usuario.id if usuario else None,
        usuario_nombre=(usuario.nombre if usuario else "Sistema")[:120],
        accion=accion[:40],
        detalle=detalle[:400],
    ))


def ajustes_por_defecto() -> dict[str, str]:
    return {
        "nombre": settings.tienda_nombre,
        "direccion": settings.tienda_direccion,
        "telefono": settings.tienda_telefono,
        "rfc": settings.tienda_rfc,
        "leyenda_ticket": "¡Gracias por su compra!",
    }


def obtener_ajustes(session: Session) -> dict[str, str]:
    """Configuración del negocio: lo guardado en la base con respaldo en variables de entorno.

    Un valor vacío guardado se respeta (por ejemplo, negocio sin RFC); solo el
    nombre vuelve al predeterminado si queda vacío.
    """
    valores = ajustes_por_defecto()
    for ajuste in session.query(Ajuste).all():
        if ajuste.clave in valores and (ajuste.valor or ajuste.clave != "nombre"):
            valores[ajuste.clave] = ajuste.valor
    return valores


def registrar_cliente_tienda(
    session: Session,
    correo: str,
    nombre: str,
    telefono: str,
    direccion: Optional[str],
) -> None:
    valores = {
        "nombre": nombre[:180],
        "email": correo,
        "telefono": telefono,
        "direccion": direccion,
        "es_prueba": False,
    }
    dialect = session.get_bind().dialect.name
    if dialect == "postgresql":
        sentencia = postgresql_insert(Cliente).values(**valores).on_conflict_do_nothing(
            index_elements=[Cliente.email]
        )
    elif dialect == "sqlite":
        sentencia = sqlite_insert(Cliente).values(**valores).on_conflict_do_nothing(
            index_elements=[Cliente.email]
        )
    else:
        raise RuntimeError(f"Base de datos no compatible para clientes: {dialect}")
    if session.execute(sentencia).rowcount:
        registrar_notificacion(session, "registro", "Se registró un nuevo cliente de tienda.")


def enviar_push_a_dispositivos(mensaje: str) -> None:
    if not settings.push_vapid_public_key or not settings.push_vapid_private_key:
        return
    try:
        with SessionLocal() as session:
            suscripciones = session.query(SuscripcionPush).all()
            destinos = [
                {
                    "id": suscripcion.id,
                    "endpoint": suscripcion.endpoint,
                    "keys": {"p256dh": suscripcion.p256dh, "auth": suscripcion.auth},
                }
                for suscripcion in suscripciones
            ]
        for destino in destinos:
            try:
                webpush(
                    subscription_info=destino,
                    data=json.dumps(
                        {"title": "POS Virtual", "body": mensaje, "url": "/"},
                        ensure_ascii=False,
                    ),
                    vapid_private_key=settings.push_vapid_private_key,
                    vapid_claims={"sub": settings.push_vapid_subject},
                    ttl=60,
                    timeout=5,
                )
            except WebPushException as error:
                respuesta = getattr(error, "response", None)
                codigo = respuesta.status_code if respuesta is not None else None
                logger.warning(
                    "Falló la notificación push para suscripción %s (HTTP %s).",
                    destino["id"],
                    codigo or "desconocido",
                )
                if codigo in {404, 410}:
                    with SessionLocal.begin() as session:
                        session.query(SuscripcionPush).filter_by(id=destino["id"]).delete()
            except Exception:
                logger.exception(
                    "No se pudo enviar la notificación push a la suscripción %s.",
                    destino["id"],
                )
    except Exception:
        logger.exception("No se pudieron cargar las suscripciones push.")


@event.listens_for(Session, "after_commit")
def despachar_notificaciones_push(session: Session) -> None:
    for mensaje in session.info.pop("notificaciones_push_pendientes", []):
        try:
            _PUSH_EXECUTOR.submit(enviar_push_a_dispositivos, mensaje)
        except RuntimeError:
            logger.exception("El servicio de notificaciones está cerrándose.")


@event.listens_for(Session, "after_rollback")
def descartar_notificaciones_push(session: Session) -> None:
    session.info.pop("notificaciones_push_pendientes", None)


def descontar_existencia(session: Session, producto_id: int, cantidad: Decimal) -> bool:
    resultado = session.execute(
        update(Producto)
        .where(
            Producto.id == producto_id,
            Producto.activo.is_(True),
            Producto.stock_actual >= cantidad,
        )
        .values(stock_actual=Producto.stock_actual - cantidad)
    )
    return resultado.rowcount == 1


def devolver_existencia(session: Session, producto: Producto, cantidad: Decimal) -> None:
    session.execute(
        update(Producto)
        .where(Producto.id == producto.id)
        .values(stock_actual=Producto.stock_actual + cantidad)
    )
    session.expire(producto, ["stock_actual"])


def imagen_producto(producto: Producto) -> str:
    return imagen_para(producto.imagen_url, producto.nombre, producto.categoria)


DENOMINACIONES = (1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, 0.50, 0.20, 0.10)


def contar_denominaciones(conteo: dict[str, int]) -> Decimal:
    total = Decimal("0")
    for valor, cantidad in conteo.items():
        try:
            denominacion = Decimal(str(valor))
            piezas = int(cantidad)
        except (ArithmeticError, TypeError, ValueError):
            raise HTTPException(400, f"Denominación inválida: {valor}")
        if denominacion not in {Decimal(str(d)) for d in DENOMINACIONES} or piezas < 0:
            raise HTTPException(400, "El conteo de billetes y monedas no es válido")
        total += denominacion * piezas
    return dinero(total)


def qr_ticket(folio: str) -> str:
    qr = qrcode.QRCode(box_size=4, border=1)
    qr.add_data(f"{settings.public_url.rstrip('/')}/verificar/{folio}" if settings.public_url else f"{settings.tienda_nombre}|{folio}")
    qr.make(fit=True)
    svg = qr.make_image(image_factory=SvgPathImage).to_string()
    return base64.b64encode(svg).decode("ascii")


def token(usuario: Usuario) -> str:
    expira = datetime.now(timezone.utc) + timedelta(minutes=settings.jwt_expiration_minutes)
    return jwt.encode({"sub": str(usuario.id), "rol": usuario.rol, "exp": expira}, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


JWT_CLAVE_DE_EJEMPLO = "cambia-esta-clave"


def clave_jwt_insegura() -> bool:
    """La clave de ejemplo es pública (está en el código): en Railway no sirve para firmar sesiones."""
    return bool(os.getenv("RAILWAY_PROJECT_ID")) and settings.jwt_secret_key == JWT_CLAVE_DE_EJEMPLO


def usuario_actual(token_value: str = Depends(oauth2_scheme), session: Session = Depends(db)) -> Usuario:
    credenciales = HTTPException(status_code=401, detail="Sesión inválida o expirada", headers={"WWW-Authenticate": "Bearer"})
    if clave_jwt_insegura():
        # Con la clave pública cualquiera podría fabricar un token de administrador.
        raise credenciales
    try:
        payload = jwt.decode(token_value, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])
        usuario_id = int(payload.get("sub", "0"))
    except (JWTError, ValueError):
        raise credenciales
    usuario = session.get(Usuario, usuario_id)
    if not usuario or not usuario.activo:
        raise credenciales
    return usuario


def exigir_roles(*roles: str):
    def dependencia(usuario: Usuario = Depends(usuario_actual)):
        if usuario.rol not in roles:
            raise HTTPException(403, "No tienes permisos para esta operación")
        return usuario
    return dependencia


app = FastAPI(title="POS Virtual México", version="1.0.0")
def dominios_base() -> list[str]:
    return [d.strip().lower().strip(".") for d in settings.dominios_base.split(",") if d.strip()]


def origenes_permitidos() -> list[str]:
    subdominios = ("pos", "api.pos", "admin.pos", "tools", "api.tools")
    return [f"https://{sub}.{base}" for base in dominios_base() for sub in subdominios]


app.add_middleware(
    CORSMiddleware,
    allow_origins=origenes_permitidos(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-API-Key"],
    expose_headers=["Content-Disposition"],
)
app.mount("/static", StaticFiles(directory="static"), name="static")
app.include_router(faker_router)
_SIMULADOR_COMPRAS: Optional[asyncio.Task] = None


@app.middleware("http")
async def direccionar_subdominios(request, call_next):
    host = request.headers.get("host", "").split(":", 1)[0].lower()
    path = request.url.path
    destino = None
    if path == "/":
        for base in dominios_base():
            if host == f"tools.{base}":
                destino = "/faker"
            elif host == f"admin.pos.{base}":
                destino = "/dashboard"
            elif host in {f"api.pos.{base}", f"api.tools.{base}"}:
                destino = "/docs"
            if destino:
                break
    if destino:
        return RedirectResponse(destino, status_code=307)
    return await call_next(request)


CABECERAS_SEGURIDAD = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    # La cámara se queda permitida para el escáner de códigos del propio POS.
    "Permissions-Policy": "camera=(self), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy": "same-origin",
}


_CSP_COMUN = (
    "default-src 'self'; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src 'self' https://fonts.gstatic.com; "
    "img-src 'self' data: blob: https:; "
    "media-src 'self' blob:; "
    "connect-src 'self'; "
    "worker-src 'self'; "
    "manifest-src 'self'; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "form-action 'self'; "
    "frame-ancestors 'self'"
)
# Tienda, comprobantes y demás páginas públicas: solo scripts propios, nada en línea.
CSP_ESTRICTA = f"{_CSP_COMUN}; script-src 'self'"
# El panel todavía usa manejadores en línea (onclick) y dos librerías de CDN fijadas con SRI.
CSP_PANEL = f"{_CSP_COMUN}; script-src 'self' 'unsafe-inline' https://unpkg.com https://cdn.jsdelivr.net"
# Swagger/ReDoc cargan sus propios scripts desde jsDelivr.
_RUTAS_SIN_CSP = ("/docs", "/redoc", "/openapi.json")
_RUTAS_PANEL = ("/", "/dashboard")
# Páginas con datos de clientes o ventas: que no se guarden en caché ni las indexen buscadores.
_RUTAS_PRIVADAS = ("/comprobante/", "/verificar/")
HSTS = "max-age=31536000; includeSubDomains"


def politica_csp(path: str) -> Optional[str]:
    if path.startswith(_RUTAS_SIN_CSP):
        return None
    return CSP_PANEL if path in _RUTAS_PANEL else CSP_ESTRICTA


@app.middleware("http")
async def cabeceras_seguridad(request, call_next):
    respuesta = await call_next(request)
    path = request.url.path
    for nombre, valor in CABECERAS_SEGURIDAD.items():
        respuesta.headers.setdefault(nombre, valor)
    if request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https":
        respuesta.headers.setdefault("Strict-Transport-Security", HSTS)
    if respuesta.headers.get("content-type", "").startswith("text/html"):
        csp = politica_csp(path)
        if csp:
            respuesta.headers.setdefault("Content-Security-Policy", csp)
    if path.startswith("/api/"):
        respuesta.headers.setdefault("Cache-Control", "no-store")
    if path.startswith(_RUTAS_PRIVADAS):
        respuesta.headers["Cache-Control"] = "no-store"
        respuesta.headers["X-Robots-Tag"] = "noindex, nofollow"
        respuesta.headers["Referrer-Policy"] = "no-referrer"
    return respuesta


def migrar_token_comprobante(database_engine=None) -> None:
    database_engine = database_engine or engine
    columnas = {
        columna["name"]
        for columna in sqlalchemy_inspect(database_engine).get_columns("pedidos")
    }
    if "ticket_token" not in columnas:
        with database_engine.begin() as conexion:
            conexion.execute(text("ALTER TABLE pedidos ADD COLUMN ticket_token VARCHAR(64)"))
    with database_engine.begin() as conexion:
        conexion.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS ix_pedidos_ticket_token "
            "ON pedidos (ticket_token)"
        ))
    with Session(database_engine) as session, session.begin():
        for pedido in session.query(Pedido).filter(
            Pedido.ticket_token.is_(None)
        ).yield_per(500):
            pedido.ticket_token = secrets.token_urlsafe(32)


def migrar_esquema(database_engine=None) -> None:
    """Agrega columnas nuevas a bases existentes (SQLite y PostgreSQL)."""
    database_engine = database_engine or engine
    inspector = sqlalchemy_inspect(database_engine)
    nuevas_columnas = {
        "clientes": [("puntos", "puntos INTEGER DEFAULT 0")],
        "ventas": [
            ("cliente_id", "cliente_id INTEGER"),
            ("puntos_ganados", "puntos_ganados INTEGER DEFAULT 0"),
            ("puntos_usados", "puntos_usados INTEGER DEFAULT 0"),
        ],
        "productos": [
            ("precio_oferta", "precio_oferta NUMERIC(12, 2)"),
            ("oferta_inicio", "oferta_inicio DATE"),
            ("oferta_fin", "oferta_fin DATE"),
        ],
    }
    for tabla, columnas in nuevas_columnas.items():
        existentes = {columna["name"] for columna in inspector.get_columns(tabla)}
        for nombre, ddl in columnas:
            if nombre not in existentes:
                with database_engine.begin() as conexion:
                    conexion.execute(text(f"ALTER TABLE {tabla} ADD COLUMN {ddl}"))


def agregar_compra_simulada(session: Session) -> str:
    clientes = session.query(Cliente).filter(Cliente.es_prueba.is_(True)).all()
    productos = session.query(Producto).filter(
        Producto.activo.is_(True),
        Producto.precio_venta > 0,
    ).all()
    if not clientes:
        raise RuntimeError("No hay clientes de prueba disponibles para simular compras.")
    if not productos:
        raise RuntimeError("No hay productos activos disponibles para simular compras.")

    for _ in range(30):
        seleccion = aleatorio.sample(productos, min(len(productos), aleatorio.randint(1, 4)))
        lineas = []
        for producto in seleccion:
            cantidad = Decimal(aleatorio.randint(1, 4))
            importe = dinero(producto.precio_venta * cantidad)
            lineas.append((producto, cantidad, importe))
        subtotal = sum((importe for _, _, importe in lineas), Decimal("0"))
        total = dinero(subtotal * (Decimal("1") + settings.tienda_iva))
        if Decimal("50") <= total <= Decimal("5000"):
            break
    else:
        raise RuntimeError("No se pudo generar un pedido simulado entre $50 y $5,000 MXN.")

    cliente = aleatorio.choice(clientes)
    pedido = Pedido(
        folio=f"SD-{datetime.now():%Y%m%d}-{secrets.token_hex(6).upper()}",
        ticket_token=secrets.token_urlsafe(32),
        cliente_nombre=cliente.nombre[:140],
        cliente_telefono=(cliente.telefono or "5550000000")[:30],
        cliente_email=cliente.email,
        entrega_tipo=aleatorio.choice(("entrega", "recoger")),
        direccion=cliente.direccion[:300] if cliente.direccion else None,
        notas=f"{SIMULACION_PREFIX} Compra automática de demostración",
        subtotal=subtotal,
        iva=dinero(total - subtotal),
        total=total,
        metodo_pago="contra_entrega",
        estado="pendiente",
    )
    for producto, cantidad, importe in lineas:
        pedido.detalles.append(DetallePedido(
            producto_id=producto.id,
            cantidad=cantidad,
            precio_unitario=producto.precio_venta,
            subtotal=importe,
        ))
    session.add(pedido)
    registrar_notificacion(
        session,
        "compra",
        f"Compra simulada {pedido.folio} · ${total:.2f} MXN.",
    )
    return pedido.folio


def crear_compras_simuladas(cantidad: int) -> list[str]:
    if not 1 <= cantidad <= 10:
        raise ValueError("La ronda debe crear entre 1 y 10 compras simuladas.")
    with SessionLocal.begin() as session:
        return [agregar_compra_simulada(session) for _ in range(cantidad)]


def intervalo_simulacion() -> int:
    valor = os.getenv("SIMULACION_INTERVALO_SEGUNDOS")
    if valor is None:
        return 90 if os.getenv("RAILWAY_PROJECT_ID") else 0
    try:
        intervalo = int(valor)
    except ValueError as error:
        raise RuntimeError("SIMULACION_INTERVALO_SEGUNDOS debe ser un número entero.") from error
    if intervalo != 0 and not 10 <= intervalo <= 3600:
        raise RuntimeError("SIMULACION_INTERVALO_SEGUNDOS debe ser 0 o estar entre 10 y 3600.")
    return intervalo


def compras_por_ronda() -> int:
    valor = os.getenv("SIMULACION_COMPRAS_POR_RONDA")
    if valor is None:
        return 3 if os.getenv("RAILWAY_PROJECT_ID") else 1
    try:
        cantidad = int(valor)
    except ValueError as error:
        raise RuntimeError("SIMULACION_COMPRAS_POR_RONDA debe ser un número entero.") from error
    if not 1 <= cantidad <= 10:
        raise RuntimeError("SIMULACION_COMPRAS_POR_RONDA debe estar entre 1 y 10.")
    return cantidad


async def ejecutar_simulador(intervalo: int) -> None:
    while True:
        await asyncio.sleep(intervalo)
        try:
            folios = await asyncio.to_thread(
                crear_compras_simuladas,
                compras_por_ronda(),
            )
            logger.info("Ronda de compras simuladas registrada: %s", ", ".join(folios))
        except Exception:
            logger.exception("Falló la ronda de compras simuladas automáticas.")


@app.get("/sw.js", include_in_schema=False)
def service_worker():
    with open("static/sw.js", "rb") as archivo:
        return Response(
            content=archivo.read(),
            media_type="application/javascript",
            headers={
                "Service-Worker-Allowed": "/",
                "Cache-Control": "no-cache",
            },
        )


@app.on_event("startup")
async def iniciar():
    global _SIMULADOR_COMPRAS
    Base.metadata.create_all(engine)
    migrar_esquema()
    migrar_token_comprobante()
    asegurar_claves_push()
    en_railway = bool(os.getenv("RAILWAY_PROJECT_ID"))
    if en_railway and settings.jwt_secret_key != JWT_CLAVE_DE_EJEMPLO and len(settings.jwt_secret_key) < 32:
        logger.warning(
            "JWT_SECRET_KEY es corta (%s caracteres); usa al menos 32 caracteres aleatorios.",
            len(settings.jwt_secret_key),
        )
    if en_railway:
        from scripts.configurar_demo import preparar_demo

        preparar_demo(engine, clientes_faker=10_000, compras=1_000)
    if en_railway and (
        not os.getenv("ADMIN_EMAIL")
        or not os.getenv("ADMIN_PASSWORD")
        or settings.jwt_secret_key == JWT_CLAVE_DE_EJEMPLO
    ):
        logger.error(
            "Faltan ADMIN_EMAIL, ADMIN_PASSWORD o JWT_SECRET_KEY seguros en Railway; "
            "no se creará ni habilitará una cuenta administradora predeterminada."
        )
        return

    correo_admin = settings.admin_email.strip().lower()
    with SessionLocal() as session:
        administrador = session.query(Usuario).filter_by(email=correo_admin).first()
        if not administrador:
            session.add(Usuario(
                nombre="Administrador",
                email=correo_admin,
                rol="admin",
                password_hash=pwd_context.hash(settings.admin_password),
            ))
            session.commit()
        elif os.getenv("ADMIN_PASSWORD") and not pwd_context.verify(
            settings.admin_password, administrador.password_hash
        ):
            administrador.password_hash = pwd_context.hash(settings.admin_password)
            session.commit()
    intervalo = intervalo_simulacion()
    if intervalo:
        _SIMULADOR_COMPRAS = asyncio.create_task(ejecutar_simulador(intervalo))
        logger.info("Simulador automático habilitado: una compra cada %s segundos.", intervalo)


@app.on_event("shutdown")
async def detener_simulador():
    global _SIMULADOR_COMPRAS
    if _SIMULADOR_COMPRAS:
        _SIMULADOR_COMPRAS.cancel()
        try:
            await _SIMULADOR_COMPRAS
        except asyncio.CancelledError:
            pass
        _SIMULADOR_COMPRAS = None


@app.get("/api/salud", include_in_schema=False)
def salud(session: Session = Depends(db)):
    session.execute(text("SELECT 1"))
    persistente = engine.dialect.name == "postgresql"
    return {
        "estado": "ok",
        "persistencia": engine.dialect.name,
        "persistente": persistente,
        "aviso": None if persistente else (
            "La base SQLite de esta instancia no garantiza conservar datos "
            "al reiniciarse. Configura PostgreSQL persistente en Railway."
        ),
        "simulacion_intervalo_segundos": intervalo_simulacion(),
        "simulacion_compras_por_ronda": compras_por_ronda(),
    }


def asegurar_claves_push() -> None:
    if settings.push_vapid_public_key and settings.push_vapid_private_key:
        return
    if settings.push_vapid_public_key or settings.push_vapid_private_key:
        logger.error(
            "Las llaves VAPID están incompletas; configura ambas o elimina ambas "
            "para generar un par persistente."
        )
        return

    vapid = Vapid()
    vapid.generate_keys()
    privada = vapid.private_key.private_numbers().private_value.to_bytes(32, "big")
    publica = vapid.public_key.public_bytes(
        encoding=serialization.Encoding.X962,
        format=serialization.PublicFormat.UncompressedPoint,
    )
    valores = {
        "id": 1,
        "publica": base64.urlsafe_b64encode(publica).rstrip(b"=").decode("ascii"),
        "privada": base64.urlsafe_b64encode(privada).rstrip(b"=").decode("ascii"),
    }
    dialect = engine.dialect.name
    if dialect == "postgresql":
        sentencia = postgresql_insert(ClavesPush).values(**valores).on_conflict_do_nothing(
            index_elements=[ClavesPush.id]
        )
    elif dialect == "sqlite":
        sentencia = sqlite_insert(ClavesPush).values(**valores).on_conflict_do_nothing(
            index_elements=[ClavesPush.id]
        )
    else:
        raise RuntimeError(f"Base de datos no compatible para llaves push: {dialect}")

    with SessionLocal() as session:
        session.execute(sentencia)
        session.commit()
        claves = session.get(ClavesPush, 1)
        if not claves:
            raise RuntimeError("No se pudieron persistir las llaves VAPID.")
        settings.push_vapid_public_key = claves.publica
        settings.push_vapid_private_key = claves.privada


@app.get("/", response_class=HTMLResponse)
@app.get("/dashboard", response_class=HTMLResponse)
def inicio():
    with open("templates/index.html", encoding="utf-8") as archivo:
        return archivo.read()


@app.get("/faker", response_class=HTMLResponse)
def herramienta_faker():
    with open("templates/faker.html", encoding="utf-8") as archivo:
        return archivo.read()


@app.get("/tienda", response_class=HTMLResponse)
def tienda_publica(session: Session = Depends(db)):
    nombre = obtener_ajustes(session)["nombre"]
    with open("templates/tienda.html", encoding="utf-8") as archivo:
        return HTMLResponse(
            archivo.read().replace("{{ tienda_nombre }}", html.escape(nombre))
        )


@app.get("/api/tienda/productos")
def catalogo_publico(session: Session = Depends(db)):
    productos = session.query(Producto).filter(
        Producto.activo.is_(True),
        Producto.stock_actual > 0,
    ).order_by(Producto.nombre).limit(300).all()
    return {
        "iva": settings.tienda_iva,
        "productos": [{
            "id": producto.id,
            "nombre": producto.nombre,
            "descripcion": producto.descripcion,
            "categoria": producto.categoria,
            # La tienda cobra el precio vigente (con oferta aplicada si está activa).
            "precio_venta": precio_vigente(producto),
            "precio_normal": producto.precio_venta,
            "en_oferta": oferta_activa(producto.precio_oferta, producto.oferta_inicio, producto.oferta_fin),
            "stock_actual": producto.stock_actual,
            "unidad_medida": producto.unidad_medida,
            "imagen_url": imagen_producto(producto),
        } for producto in productos],
    }


@app.get("/api/notificaciones")
def notificaciones(
    despues: int = 0,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor", "cajero")),
):
    if despues < 0:
        raise HTTPException(400, "El cursor de notificaciones no es válido")
    eventos = session.query(Notificacion).filter(
        Notificacion.id > despues,
    ).order_by(Notificacion.id.asc()).limit(100).all()
    return [{
        "id": evento.id,
        "tipo": evento.tipo,
        "mensaje": evento.mensaje,
        "fecha": evento.fecha,
    } for evento in eventos]


@app.get("/api/notificaciones/actual")
def ultima_notificacion(
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor", "cajero")),
):
    return {"id": session.query(func.max(Notificacion.id)).scalar() or 0}


@app.get("/api/notificaciones/push/configuracion")
def configuracion_push(
    _: Usuario = Depends(exigir_roles("admin", "supervisor", "cajero")),
):
    habilitadas = bool(
        settings.push_vapid_public_key and settings.push_vapid_private_key
    )
    return {
        "habilitadas": habilitadas,
        "clave_publica": settings.push_vapid_public_key if habilitadas else None,
    }


@app.post("/api/notificaciones/push/suscripciones", status_code=201)
def registrar_suscripcion_push(
    data: SuscripcionPushIn,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin", "supervisor", "cajero")),
):
    if not settings.push_vapid_public_key or not settings.push_vapid_private_key:
        raise HTTPException(
            503,
            "Las notificaciones en segundo plano aún no están configuradas en el servidor",
        )
    valores = {
        "endpoint": data.endpoint,
        "p256dh": data.keys.p256dh,
        "auth": data.keys.auth,
        "usuario_id": usuario.id,
    }
    dialect = session.get_bind().dialect.name
    if dialect == "postgresql":
        sentencia = postgresql_insert(SuscripcionPush).values(**valores)
    elif dialect == "sqlite":
        sentencia = sqlite_insert(SuscripcionPush).values(**valores)
    else:
        raise RuntimeError(f"Base de datos no compatible para notificaciones: {dialect}")
    session.execute(
        sentencia.on_conflict_do_update(
            index_elements=[SuscripcionPush.endpoint],
            set_={
                "p256dh": data.keys.p256dh,
                "auth": data.keys.auth,
                "usuario_id": usuario.id,
            },
        )
    )
    session.commit()
    return {"registrada": True, "en_segundo_plano": True}


@app.delete("/api/notificaciones/push/suscripciones")
def eliminar_suscripcion_push(
    data: SuscripcionPushIn,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin", "supervisor", "cajero")),
):
    session.query(SuscripcionPush).filter_by(
        endpoint=data.endpoint,
        usuario_id=usuario.id,
    ).delete()
    session.commit()
    return {"eliminada": True}


_PEDIDOS_POR_IP: dict[str, list[float]] = {}
PEDIDOS_MAX_POR_IP = 5
PEDIDOS_VENTANA_SEGUNDOS = 30 * 60
PEDIDOS_PENDIENTES_MAX_POR_TELEFONO = 3


def limitar_pedidos_publicos(request: Optional[Request], session: Session, telefono: str) -> None:
    """Evita que alguien aparte todo el inventario con pedidos falsos desde la tienda pública."""
    ahora = time.time()
    ip = _ip_cliente(request)
    with _INTENTOS_LOCK:
        recientes = [t for t in _PEDIDOS_POR_IP.get(ip, []) if ahora - t < PEDIDOS_VENTANA_SEGUNDOS]
        if len(recientes) >= PEDIDOS_MAX_POR_IP:
            espera = int(PEDIDOS_VENTANA_SEGUNDOS - (ahora - recientes[0])) // 60 + 1
            raise HTTPException(429, f"Hiciste muchos pedidos seguidos. Intenta de nuevo en {espera} minuto(s) o llama a la tienda.", headers={"Retry-After": str(espera * 60)})
        recientes.append(ahora)
        if len(_PEDIDOS_POR_IP) > 10_000:
            _PEDIDOS_POR_IP.clear()
        _PEDIDOS_POR_IP[ip] = recientes
    solo_digitos = "".join(ch for ch in telefono if ch.isdigit())
    if solo_digitos:
        pendientes = session.query(func.count(Pedido.id)).filter(
            Pedido.estado == "pendiente",
            func.replace(func.replace(func.replace(Pedido.cliente_telefono, " ", ""), "-", ""), "+", "").like(f"%{solo_digitos[-10:]}"),
            or_(Pedido.notas.is_(None), ~Pedido.notas.startswith(SIMULACION_PREFIX)),
        ).scalar() or 0
        if pendientes >= PEDIDOS_PENDIENTES_MAX_POR_TELEFONO:
            raise HTTPException(429, "Ya tienes varios pedidos pendientes con ese teléfono. Espera a que los confirmemos.")


@app.post("/api/tienda/pedidos")
def crear_pedido(data: PedidoIn, session: Session = Depends(db), request: Request = None):
    if (data.notas or "").strip().startswith(SIMULACION_PREFIX):
        raise HTTPException(400, "La nota de pedido utiliza un prefijo reservado")
    limitar_pedidos_publicos(request, session, data.cliente_telefono)
    if data.entrega_tipo not in {"entrega", "recoger"}:
        raise HTTPException(400, "Tipo de entrega inválido")
    if data.entrega_tipo == "entrega" and not data.direccion:
        raise HTTPException(400, "La dirección es obligatoria para entrega")

    cantidades: dict[int, Decimal] = {}
    for item in data.items:
        cantidades[item.producto_id] = cantidades.get(item.producto_id, Decimal("0")) + Decimal(item.cantidad)

    detalles = []
    subtotal = Decimal("0")
    for producto_id, cantidad in sorted(cantidades.items()):
        if not descontar_existencia(session, producto_id, cantidad):
            producto = session.get(Producto, producto_id)
            if not producto or not producto.activo:
                raise HTTPException(404, "Uno de los productos ya no está disponible")
            raise HTTPException(409, f"Stock insuficiente para {producto.nombre}")
        producto = session.get(Producto, producto_id)
        if not producto:
            raise HTTPException(404, "Uno de los productos ya no está disponible")
        linea = dinero(cantidad * precio_vigente(producto))
        subtotal += linea
        detalles.append((producto, cantidad, linea))

    iva = dinero(subtotal * settings.tienda_iva)
    total = dinero(subtotal + iva)
    email_cliente = data.cliente_email
    if email_cliente:
        registrar_cliente_tienda(
            session,
            correo=email_cliente,
            nombre=data.cliente_nombre.strip(),
            telefono=data.cliente_telefono.strip(),
            direccion=data.direccion.strip() if data.direccion else None,
        )

    pedido = Pedido(
        folio=f"P-{datetime.now().strftime('%Y%m%d')}-{secrets.token_hex(3).upper()}",
        ticket_token=secrets.token_urlsafe(32),
        cliente_nombre=data.cliente_nombre.strip(),
        cliente_telefono=data.cliente_telefono.strip(),
        cliente_email=email_cliente,
        entrega_tipo=data.entrega_tipo,
        direccion=data.direccion.strip() if data.direccion else None,
        notas=data.notas.strip() if data.notas else None,
        subtotal=subtotal,
        iva=iva,
        total=total,
    )
    session.add(pedido)
    session.flush()
    administrador = session.query(Usuario).filter_by(rol="admin", activo=True).first()
    if not administrador:
        raise HTTPException(503, "No hay un usuario administrador para registrar el movimiento")
    for producto, cantidad, linea in detalles:
        pedido.detalles.append(DetallePedido(producto_id=producto.id, cantidad=cantidad, precio_unitario=precio_vigente(producto), subtotal=linea))
        session.add(MovimientoInventario(
            producto_id=producto.id,
            tipo="reserva_web",
            cantidad=-cantidad,
            motivo=pedido.folio,
            usuario_id=administrador.id,
        ))
    registrar_notificacion(
        session,
        "inventario",
        f"Inventario actualizado por el pedido {pedido.folio}.",
    )
    registrar_notificacion(
        session,
        "compra",
        f"Pedido web {pedido.folio}: {pedido.cliente_nombre} · ${total:.2f} MXN.",
    )
    session.commit()
    return {
        "id": pedido.id,
        "folio": pedido.folio,
        "estado": pedido.estado,
        "total": pedido.total,
        "entrega_tipo": pedido.entrega_tipo,
        "ticket_url": f"/comprobante/{pedido.ticket_token}",
    }


@app.get("/comprobante/{ticket_token}", response_class=HTMLResponse)
def comprobante_pedido(ticket_token: str, session: Session = Depends(db)):
    pedido = session.query(Pedido).filter_by(ticket_token=ticket_token).first()
    if not pedido:
        raise HTTPException(404, "Comprobante no encontrado")
    filas = "".join(
        "<tr>"
        f"<td>{html.escape(str(detalle.cantidad))}</td>"
        f"<td>{html.escape(detalle.producto.nombre)}</td>"
        f"<td>${detalle.precio_unitario:.2f}</td>"
        f"<td>${detalle.subtotal:.2f}</td>"
        "</tr>"
        for detalle in pedido.detalles
    )
    escape = lambda valor: html.escape(str(valor or ""))
    mensaje_whatsapp = "\n".join([
        f"*Pedido {pedido.folio}*",
        *(f"{detalle.cantidad} x {detalle.producto.nombre}" for detalle in pedido.detalles),
        f"Total: ${pedido.total:.2f} MXN",
    ])
    enlace_whatsapp = f"https://wa.me/?text={quote(mensaje_whatsapp)}"
    return HTMLResponse(f"""<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Comprobante {escape(pedido.folio)} | {escape(settings.tienda_nombre)}</title>
<style>
body{{font:16px Arial,sans-serif;color:#18201e;max-width:760px;margin:32px auto;padding:24px}}
h1{{color:#126b54}}.muted{{color:#65736d}}table{{width:100%;border-collapse:collapse;margin:24px 0}}
th,td{{padding:10px;border-bottom:1px solid #ddd;text-align:left}}.total{{text-align:right;font-size:1.25rem;font-weight:bold}}
.acciones{{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}}
button,.whatsapp{{padding:12px 18px;border:0;border-radius:8px;font-weight:700;text-decoration:none;display:inline-block}}
button{{background:#126b54;color:white}}
.whatsapp{{background:#25d366;color:#0b3d22}}
@media print{{.acciones{{display:none}}body{{margin:0;padding:12px}}}}
</style></head><body>
<h1>{escape(settings.tienda_nombre)}</h1>
<p class="muted">{escape(settings.tienda_direccion)} · {escape(settings.tienda_telefono)}</p>
<h2>Comprobante de pedido</h2>
<p>Folio: <strong>{escape(pedido.folio)}</strong><br>
Fecha: {fecha_mexico(pedido.fecha)} · Estado: {escape(pedido.estado)}</p>
<h3>Cliente</h3><p>{escape(pedido.cliente_nombre)}<br>{escape(pedido.cliente_telefono)}<br>
{escape(pedido.cliente_email)}<br>{escape(pedido.direccion)}</p>
<table><thead><tr><th>Cant.</th><th>Producto</th><th>Precio</th><th>Importe</th></tr></thead>
<tbody>{filas}</tbody></table>
<p class="total">Subtotal: ${pedido.subtotal:.2f} MXN<br>IVA: ${pedido.iva:.2f} MXN<br>
Total: ${pedido.total:.2f} MXN</p>
<p>Pago: {escape(pedido.metodo_pago)} · {escape(pedido.entrega_tipo)}</p>
<div class="acciones">
<button type="button" id="imprimir">Imprimir / Guardar PDF</button>
<a class="whatsapp" href="{enlace_whatsapp}" target="_blank" rel="noopener noreferrer">Compartir por WhatsApp</a>
</div>
<script src="/static/comprobante.js" defer></script>
</body></html>""")


@app.get("/api/pedidos")
def listar_pedidos(
    limite: int = 50,
    estado: Optional[str] = None,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    consulta = session.query(Pedido)
    if estado:
        consulta = consulta.filter(Pedido.estado == estado)
    pedidos = consulta.order_by(Pedido.fecha.desc()).limit(max(1, min(limite, 200))).all()
    return [{
        "id": pedido.id,
        "folio": pedido.folio,
        "fecha": pedido.fecha,
        "cliente_nombre": pedido.cliente_nombre,
        "cliente_telefono": pedido.cliente_telefono,
        "cliente_email": pedido.cliente_email,
        "entrega_tipo": pedido.entrega_tipo,
        "direccion": pedido.direccion,
        "total": pedido.total,
        "estado": pedido.estado,
        "simulado": (pedido.notas or "").startswith(SIMULACION_PREFIX),
        "ticket_url": f"/comprobante/{pedido.ticket_token}" if pedido.ticket_token else None,
    } for pedido in pedidos]


@app.get("/api/clientes")
def listar_clientes(
    q: str = "",
    limite: int = 100,
    offset: int = 0,
    offset_sin_correo: int = 0,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    limite = max(1, min(limite, 200))
    offset = max(0, offset)
    offset_sin_correo = max(0, offset_sin_correo)
    busqueda = q.strip()[:100]
    compras = session.query(
        Pedido.cliente_email.label("email"),
        func.count(Pedido.id).label("compras"),
        func.coalesce(func.sum(Pedido.total), 0).label("total_compras"),
        func.max(Pedido.fecha).label("ultima_compra"),
    ).filter(
        Pedido.cliente_email.is_not(None),
        Pedido.estado != "cancelado",
    ).group_by(Pedido.cliente_email).subquery()
    consulta = session.query(
        Cliente,
        func.coalesce(compras.c.compras, 0),
        func.coalesce(compras.c.total_compras, 0),
        compras.c.ultima_compra,
    ).outerjoin(compras, compras.c.email == Cliente.email)
    if busqueda:
        patron = f"%{busqueda}%"
        consulta = consulta.filter(or_(
            Cliente.nombre.ilike(patron),
            Cliente.email.ilike(patron),
            Cliente.telefono.ilike(patron),
            Cliente.rfc.ilike(patron),
            Cliente.curp.ilike(patron),
            Cliente.direccion.ilike(patron),
        ))
    total = consulta.count()
    filas = consulta.order_by(Cliente.nombre.asc()).offset(offset).limit(limite).all()

    compras_sin_correo = session.query(
        Pedido.cliente_nombre,
        Pedido.cliente_telefono,
        Pedido.direccion,
        func.count(Pedido.id).label("compras"),
        func.coalesce(func.sum(Pedido.total), 0).label("total_compras"),
        func.max(Pedido.fecha).label("ultima_compra"),
    ).filter(
        Pedido.cliente_email.is_(None),
        Pedido.estado != "cancelado",
    )
    if busqueda:
        patron = f"%{busqueda}%"
        compras_sin_correo = compras_sin_correo.filter(or_(
            Pedido.cliente_nombre.ilike(patron),
            Pedido.cliente_telefono.ilike(patron),
            Pedido.direccion.ilike(patron),
        ))
    compras_sin_correo = compras_sin_correo.group_by(
        Pedido.cliente_nombre,
        Pedido.cliente_telefono,
        Pedido.direccion,
    )
    total_sin_correo = compras_sin_correo.count()
    compradores_sin_correo = compras_sin_correo.order_by(
        func.max(Pedido.fecha).desc()
    ).offset(offset_sin_correo).limit(limite).all()
    return {
        "total": total,
        "limite": limite,
        "offset": offset,
        "total_sin_correo": total_sin_correo,
        "offset_sin_correo": offset_sin_correo,
        "clientes": [{
            "id": cliente.id,
            "nombre": cliente.nombre,
            "email": cliente.email,
            "telefono": cliente.telefono,
            "direccion": cliente.direccion,
            "rfc": cliente.rfc,
            "curp": cliente.curp,
            "fecha_nacimiento": cliente.fecha_nacimiento,
            "es_prueba": cliente.es_prueba,
            "puntos": cliente.puntos or 0,
            "compras": cantidad,
            "total_compras": total_compras,
            "ultima_compra": ultima_compra,
        } for cliente, cantidad, total_compras, ultima_compra in filas],
        "compradores_sin_correo": [{
            "nombre": nombre,
            "telefono": telefono,
            "direccion": direccion,
            "compras": cantidad,
            "total_compras": importe,
            "ultima_compra": ultima,
        } for nombre, telefono, direccion, cantidad, importe, ultima in compradores_sin_correo],
    }


@app.post("/api/clientes", status_code=201)
def crear_cliente(
    data: ClienteApiIn,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    if session.query(Cliente).filter_by(email=data.email).first():
        raise HTTPException(409, "El correo ya está registrado")
    cliente = Cliente(**data.model_dump(), es_prueba=False)
    session.add(cliente)
    registrar_notificacion(session, "registro", f"Cliente registrado: {cliente.nombre}.")
    session.commit()
    session.refresh(cliente)
    return {"id": cliente.id, "nombre": cliente.nombre, "email": cliente.email}


@app.put("/api/clientes/{cliente_id}")
def editar_cliente(
    cliente_id: int,
    data: ClienteApiIn,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    cliente = session.get(Cliente, cliente_id)
    if not cliente:
        raise HTTPException(404, "Cliente no encontrado")
    duplicado = session.query(Cliente).filter(
        Cliente.email == data.email,
        Cliente.id != cliente_id,
    ).first()
    if duplicado:
        raise HTTPException(409, "El correo ya está registrado")
    for campo, valor in data.model_dump().items():
        setattr(cliente, campo, valor)
    registrar_notificacion(session, "registro", f"Cliente actualizado: {cliente.nombre}.")
    session.commit()
    return {"id": cliente.id, "nombre": cliente.nombre, "email": cliente.email}


@app.delete("/api/clientes/{cliente_id}")
def borrar_cliente(
    cliente_id: int,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    cliente = session.get(Cliente, cliente_id)
    if not cliente:
        raise HTTPException(404, "Cliente no encontrado")
    if session.query(Pedido.id).filter_by(cliente_email=cliente.email).first():
        raise HTTPException(409, "No se puede borrar un cliente con historial de compras")
    session.delete(cliente)
    registrar_notificacion(session, "registro", f"Cliente eliminado: {cliente.nombre}.")
    session.commit()
    return {"eliminado": True}


@app.post("/api/clientes/importar")
async def importar_clientes_csv(
    archivo: UploadFile = File(...),
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    contenido = await archivo.read(20 * 1024 * 1024 + 1)
    if len(contenido) > 20 * 1024 * 1024:
        raise HTTPException(413, "El CSV supera el límite de 20 MB")
    try:
        lector = csv.DictReader(io.StringIO(contenido.decode("utf-8-sig")))
    except UnicodeDecodeError as error:
        raise HTTPException(400, "El CSV debe estar codificado en UTF-8") from error

    columnas_requeridas = {
        "Nombre", "Correo", "Direccion", "Telefono",
        "RFC", "CURP", "Fecha_Nacimiento",
    }
    columnas = set(lector.fieldnames or [])
    faltantes = columnas_requeridas - columnas
    if faltantes:
        raise HTTPException(
            400,
            "Faltan columnas requeridas: " + ", ".join(sorted(faltantes)),
        )

    correos = {
        correo.strip().lower()
        for (correo,) in session.query(Cliente.email).all()
        if correo and correo.strip()
    }
    nuevos = []
    duplicados = 0
    for numero_fila, fila in enumerate(lector, start=2):
        if numero_fila > 20_001:
            raise HTTPException(413, "El CSV no puede contener más de 20,000 perfiles")
        try:
            data = ClienteApiIn.model_validate({
                "nombre": (fila.get("Nombre") or "").strip(),
                "email": (fila.get("Correo") or "").strip(),
                "direccion": (fila.get("Direccion") or "").strip() or None,
                "telefono": (fila.get("Telefono") or "").strip() or None,
                "rfc": (fila.get("RFC") or "").strip() or None,
                "curp": (fila.get("CURP") or "").strip() or None,
                "fecha_nacimiento": (fila.get("Fecha_Nacimiento") or "").strip() or None,
            })
        except ValidationError as error:
            detalle = error.errors()[0]["msg"]
            raise HTTPException(400, f"Fila {numero_fila}: {detalle}") from error

        if data.email in correos:
            duplicados += 1
            continue
        correos.add(data.email)
        nuevos.append(Cliente(**data.model_dump(), es_prueba=True))

    session.add_all(nuevos)
    if nuevos:
        registrar_notificacion(
            session,
            "registro",
            f"Importación CSV: {len(nuevos):,} perfiles de prueba.",
        )
    try:
        session.commit()
    except IntegrityError as error:
        session.rollback()
        raise HTTPException(
            409,
            "Un correo se registró simultáneamente; vuelve a importar para omitir duplicados",
        ) from error
    return {
        "insertados": len(nuevos),
        "duplicados_omitidos": duplicados,
        "filas_procesadas": len(nuevos) + duplicados,
    }


@app.get("/api/simulacion/estado")
def estado_simulacion(_: Usuario = Depends(exigir_roles("admin", "supervisor"))):
    intervalo = intervalo_simulacion()
    return {
        "activa": intervalo > 0,
        "intervalo_segundos": intervalo,
        "compras_por_ronda": compras_por_ronda(),
    }


@app.patch("/api/pedidos/{pedido_id}/estado")
def cambiar_estado_pedido(
    pedido_id: int,
    data: EstadoPedidoIn,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    estados = {"pendiente", "confirmado", "en_camino", "entregado", "cancelado"}
    if data.estado not in estados:
        raise HTTPException(400, "Estado de pedido inválido")
    pedido = session.get(Pedido, pedido_id)
    if not pedido:
        raise HTTPException(404, "Pedido no encontrado")
    if pedido.estado == "cancelado" and data.estado != "cancelado":
        raise HTTPException(409, "Un pedido cancelado no puede reactivarse")
    if data.estado == "cancelado" and pedido.estado != "cancelado":
        if not (pedido.notas or "").startswith(SIMULACION_PREFIX):
            for detalle in pedido.detalles:
                producto = session.get(Producto, detalle.producto_id)
                if producto:
                    devolver_existencia(session, producto, detalle.cantidad)
                    session.add(MovimientoInventario(
                        producto_id=producto.id,
                        tipo="devolucion",
                        cantidad=detalle.cantidad,
                        motivo=f"Cancelación {pedido.folio}",
                        usuario_id=usuario.id,
                    ))
            registrar_notificacion(
                session,
                "inventario",
                f"Existencias devueltas por cancelación del pedido {pedido.folio}.",
            )
    pedido.estado = data.estado
    registrar_notificacion(
        session,
        "pedido",
        f"Pedido {pedido.folio}: estado {data.estado.replace('_', ' ')}.",
    )
    registrar_auditoria(session, usuario, "pedido", f"Cambió el pedido {pedido.folio} a estado {data.estado.replace('_', ' ')}.")
    session.commit()
    return {"id": pedido.id, "folio": pedido.folio, "estado": pedido.estado}


@app.get("/api/reportes/compras-simuladas")
def reporte_compras_simuladas(
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    simuladas = session.query(Pedido).filter(
        Pedido.notas.like(f"{SIMULACION_PREFIX}%"),
        Pedido.estado != "cancelado",
    )
    mes_actual = inicio_dia_local(hoy_local().replace(day=1))
    principales = session.query(
        Pedido.cliente_nombre,
        Pedido.cliente_email,
        func.count(Pedido.id),
        func.coalesce(func.sum(Pedido.total), 0),
    ).filter(
        Pedido.notas.like(f"{SIMULACION_PREFIX}%"),
        Pedido.estado != "cancelado",
    ).group_by(
        Pedido.cliente_nombre,
        Pedido.cliente_email,
    ).order_by(
        func.sum(Pedido.total).desc()
    ).limit(10).all()
    return {
        "compras": simuladas.count(),
        "total": simuladas.with_entities(func.coalesce(func.sum(Pedido.total), 0)).scalar(),
        "total_mes": simuladas.filter(Pedido.fecha >= mes_actual).with_entities(
            func.coalesce(func.sum(Pedido.total), 0)
        ).scalar(),
        "top_clientes": [
            {"nombre": nombre, "email": email, "compras": cantidad, "total": total}
            for nombre, email, cantidad, total in principales
        ],
    }


_INTENTOS_LOGIN: dict[str, list[float]] = {}
_INTENTOS_LOCK = threading.Lock()


# Rangos publicados por Cloudflare (https://www.cloudflare.com/ips/). Solo si la conexión viene
# de uno de ellos tiene sentido creerle a CF-Connecting-IP.
_REDES_CLOUDFLARE = tuple(ipaddress.ip_network(red) for red in (
    "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
    "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
    "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
    "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
    "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
    "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
))


def _ip_valida(valor: Optional[str]) -> Optional[str]:
    try:
        return str(ipaddress.ip_address((valor or "").strip()))
    except ValueError:
        return None


def _es_cloudflare(ip: str) -> bool:
    direccion = ipaddress.ip_address(ip)
    return any(direccion in red for red in _REDES_CLOUDFLARE if red.version == direccion.version)


def _ip_cliente(request: Optional[Request]) -> str:
    """IP real del cliente para los límites de intentos.

    X-Forwarded-For lo puede escribir cualquiera, así que no se usa. En Railway la orilla
    pone X-Real-IP con la IP que se conectó; fuera de Railway se usa la conexión directa.
    CF-Connecting-IP solo se acepta si quien se conectó es de verdad Cloudflare.
    """
    if request is None:
        return "local"
    directa = None
    if os.getenv("RAILWAY_PROJECT_ID"):
        directa = _ip_valida(request.headers.get("x-real-ip"))
    if directa is None and request.client:
        directa = _ip_valida(request.client.host)
    if directa and _es_cloudflare(directa):
        detras_de_cloudflare = _ip_valida(request.headers.get("cf-connecting-ip"))
        if detras_de_cloudflare:
            return detras_de_cloudflare
    return directa or "desconocida"


def _claves_login(request: Request, correo: str) -> tuple[str, str]:
    return f"ip:{_ip_cliente(request)}", f"correo:{correo}"


def _intentos_recientes(clave: str, ahora: float) -> list[float]:
    ventana = settings.login_ventana_minutos * 60
    vigentes = [t for t in _INTENTOS_LOGIN.get(clave, []) if ahora - t < ventana]
    if vigentes:
        _INTENTOS_LOGIN[clave] = vigentes
    else:
        _INTENTOS_LOGIN.pop(clave, None)
    return vigentes


def verificar_bloqueo_login(request: Request, correo: str) -> None:
    ahora = time.time()
    with _INTENTOS_LOCK:
        for clave in _claves_login(request, correo):
            # Por IP se toleran más fallos (varias cajeras detrás del mismo internet).
            limite = settings.login_max_intentos * (4 if clave.startswith("ip:") else 1)
            intentos = _intentos_recientes(clave, ahora)
            if len(intentos) >= limite:
                espera = int(settings.login_ventana_minutos * 60 - (ahora - intentos[0])) // 60 + 1
                raise HTTPException(
                    429,
                    f"Demasiados intentos fallidos. Espera {espera} minuto(s) e inténtalo de nuevo.",
                    headers={"Retry-After": str(espera * 60)},
                )


def registrar_fallo_login(request: Request, correo: str) -> None:
    ahora = time.time()
    with _INTENTOS_LOCK:
        if len(_INTENTOS_LOGIN) > 10_000:
            _INTENTOS_LOGIN.clear()
        for clave in _claves_login(request, correo):
            _INTENTOS_LOGIN.setdefault(clave, []).append(ahora)


def limpiar_fallos_login(request: Request, correo: str) -> None:
    with _INTENTOS_LOCK:
        _INTENTOS_LOGIN.pop(f"correo:{correo}", None)


@app.post("/api/auth/login")
def login(form: OAuth2PasswordRequestForm = Depends(), session: Session = Depends(db), request: Request = None):
    if os.getenv("RAILWAY_PROJECT_ID") and (
        not os.getenv("ADMIN_EMAIL")
        or not os.getenv("ADMIN_PASSWORD")
        or settings.jwt_secret_key == JWT_CLAVE_DE_EJEMPLO
    ):
        raise HTTPException(
            503,
            "Configura ADMIN_EMAIL, ADMIN_PASSWORD y JWT_SECRET_KEY en Railway antes de iniciar sesión",
        )
    correo = form.username.strip().lower()
    verificar_bloqueo_login(request, correo)
    usuario = session.query(Usuario).filter_by(email=correo).first()
    if not usuario or not pwd_context.verify(form.password, usuario.password_hash):
        registrar_fallo_login(request, correo)
        raise HTTPException(401, "Correo o contraseña incorrectos")
    limpiar_fallos_login(request, correo)
    if not usuario.activo:
        raise HTTPException(403, "El usuario está desactivado; contacta al administrador")
    registrar_auditoria(session, usuario, "sesion", "Inicio de sesión en el panel.")
    session.commit()
    return {"access_token": token(usuario), "token_type": "bearer", "usuario": {"id": usuario.id, "nombre": usuario.nombre, "rol": usuario.rol}}


@app.get("/api/auth/me")
def me(usuario: Usuario = Depends(usuario_actual)):
    return {"id": usuario.id, "nombre": usuario.nombre, "email": usuario.email, "rol": usuario.rol}


@app.get("/api/usuarios")
def listar_usuarios(
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin")),
):
    return [{
        "id": usuario.id,
        "nombre": usuario.nombre,
        "email": usuario.email,
        "telefono": usuario.telefono,
        "rol": usuario.rol,
        "activo": usuario.activo,
    } for usuario in session.query(Usuario).order_by(Usuario.nombre).all()]


@app.post("/api/usuarios")
def crear_usuario(
    data: UsuarioIn,
    session: Session = Depends(db),
    actual: Usuario = Depends(exigir_roles("admin")),
):
    if data.rol not in ROLES_VALIDOS:
        raise HTTPException(400, "Rol inválido")
    if session.query(Usuario).filter_by(email=data.email).first():
        raise HTTPException(409, "El correo ya está registrado")
    usuario = Usuario(
        nombre=data.nombre,
        email=data.email,
        rol=data.rol,
        password_hash=pwd_context.hash(data.password),
        activo=True,
    )
    session.add(usuario)
    registrar_notificacion(session, "registro", f"Usuario registrado: {usuario.nombre}.")
    registrar_auditoria(session, actual, "usuario", f"Creó el usuario {usuario.nombre} con rol {usuario.rol}.")
    session.commit()
    session.refresh(usuario)
    return {"id": usuario.id, "nombre": usuario.nombre, "email": usuario.email, "rol": usuario.rol, "activo": usuario.activo}


@app.patch("/api/usuarios/{usuario_id}")
def editar_usuario(
    usuario_id: int,
    data: UsuarioUpdate,
    session: Session = Depends(db),
    actual: Usuario = Depends(exigir_roles("admin")),
):
    usuario = session.get(Usuario, usuario_id)
    if not usuario:
        raise HTTPException(404, "Usuario no encontrado")
    cambios = data.model_dump(exclude_unset=True)
    if "rol" in cambios and cambios["rol"] not in ROLES_VALIDOS:
        raise HTTPException(400, "Rol inválido")
    if usuario.id == actual.id and (
        cambios.get("activo") is False
        or ("rol" in cambios and cambios["rol"] != "admin")
    ):
        raise HTTPException(400, "No puedes quitarte el rol de administrador ni desactivar tu propio usuario")
    pierde_admin = usuario.rol == "admin" and usuario.activo and (
        cambios.get("activo") is False or cambios.get("rol", "admin") != "admin"
    )
    if pierde_admin and session.query(Usuario).filter(
        Usuario.rol == "admin", Usuario.activo.is_(True), Usuario.id != usuario.id
    ).count() == 0:
        raise HTTPException(409, "Debe quedar al menos un administrador activo")
    if "password" in cambios:
        usuario.password_hash = pwd_context.hash(cambios.pop("password"))
    for clave, valor in cambios.items():
        setattr(usuario, clave, valor.strip() if isinstance(valor, str) else valor)
    registrar_notificacion(session, "registro", f"Usuario actualizado: {usuario.nombre}.")
    registrar_auditoria(session, actual, "usuario", f"Actualizó el usuario {usuario.nombre} ({', '.join(cambios) or 'sin cambios'}).")
    session.commit()
    return {"id": usuario.id, "nombre": usuario.nombre, "email": usuario.email, "rol": usuario.rol, "activo": usuario.activo}


@app.delete("/api/usuarios/{usuario_id}")
def desactivar_usuario(
    usuario_id: int,
    session: Session = Depends(db),
    actual: Usuario = Depends(exigir_roles("admin")),
):
    if usuario_id == actual.id:
        raise HTTPException(400, "No puedes desactivar tu propio usuario")
    usuario = session.get(Usuario, usuario_id)
    if not usuario:
        raise HTTPException(404, "Usuario no encontrado")
    if usuario.rol == "admin" and usuario.activo and session.query(Usuario).filter(
        Usuario.rol == "admin", Usuario.activo.is_(True), Usuario.id != usuario.id
    ).count() == 0:
        raise HTTPException(409, "Debe quedar al menos un administrador activo")
    usuario.activo = False
    registrar_notificacion(session, "registro", f"Usuario desactivado: {usuario.nombre}.")
    registrar_auditoria(session, actual, "usuario", f"Desactivó el usuario {usuario.nombre}.")
    session.commit()
    return {"ok": True}


@app.get("/api/productos", response_model=list[ProductoOut])
def productos(q: str = "", activos: bool = True, session: Session = Depends(db), _: Usuario = Depends(usuario_actual)):
    consulta = session.query(Producto)
    if activos:
        consulta = consulta.filter(Producto.activo.is_(True))
    busqueda = q.strip()[:100]
    if busqueda:
        patron = f"%{busqueda}%"
        consulta = consulta.filter(or_(Producto.nombre.ilike(patron), Producto.codigo_barras.ilike(patron)))
    return consulta.order_by(Producto.nombre).limit(500).all()


@app.post("/api/productos", response_model=ProductoOut)
def crear_producto(data: ProductoIn, session: Session = Depends(db), _: Usuario = Depends(exigir_roles("admin", "supervisor"))):
    if session.query(Producto).filter_by(codigo_barras=data.codigo_barras).first():
        raise HTTPException(409, "El código de barras ya existe")
    producto = Producto(**data.model_dump())
    session.add(producto)
    session.flush()
    if producto.stock_actual:
        session.add(MovimientoInventario(producto_id=producto.id, tipo="entrada", cantidad=producto.stock_actual, motivo="Inventario inicial", usuario_id=_.id))
    registrar_notificacion(session, "producto", f"Producto registrado: {producto.nombre}.")
    registrar_auditoria(session, _, "producto", f"Creó el producto {producto.nombre} ({producto.codigo_barras}).")
    session.commit()
    session.refresh(producto)
    return producto


@app.put("/api/productos/{producto_id}", response_model=ProductoOut)
def editar_producto(producto_id: int, data: ProductoIn, session: Session = Depends(db), _: Usuario = Depends(exigir_roles("admin", "supervisor"))):
    producto = session.get(Producto, producto_id)
    if not producto:
        raise HTTPException(404, "Producto no encontrado")
    duplicado = session.query(Producto).filter(
        Producto.codigo_barras == data.codigo_barras,
        Producto.id != producto_id,
    ).first()
    if duplicado:
        raise HTTPException(409, "El código de barras ya existe")
    for clave, valor in data.model_dump().items():
        setattr(producto, clave, valor)
    registrar_notificacion(session, "producto", f"Producto actualizado: {producto.nombre}.")
    registrar_auditoria(session, _, "producto", f"Editó el producto {producto.nombre} ({producto.codigo_barras}).")
    session.commit()
    session.refresh(producto)
    return producto


@app.delete("/api/productos/{producto_id}")
def eliminar_producto(producto_id: int, session: Session = Depends(db), _: Usuario = Depends(exigir_roles("admin"))):
    producto = session.get(Producto, producto_id)
    if not producto:
        raise HTTPException(404, "Producto no encontrado")
    producto.activo = False
    registrar_notificacion(session, "producto", f"Producto desactivado: {producto.nombre}.")
    registrar_auditoria(session, _, "producto", f"Desactivó el producto {producto.nombre} ({producto.codigo_barras}).")
    session.commit()
    return {"ok": True}


@app.post("/api/productos/importar")
async def importar_productos(archivo: UploadFile = File(...), session: Session = Depends(db), usuario: Usuario = Depends(exigir_roles("admin", "supervisor"))):
    contenido_binario = await archivo.read(5 * 1024 * 1024 + 1)
    if len(contenido_binario) > 5 * 1024 * 1024:
        raise HTTPException(413, "El CSV supera el límite de 5 MB")
    try:
        contenido = contenido_binario.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise HTTPException(400, "El CSV debe estar codificado en UTF-8") from error
    filas = list(csv.DictReader(io.StringIO(contenido)))
    if len(filas) > 20_000:
        raise HTTPException(413, "El CSV no puede contener más de 20,000 productos")
    existentes = {codigo for (codigo,) in session.query(Producto.codigo_barras).all()}
    nuevos: list[Producto] = []
    for numero_fila, fila in enumerate(filas, start=2):
        codigo = (fila.get("codigo_barras") or fila.get("codigo") or "").strip()
        if not codigo or codigo in existentes:
            continue
        try:
            data = ProductoIn.model_validate({
                "codigo_barras": codigo,
                "nombre": (fila.get("nombre") or "").strip() or "Sin nombre",
                "precio_venta": (fila.get("precio_venta") or "0").strip(),
                "precio_compra": (fila.get("precio_compra") or "0").strip(),
                "stock_actual": (fila.get("stock_actual") or "0").strip(),
                "stock_minimo": (fila.get("stock_minimo") or "0").strip(),
                "categoria": fila.get("categoria"),
                "unidad_medida": (fila.get("unidad_medida") or "pieza").strip() or "pieza",
            })
        except ValidationError as error:
            detalle = error.errors()[0]
            campo = ".".join(str(parte) for parte in detalle.get("loc", ()))
            raise HTTPException(400, f"Fila {numero_fila}: {campo} {detalle['msg']}") from error
        existentes.add(codigo)
        nuevos.append(Producto(**data.model_dump()))
    session.add_all(nuevos)
    session.flush()
    for producto in nuevos:
        if producto.stock_actual:
            session.add(MovimientoInventario(producto_id=producto.id, tipo="entrada", cantidad=producto.stock_actual, motivo="Importación CSV", usuario_id=usuario.id))
    if nuevos:
        registrar_notificacion(session, "producto", f"Importación de productos: {len(nuevos)} registros nuevos.")
    session.commit()
    return {"creados": len(nuevos), "filas": len(filas)}


def calcular_totales_venta(
    lineas: list[Decimal], descuento: Decimal, tasa_iva: Decimal
) -> tuple[Decimal, Decimal, Decimal, Decimal]:
    """Devuelve (subtotal, descuento, iva, total) redondeados a centavos.

    Cada línea ya viene redondeada; el IVA se calcula sobre la base con descuento.
    """
    subtotal = dinero(sum(lineas, Decimal("0")))
    descuento = min(dinero(descuento), subtotal)
    base = subtotal - descuento
    iva = dinero(base * tasa_iva)
    return subtotal, descuento, iva, dinero(base + iva)


@app.post("/api/ventas")
def crear_venta(data: VentaIn, session: Session = Depends(db), usuario: Usuario = Depends(usuario_actual)):
    if data.metodo_pago not in METODOS_PAGO_VENTA:
        raise HTTPException(400, "Método de pago inválido")
    cliente = session.get(Cliente, data.cliente_id) if data.cliente_id else None
    if data.cliente_id and not cliente:
        raise HTTPException(404, "Cliente no encontrado")
    if data.puntos_usados:
        if not cliente:
            raise HTTPException(400, "Para usar puntos primero indica el cliente")
        disponibles = cliente.puntos or 0
        if data.puntos_usados > disponibles:
            raise HTTPException(400, f"El cliente solo tiene {disponibles} puntos disponibles")
    cantidades: dict[int, Decimal] = {}
    for item in data.items:
        cantidades[item.producto_id] = cantidades.get(item.producto_id, Decimal("0")) + item.cantidad
    detalles = []
    for producto_id, cantidad in cantidades.items():
        producto = session.get(Producto, producto_id)
        if not producto or not producto.activo:
            raise HTTPException(404, f"Producto {producto_id} no encontrado")
        if not es_unidad_granel(producto.unidad_medida) and cantidad != cantidad.to_integral_value():
            raise HTTPException(400, f"{producto.nombre} se vende por {producto.unidad_medida or 'pieza'}: la cantidad debe ser entera")
        if producto.stock_actual < cantidad:
            raise HTTPException(400, f"Stock insuficiente para {producto.nombre} (disponible: {Decimal(producto.stock_actual).normalize():f})")
        precio = precio_vigente(producto)
        linea = dinero(cantidad * precio)
        detalles.append((producto, cantidad, precio, linea))
    subtotal_bruto = dinero(sum((linea for _, _, _, linea in detalles), Decimal("0")))
    # El descuento manual se topa al subtotal; los puntos sí se validan estricto
    # para no descontar puntos del cliente sin darle valor a cambio.
    descuento_manual = min(dinero(data.descuento), subtotal_bruto)
    if usuario.rol == "cajero":
        tope = dinero(subtotal_bruto * settings.descuento_max_cajero / Decimal("100"))
        if descuento_manual > tope:
            raise HTTPException(
                403,
                f"Como cajero puedes descontar hasta {settings.descuento_max_cajero.normalize():f} % "
                f"(${tope:,.2f} en esta venta). Un descuento mayor lo cobra un supervisor o el administrador.",
            )
    descuento_puntos = dinero(Decimal(data.puntos_usados) * VALOR_PUNTO)
    if descuento_puntos > subtotal_bruto - descuento_manual:
        raise HTTPException(400, "Los puntos usados superan el importe a pagar")
    subtotal, descuento, iva, total = calcular_totales_venta(
        [linea for _, _, _, linea in detalles], descuento_manual + descuento_puntos, settings.tienda_iva
    )
    efectivo = dinero(data.efectivo_recibido)
    if data.metodo_pago == "efectivo":
        if efectivo < total:
            raise HTTPException(400, f"El efectivo recibido es menor al total (${total:,.2f})")
        cambio = dinero(efectivo - total)
    elif data.metodo_pago == "mixto":
        if efectivo <= 0 or efectivo >= total:
            raise HTTPException(400, "En pago mixto, el efectivo debe ser mayor a cero y menor al total")
        cambio = Decimal("0.00")
    else:
        # Tarjeta o transferencia: no entra efectivo a la caja.
        efectivo = Decimal("0.00")
        cambio = Decimal("0.00")
    puntos_ganados = int(total // PESOS_POR_PUNTO) if cliente else 0
    venta = Venta(folio=f"V-{datetime.now().strftime('%Y%m%d')}-{secrets.token_hex(4).upper()}", cajero_id=usuario.id, subtotal=subtotal, iva=iva, descuento=descuento, total=total, metodo_pago=data.metodo_pago, efectivo_recibido=efectivo, cambio=cambio, notas=data.notas.strip() if data.notas else None, cliente_id=cliente.id if cliente else None, puntos_ganados=puntos_ganados, puntos_usados=data.puntos_usados if cliente else 0)
    session.add(venta)
    session.flush()
    for producto, cantidad, precio, linea in detalles:
        if not descontar_existencia(session, producto.id, cantidad):
            raise HTTPException(
                409,
                f"El inventario de {producto.nombre} cambió; actualiza y vuelve a intentar",
            )
        venta.detalles.append(DetalleVenta(producto_id=producto.id, cantidad=cantidad, precio_unitario=precio, subtotal=linea))
        session.add(MovimientoInventario(producto_id=producto.id, tipo="venta", cantidad=-cantidad, motivo=venta.folio, usuario_id=usuario.id))
    if cliente:
        cliente.puntos = (cliente.puntos or 0) - venta.puntos_usados + puntos_ganados
    registrar_notificacion(
        session,
        "venta",
        f"Venta {venta.folio} · ${total:.2f} MXN · {usuario.nombre}.",
    )
    registrar_auditoria(session, usuario, "venta", f"Registró la venta {venta.folio} por ${total:,.2f} ({venta.metodo_pago}){f' a {cliente.nombre}' if cliente else ''}.")
    session.commit()
    return {
        "id": venta.id,
        "folio": venta.folio,
        "subtotal": subtotal,
        "iva": iva,
        "descuento": descuento,
        "total": total,
        "efectivo_recibido": efectivo,
        "cambio": cambio,
        "metodo_pago": venta.metodo_pago,
        "cliente": cliente.nombre if cliente else None,
        "puntos_ganados": puntos_ganados,
        "puntos_usados": venta.puntos_usados,
        "puntos_cliente": (cliente.puntos or 0) if cliente else None,
    }


@app.post("/api/ventas/{venta_id}/cancelar")
def cancelar_venta(
    venta_id: int,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    venta = session.get(Venta, venta_id)
    if not venta:
        raise HTTPException(404, "Venta no encontrada")
    if venta.estado != "completada":
        raise HTTPException(409, "La venta ya no está completada")
    for detalle in venta.detalles:
        producto = session.get(Producto, detalle.producto_id)
        if producto:
            devolver_existencia(session, producto, detalle.cantidad)
            session.add(MovimientoInventario(producto_id=producto.id, tipo="devolucion", cantidad=detalle.cantidad, motivo=f"Cancelación {venta.folio}", usuario_id=usuario.id))
    venta.estado = "cancelada"
    if venta.cliente_id:
        cliente = session.get(Cliente, venta.cliente_id)
        if cliente:
            cliente.puntos = (cliente.puntos or 0) + (venta.puntos_usados or 0) - (venta.puntos_ganados or 0)
    registrar_notificacion(
        session,
        "inventario",
        f"Existencias devueltas por cancelación de venta {venta.folio}.",
    )
    registrar_notificacion(session, "venta", f"Venta cancelada: {venta.folio}.")
    registrar_auditoria(session, usuario, "venta", f"Canceló la venta {venta.folio} por ${venta.total:,.2f}; el inventario se devolvió.")
    session.commit()
    return {"id": venta.id, "folio": venta.folio, "estado": venta.estado}


@app.get("/api/ventas")
def listar_ventas(limite: int = 50, session: Session = Depends(db), _: Usuario = Depends(usuario_actual)):
    ventas = session.query(Venta).order_by(Venta.fecha.desc()).limit(max(1, min(limite, 200))).all()
    devueltos = dict(session.query(Devolucion.venta_id, func.coalesce(func.sum(Devolucion.monto), 0)).group_by(Devolucion.venta_id).all())
    return [{
        "id": v.id,
        "folio": v.folio,
        "fecha": v.fecha,
        "total": v.total,
        "metodo_pago": v.metodo_pago,
        "cajero": v.cajero.nombre,
        "estado": v.estado,
        "cliente": v.cliente.nombre if v.cliente else None,
        "devuelto": devueltos.get(v.id, Decimal("0")),
    } for v in ventas]


def cantidades_devueltas(session: Session, venta_id: int) -> dict[int, Decimal]:
    filas = session.query(
        DetalleDevolucion.producto_id,
        func.coalesce(func.sum(DetalleDevolucion.cantidad), 0),
    ).join(Devolucion, Devolucion.id == DetalleDevolucion.devolucion_id).filter(
        Devolucion.venta_id == venta_id
    ).group_by(DetalleDevolucion.producto_id).all()
    return {producto_id: Decimal(str(cantidad)) for producto_id, cantidad in filas}


@app.get("/api/ventas/{venta_id}/detalle")
def detalle_venta(venta_id: int, session: Session = Depends(db), _: Usuario = Depends(usuario_actual)):
    venta = session.get(Venta, venta_id)
    if not venta:
        raise HTTPException(404, "Venta no encontrada")
    devueltas = cantidades_devueltas(session, venta.id)
    devoluciones = session.query(Devolucion).filter_by(venta_id=venta.id).order_by(Devolucion.fecha).all()
    return {
        "id": venta.id,
        "folio": venta.folio,
        "fecha": venta.fecha,
        "estado": venta.estado,
        "metodo_pago": venta.metodo_pago,
        "subtotal": venta.subtotal,
        "descuento": venta.descuento,
        "iva": venta.iva,
        "total": venta.total,
        "cajero": venta.cajero.nombre,
        "cliente": venta.cliente.nombre if venta.cliente else None,
        "puntos_ganados": venta.puntos_ganados or 0,
        "puntos_usados": venta.puntos_usados or 0,
        "notas": venta.notas,
        "lineas": [{
            "producto_id": d.producto_id,
            "nombre": d.producto.nombre,
            "cantidad": d.cantidad,
            "precio_unitario": d.precio_unitario,
            "subtotal": d.subtotal,
            "devuelto": devueltas.get(d.producto_id, Decimal("0")),
        } for d in venta.detalles],
        "devoluciones": [{
            "folio": dev.folio,
            "fecha": dev.fecha,
            "monto": dev.monto,
            "motivo": dev.motivo,
            "usuario": dev.usuario.nombre,
        } for dev in devoluciones],
    }


@app.post("/api/ventas/{venta_id}/devolver")
def devolver_venta(
    venta_id: int,
    data: DevolucionIn,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    venta = session.get(Venta, venta_id)
    if not venta:
        raise HTTPException(404, "Venta no encontrada")
    if venta.estado == "cancelada":
        raise HTTPException(409, "La venta está cancelada; no admite devoluciones")
    vendidas = {d.producto_id: Decimal(d.cantidad) for d in venta.detalles}
    precios = {d.producto_id: Decimal(d.precio_unitario) for d in venta.detalles}
    devueltas = cantidades_devueltas(session, venta.id)
    cantidades: dict[int, Decimal] = {}
    for item in data.items:
        cantidades[item.producto_id] = cantidades.get(item.producto_id, Decimal("0")) + item.cantidad
    # Se valida todo antes de crear registros para no dejar devoluciones a medias.
    for producto_id, cantidad in cantidades.items():
        if producto_id not in vendidas:
            raise HTTPException(400, "Uno de los productos no pertenece a esta venta")
        disponible = vendidas[producto_id] - devueltas.get(producto_id, Decimal("0"))
        if cantidad > disponible:
            producto = session.get(Producto, producto_id)
            nombre = producto.nombre if producto else f"producto {producto_id}"
            raise HTTPException(400, f"Solo quedan {disponible.normalize():f} por devolver de {nombre}")
    # El reembolso reparte proporcionalmente descuento e IVA del ticket original.
    factor = (Decimal(venta.total) / Decimal(venta.subtotal)) if Decimal(venta.subtotal) > 0 else Decimal("1")
    devolucion = Devolucion(
        folio=f"D-{datetime.now().strftime('%Y%m%d')}-{secrets.token_hex(3).upper()}",
        venta_id=venta.id,
        usuario_id=usuario.id,
        motivo=data.motivo.strip(),
        monto=Decimal("0"),
    )
    session.add(devolucion)
    session.flush()
    monto_total = Decimal("0")
    for producto_id, cantidad in cantidades.items():
        producto = session.get(Producto, producto_id)
        if producto:
            devolver_existencia(session, producto, cantidad)
            session.add(MovimientoInventario(producto_id=producto_id, tipo="devolucion", cantidad=cantidad, motivo=f"Devolución {devolucion.folio} ({venta.folio})", usuario_id=usuario.id))
        monto_linea = dinero(precios[producto_id] * cantidad * factor)
        monto_total += monto_linea
        devolucion.detalles.append(DetalleDevolucion(producto_id=producto_id, cantidad=cantidad, monto=monto_linea))
    devolucion.monto = dinero(monto_total)
    todas_devueltas = all(
        devueltas.get(pid, Decimal("0")) + cantidades.get(pid, Decimal("0")) >= vendidas[pid]
        for pid in vendidas
    )
    if todas_devueltas:
        venta.estado = "devuelta"
    registrar_notificacion(session, "venta", f"Devolución {devolucion.folio} de la venta {venta.folio} · ${devolucion.monto:.2f} MXN.")
    registrar_auditoria(session, usuario, "devolucion", f"Devolvió ${devolucion.monto:,.2f} de la venta {venta.folio} ({data.motivo.strip()}).")
    session.commit()
    return {
        "id": devolucion.id,
        "folio": devolucion.folio,
        "venta_folio": venta.folio,
        "monto": devolucion.monto,
        "estado_venta": venta.estado,
    }


@app.get("/api/clientes/buscar")
def buscar_clientes_pos(q: str = "", session: Session = Depends(db), _: Usuario = Depends(usuario_actual)):
    """Búsqueda ligera para asociar cliente en el cobro (disponible para cajeros)."""
    busqueda = q.strip()[:80]
    if len(busqueda) < 2:
        return []
    patron = f"%{busqueda}%"
    clientes = session.query(Cliente).filter(or_(
        Cliente.nombre.ilike(patron),
        Cliente.email.ilike(patron),
        Cliente.telefono.ilike(patron),
    )).order_by(Cliente.nombre).limit(8).all()
    return [{
        "id": c.id,
        "nombre": c.nombre,
        "email": c.email,
        "telefono": c.telefono,
        "puntos": c.puntos or 0,
    } for c in clientes]


def efectivo_neto_ventas(ventas: list["Venta"]) -> Decimal:
    return dinero(sum(
        (v.efectivo_recibido - v.cambio for v in ventas if v.metodo_pago in {"efectivo", "mixto"}),
        Decimal("0"),
    ))


def efectivo_devoluciones(session: Session, usuario_id: int, desde: datetime) -> Decimal:
    """Reembolsos en efectivo entregados por el usuario desde la apertura de su caja."""
    valor = session.query(func.coalesce(func.sum(Devolucion.monto), 0)).filter(
        Devolucion.usuario_id == usuario_id,
        Devolucion.fecha >= desde,
        Devolucion.metodo_reembolso == "efectivo",
    ).scalar()
    return dinero(Decimal(str(valor or 0)))


@app.post("/api/cajas/abrir")
def abrir_caja(data: CajaAbrirIn, session: Session = Depends(db), usuario: Usuario = Depends(exigir_roles("admin", "supervisor", "cajero"))):
    abierta = session.query(Caja).filter_by(usuario_id=usuario.id, estado="abierta").first()
    if abierta:
        raise HTTPException(409, "Ya tienes una caja abierta")
    contado = contar_denominaciones(data.denominaciones) if data.denominaciones else dinero(data.efectivo_inicial)
    if data.denominaciones and contado != dinero(data.efectivo_inicial):
        raise HTTPException(400, "El efectivo inicial no coincide con el desglose")
    caja = Caja(usuario_id=usuario.id, efectivo_inicial=contado)
    session.add(caja)
    registrar_notificacion(
        session,
        "caja",
        f"Caja abierta por {usuario.nombre} · ${contado:.2f} MXN de fondo.",
    )
    registrar_auditoria(session, usuario, "caja", f"Abrió caja con ${contado:,.2f} de fondo.")
    session.commit()
    session.refresh(caja)
    if data.denominaciones:
        session.add(ConteoCaja(caja_id=caja.id, apertura=json.dumps(data.denominaciones)))
        session.commit()
    return {"id": caja.id, "estado": caja.estado, "efectivo_inicial": caja.efectivo_inicial, "denominaciones": data.denominaciones, "fecha_apertura": caja.fecha_apertura}


@app.get("/api/cajas/actual")
def caja_actual(session: Session = Depends(db), usuario: Usuario = Depends(usuario_actual)):
    caja = session.query(Caja).filter_by(usuario_id=usuario.id, estado="abierta").first()
    if not caja:
        return {"abierta": False}
    ventas = session.query(Venta).filter(Venta.cajero_id == usuario.id, Venta.fecha >= caja.fecha_apertura, Venta.estado.in_(["completada", "devuelta"])).all()
    efectivo = efectivo_neto_ventas(ventas) - efectivo_devoluciones(session, usuario.id, caja.fecha_apertura)
    conteo = session.query(ConteoCaja).filter_by(caja_id=caja.id).first()
    return {"abierta": True, "id": caja.id, "efectivo_inicial": caja.efectivo_inicial, "denominaciones_apertura": json.loads(conteo.apertura) if conteo and conteo.apertura else {}, "ventas": len(ventas), "efectivo_esperado": dinero(caja.efectivo_inicial + efectivo)}


@app.post("/api/cajas/{caja_id}/cerrar")
def cerrar_caja(caja_id: int, data: CajaCerrarIn, session: Session = Depends(db), usuario: Usuario = Depends(exigir_roles("admin", "supervisor", "cajero"))):
    caja = session.get(Caja, caja_id)
    if not caja or caja.usuario_id != usuario.id:
        raise HTTPException(404, "Caja no encontrada")
    if caja.estado != "abierta":
        raise HTTPException(409, "La caja ya está cerrada")
    ventas = session.query(Venta).filter(Venta.cajero_id == usuario.id, Venta.fecha >= caja.fecha_apertura, Venta.estado.in_(["completada", "devuelta"])).all()
    efectivo_esperado = dinero(caja.efectivo_inicial + efectivo_neto_ventas(ventas) - efectivo_devoluciones(session, usuario.id, caja.fecha_apertura))
    contado = contar_denominaciones(data.denominaciones) if data.denominaciones else dinero(data.efectivo_final)
    if data.denominaciones and contado != dinero(data.efectivo_final):
        raise HTTPException(400, "El efectivo final no coincide con el desglose")
    caja.efectivo_final = contado
    caja.fecha_cierre = datetime.now(timezone.utc)
    caja.estado = "cerrada"
    conteo = session.query(ConteoCaja).filter_by(caja_id=caja.id).first()
    if not conteo:
        conteo = ConteoCaja(caja_id=caja.id)
        session.add(conteo)
    conteo.cierre = json.dumps(data.denominaciones) if data.denominaciones else None
    registrar_notificacion(
        session,
        "caja",
        f"Caja cerrada por {usuario.nombre} · diferencia ${caja.efectivo_final - efectivo_esperado:.2f} MXN.",
    )
    registrar_auditoria(session, usuario, "caja", f"Cerró caja: contado ${contado:,.2f}, esperado ${efectivo_esperado:,.2f}, diferencia ${contado - efectivo_esperado:,.2f}.")
    session.commit()
    return {"id": caja.id, "estado": caja.estado, "efectivo_esperado": dinero(efectivo_esperado), "efectivo_final": caja.efectivo_final, "diferencia": dinero(caja.efectivo_final - efectivo_esperado), "ventas": len(ventas)}


def fecha_mexico(fecha: datetime) -> str:
    """Formatea una fecha guardada en UTC (con o sin zona) en hora de Ciudad de México."""
    return a_hora_local(fecha).strftime("%d/%m/%Y %H:%M")


def cantidad_legible(cantidad: Decimal) -> str:
    return f"{Decimal(cantidad).normalize():f}"


def html_ticket_venta(venta: "Venta", negocio: Optional[dict[str, str]] = None) -> str:
    negocio = negocio or ajustes_por_defecto()

    def e(valor) -> str:
        return html.escape(str(valor if valor is not None else ""))

    metodos = {"efectivo": "Efectivo", "tarjeta": "Tarjeta", "transferencia": "Transferencia", "mixto": "Mixto"}
    filas = "".join(
        f"<tr><td>{e(cantidad_legible(d.cantidad))}</td>"
        f"<td>{e(d.producto.nombre)}</td><td class='num'>${d.precio_unitario:,.2f}</td>"
        f"<td class='num'>${d.subtotal:,.2f}</td></tr>"
        for d in venta.detalles
    )
    mensaje_whatsapp = "\n".join([
        f"*Ticket {venta.folio}*",
        *(f"{cantidad_legible(d.cantidad)} x {d.producto.nombre}" for d in venta.detalles),
        f"Total: ${venta.total:,.2f} MXN",
    ])
    enlace_whatsapp = html.escape(f"https://wa.me/?text={quote(mensaje_whatsapp)}")
    efectivo = ""
    if venta.metodo_pago in {"efectivo", "mixto"}:
        efectivo = f"<br>Efectivo recibido: ${venta.efectivo_recibido:,.2f} · Cambio: ${venta.cambio:,.2f}"
    avisos = {"cancelada": "VENTA CANCELADA", "devuelta": "VENTA DEVUELTA"}
    cancelada = f"<p class='cancelada'>{avisos[venta.estado]}</p>" if venta.estado in avisos else ""
    linea_cliente = f"<br><b>Cliente:</b> {e(venta.cliente.nombre)}" if venta.cliente else ""
    puntos = ""
    if venta.cliente and ((venta.puntos_ganados or 0) or (venta.puntos_usados or 0)):
        partes = []
        if venta.puntos_usados:
            partes.append(f"usaste {venta.puntos_usados} puntos")
        if venta.puntos_ganados:
            partes.append(f"ganaste {venta.puntos_ganados} puntos")
        puntos = f"<p class='centro'>Programa de lealtad: {' y '.join(partes)}.</p>"
    return f"""<!doctype html><html lang='es'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Ticket {e(venta.folio)}</title><style>
body{{font:14px/1.45 -apple-system,'Segoe UI',Roboto,Arial,sans-serif;max-width:420px;margin:24px auto;padding:0 16px;color:#17202a;background:#fff}}
h1{{font-size:20px;margin:0 0 4px;color:#0a6e86;text-align:center}}.centro{{text-align:center;color:#55606b;margin:0}}
hr{{border:0;border-top:1px dashed #b8c0c8;margin:14px 0}}table{{width:100%;border-collapse:collapse}}
td,th{{padding:6px 4px;border-bottom:1px solid #eceff2;text-align:left;vertical-align:top}}th{{font-size:11px;text-transform:uppercase;color:#55606b}}
.num{{text-align:right;white-space:nowrap}}.totales p{{display:flex;justify-content:space-between;margin:4px 0}}
.total{{font-size:20px;font-weight:800;border-top:2px solid #17202a;padding-top:6px}}.qr{{width:110px;display:block;margin:8px auto}}
.cancelada{{color:#b42318;font-weight:800;text-align:center;border:2px solid #b42318;padding:6px;border-radius:6px}}
.acciones{{display:flex;justify-content:center;gap:10px;margin-top:14px}}.whatsapp{{padding:10px 16px;background:#25d366;color:#0b3d22;border-radius:8px;font-weight:700;text-decoration:none}}
@media print{{.acciones{{display:none}}body{{margin:0}}}}</style></head><body>
<h1>{e(negocio["nombre"])}</h1><p class='centro'>{e(negocio["direccion"])}<br>{e(negocio["telefono"])}{f" · RFC {e(negocio['rfc'])}" if negocio.get("rfc") else ""}</p><hr>
{cancelada}<p><b>Folio:</b> {e(venta.folio)}<br><b>Fecha:</b> {fecha_mexico(venta.fecha)}<br><b>Cajero:</b> {e(venta.cajero.nombre)}{linea_cliente}</p>
<table><thead><tr><th>Cant.</th><th>Producto</th><th class='num'>Precio</th><th class='num'>Importe</th></tr></thead><tbody>{filas}</tbody></table>
<div class='totales'><p><span>Subtotal</span><span>${venta.subtotal:,.2f}</span></p>
<p><span>Descuento</span><span>-${venta.descuento:,.2f}</span></p>
<p><span>IVA ({settings.tienda_iva:.0%})</span><span>${venta.iva:,.2f}</span></p>
<p class='total'><span>TOTAL</span><span>${venta.total:,.2f}</span></p></div>
<p>Método de pago: {e(metodos.get(venta.metodo_pago, venta.metodo_pago))}{efectivo}</p>{puntos}<hr>
<p class='centro'>Verificación digital</p><img class='qr' src='data:image/svg+xml;base64,{qr_ticket(venta.folio)}' alt='Código QR de verificación del ticket'>
<p class='centro'>{e(venta.folio)}<br>{e(negocio.get("leyenda_ticket") or "¡Gracias por su compra!")}</p>
<div class="acciones"><a class="whatsapp" href="{enlace_whatsapp}" target="_blank" rel="noopener noreferrer">Compartir por WhatsApp</a></div></body></html>"""


@app.get("/api/ventas/{venta_id}/ticket", response_class=HTMLResponse)
def ticket(venta_id: int, session: Session = Depends(db), _: Usuario = Depends(usuario_actual)):
    venta = session.get(Venta, venta_id)
    if not venta:
        raise HTTPException(404, "Venta no encontrada")
    return HTMLResponse(html_ticket_venta(venta, obtener_ajustes(session)))


@app.get("/api/ventas/{venta_id}/pdf")
def ticket_pdf(venta_id: int, session: Session = Depends(db), _: Usuario = Depends(usuario_actual)):
    if HTML is None:
        raise HTTPException(503, "La generación PDF requiere las bibliotecas GTK de WeasyPrint. En Windows instala GTK3; en Railway se instala desde la imagen del servidor.")
    venta = session.get(Venta, venta_id)
    if not venta:
        raise HTTPException(404, "Venta no encontrada")
    pdf = HTML(string=html_ticket_venta(venta, obtener_ajustes(session))).write_pdf()
    return Response(content=pdf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="ticket-{venta.folio}.pdf"'})


@app.get("/api/inventario")
def inventario(session: Session = Depends(db), _: Usuario = Depends(usuario_actual)):
    productos = session.query(Producto).filter(Producto.activo.is_(True)).order_by(Producto.stock_actual).all()
    return [{"id": p.id, "codigo_barras": p.codigo_barras, "nombre": p.nombre, "stock_actual": p.stock_actual, "stock_minimo": p.stock_minimo, "unidad_medida": p.unidad_medida, "bajo_stock": p.stock_actual < p.stock_minimo, "imagen": imagen_producto(p)} for p in productos]


@app.post("/api/inventario/{producto_id}/movimientos")
def mover_inventario(producto_id: int, data: MovimientoIn, session: Session = Depends(db), usuario: Usuario = Depends(exigir_roles("admin", "supervisor"))):
    if data.tipo not in {"entrada", "salida", "ajuste", "devolucion"}:
        raise HTTPException(400, "Tipo de movimiento inválido")
    producto = session.get(Producto, producto_id)
    if not producto or not producto.activo:
        raise HTTPException(404, "Producto no encontrado")
    cantidad = Decimal(data.cantidad)
    if data.tipo == "entrada" or data.tipo == "devolucion":
        delta = cantidad
    elif data.tipo == "salida":
        delta = -cantidad
    else:
        # En un ajuste, la cantidad representa la existencia final deseada.
        delta = cantidad - producto.stock_actual
    nuevo_stock = producto.stock_actual + delta
    if nuevo_stock < 0:
        raise HTTPException(400, f"El movimiento dejaría el stock en {nuevo_stock}; revisa la cantidad")
    producto.stock_actual = nuevo_stock
    movimiento = MovimientoInventario(producto_id=producto.id, tipo=data.tipo, cantidad=delta, motivo=data.motivo.strip(), usuario_id=usuario.id)
    session.add(movimiento)
    registrar_notificacion(
        session,
        "inventario",
        f"{data.tipo.title()} de inventario · {producto.nombre} · stock {nuevo_stock}.",
    )
    registrar_auditoria(session, usuario, "inventario", f"Movimiento de {data.tipo} en {producto.nombre}: {delta} ({data.motivo.strip()}).")
    session.commit()
    session.refresh(movimiento)
    return {"id": movimiento.id, "producto_id": producto.id, "stock_anterior": nuevo_stock - delta, "stock_nuevo": nuevo_stock, "cantidad": delta, "tipo": data.tipo, "motivo": movimiento.motivo}


@app.get("/api/inventario/{producto_id}/movimientos")
def historial_inventario(producto_id: int, session: Session = Depends(db), _: Usuario = Depends(usuario_actual)):
    if not session.get(Producto, producto_id):
        raise HTTPException(404, "Producto no encontrado")
    movimientos = session.query(MovimientoInventario).filter_by(producto_id=producto_id).order_by(MovimientoInventario.fecha.desc()).limit(100).all()
    return [{"id": m.id, "tipo": m.tipo, "cantidad": m.cantidad, "motivo": m.motivo, "fecha": m.fecha, "usuario": m.usuario.nombre if m.usuario else "—"} for m in movimientos]


# ======================= Proveedores y órdenes de compra =======================

@app.get("/api/proveedores")
def listar_proveedores(
    q: str = "",
    incluir_inactivos: bool = False,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    consulta = session.query(Proveedor)
    if not incluir_inactivos:
        consulta = consulta.filter(Proveedor.activo.is_(True))
    busqueda = q.strip()[:80]
    if busqueda:
        patron = f"%{busqueda}%"
        consulta = consulta.filter(or_(Proveedor.nombre.ilike(patron), Proveedor.contacto.ilike(patron), Proveedor.email.ilike(patron)))
    proveedores = consulta.order_by(Proveedor.nombre).limit(200).all()
    return [{
        "id": p.id,
        "nombre": p.nombre,
        "contacto": p.contacto,
        "telefono": p.telefono,
        "email": p.email,
        "notas": p.notas,
        "activo": p.activo,
    } for p in proveedores]


@app.post("/api/proveedores", status_code=201)
def crear_proveedor(
    data: ProveedorIn,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    proveedor = Proveedor(**data.model_dump())
    session.add(proveedor)
    registrar_auditoria(session, usuario, "proveedor", f"Registró el proveedor {proveedor.nombre}.")
    session.commit()
    session.refresh(proveedor)
    return {"id": proveedor.id, "nombre": proveedor.nombre}


@app.put("/api/proveedores/{proveedor_id}")
def editar_proveedor(
    proveedor_id: int,
    data: ProveedorIn,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    proveedor = session.get(Proveedor, proveedor_id)
    if not proveedor:
        raise HTTPException(404, "Proveedor no encontrado")
    for clave, valor in data.model_dump().items():
        setattr(proveedor, clave, valor)
    registrar_auditoria(session, usuario, "proveedor", f"Actualizó el proveedor {proveedor.nombre}.")
    session.commit()
    return {"id": proveedor.id, "nombre": proveedor.nombre, "activo": proveedor.activo}


@app.delete("/api/proveedores/{proveedor_id}")
def desactivar_proveedor(
    proveedor_id: int,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin")),
):
    proveedor = session.get(Proveedor, proveedor_id)
    if not proveedor:
        raise HTTPException(404, "Proveedor no encontrado")
    proveedor.activo = False
    registrar_auditoria(session, usuario, "proveedor", f"Desactivó el proveedor {proveedor.nombre}.")
    session.commit()
    return {"ok": True}


@app.get("/api/ordenes-compra/sugerencia")
def sugerencia_orden_compra(
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    """Productos bajo mínimo con la cantidad sugerida para reponer el doble del mínimo."""
    productos = session.query(Producto).filter(
        Producto.activo.is_(True),
        Producto.stock_actual < Producto.stock_minimo,
    ).order_by(Producto.stock_actual).limit(200).all()
    sugerencias = []
    for p in productos:
        objetivo = Decimal(p.stock_minimo) * 2
        faltante = objetivo - Decimal(p.stock_actual)
        if faltante <= 0:
            faltante = Decimal("1")
        sugerencias.append({
            "producto_id": p.id,
            "nombre": p.nombre,
            "codigo_barras": p.codigo_barras,
            "stock_actual": p.stock_actual,
            "stock_minimo": p.stock_minimo,
            "cantidad_sugerida": faltante,
            "costo_unitario": p.precio_compra,
            "proveedor": p.proveedor,
        })
    return sugerencias


@app.get("/api/ordenes-compra")
def listar_ordenes_compra(
    limite: int = 50,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    ordenes = session.query(OrdenCompra).order_by(OrdenCompra.fecha.desc()).limit(max(1, min(limite, 200))).all()
    return [{
        "id": o.id,
        "folio": o.folio,
        "fecha": o.fecha,
        "fecha_recepcion": o.fecha_recepcion,
        "proveedor": o.proveedor.nombre,
        "usuario": o.usuario.nombre,
        "estado": o.estado,
        "total": o.total,
        "articulos": len(o.detalles),
        "notas": o.notas,
    } for o in ordenes]


@app.get("/api/ordenes-compra/{orden_id}")
def detalle_orden_compra(
    orden_id: int,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    orden = session.get(OrdenCompra, orden_id)
    if not orden:
        raise HTTPException(404, "Orden de compra no encontrada")
    return {
        "id": orden.id,
        "folio": orden.folio,
        "fecha": orden.fecha,
        "fecha_recepcion": orden.fecha_recepcion,
        "proveedor": orden.proveedor.nombre,
        "usuario": orden.usuario.nombre,
        "estado": orden.estado,
        "total": orden.total,
        "notas": orden.notas,
        "lineas": [{
            "producto_id": d.producto_id,
            "nombre": d.producto.nombre,
            "codigo_barras": d.producto.codigo_barras,
            "cantidad": d.cantidad,
            "costo_unitario": d.costo_unitario,
            "subtotal": d.subtotal,
        } for d in orden.detalles],
    }


@app.post("/api/ordenes-compra", status_code=201)
def crear_orden_compra(
    data: OrdenCompraIn,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    proveedor = session.get(Proveedor, data.proveedor_id)
    if not proveedor or not proveedor.activo:
        raise HTTPException(404, "Proveedor no encontrado o inactivo")
    cantidades: dict[int, ItemOrdenCompra] = {}
    for item in data.items:
        previo = cantidades.get(item.producto_id)
        if previo:
            previo.cantidad += item.cantidad
        else:
            cantidades[item.producto_id] = item.model_copy()
    orden = OrdenCompra(
        folio=f"OC-{datetime.now().strftime('%Y%m%d')}-{secrets.token_hex(3).upper()}",
        proveedor_id=proveedor.id,
        usuario_id=usuario.id,
        notas=data.notas.strip() if data.notas else None,
        total=Decimal("0"),
    )
    session.add(orden)
    session.flush()
    total = Decimal("0")
    for item in cantidades.values():
        producto = session.get(Producto, item.producto_id)
        if not producto or not producto.activo:
            raise HTTPException(404, f"Producto {item.producto_id} no encontrado")
        linea = dinero(item.cantidad * item.costo_unitario)
        total += linea
        orden.detalles.append(DetalleOrdenCompra(
            producto_id=producto.id,
            cantidad=item.cantidad,
            costo_unitario=item.costo_unitario,
            subtotal=linea,
        ))
    orden.total = dinero(total)
    registrar_notificacion(session, "inventario", f"Orden de compra {orden.folio} a {proveedor.nombre} · ${orden.total:.2f} MXN.")
    registrar_auditoria(session, usuario, "compra", f"Creó la orden {orden.folio} a {proveedor.nombre} por ${orden.total:,.2f}.")
    session.commit()
    return {"id": orden.id, "folio": orden.folio, "total": orden.total, "estado": orden.estado}


@app.post("/api/ordenes-compra/{orden_id}/recibir")
def recibir_orden_compra(
    orden_id: int,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    orden = session.get(OrdenCompra, orden_id)
    if not orden:
        raise HTTPException(404, "Orden de compra no encontrada")
    if orden.estado != "pendiente":
        raise HTTPException(409, "La orden ya fue recibida o cancelada")
    for detalle in orden.detalles:
        producto = session.get(Producto, detalle.producto_id)
        if not producto:
            continue
        producto.stock_actual = Decimal(producto.stock_actual) + Decimal(detalle.cantidad)
        if detalle.costo_unitario > 0:
            producto.precio_compra = detalle.costo_unitario
        session.add(MovimientoInventario(
            producto_id=producto.id,
            tipo="entrada",
            cantidad=detalle.cantidad,
            motivo=f"Recepción {orden.folio}",
            usuario_id=usuario.id,
        ))
    orden.estado = "recibida"
    orden.fecha_recepcion = datetime.now(timezone.utc)
    registrar_notificacion(session, "inventario", f"Mercancía recibida de la orden {orden.folio}.")
    registrar_auditoria(session, usuario, "compra", f"Recibió la orden {orden.folio} de {orden.proveedor.nombre}; inventario y costos actualizados.")
    session.commit()
    return {"id": orden.id, "folio": orden.folio, "estado": orden.estado}


@app.post("/api/ordenes-compra/{orden_id}/cancelar")
def cancelar_orden_compra(
    orden_id: int,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    orden = session.get(OrdenCompra, orden_id)
    if not orden:
        raise HTTPException(404, "Orden de compra no encontrada")
    if orden.estado != "pendiente":
        raise HTTPException(409, "Solo se puede cancelar una orden pendiente")
    orden.estado = "cancelada"
    registrar_auditoria(session, usuario, "compra", f"Canceló la orden {orden.folio} de {orden.proveedor.nombre}.")
    session.commit()
    return {"id": orden.id, "folio": orden.folio, "estado": orden.estado}


@app.get("/api/reportes/resumen")
def resumen(session: Session = Depends(db), _: Usuario = Depends(exigir_roles("admin", "supervisor"))):
    hoy = hoy_local()
    ventas = session.query(Venta).filter(
        Venta.fecha >= inicio_dia_local(hoy),
        Venta.fecha < inicio_dia_local(hoy + timedelta(days=1)),
        Venta.estado == "completada",
    ).order_by(Venta.fecha).all()
    return {"ventas_hoy": len(ventas), "total_hoy": sum((v.total for v in ventas), Decimal("0")), "iva_hoy": sum((v.iva for v in ventas), Decimal("0")), "bajo_stock": session.query(Producto).filter(Producto.activo.is_(True), Producto.stock_actual < Producto.stock_minimo).count(), "ultimas_ventas": [{"id": v.id, "folio": v.folio, "total": v.total, "hora": a_hora_local(v.fecha).strftime("%H:%M")} for v in ventas[-10:]]}


@app.get("/api/reportes/dashboard")
def reporte_dashboard(
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    # Ventas y pedidos se agrupan por día de Ciudad de México; los gastos guardan
    # la fecha capturada a medianoche UTC, así que se agrupan por su fecha UTC.
    hoy = hoy_local()
    fin_manana = inicio_dia_local(hoy + timedelta(days=1))
    inicio_mes = hoy.replace(day=1)
    inicio_periodo = date(hoy.year, hoy.month, 1)
    for _mes in range(5):
        inicio_periodo = (inicio_periodo - timedelta(days=1)).replace(day=1)
    inicio_periodo_dt = inicio_dia_local(inicio_periodo)
    ventas = session.query(Venta).filter(
        Venta.estado.in_(["completada", "devuelta"]),
        Venta.fecha >= inicio_periodo_dt,
        Venta.fecha < fin_manana,
    ).all()
    pedidos = session.query(Pedido).filter(
        Pedido.estado != "cancelado",
        Pedido.fecha >= inicio_periodo_dt,
        Pedido.fecha < fin_manana,
    ).all()
    gastos = session.query(Gasto).filter(
        Gasto.fecha >= datetime.combine(inicio_periodo, datetime.min.time(), tzinfo=timezone.utc),
        Gasto.fecha < datetime.combine(hoy + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc),
    ).all()

    def dia_local(fecha: datetime) -> date:
        return a_hora_local(fecha).date()

    def dia_gasto(fecha: datetime) -> date:
        return (fecha.astimezone(timezone.utc) if fecha.tzinfo else fecha).date()

    inicio_dias = hoy - timedelta(days=29)
    totales_dia: dict[str, Decimal] = {}
    for venta in ventas:
        dia = dia_local(venta.fecha)
        if dia >= inicio_dias:
            clave = dia.isoformat()
            totales_dia[clave] = totales_dia.get(clave, Decimal("0")) + venta.total

    def clave_mes(dia: date) -> str:
        return dia.strftime("%Y-%m")

    meses: list[str] = []
    cursor_mes = inicio_periodo
    while cursor_mes <= hoy.replace(day=1):
        meses.append(cursor_mes.strftime("%Y-%m"))
        siguiente = cursor_mes.replace(day=28) + timedelta(days=4)
        cursor_mes = siguiente.replace(day=1)
    ventas_mes: dict[str, Decimal] = {mes: Decimal("0") for mes in meses}
    gastos_mes: dict[str, Decimal] = {mes: Decimal("0") for mes in meses}
    for venta in ventas:
        mes = clave_mes(dia_local(venta.fecha))
        if mes in ventas_mes:
            ventas_mes[mes] += venta.total
    for gasto in gastos:
        mes = clave_mes(dia_gasto(gasto.fecha))
        if mes in gastos_mes:
            gastos_mes[mes] += gasto.monto

    ventas_hoy = [v for v in ventas if dia_local(v.fecha) == hoy]
    ventas_del_mes = [v for v in ventas if dia_local(v.fecha) >= inicio_mes]
    gastos_hoy = [g for g in gastos if dia_gasto(g.fecha) == hoy]
    gastos_del_mes = [g for g in gastos if dia_gasto(g.fecha) >= inicio_mes]
    pedidos_hoy = [p for p in pedidos if dia_local(p.fecha) == hoy]
    pedidos_del_mes = [p for p in pedidos if dia_local(p.fecha) >= inicio_mes]
    pedidos_pendientes = sum(1 for p in pedidos if p.estado == "pendiente")
    productos_top = session.query(
        Producto.nombre,
        func.sum(DetalleVenta.cantidad).label("unidades"),
        func.sum(DetalleVenta.subtotal).label("importe"),
    ).join(DetalleVenta, DetalleVenta.producto_id == Producto.id).join(
        Venta, Venta.id == DetalleVenta.venta_id
    ).filter(
        Venta.estado == "completada",
        Venta.fecha >= inicio_dia_local(inicio_dias),
        Venta.fecha < fin_manana,
    ).group_by(Producto.id, Producto.nombre).order_by(
        func.sum(DetalleVenta.cantidad).desc()
    ).limit(5).all()

    ultimas_ventas = sorted(ventas, key=lambda venta: venta.fecha, reverse=True)[:8]
    clientes_recientes = session.query(Cliente).order_by(Cliente.id.desc()).limit(8).all()
    productos_activos = session.query(Producto).filter(Producto.activo.is_(True)).all()

    def costo_ventas(inicio: datetime) -> Decimal:
        """Costo estimado de lo vendido (al precio de compra vigente del producto)."""
        valor = session.query(func.sum(DetalleVenta.cantidad * Producto.precio_compra)).join(
            Producto, Producto.id == DetalleVenta.producto_id
        ).join(Venta, Venta.id == DetalleVenta.venta_id).filter(
            Venta.estado.in_(["completada", "devuelta"]),
            Venta.fecha >= inicio,
            Venta.fecha < fin_manana,
        ).scalar()
        return dinero(Decimal(str(valor or 0)))

    devoluciones_hoy = session.query(func.coalesce(func.sum(Devolucion.monto), 0)).filter(
        Devolucion.fecha >= inicio_dia_local(hoy),
        Devolucion.fecha < fin_manana,
    ).scalar()
    ordenes_pendientes = session.query(OrdenCompra).filter_by(estado="pendiente").count()

    venta_neta_hoy = sum((v.subtotal - v.descuento for v in ventas_hoy), Decimal("0"))
    venta_neta_mes = sum((v.subtotal - v.descuento for v in ventas_del_mes), Decimal("0"))
    ingresos_hoy = sum((v.total for v in ventas_hoy), Decimal("0"))

    return {
        "hoy": {
            "ventas": len(ventas_hoy),
            "ingresos": ingresos_hoy,
            "gastos": sum((g.monto for g in gastos_hoy), Decimal("0")),
            "pedidos_web": len(pedidos_hoy),
            "utilidad": dinero(venta_neta_hoy - costo_ventas(inicio_dia_local(hoy))),
            "ticket_promedio": dinero(ingresos_hoy / len(ventas_hoy)) if ventas_hoy else Decimal("0.00"),
            "devoluciones": dinero(Decimal(str(devoluciones_hoy or 0))),
        },
        "mes": {
            "ventas": len(ventas_del_mes),
            "ingresos": sum((v.total for v in ventas_del_mes), Decimal("0")),
            "gastos": sum((g.monto for g in gastos_del_mes), Decimal("0")),
            "utilidad": dinero(venta_neta_mes - costo_ventas(inicio_dia_local(inicio_mes))),
            "pedidos_web": len(pedidos_del_mes),
            "pedidos_web_solicitado": sum(
                (p.total for p in pedidos_del_mes), Decimal("0")
            ),
            "neto": dinero(sum((v.total for v in ventas_del_mes), Decimal("0"))
            - sum((g.monto for g in gastos_del_mes), Decimal("0"))),
        },
        "pedidos_pendientes": pedidos_pendientes,
        "ordenes_pendientes": ordenes_pendientes,
        "clientes": {
            "total": session.query(Cliente).count(),
            "con_correo": session.query(Cliente).filter(
                Cliente.email.is_not(None), Cliente.email != ""
            ).count(),
            "con_telefono": session.query(Cliente).filter(
                Cliente.telefono.is_not(None), Cliente.telefono != ""
            ).count(),
        },
        "inventario": {
            "productos": len(productos_activos),
            "unidades": sum((p.stock_actual for p in productos_activos), Decimal("0")),
            "bajo_stock": sum(
                1 for p in productos_activos if p.stock_actual < p.stock_minimo
            ),
            "valor_costo": dinero(sum(
                (p.stock_actual * p.precio_compra for p in productos_activos),
                Decimal("0"),
            )),
        },
        "dias": [
            {
                "fecha": (inicio_dias + timedelta(days=offset)).isoformat(),
                "ingresos": totales_dia.get(
                    (inicio_dias + timedelta(days=offset)).isoformat(), Decimal("0")
                ),
            }
            for offset in range(30)
        ],
        "meses": [
            {
                "mes": mes,
                "ingresos": ventas_mes[mes],
                "gastos": gastos_mes[mes],
            }
            for mes in meses
        ],
        "productos_top": [
            {"nombre": nombre, "unidades": unidades, "importe": importe}
            for nombre, unidades, importe in productos_top
        ],
        "ultimas_ventas": [
            {
                "id": v.id,
                "folio": v.folio,
                "total": v.total,
                "hora": a_hora_local(v.fecha).strftime("%H:%M"),
                "cliente": "No vinculado",
            }
            for v in ultimas_ventas
        ],
        "pedidos_recientes": [
            {
                "folio": p.folio,
                "fecha": p.fecha,
                "cliente": p.cliente_nombre,
                "correo": p.cliente_email,
                "telefono": p.cliente_telefono,
                "total": p.total,
                "estado": p.estado,
            }
            for p in session.query(Pedido).order_by(Pedido.fecha.desc()).limit(8).all()
        ],
        "clientes_recientes": [
            {"nombre": c.nombre, "correo": c.email, "telefono": c.telefono}
            for c in clientes_recientes
        ],
        "gastos_recientes": [
            {
                "id": g.id,
                "concepto": g.concepto,
                "categoria": g.categoria,
                "monto": g.monto,
                "fecha": g.fecha,
                "metodo_pago": g.metodo_pago,
                "usuario": g.usuario.nombre if g.usuario else "—",
            }
            for g in session.query(Gasto).order_by(Gasto.fecha.desc()).limit(8).all()
        ],
    }


@app.get("/api/gastos")
def listar_gastos(
    desde: Optional[date] = None,
    hasta: Optional[date] = None,
    limite: int = 100,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    if desde and hasta and desde > hasta:
        raise HTTPException(400, "La fecha inicial no puede ser posterior a la final")
    consulta = session.query(Gasto)
    if desde:
        consulta = consulta.filter(
            Gasto.fecha >= datetime.combine(desde, datetime.min.time(), tzinfo=timezone.utc)
        )
    if hasta:
        consulta = consulta.filter(
            Gasto.fecha < datetime.combine(hasta + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc)
        )
    return [
        {
            "id": g.id,
            "concepto": g.concepto,
            "categoria": g.categoria,
            "monto": g.monto,
            "fecha": g.fecha,
            "metodo_pago": g.metodo_pago,
            "notas": g.notas,
            "usuario": g.usuario.nombre if g.usuario else "—",
        }
        for g in consulta.order_by(Gasto.fecha.desc()).limit(min(max(limite, 1), 200)).all()
    ]


@app.post("/api/gastos", status_code=201)
def registrar_gasto(
    data: GastoIn,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    concepto = data.concepto.strip()
    categoria = data.categoria.strip()
    metodo_pago = data.metodo_pago.strip()
    if len(concepto) < 2 or len(categoria) < 2 or len(metodo_pago) < 2:
        raise HTTPException(422, "Concepto, categoría y método de pago son obligatorios")
    gasto = Gasto(
        concepto=concepto,
        categoria=categoria,
        monto=data.monto,
        metodo_pago=metodo_pago,
        fecha=datetime.combine(data.fecha, datetime.min.time(), tzinfo=timezone.utc),
        notas=data.notas.strip() if data.notas else None,
        usuario_id=usuario.id,
    )
    session.add(gasto)
    registrar_notificacion(
        session,
        "gasto",
        f"Gasto registrado · {gasto.concepto} · ${gasto.monto}.",
    )
    registrar_auditoria(session, usuario, "gasto", f"Registró el gasto {gasto.concepto} por ${gasto.monto:,.2f} ({gasto.categoria}).")
    session.commit()
    session.refresh(gasto)
    return {
        "id": gasto.id,
        "concepto": gasto.concepto,
        "categoria": gasto.categoria,
        "monto": gasto.monto,
        "fecha": gasto.fecha,
    }


@app.get("/api/reportes/inventario.csv")
def exportar_inventario(session: Session = Depends(db), _: Usuario = Depends(exigir_roles("admin", "supervisor"))):
    salida = io.StringIO()
    escritor = csv.writer(salida)
    escritor.writerow(["codigo_barras", "nombre", "categoria", "stock_actual", "stock_minimo", "precio_venta"])
    for p in session.query(Producto).filter_by(activo=True).all():
        escritor.writerow([p.codigo_barras, p.nombre, p.categoria or "", p.stock_actual, p.stock_minimo, p.precio_venta])
    return StreamingResponse(iter([salida.getvalue().encode("utf-8-sig")]), media_type="text/csv", headers={"Content-Disposition": "attachment; filename=inventario.csv"})


@app.get("/api/reportes/ventas.csv")
def exportar_ventas(
    desde: Optional[date] = None,
    hasta: Optional[date] = None,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    desde = desde or hoy_local()
    hasta = hasta or desde
    if desde > hasta:
        raise HTTPException(400, "La fecha inicial no puede ser posterior a la final")
    if (hasta - desde).days > 366:
        raise HTTPException(400, "El rango máximo del reporte es de un año")
    ventas = session.query(Venta).filter(
        Venta.fecha >= inicio_dia_local(desde),
        Venta.fecha < inicio_dia_local(hasta + timedelta(days=1)),
    ).order_by(Venta.fecha).all()
    salida = io.StringIO()
    escritor = csv.writer(salida)
    escritor.writerow(["folio", "fecha", "cajero", "metodo_pago", "subtotal", "descuento", "iva", "total", "estado"])
    for v in ventas:
        escritor.writerow([v.folio, fecha_mexico(v.fecha), v.cajero.nombre, v.metodo_pago, v.subtotal, v.descuento, v.iva, v.total, v.estado])
    nombre = f"ventas-{desde.isoformat()}-a-{hasta.isoformat()}.csv"
    return StreamingResponse(iter([salida.getvalue().encode("utf-8-sig")]), media_type="text/csv", headers={"Content-Disposition": f"attachment; filename={nombre}"})


@app.get("/api/reportes/clientes.csv")
def exportar_clientes(session: Session = Depends(db), _: Usuario = Depends(exigir_roles("admin", "supervisor"))):
    salida = io.StringIO()
    escritor = csv.writer(salida)
    escritor.writerow(["nombre", "email", "telefono", "direccion"])
    for c in session.query(Cliente).order_by(Cliente.nombre).all():
        escritor.writerow([c.nombre, c.email or "", c.telefono or "", c.direccion or ""])
    return StreamingResponse(iter([salida.getvalue().encode("utf-8-sig")]), media_type="text/csv", headers={"Content-Disposition": "attachment; filename=clientes.csv"})


@app.get("/api/reportes/ventas")
def reporte_ventas(
    desde: Optional[date] = None,
    hasta: Optional[date] = None,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    desde = desde or hoy_local()
    hasta = hasta or desde
    if desde > hasta:
        raise HTTPException(400, "La fecha inicial no puede ser posterior a la final")
    if (hasta - desde).days > 366:
        raise HTTPException(400, "El rango máximo del reporte es de un año")
    ventas = session.query(Venta).filter(
        Venta.fecha >= inicio_dia_local(desde),
        Venta.fecha < inicio_dia_local(hasta + timedelta(days=1)),
    ).order_by(Venta.fecha.desc()).all()
    completadas = [v for v in ventas if v.estado == "completada"]
    por_metodo: dict[str, dict[str, object]] = {}
    for venta in completadas:
        fila = por_metodo.setdefault(venta.metodo_pago, {"metodo_pago": venta.metodo_pago, "ventas": 0, "total": Decimal("0")})
        fila["ventas"] += 1
        fila["total"] += venta.total
    return {
        "desde": desde,
        "hasta": hasta,
        "ventas": len(completadas),
        "canceladas": len(ventas) - len(completadas),
        "subtotal": sum((v.subtotal for v in completadas), Decimal("0")),
        "descuento": sum((v.descuento for v in completadas), Decimal("0")),
        "iva": sum((v.iva for v in completadas), Decimal("0")),
        "total": sum((v.total for v in completadas), Decimal("0")),
        "ticket_promedio": dinero(sum((v.total for v in completadas), Decimal("0")) / len(completadas)) if completadas else Decimal("0.00"),
        "por_metodo": sorted(por_metodo.values(), key=lambda fila: fila["total"], reverse=True),
        "detalle": [{"id": v.id, "folio": v.folio, "fecha": v.fecha, "total": v.total, "metodo_pago": v.metodo_pago, "cajero": v.cajero.nombre, "estado": v.estado} for v in ventas[:500]],
    }


@app.get("/api/reportes/productos-mas-vendidos")
def productos_mas_vendidos(
    limite: int = 10,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    filas = session.query(
        Producto.id,
        Producto.nombre,
        func.sum(DetalleVenta.cantidad).label("cantidad"),
        func.sum(DetalleVenta.subtotal).label("importe"),
    ).join(DetalleVenta, DetalleVenta.producto_id == Producto.id).join(
        Venta, Venta.id == DetalleVenta.venta_id
    ).filter(Venta.estado == "completada").group_by(
        Producto.id, Producto.nombre
    ).order_by(func.sum(DetalleVenta.cantidad).desc()).limit(max(1, min(limite, 100))).all()
    return [{"producto_id": id_, "nombre": nombre, "cantidad": cantidad, "importe": importe} for id_, nombre, cantidad, importe in filas]


@app.get("/api/reportes/ventas-por-cajero")
def ventas_por_cajero(
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    filas = session.query(
        Usuario.id,
        Usuario.nombre,
        func.count(Venta.id).label("ventas"),
        func.sum(Venta.total).label("total"),
    ).join(Venta, Venta.cajero_id == Usuario.id).filter(
        Venta.estado == "completada"
    ).group_by(Usuario.id, Usuario.nombre).order_by(func.sum(Venta.total).desc()).all()
    return [{"usuario_id": id_, "nombre": nombre, "ventas": ventas, "total": total or Decimal("0")} for id_, nombre, ventas, total in filas]


@app.get("/verificar/{folio}", response_class=HTMLResponse)
def verificar_ticket(folio: str, session: Session = Depends(db)):
    venta = session.query(Venta).filter_by(folio=folio).first()
    if not venta:
        raise HTTPException(404, "Ticket no encontrado")
    estado = "Válido" if venta.estado == "completada" else html.escape(venta.estado.capitalize())
    folio = html.escape(venta.folio)
    return HTMLResponse(
        f"""<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Verificación {folio}</title><body style="font-family:Arial;max-width:560px;margin:40px auto;padding:20px;color:#17202a">
        <h1 style="color:#078dad">{html.escape(obtener_ajustes(session)["nombre"])}</h1><h2>Ticket {folio}</h2>
        <p><b>Estado:</b> {estado}<br><b>Fecha:</b> {fecha_mexico(venta.fecha)}<br><b>Total:</b> ${venta.total:,.2f}</p>
        <p>Este comprobante fue generado por el sistema POS.</p></body></html>"""
    )


@app.get("/api/configuracion")
def configuracion(session: Session = Depends(db), _: Usuario = Depends(usuario_actual)):
    negocio = obtener_ajustes(session)
    return {"nombre": negocio["nombre"], "direccion": negocio["direccion"], "telefono": negocio["telefono"], "rfc": negocio["rfc"], "moneda": settings.tienda_moneda, "iva": settings.tienda_iva}


@app.get("/api/ajustes")
def leer_ajustes(session: Session = Depends(db), _: Usuario = Depends(exigir_roles("admin", "supervisor"))):
    return obtener_ajustes(session)


@app.put("/api/ajustes")
def guardar_ajustes(
    data: AjustesIn,
    session: Session = Depends(db),
    usuario: Usuario = Depends(exigir_roles("admin")),
):
    for clave, valor in data.model_dump().items():
        ajuste = session.get(Ajuste, clave)
        if ajuste:
            ajuste.valor = valor
        else:
            session.add(Ajuste(clave=clave, valor=valor))
    registrar_auditoria(session, usuario, "ajustes", f"Actualizó los datos del negocio ({data.nombre}).")
    session.commit()
    return obtener_ajustes(session)


@app.get("/api/auditoria")
def listar_auditoria(
    accion: str = "",
    limite: int = 100,
    session: Session = Depends(db),
    _: Usuario = Depends(exigir_roles("admin", "supervisor")),
):
    consulta = session.query(Auditoria)
    if accion.strip():
        consulta = consulta.filter(Auditoria.accion == accion.strip())
    registros = consulta.order_by(Auditoria.fecha.desc()).limit(max(1, min(limite, 500))).all()
    return [
        {
            "id": r.id,
            "fecha": r.fecha,
            "usuario": r.usuario_nombre,
            "accion": r.accion,
            "detalle": r.detalle,
        }
        for r in registros
    ]


def validar_pos_api_key(x_api_key: str = Header(default="")) -> bool:
    if not settings.pos_api_key:
        raise HTTPException(503, "La API requiere configurar POS_API_KEY en el servidor")
    if not secrets.compare_digest(
        settings.pos_api_key.encode("utf-8"),
        x_api_key.encode("utf-8"),
    ):
        raise HTTPException(401, "API key inválida")
    return True


@app.get("/api/externo/resumen")
def resumen_externo(
    session: Session = Depends(db),
    _: bool = Depends(validar_pos_api_key),
):
    """Resumen de solo lectura para tableros externos (J.O.S. / Telegram)."""
    hoy = hoy_local()
    inicio_hoy = inicio_dia_local(hoy)
    inicio_ayer = inicio_dia_local(hoy - timedelta(days=1))
    inicio_semana = inicio_dia_local(hoy - timedelta(days=6))

    def totales(desde: datetime, hasta: Optional[datetime] = None) -> tuple[Decimal, int]:
        consulta = session.query(func.coalesce(func.sum(Venta.total), 0), func.count(Venta.id)).filter(
            Venta.estado == "completada", Venta.fecha >= desde
        )
        if hasta is not None:
            consulta = consulta.filter(Venta.fecha < hasta)
        total, cantidad = consulta.one()
        return dinero(Decimal(total or 0)), int(cantidad or 0)

    total_hoy, ventas_hoy = totales(inicio_hoy)
    total_ayer, ventas_ayer = totales(inicio_ayer, inicio_hoy)
    total_semana, ventas_semana = totales(inicio_semana)
    por_metodo = [
        {"metodo": metodo, "total": float(dinero(Decimal(total or 0))), "ventas": int(n)}
        for metodo, total, n in session.query(Venta.metodo_pago, func.sum(Venta.total), func.count(Venta.id))
        .filter(Venta.estado == "completada", Venta.fecha >= inicio_hoy)
        .group_by(Venta.metodo_pago)
        .all()
    ]
    top = [
        {"producto": nombre, "cantidad": float(cantidad or 0), "total": float(dinero(Decimal(total or 0)))}
        for nombre, cantidad, total in session.query(Producto.nombre, func.sum(DetalleVenta.cantidad), func.sum(DetalleVenta.subtotal))
        .join(DetalleVenta, DetalleVenta.producto_id == Producto.id)
        .join(Venta, Venta.id == DetalleVenta.venta_id)
        .filter(Venta.estado == "completada", Venta.fecha >= inicio_semana)
        .group_by(Producto.nombre)
        .order_by(func.sum(DetalleVenta.subtotal).desc())
        .limit(5)
        .all()
    ]
    stock_bajo = [
        {"producto": p.nombre, "stock": float(p.stock_actual), "minimo": float(p.stock_minimo), "unidad": p.unidad_medida}
        for p in session.query(Producto)
        .filter(Producto.activo.is_(True), Producto.stock_minimo > 0, Producto.stock_actual <= Producto.stock_minimo)
        .order_by((Producto.stock_actual - Producto.stock_minimo).asc())
        .limit(10)
        .all()
    ]
    sin_simulacion = or_(Pedido.notas.is_(None), ~Pedido.notas.startswith(SIMULACION_PREFIX))
    pedidos_pendientes = session.query(func.count(Pedido.id)).filter(
        Pedido.estado.in_(("pendiente", "confirmado", "en_camino")), sin_simulacion
    ).scalar() or 0
    caja = session.query(Caja).filter(Caja.fecha_cierre.is_(None)).order_by(Caja.id.desc()).first()
    return {
        "tienda": settings.tienda_nombre,
        "fecha": hoy.isoformat(),
        "hoy": {"total": float(total_hoy), "ventas": ventas_hoy, "ticket_promedio": float(dinero(total_hoy / ventas_hoy)) if ventas_hoy else 0.0},
        "ayer": {"total": float(total_ayer), "ventas": ventas_ayer},
        "semana": {"total": float(total_semana), "ventas": ventas_semana},
        "por_metodo_hoy": por_metodo,
        "mas_vendidos_semana": top,
        "stock_bajo": stock_bajo,
        "pedidos_pendientes": int(pedidos_pendientes),
        "caja_abierta": caja is not None,
    }


def usuario_api(session: Session) -> Usuario:
    usuario = session.query(Usuario).filter_by(
        email=settings.admin_email.strip().lower(),
        activo=True,
    ).first()
    if not usuario:
        raise HTTPException(503, "No hay un usuario administrador activo para operar la API")
    return usuario


def inicio_fin_hoy_mexico() -> tuple[datetime, datetime]:
    hoy_mexico = datetime.now(ZoneInfo("America/Mexico_City")).date()
    inicio_local = datetime.combine(hoy_mexico, datetime.min.time(), tzinfo=ZoneInfo("America/Mexico_City"))
    fin_local = inicio_local + timedelta(days=1)
    return (
        inicio_local.astimezone(timezone.utc).replace(tzinfo=None),
        fin_local.astimezone(timezone.utc).replace(tzinfo=None),
    )


@app.get("/productos", response_model=list[ProductoOut])
def api_productos(
    q: str = "",
    session: Session = Depends(db),
    _: bool = Depends(validar_pos_api_key),
):
    consulta = session.query(Producto).filter(Producto.activo.is_(True))
    if q.strip():
        patron = f"%{q.strip()[:100]}%"
        consulta = consulta.filter(or_(
            Producto.nombre.ilike(patron),
            Producto.codigo_barras.ilike(patron),
        ))
    return consulta.order_by(Producto.nombre).limit(500).all()


@app.post("/productos", response_model=ProductoOut)
def api_crear_producto(
    data: ProductoIn,
    session: Session = Depends(db),
    _: bool = Depends(validar_pos_api_key),
):
    return crear_producto(data, session, usuario_api(session))


@app.put("/productos/{producto_id}", response_model=ProductoOut)
def api_editar_producto(
    producto_id: int,
    data: ProductoIn,
    session: Session = Depends(db),
    _: bool = Depends(validar_pos_api_key),
):
    return editar_producto(producto_id, data, session, usuario_api(session))


@app.delete("/productos/{producto_id}")
def api_eliminar_producto(
    producto_id: int,
    session: Session = Depends(db),
    _: bool = Depends(validar_pos_api_key),
):
    return eliminar_producto(producto_id, session, usuario_api(session))


@app.get("/clientes")
def api_clientes(
    q: str = "",
    limite: int = 100,
    offset: int = 0,
    session: Session = Depends(db),
    _: bool = Depends(validar_pos_api_key),
):
    consulta = session.query(Cliente)
    if q.strip():
        patron = f"%{q.strip()[:100]}%"
        consulta = consulta.filter(or_(
            Cliente.nombre.ilike(patron),
            Cliente.email.ilike(patron),
            Cliente.telefono.ilike(patron),
            Cliente.rfc.ilike(patron),
        ))
    limite = max(1, min(limite, 200))
    offset = max(0, offset)
    total = consulta.count()
    filas = consulta.order_by(Cliente.nombre).offset(offset).limit(limite).all()
    return {
        "total": total,
        "limite": limite,
        "offset": offset,
        "clientes": [{
            "id": cliente.id,
            "nombre": cliente.nombre,
            "correo": cliente.email,
            "direccion": cliente.direccion,
            "telefono": cliente.telefono,
            "rfc": cliente.rfc,
            "curp": cliente.curp,
            "fecha_nacimiento": cliente.fecha_nacimiento,
        } for cliente in filas],
    }


@app.post("/clientes", status_code=201)
def api_crear_cliente(
    data: ClienteApiIn,
    session: Session = Depends(db),
    _: bool = Depends(validar_pos_api_key),
):
    if session.query(Cliente).filter_by(email=data.email).first():
        raise HTTPException(409, "El correo ya está registrado")
    cliente = Cliente(**data.model_dump(), es_prueba=False)
    session.add(cliente)
    registrar_notificacion(session, "registro", f"Cliente registrado: {cliente.nombre}.")
    session.commit()
    session.refresh(cliente)
    return {"id": cliente.id, "nombre": cliente.nombre, "correo": cliente.email}


@app.put("/clientes/{cliente_id}")
def api_editar_cliente(
    cliente_id: int,
    data: ClienteApiIn,
    session: Session = Depends(db),
    _: bool = Depends(validar_pos_api_key),
):
    cliente = session.get(Cliente, cliente_id)
    if not cliente:
        raise HTTPException(404, "Cliente no encontrado")
    duplicado = session.query(Cliente).filter(
        Cliente.email == data.email,
        Cliente.id != cliente_id,
    ).first()
    if duplicado:
        raise HTTPException(409, "El correo ya está registrado")
    for campo, valor in data.model_dump().items():
        setattr(cliente, campo, valor)
    registrar_notificacion(session, "registro", f"Cliente actualizado: {cliente.nombre}.")
    session.commit()
    return {"id": cliente.id, "nombre": cliente.nombre, "correo": cliente.email}


@app.delete("/clientes/{cliente_id}")
def api_eliminar_cliente(
    cliente_id: int,
    session: Session = Depends(db),
    _: bool = Depends(validar_pos_api_key),
):
    cliente = session.get(Cliente, cliente_id)
    if not cliente:
        raise HTTPException(404, "Cliente no encontrado")
    if session.query(Pedido.id).filter_by(cliente_email=cliente.email).first():
        raise HTTPException(409, "No se puede borrar un cliente con historial de compras")
    session.delete(cliente)
    registrar_notificacion(session, "registro", f"Cliente eliminado: {cliente.nombre}.")
    session.commit()
    return {"eliminado": True}


@app.post("/venta")
def api_venta(
    data: VentaIn,
    session: Session = Depends(db),
    _: bool = Depends(validar_pos_api_key),
):
    return crear_venta(data, session, usuario_api(session))


@app.get("/ventas/hoy")
def api_ventas_hoy(
    session: Session = Depends(db),
    _: bool = Depends(validar_pos_api_key),
):
    inicio, fin = inicio_fin_hoy_mexico()
    ventas = session.query(Venta).filter(
        Venta.fecha >= inicio,
        Venta.fecha < fin,
        Venta.estado == "completada",
    ).order_by(Venta.fecha.desc()).all()
    return {
        "fecha": datetime.now(ZoneInfo("America/Mexico_City")).date().isoformat(),
        "cantidad": len(ventas),
        "total": sum((venta.total for venta in ventas), Decimal("0")),
        "ventas": [{
            "id": venta.id,
            "folio": venta.folio,
            "fecha": venta.fecha,
            "total": venta.total,
            "metodo_pago": venta.metodo_pago,
            "cajero": venta.cajero.nombre,
        } for venta in ventas],
    }


@app.get("/reportes")
def api_reportes(
    session: Session = Depends(db),
    _: bool = Depends(validar_pos_api_key),
):
    _, manana_inicio = inicio_fin_hoy_mexico()
    ahora_local = datetime.now(ZoneInfo("America/Mexico_City"))
    mes_local = ahora_local.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    semana_local = ahora_local - timedelta(days=ahora_local.weekday())
    semana_local = semana_local.replace(hour=0, minute=0, second=0, microsecond=0)

    def total_ventas(desde_local: datetime, hasta_utc: datetime | None = None):
        desde_utc = desde_local.astimezone(timezone.utc).replace(tzinfo=None)
        consulta = session.query(func.coalesce(func.sum(Venta.total), 0)).filter(
            Venta.fecha >= desde_utc,
            Venta.estado == "completada",
        )
        if hasta_utc:
            consulta = consulta.filter(Venta.fecha < hasta_utc)
        return consulta.scalar()

    top_productos = session.query(
        Producto.nombre,
        func.sum(DetalleVenta.cantidad).label("unidades"),
        func.sum(DetalleVenta.subtotal).label("importe"),
    ).join(
        DetalleVenta, DetalleVenta.producto_id == Producto.id
    ).join(
        Venta, Venta.id == DetalleVenta.venta_id
    ).filter(
        Venta.estado == "completada",
    ).group_by(
        Producto.id, Producto.nombre,
    ).order_by(
        func.sum(DetalleVenta.cantidad).desc(),
    ).limit(10).all()
    return {
        "hoy": total_ventas(datetime.combine(ahora_local.date(), datetime.min.time(), tzinfo=ZoneInfo("America/Mexico_City")), manana_inicio),
        "semana": total_ventas(semana_local),
        "mes": total_ventas(mes_local),
        "top_productos": [
            {"producto": nombre, "unidades": unidades, "importe": importe}
            for nombre, unidades, importe in top_productos
        ],
    }
