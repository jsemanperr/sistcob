from __future__ import annotations

import sqlite3


def _producto(client, nombre="Prueba", precio="10.00", stock=5):
    r = client.post("/api/productos", json={"nombre": nombre, "precio": precio, "stock": stock, "categoria": "Test"})
    assert r.status_code == 201, r.text
    return r.json()


def test_salud_config_e_index(client):
    assert client.get("/api/salud").json() == {"estado": "ok"}
    cfg = client.get("/api/config").json()
    assert "app_name" in cfg and "iva" in cfg
    r = client.get("/")
    assert r.status_code == 200 and "<!doctype html>" in r.text.lower()
    assert "Content-Security-Policy" in r.headers
    assert client.get("/static/js/app.js").status_code == 200


def test_productos_crud(client):
    assert len(client.get("/api/productos").json()) > 0  # datos demo
    p = _producto(client, precio="19.999")
    assert p["precio"] == "20.00"
    r = client.put(f"/api/productos/{p['id']}", json={"nombre": "Nuevo", "precio": 5, "stock": 3})
    assert r.json()["nombre"] == "Nuevo"
    assert client.delete(f"/api/productos/{p['id']}").status_code == 204
    ids = [x["id"] for x in client.get("/api/productos").json()]
    assert p["id"] not in ids
    assert client.get("/api/productos/99999").status_code == 404


def test_producto_validaciones(client):
    assert client.post("/api/productos", json={"nombre": "", "precio": 1}).status_code == 422
    assert client.post("/api/productos", json={"nombre": "X", "precio": -1}).status_code == 422
    _producto(client, nombre="A")
    dup = {"nombre": "B", "precio": 1, "codigo_barras": "123"}
    assert client.post("/api/productos", json=dup).status_code == 201
    assert client.post("/api/productos", json=dup).status_code == 409


def test_busqueda_con_comodines(client):
    _producto(client, nombre="100% algodón")
    nombres = [p["nombre"] for p in client.get("/api/productos", params={"q": "%"}).json()]
    assert nombres == ["100% algodón"]


def test_clientes(client):
    r = client.post("/api/clientes", json={"nombre": "<script>alert(1)</script>", "correo": "a@b.com"})
    assert r.status_code == 201
    assert client.post("/api/clientes", json={"nombre": "Otro", "correo": "A@B.com"}).status_code == 409
    assert client.post("/api/clientes", json={"nombre": "X", "correo": "malo"}).status_code == 422


def test_venta_efectivo_calcula_iva_cambio_y_stock(client):
    iva = client.get("/api/config").json()["iva"]
    p = _producto(client, precio="10.00", stock=5)
    r = client.post("/api/ventas", json={
        "items": [{"producto_id": p["id"], "cantidad": 2}, {"producto_id": p["id"], "cantidad": 1}],
        "pago": {"metodo": "efectivo", "recibido": "100"},
    })
    assert r.status_code == 201, r.text
    v = r.json()
    assert v["subtotal"] == "30.00"
    from decimal import ROUND_HALF_UP, Decimal
    esperado_iva = (Decimal("30.00") * Decimal(iva)).quantize(Decimal("0.01"), ROUND_HALF_UP)
    assert v["iva"] == f"{esperado_iva:.2f}"
    total = Decimal("30.00") + esperado_iva
    assert v["total"] == f"{total:.2f}"
    assert v["cambio"] == f"{Decimal('100') - total:.2f}"
    assert v["items"][0]["cantidad"] == 3
    assert client.get(f"/api/productos/{p['id']}").json()["stock"] == 2
    assert client.get(f"/api/ventas/{v['id']}").json()["total"] == v["total"]
    assert client.get("/api/ventas").json()[0]["id"] == v["id"]
    res = client.get("/api/resumen").json()
    assert res["ventas"] == 1 and res["total"] == v["total"]


def test_venta_rechazada_no_descuenta_stock(client):
    p = _producto(client, stock=5)
    r = client.post("/api/ventas", json={
        "items": [{"producto_id": p["id"], "cantidad": 1}],
        "pago": {"metodo": "efectivo", "recibido": "1"},
    })
    assert r.status_code == 402
    assert "insuficiente" in r.json()["detail"]
    assert client.get(f"/api/productos/{p['id']}").json()["stock"] == 5
    assert client.get("/api/resumen").json()["pagos_rechazados"] == 1


def test_stock_insuficiente(client):
    p = _producto(client, stock=1)
    r = client.post("/api/ventas", json={
        "items": [{"producto_id": p["id"], "cantidad": 2}],
        "pago": {"metodo": "tarjeta", "ultimos_4": "4242"},
    })
    assert r.status_code == 409


def test_venta_tarjeta_no_persiste_numero_ni_cvv(client, tmp_path):
    p = _producto(client)
    r = client.post("/api/ventas", json={
        "items": [{"producto_id": p["id"], "cantidad": 1}],
        "pago": {"metodo": "tarjeta", "numero": "5555555555554444", "vencimiento": "12/39", "cvv": "321"},
    })
    assert r.status_code == 201, r.text
    assert r.json()["referencia_pago"] == "Mastercard **** 4444"
    conn = sqlite3.connect(tmp_path / "test.db")
    volcado = "\n".join(conn.iterdump())
    pagos = repr(conn.execute("SELECT * FROM ventas").fetchall()) + repr(
        conn.execute("SELECT * FROM transacciones").fetchall()
    )
    conn.close()
    assert "5555555555554444" not in volcado
    assert "321" not in pagos and "12/39" not in pagos


def test_venta_transferencia_y_paypal(client):
    p = _producto(client, stock=10)
    item = [{"producto_id": p["id"], "cantidad": 1}]
    r = client.post("/api/ventas", json={"items": item, "pago": {"metodo": "transferencia", "banco": "Banorte", "referencia": "REF-0001"}})
    assert r.status_code == 201, r.text
    r = client.post("/api/ventas", json={"items": item, "pago": {"metodo": "paypal", "email": "x@example.com"}})
    assert r.status_code == 201, r.text
    r = client.post("/api/ventas", json={"items": item, "pago": {"metodo": "paypal", "email": "malo"}})
    assert r.status_code == 402


def test_venta_validaciones(client):
    assert client.post("/api/ventas", json={"items": [], "pago": {"metodo": "efectivo", "recibido": 1}}).status_code == 422
    assert client.post("/api/ventas", json={"items": [{"producto_id": 1, "cantidad": 0}], "pago": {"metodo": "efectivo", "recibido": 1}}).status_code == 422
    assert client.post("/api/ventas", json={"items": [{"producto_id": 1, "cantidad": 1}], "pago": {"metodo": "bitcoin"}}).status_code == 422
    assert client.post("/api/ventas", json={"items": [{"producto_id": 99999, "cantidad": 1}], "pago": {"metodo": "tarjeta", "ultimos_4": "4242"}}).status_code == 404
    assert client.post("/api/ventas", json={"cliente_id": 99999, "items": [{"producto_id": 1, "cantidad": 1}], "pago": {"metodo": "tarjeta", "ultimos_4": "4242"}}).status_code == 404
    assert client.get("/api/ventas/99999").status_code == 404
