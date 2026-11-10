"""Paquete para la lógica de pagos del POS Virtual."""

from .pago_base import Pago, a_centavos, a_decimal, desde_centavos
from .pago_efectivo import PagoEfectivo
from .pago_tarjeta import PagoTarjeta
from .pago_transferencia import PagoTransferencia
from .pago_paypal import PagoPayPal

__all__ = [
    "Pago",
    "PagoEfectivo",
    "PagoTarjeta",
    "PagoTransferencia",
    "PagoPayPal",
    "a_centavos",
    "a_decimal",
    "desde_centavos",
]
