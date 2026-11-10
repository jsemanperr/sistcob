"""Módulo de pago por transferencia bancaria (simulado).

Valida banco, referencia y, opcionalmente, la CLABE interbancaria (18 dígitos
con dígito verificador). La CLABE sólo se conserva enmascarada.
"""
from __future__ import annotations

import re
from typing import Any

from .pago_base import Pago

PATRON_REFERENCIA = re.compile(r"^[A-Z0-9-]{6,20}$")
_PESOS_CLABE = (3, 7, 1) * 6


def clabe_valida(clabe: str) -> bool:
    if not (len(clabe) == 18 and clabe.isdigit()):
        return False
    suma = sum((int(d) * p) % 10 for d, p in zip(clabe[:17], _PESOS_CLABE))
    return (10 - suma % 10) % 10 == int(clabe[17])


class PagoTransferencia(Pago):
    """Representa una transferencia bancaria con referencia."""

    metodo = "Transferencia"

    def __init__(self, monto_total: Any, banco: str, referencia: str, clabe: str | None = None):
        super().__init__(monto_total)
        self.banco = str(banco or "").strip()
        self.referencia = str(referencia or "").strip().upper()
        clabe_txt = re.sub(r"\s", "", str(clabe or ""))
        self._clabe_ok = (not clabe_txt) or clabe_valida(clabe_txt)
        self.clabe_enmascarada = f"****{clabe_txt[-4:]}" if clabe_txt and self._clabe_ok else ""

    def procesar(self, monto: Any = None) -> dict[str, Any]:
        try:
            importe = self._importe(monto)
        except ValueError as exc:
            return self._rechazo(str(exc), referencia=self.referencia)

        if len(self.banco) < 3 or len(self.banco) > 60:
            return self._rechazo("El nombre del banco es requerido.", referencia=self.referencia)

        if not PATRON_REFERENCIA.fullmatch(self.referencia):
            return self._rechazo(
                "La referencia es inválida. Usa de 6 a 20 letras, números o guiones.",
                referencia=self.referencia,
            )

        if not self._clabe_ok:
            return self._rechazo("La CLABE no es válida (18 dígitos).", referencia=self.referencia)

        return self._resultado(
            True,
            importe,
            f"Transferencia desde {self.banco} registrada (ref. {self.referencia}).",
            referencia=self.referencia,
        )
