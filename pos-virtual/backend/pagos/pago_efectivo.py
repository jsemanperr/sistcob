"""Módulo de pago en efectivo.

Calcula el cambio con aritmética decimal exacta y valida que el dinero
entregado no sea menor al total a cobrar.
"""
from __future__ import annotations

from decimal import Decimal
from typing import Any

from .pago_base import Pago


class PagoEfectivo(Pago):
    """Representa un pago realizado en efectivo."""

    metodo = "Efectivo"

    def __init__(self, monto_total: Any, recibido: Any):
        super().__init__(monto_total)
        self.recibido = recibido  # se valida en procesar() para devolver un resultado y no una excepción

    def procesar(self, monto: Any = None) -> dict[str, Any]:
        """Procesa el pago. ``monto`` (opcional) es el efectivo entregado."""
        cero = Decimal("0.00")
        try:
            recibido = self.validar_monto(monto if monto is not None else self.recibido)
        except ValueError as exc:
            return self._rechazo(str(exc), monto=cero, recibido=cero, cambio=cero)

        if recibido < self.monto_total:
            faltante = self.monto_total - recibido
            return self._rechazo(
                f"Efectivo insuficiente: faltan {faltante:.2f} MXN.",
                recibido=recibido,
                cambio=cero,
                faltante=faltante,
            )

        cambio = recibido - self.monto_total
        return self._resultado(
            True,
            self.monto_total,
            f"Pago recibido. Cambio: {cambio:.2f} MXN.",
            recibido=recibido,
            cambio=cambio,
        )
