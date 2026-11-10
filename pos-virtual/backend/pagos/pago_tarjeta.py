"""Módulo de pago con tarjeta (simulado).

Valida el número con el algoritmo de Luhn, la fecha de vencimiento y el CVV.
Por seguridad (PCI-DSS) el número completo y el CVV NUNCA se guardan en el
objeto ni en la base de datos: sólo se conservan la marca y los últimos 4
dígitos.

También admite el modo "terminal externa" (sólo últimos 4 dígitos), útil
cuando la tarjeta se cobra en una terminal bancaria física.
"""
from __future__ import annotations

import re
from datetime import date
from typing import Any

from .pago_base import Pago


def luhn_valido(numero: str) -> bool:
    total = 0
    for i, digito in enumerate(reversed(numero)):
        n = int(digito)
        if i % 2 == 1:
            n *= 2
            if n > 9:
                n -= 9
        total += n
    return total % 10 == 0


def detectar_marca(numero: str) -> str:
    if numero.startswith("4"):
        return "Visa"
    if re.match(r"^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))", numero):
        return "Mastercard"
    if re.match(r"^3[47]", numero):
        return "American Express"
    return "Tarjeta"


def vencimiento_valido(vencimiento: str, hoy: date | None = None) -> bool:
    """Acepta MM/AA o MM/AAAA; la tarjeta es válida hasta el último día del mes."""
    m = re.fullmatch(r"\s*(\d{1,2})\s*/\s*(\d{2}|\d{4})\s*", vencimiento or "")
    if not m:
        return False
    mes, anio = int(m.group(1)), int(m.group(2))
    if not 1 <= mes <= 12:
        return False
    if anio < 100:
        anio += 2000
    hoy = hoy or date.today()
    return (anio, mes) >= (hoy.year, hoy.month)


class PagoTarjeta(Pago):
    """Cobro con tarjeta de débito o crédito."""

    metodo = "Tarjeta"

    def __init__(
        self,
        monto_total: Any,
        ultimos_4: str | None = None,
        *,
        numero: str | None = None,
        vencimiento: str | None = None,
        cvv: str | None = None,
    ):
        super().__init__(monto_total)
        self.marca = "Tarjeta"
        self._error: str | None = None

        if numero:
            digitos = re.sub(r"[\s-]", "", str(numero))
            cvv_txt = str(cvv or "").strip()
            if not digitos.isdigit() or not 13 <= len(digitos) <= 19 or not luhn_valido(digitos):
                self._error = "El número de tarjeta no es válido."
            elif not vencimiento_valido(str(vencimiento or "")):
                self._error = "La fecha de vencimiento no es válida o la tarjeta está vencida."
            else:
                largo_cvv = 4 if detectar_marca(digitos) == "American Express" else 3
                if not (cvv_txt.isdigit() and len(cvv_txt) == largo_cvv):
                    self._error = f"El CVV debe tener {largo_cvv} dígitos."
            self.marca = detectar_marca(digitos) if digitos.isdigit() else "Tarjeta"
            self.ultimos_4 = digitos[-4:] if digitos.isdigit() and len(digitos) >= 4 else ""
            # Se descartan explícitamente los datos sensibles.
            del digitos, cvv_txt
        else:
            self.ultimos_4 = str(ultimos_4 or "").strip()

    def __repr__(self) -> str:  # nunca exponer datos sensibles
        return f"PagoTarjeta(monto_total={self.monto_total}, marca={self.marca!r}, ultimos_4={self.ultimos_4!r})"

    @property
    def tarjeta_enmascarada(self) -> str:
        return f"{self.marca} **** {self.ultimos_4}"

    def procesar(self, monto: Any = None) -> dict[str, Any]:
        try:
            importe = self._importe(monto)
        except ValueError as exc:
            return self._rechazo(str(exc))

        if self._error:
            return self._rechazo(self._error)

        if len(self.ultimos_4) != 4 or not self.ultimos_4.isdigit():
            return self._rechazo("Los últimos 4 dígitos de la tarjeta son inválidos.")

        return self._resultado(
            True,
            importe,
            f"Pago con {self.tarjeta_enmascarada} aprobado.",
            referencia=self.tarjeta_enmascarada,
        )
