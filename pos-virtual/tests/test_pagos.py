from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest

from backend.pagos import (
    PagoEfectivo,
    PagoPayPal,
    PagoTarjeta,
    PagoTransferencia,
    a_centavos,
    a_decimal,
)
from backend.pagos.pago_tarjeta import luhn_valido, vencimiento_valido
from backend.pagos.pago_transferencia import clabe_valida


# ----------------------------------------------------------------- utilidades de dinero
def test_a_decimal_evita_error_de_float():
    assert a_decimal(0.1 + 0.2) == Decimal("0.30")
    assert a_decimal("10.005") == Decimal("10.01")  # ROUND_HALF_UP
    assert a_centavos(Decimal("19.99")) == 1999


@pytest.mark.parametrize("valor", ["abc", float("nan"), float("inf"), None, True])
def test_a_decimal_rechaza_valores_invalidos(valor):
    with pytest.raises(ValueError):
        a_decimal(valor)


def test_monto_total_debe_ser_positivo():
    with pytest.raises(ValueError):
        PagoEfectivo(0, 10)
    with pytest.raises(ValueError):
        PagoEfectivo(-5, 10)


# ----------------------------------------------------------------- efectivo
def test_efectivo_calcula_cambio_exacto():
    r = PagoEfectivo("0.30", 1).procesar()
    assert r["exito"] is True
    assert r["cambio"] == Decimal("0.70")


def test_efectivo_cambio_con_floats_problematicos():
    # 0.1 + 0.2 en float es 0.30000000000000004; no debe faltar ni sobrar dinero
    r = PagoEfectivo(0.1 + 0.2, "0.30").procesar()
    assert r["exito"] is True
    assert r["cambio"] == Decimal("0.00")


def test_efectivo_insuficiente():
    r = PagoEfectivo("100.00", "99.99").procesar()
    assert r["exito"] is False
    assert r["faltante"] == Decimal("0.01")


def test_efectivo_recibido_invalido_no_lanza():
    pago = PagoEfectivo("10", "no es número")
    r = pago.procesar()
    assert r["exito"] is False
    assert pago.ver_historial()[0]["estado"] == "rechazado"


# ----------------------------------------------------------------- tarjeta
def test_luhn():
    assert luhn_valido("4111111111111111")
    assert not luhn_valido("4111111111111112")


def test_vencimiento():
    hoy = date(2026, 11, 9)
    assert vencimiento_valido("11/26", hoy)
    assert vencimiento_valido("01/2030", hoy)
    assert not vencimiento_valido("10/26", hoy)
    assert not vencimiento_valido("13/30", hoy)
    assert not vencimiento_valido("1230", hoy)


def test_tarjeta_valida_no_guarda_datos_sensibles():
    pago = PagoTarjeta("150.00", numero="4111 1111 1111 1111", vencimiento="12/39", cvv="987")
    r = pago.procesar()
    assert r["exito"] is True
    assert r["referencia"] == "Visa **** 1111"
    atributos = repr(vars(pago)) + repr(pago) + repr(r)
    assert "4111111111111111" not in atributos
    assert "4111 1111 1111 1111" not in atributos
    assert "987" not in atributos


@pytest.mark.parametrize(
    "numero,venc,cvv,mensaje",
    [
        ("4111111111111112", "12/39", "123", "número"),
        ("4111111111111111", "01/20", "123", "vencimiento"),
        ("4111111111111111", "12/39", "12", "CVV"),
        ("378282246310005", "12/39", "123", "CVV"),  # Amex requiere 4
    ],
)
def test_tarjeta_invalida(numero, venc, cvv, mensaje):
    r = PagoTarjeta("10", numero=numero, vencimiento=venc, cvv=cvv).procesar()
    assert r["exito"] is False
    assert mensaje in r["mensaje"]


def test_tarjeta_modo_terminal_ultimos_4():
    assert PagoTarjeta("10", "4242").procesar()["exito"] is True
    assert PagoTarjeta("10", "42a2").procesar()["exito"] is False


def test_importe_distinto_al_total_se_rechaza():
    r = PagoTarjeta("10", "4242").procesar("9.99")
    assert r["exito"] is False


# ----------------------------------------------------------------- transferencia
def test_clabe():
    assert clabe_valida("002010077777777771")
    assert not clabe_valida("002010077777777772")


def test_transferencia():
    ok = PagoTransferencia("500", "BBVA", "abc-123456").procesar()
    assert ok["exito"] and ok["referencia"] == "ABC-123456"
    assert PagoTransferencia("500", "", "ABC123").procesar()["exito"] is False
    assert PagoTransferencia("500", "BBVA", "x").procesar()["exito"] is False
    assert PagoTransferencia("500", "BBVA", "ABC123", clabe="123").procesar()["exito"] is False


# ----------------------------------------------------------------- paypal
def test_paypal():
    ok = PagoPayPal("99.90", "cliente@example.com").procesar()
    assert ok["exito"] and "cliente@example.com" not in ok["referencia"]
    assert PagoPayPal("99.90", "no-es-correo").procesar()["exito"] is False
