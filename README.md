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

### Tienda de demostración y compras simuladas

Desde la raíz del proyecto, prepara un catálogo de productos ficticios, clientes
de prueba y 1,000 compras para la tienda web:

```powershell
.\.venv\Scripts\python.exe .\scripts\configurar_demo.py
```

Por defecto, el comando escribe solamente en `.\pos.db` (SQLite local). Si
`datos_personales.csv` está en la raíz, importa sus perfiles Faker y los marca
como clientes de prueba; si no está, crea perfiles ficticios con direcciones
`.test`. El catálogo agrega productos `DEMO-*` sin sobrescribir productos
existentes. Las compras quedan claramente marcadas como simuladas, usan fechas
de los últimos seis meses e importes de $50 a $5,000 MXN. No se registran como
ventas de caja, no descuentan existencias y cancelarlas tampoco las modifica.
Para anexar otro lote, usa `--agregar-compras`; puedes cambiar el lote con
`--compras 250`.

Si el CSV está en otra carpeta, indica su ruta. Por ejemplo, para importar los
10,000 perfiles y anexar otro lote de compras a la demo local:

```powershell
.\.venv\Scripts\python.exe .\scripts\configurar_demo.py --clientes-csv "C:\datos\datos_personales.csv" --agregar-compras
```

La tienda pública se abre en `/tienda`; las compras simuladas y sus métricas
aparecen en **Pedidos web** dentro del POS. El flujo de compra real al recibir
sí valida y reserva el inventario.

El generador local crea los dos archivos Faker con 10,000 filas:

```powershell
.\.venv\Scripts\python.exe .\scripts\generar_datos_falsos.py
```

Por seguridad, los correos terminan en `example.test` en vez de Gmail: son
direcciones reservadas para pruebas y no pueden recibir correos reales. El CSV y
el TXT se ignoran en Git para no subir perfiles sintéticos. Para cargar dichos
perfiles y generar otro lote de 1,000 compras:

```powershell
.\.venv\Scripts\python.exe .\scripts\configurar_demo.py --clientes-csv .\datos_personales.csv --agregar-compras
```

El catálogo demo usa fotografías de Unsplash y necesita conexión a internet
para descargarlas en cada dispositivo.

### Notificaciones en laptop y celular

En cada dispositivo, abre el POS, inicia sesión con rol administrador o
supervisor y pulsa **Activar alertas**. Autoriza las notificaciones del sitio en
el navegador. Se avisa sobre compras web, ventas, movimientos de inventario,
altas/cambios de productos y usuarios, caja y altas de nuevos clientes. La
conexión debe ser HTTPS (o localhost para probar) y la pestaña del POS debe
permanecer abierta con sesión iniciada en cada dispositivo. Esas alertas no son
push en segundo plano cuando el navegador está cerrado.

El importador independiente acepta columnas `Nombre,Correo,Direccion,Telefono,
RFC,CURP,Fecha_Nacimiento`; normaliza correos, omite duplicados y confirma la
carga completa en una transacción. Ejecútalo explícitamente contra la URL de
base seleccionada:

```powershell
.\.venv\Scripts\python.exe .\scripts\importar_clientes.py .\datos_personales.csv --database-url "sqlite:///./pos.db"
```

Para Railway, establece la URL de PostgreSQL solo en esa terminal y usa
`--confirmar-base-remota` al configurar el demo. No pegues credenciales en el
código ni las guardes en el repositorio. El driver `psycopg` está incluido en
las dependencias del proyecto.

```powershell
$env:DATABASE_URL = Read-Host "Pega la DATABASE_URL de PostgreSQL"
.\.venv\Scripts\python.exe .\scripts\configurar_demo.py --database-url $env:DATABASE_URL --confirmar-base-remota --clientes-csv ".\datos_personales.csv"
Remove-Item Env:DATABASE_URL
```

Al terminar las pruebas, limpia únicamente los perfiles y compras marcados
como demo. Los productos demo que ya tengan ventas o pedidos reales se archivan
en vez de borrarse; no se eliminan ventas reales:

```powershell
.\.venv\Scripts\python.exe .\scripts\limpiar_demo.py --confirmar-borrado-demo
```

Para comprobar los datos desde SQL:

```sql
SELECT COUNT(*) AS total_clientes FROM clientes;
SELECT COUNT(*) AS clientes_prueba FROM clientes WHERE es_prueba = 1;
SELECT nombre, email FROM clientes WHERE nombre LIKE '%Ana%' LIMIT 20;
SELECT nombre, rfc FROM clientes WHERE rfc = 'XAXX010101000';
SELECT cliente_nombre, cliente_email, COUNT(*) AS compras, SUM(total) AS total_mxn
FROM pedidos
WHERE notas LIKE '[SIMULACION]%'
  AND estado <> 'cancelado'
GROUP BY cliente_nombre, cliente_email
ORDER BY total_mxn DESC
LIMIT 10;
SELECT COALESCE(SUM(total), 0) AS total_simulado_mes
FROM pedidos
WHERE notas LIKE '[SIMULACION]%'
  AND estado <> 'cancelado'
  AND fecha >= date('now', 'start of month');
```

La consulta mensual mostrada usa la función de fecha de SQLite. Para PostgreSQL,
reemplaza la condición de fecha por `fecha >= date_trunc('month', CURRENT_DATE)`.

El informe **Pedidos web** del POS también presenta las 10 compras simuladas
principales y los importes mensual e histórico sin mezclarlos con ventas de caja.

## Railway

El repositorio incluye `railway.json` con el comando de inicio. En Railway,
conecta este repositorio y configura las variables de `.env.example` desde
**Variables**. Nunca subas un archivo `.env` ni `pos.db` al repositorio.
Antes de iniciar el servidor, el comando prepara de forma idempotente los
productos demo, completa hasta 10,000 clientes ficticios con correos
`example.test` y genera 1,000 compras simuladas solo si aún no existen. No
modifica las ventas de caja ni descuenta inventario. La primera publicación
puede tardar más porque genera e importa perfiles sintéticos.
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
