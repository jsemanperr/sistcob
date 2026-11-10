"""Módulo de pago con PayPal (simulado).

Valida el correo electrónico asociado a la cuenta PayPal. No se conecta a la
API real de PayPal: es una simulación para el POS.
"""
from __future__ import annotations

import re
from typing import Any

from .pago_base import Pago

PATRON_EMAIL = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$")


def enmascarar_email(email: str) -> str:
    usuario, _, dominio = email.partition("@")
    visible = usuario[:2] if len(usuario) > 2 else usuario[:1]
    return f"{visible}***@{dominio}"


class PagoPayPal(Pago):
    """Representa un pago realizado a través de PayPal."""

    metodo = "PayPal"

    def __init__(self, monto_total: Any, email: str):
        super().__init__(monto_total)
        self.email = str(email or "").strip()

    def procesar(self, monto: Any = None) -> dict[str, Any]:
        try:
            importe = self._importe(monto)
        except ValueError as exc:
            return self._rechazo(str(exc))

        if len(self.email) > 254 or not PATRON_EMAIL.fullmatch(self.email):
            return self._rechazo("El correo de PayPal no es válido.")

        cuenta = enmascarar_email(self.email)
        return self._resultado(
            True, importe, f"Pago PayPal aprobado ({cuenta}).", referencia=cuenta
        )
