"""Base abstracta para el sistema de pagos del POS Virtual.

Define la interfaz común para todas las formas de cobro, centraliza el
registro del historial y la conversión segura de montos a ``Decimal``
(nunca ``float``) redondeados a centavos.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

CENTAVO = Decimal("0.01")
MONTO_MAXIMO = Decimal("10000000")  # límite de cordura por operación


def a_decimal(valor: Any, campo: str = "monto") -> Decimal:
    """Convierte ``valor`` a Decimal con 2 decimales o lanza ValueError.

    Los ``float`` se convierten a través de ``str`` para no arrastrar errores
    binarios (``0.1 + 0.2``). Se rechazan NaN, infinito, booleanos y texto no
    numérico.
    """
    if valor is None or isinstance(valor, bool):
        raise ValueError(f"El {campo} es requerido.")
    try:
        dec = valor if isinstance(valor, Decimal) else Decimal(str(valor).strip())
    except (InvalidOperation, ValueError):
        raise ValueError(f"El {campo} no es un número válido.") from None
    if not dec.is_finite():
        raise ValueError(f"El {campo} no es un número válido.")
    return dec.quantize(CENTAVO, rounding=ROUND_HALF_UP)


def a_centavos(valor: Decimal) -> int:
    return int((valor * 100).to_integral_value(rounding=ROUND_HALF_UP))


def desde_centavos(centavos: int) -> Decimal:
    return (Decimal(int(centavos)) / 100).quantize(CENTAVO)


class Pago(ABC):
    """Clase abstracta base para cualquier método de pago."""

    metodo: str = "Pago"

    def __init__(self, monto_total: Any):
        self.monto_total = self.validar_monto(monto_total, permitir_cero=False)
        self._historial: list[dict[str, Any]] = []

    @abstractmethod
    def procesar(self, monto: Any = None) -> dict[str, Any]:
        """Procesa el pago y devuelve un diccionario con el resultado."""
        raise NotImplementedError("La subclase debe implementar procesar().")

    # ------------------------------------------------------------------ util
    def _resultado(self, exito: bool, monto: Decimal, mensaje: str, **extra: Any) -> dict[str, Any]:
        resultado: dict[str, Any] = {
            "exito": exito,
            "metodo": self.metodo,
            "monto": monto,
            "mensaje": mensaje,
        }
        resultado.update(extra)
        self.registrar(monto, "aprobado" if exito else "rechazado", self.metodo, mensaje)
        return resultado

    def _rechazo(self, mensaje: str, monto: Decimal | None = None, **extra: Any) -> dict[str, Any]:
        return self._resultado(False, monto if monto is not None else self.monto_total, mensaje, **extra)

    def registrar(
        self,
        monto: Any,
        estado: str,
        metodo: str,
        detalle: str | None = None,
    ) -> dict[str, Any]:
        """Agrega la transacción al historial privado de la instancia."""
        registro = {
            "monto": a_decimal(monto),
            "estado": estado,
            "metodo": metodo,
            "detalle": detalle or "Sin detalle",
            "fecha": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        }
        self._historial.append(registro)
        return registro

    def ver_historial(self) -> list[dict[str, Any]]:
        """Devuelve una copia del historial protegido."""
        return [registro.copy() for registro in self._historial]

    @staticmethod
    def validar_monto(monto: Any, permitir_cero: bool = True) -> Decimal:
        """Valida que el monto sea numérico, finito, no negativo y razonable."""
        if monto is None:
            raise ValueError("El monto no puede ser nulo.")
        valor = a_decimal(monto)
        if valor < 0:
            raise ValueError("El monto no puede ser negativo.")
        if not permitir_cero and valor == 0:
            raise ValueError("El monto debe ser mayor a cero.")
        if valor > MONTO_MAXIMO:
            raise ValueError("El monto excede el máximo permitido.")
        return valor

    def _importe(self, monto: Any) -> Decimal:
        """Importe a cobrar: por defecto el total; si se indica debe coincidir."""
        if monto is None:
            return self.monto_total
        importe = self.validar_monto(monto, permitir_cero=False)
        if importe != self.monto_total:
            raise ValueError("El importe no coincide con el total de la venta.")
        return importe
