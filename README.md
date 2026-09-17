# POS Virtual México

Sistema POS digital para celular y laptop, sin impresora, lector ni cajón físico.

## Arranque local

1. Copia `.env.example` como `.env` y cambia `JWT_SECRET_KEY`.
2. Instala dependencias:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

3. Inicia el servidor:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Abre `http://localhost:8000`. El usuario inicial es `admin@mitienda.mx` con contraseña
`Admin123!`; cámbialo antes de usar el sistema en producción.

## Tienda pública

La tienda pública está disponible en `/tienda`. Usa el mismo catálogo e inventario
del POS y permite carrito, pedido y pago contra entrega o recogida en tienda.
En celular se puede instalar como aplicación desde el menú del navegador.
Los pedidos se reservan del inventario y se administran desde las APIs:

```text
GET   /api/tienda/productos
POST  /api/tienda/pedidos
GET   /api/pedidos
PATCH /api/pedidos/{id}/estado
```

## Caja y cancelaciones

El POS incluye una pantalla de caja con apertura y corte físico mediante
desglose de billetes y monedas mexicanas. El sistema calcula el efectivo
contado, el efectivo esperado, la diferencia y conserva el corte. También
permite cancelación de ventas con devolución automática al inventario:

```text
POST /api/cajas/abrir
GET  /api/cajas/actual
POST /api/cajas/{id}/cerrar
POST /api/ventas/{id}/cancelar
```

## CSV de importación

Las columnas mínimas son `codigo_barras,nombre,precio_venta`. También acepta
`precio_compra,stock_actual,stock_minimo,categoria,unidad_medida`.

## Railway

El repositorio incluye `railway.json` con el comando de inicio. En Railway,
conecta este repositorio y configura las variables de `.env.example` desde
**Variables**. Nunca subas un archivo `.env` ni `pos.db` al repositorio.
El archivo `mise.toml` desactiva la verificación de atestaciones que puede
bloquear la instalación de Python en el builder de Railway.
Define `PUBLIC_URL` en Railway para que el QR del ticket abra la verificación
pública del comprobante.

SQLite funciona para una tienda pequeña en una instancia persistente. Para alta
disponibilidad, define `DATABASE_URL` con PostgreSQL.

En Windows, WeasyPrint necesita las bibliotecas nativas GTK para generar PDF.
El servidor y los tickets HTML funcionan sin GTK; instala GTK3 si necesitas
PDF localmente. En Railway, usa una imagen que incluya las bibliotecas GTK.

## Aplicación de escritorio para Windows

El POS también puede instalarse como una aplicación de escritorio con acceso
directo, sin cambiar el servidor ni duplicar la base de datos. La aplicación
abre el POS publicado en Railway y conserva el acceso a la cámara para el
escaneo:

```powershell
npm install
npm run dist
```

El instalador se genera en `dist/`. También puedes probarla sin empaquetar:

```powershell
npm run app
```

Para apuntarla a otro servidor:

```powershell
$env:POS_URL="https://tu-dominio.example/"
npm run app
```
