# Súper Central · Sistema de supermercado

Sistema completo de supermercado para celular, laptop y escritorio: cajas,
inventario, compras a proveedores, programa de lealtad, ofertas, devoluciones y
tienda en línea. Funciona sin impresora, lector ni cajón físico. El nombre del
negocio se cambia desde **Ajustes** y se refleja en el panel, los tickets y la
tienda pública.

## Aplicación de escritorio

La carpeta `desktop/` contiene la aplicación Electron. En desarrollo:

```powershell
npm install
npm run app
```

La aplicación arranca el servidor local automáticamente usando `.venv` y abre
la ventana del supermercado. Para conectarla a un servidor existente define
`POS_URL` (o crea `desktop/config.json` con `{ "url": "https://..." }`).
El instalador de Windows se genera con `npm run dist`.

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

Abre `http://localhost:8000`. En SQLite local, si no defines `ADMIN_EMAIL` y
`ADMIN_PASSWORD`, el usuario inicial es `admin@mitienda.mx` con contraseña
`Admin123!`; cambia esa contraseña antes de exponer el sistema.

## Seguridad y resumen externo

- El inicio de sesión se bloquea tras 5 intentos fallidos por correo (20 por IP)
  durante 15 minutos (`LOGIN_MAX_INTENTOS`, `LOGIN_VENTANA_MINUTOS`).
- Todas las respuestas llevan cabeceras de seguridad (nosniff, anti-clickjacking,
  Referrer-Policy y Permissions-Policy con la cámara permitida para el escáner).
- `GET /api/externo/resumen` (cabecera `X-API-Key: POS_API_KEY`) devuelve ventas de
  hoy/ayer/semana, métodos de pago, más vendidos, stock bajo y pedidos pendientes.
  Lo usa J.O.S. para el comando `/pos` en Telegram.
- En Railway usa siempre Postgres (`DATABASE_URL`); con SQLite dentro del contenedor
  los datos se pierden en cada despliegue.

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

## Imágenes de productos

Cada producto muestra una imagen en el POS, la tienda, el inventario y la tabla
de productos. Prioridad:

1. La imagen que registres en el producto (campo **Imagen** al crear o editar;
   URL `https://…` o ruta `/static/…`).
2. Si no hay imagen, una ilustración local que corresponde al nombre del
   producto (arroz, aceite, atún, detergente, shampoo, etc.) o a su categoría.

Las ilustraciones son SVG en `static/productos/`, funcionan sin conexión y se
regeneran con:

```powershell
.\.venv\Scripts\python.exe scripts\generar_ilustraciones.py
```

Las reglas para elegir ilustración por nombre están en `app/imagenes.py`.

## Atajos del punto de venta

- `/` enfoca la búsqueda; `Enter` agrega el producto si el código coincide
  (funciona con lectores de código de barras USB).
- `F2` abre el cobro; dentro del cobro, `Enter` confirma y `Esc` cancela.

## Cobro profesional

- En el cobro puedes capturar **descuento en pesos** (el IVA se calcula sobre la
  base con descuento) y una **nota** opcional que queda en la venta.
- **Ventas en espera**: el botón "En espera" del carrito guarda la venta actual
  en el dispositivo para atender a otro cliente; el botón `⏸ n` las retoma o
  borra. El stock se valida al cobrar.
- **Cliente y puntos**: en el cobro puedes asociar un cliente (búsqueda por
  nombre, correo o teléfono). Gana 1 punto por cada $20 de compra y cada punto
  vale $1 de descuento al redimirlo. Los puntos aparecen en el ticket y se
  revierten si la venta se cancela.

## Ofertas con vigencia

Cada producto acepta **precio de oferta** con fechas de inicio y fin. Mientras
la oferta está activa, el POS, la tienda en línea y los pedidos web cobran el
precio de oferta y lo muestran tachando el precio normal.

## Devoluciones parciales

Desde **Ventas** (admin/supervisor) se devuelven piezas sueltas de un ticket:
el reembolso reparte proporcionalmente descuento e IVA, las existencias
regresan al inventario y el corte de caja descuenta los reembolsos en efectivo
del turno. Si se devuelve todo, la venta queda en estado `devuelta`.

```text
GET  /api/ventas/{id}/detalle
POST /api/ventas/{id}/devolver
```

## Compras y proveedores

La sección **Compras** administra proveedores y órdenes de compra. El botón
"Sugerir por stock bajo" arma la orden con los productos bajo mínimo
(cantidad sugerida: el doble del mínimo). Al **recibir** una orden, las
cantidades entran al inventario con movimiento auditado y el costo de compra
del producto se actualiza al costo recibido.

```text
GET/POST /api/proveedores            PUT/DELETE /api/proveedores/{id}
GET/POST /api/ordenes-compra         GET /api/ordenes-compra/{id}
POST /api/ordenes-compra/{id}/recibir
POST /api/ordenes-compra/{id}/cancelar
GET  /api/ordenes-compra/sugerencia
```

## Historial de ventas

La sección **Ventas** lista las últimas operaciones con filtro por folio,
cajero y estado. Desde ahí se reimprime cualquier ticket y, con rol admin o
supervisor, se cancela una venta con devolución automática al inventario.

## Ajustes del negocio y auditoría

La sección **Ajustes** (admin) guarda el nombre, dirección, teléfono, RFC y la
leyenda del ticket; estos datos aparecen en el ticket, el PDF y la página de
verificación sin tocar variables de entorno:

```text
GET /api/ajustes
PUT /api/ajustes
```

La misma pantalla muestra la **bitácora de auditoría** (`GET /api/auditoria`),
que registra sesiones, ventas, cancelaciones, caja, productos, inventario,
gastos, usuarios, pedidos y cambios de ajustes, con filtro por acción.

## Reportes y exportaciones

La sección **Reportes** analiza un rango de fechas: ventas completadas y
canceladas, total cobrado, ticket promedio, descuentos, ingresos por día y
desglose por método de pago, además de productos más vendidos y ventas por
cajero. El dashboard incluye utilidad estimada del día y del mes (venta sin IVA
menos costo de compra registrado). Exportaciones CSV:

```text
GET /api/reportes/ventas.csv?desde=AAAA-MM-DD&hasta=AAAA-MM-DD
GET /api/reportes/inventario.csv
GET /api/reportes/clientes.csv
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

El POS privado (inicio de sesión y dashboard) se abre en `/dashboard` (también
en `/`); la tienda pública se abre en `/tienda`. Dentro del POS, **Clientes** lista los perfiles guardados,
permite buscar y paginar, y muestra pedidos acumulados. También conserva los
compradores que no compartieron correo, a partir de los datos de sus pedidos.
**Pedidos web** muestra cada compra y su comprobante. El flujo de compra real
valida y reserva el inventario.

El dashboard privado incluye ventas e ingresos diarios y mensuales, pedidos web
activos, gastos capturados, balance neto POS (ingresos menos gastos registrados),
inventario, contactos recientes, productos más vendidos y gráficas de 30 días y
seis meses. Los importes solicitados en pedidos web se muestran por separado y
no se cuentan como ingreso POS. Los gastos se registran desde el formulario del
dashboard y quedan asociados al usuario que los capturó; solo administración y
supervisión pueden consultarlos o registrarlos. El sistema no inventa egresos
ni asocia automáticamente un cliente a una venta POS que no tenga esa relación
guardada.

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

En cada dispositivo, abre `/`, inicia sesión con un usuario del POS, activa el
interruptor **Alertas apagadas** y autoriza las notificaciones. El servidor guarda un par
VAPID persistente en la base de datos; las compras web, ventas, movimientos de
inventario y registros envían Web Push aunque la pestaña esté en segundo plano.
Cada dispositivo registra su propia suscripción. La conexión debe ser HTTPS.
Al apagar el interruptor, el servidor elimina la suscripción del dispositivo,
el navegador la cancela, se cierran las alertas POS visibles y se detiene el
sondeo de avisos en la página. El interruptor no modifica el permiso global
configurado en el navegador ni las preferencias de notificación de Windows,
iOS o Android.

Para recibirlas en iPhone/iPad, abre el POS en Safari, añádelo a la pantalla de
inicio, inicia sesión desde la aplicación instalada y activa las alertas. En
Android se puede autorizar desde Chrome y opcionalmente instalar la aplicación.
Las notificaciones del teléfono requieren permitirlas tanto en el navegador
como en la configuración del sistema operativo.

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
conecta este repositorio y crea/adjunta una base PostgreSQL al servicio web. En
las variables del servicio web, configura `DATABASE_URL` como referencia a la
variable de conexión de PostgreSQL, por ejemplo
`${{Postgres.DATABASE_URL}}` (usa el nombre real del servicio de base de datos).
El inicio falla deliberadamente si falta PostgreSQL: SQLite dentro del
contenedor puede perder los pedidos al reiniciarse o publicarse.

También configura `ADMIN_EMAIL`, una contraseña exclusiva y larga en
`ADMIN_PASSWORD`, una clave aleatoria en `JWT_SECRET_KEY` y `PUBLIC_URL` con el
dominio público. La app no crea credenciales admin predeterminadas en Railway;
si ya existe el correo admin configurado, su contraseña se actualiza desde
`ADMIN_PASSWORD` al arrancar. No reutilices `Admin123!`.

Web Push genera y guarda automáticamente un par VAPID privado en PostgreSQL,
compartido entre todas las réplicas del servicio. No es necesario crear ni
copiar llaves para empezar. Si defines manualmente `PUSH_VAPID_PUBLIC_KEY` y
`PUSH_VAPID_PRIVATE_KEY`, configura ambas juntas y mantenlas iguales en todas
las instancias; la privada nunca se expone al navegador. El contacto VAPID
opcional se define con `PUSH_VAPID_SUBJECT`.

Al iniciar, el servicio prepara de forma idempotente el catálogo demo, completa
hasta 10,000 perfiles ficticios con correos no entregables `example.test` y
crea 1,000 pedidos simulados solo si aún no existen. Estos pedidos se guardan
en PostgreSQL, se distinguen de pedidos reales y no afectan la caja ni las
existencias. La primera publicación puede tardar más porque genera e importa
perfiles sintéticos. Las compras reales desde la tienda quedan registradas en
la misma base que consulta el POS; la reserva de existencias es atómica para
que pedidos concurrentes no vendan el mismo stock.

El simulador continuo crea tres pedidos de demostración cada 90 segundos en
Railway y guarda cada ronda en una transacción. Puedes definir
`SIMULACION_INTERVALO_SEGUNDOS` entre 10 y 3600, o usar `0` para desactivarlo,
y configurar de 1 a 10 pedidos por ronda con `SIMULACION_COMPRAS_POR_RONDA`.
Los pedidos automáticos no descuentan inventario ni se suman a las ventas de
caja. Las compras reales de varios clientes se procesan independientemente y
reservan existencias con una actualización atómica para evitar vender el mismo
stock. Cada pedido tiene un comprobante imprimible en `/comprobante/{token}`;
la pantalla de pedidos se actualiza cada 15 segundos.
Para recibir avisos en segundo plano, activa las notificaciones en cada
navegador o teléfono desde el POS y permite las notificaciones del sitio.

Las dos páginas son independientes y comparten el mismo dominio/base:
`/` es el login y dashboard POS; `/tienda` es la tienda pública.
El archivo `mise.toml` desactiva la verificación de atestaciones que puede
bloquear la instalación de Python en el builder de Railway.
Define `PUBLIC_URL` en Railway para que el QR del ticket abra la verificación
pública del comprobante.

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

## Dominios propios, API REST y generador web

### Estructura del proyecto

```text
app/
  main.py          Backend FastAPI, modelos SQLAlchemy, login, POS, clientes y ventas
  faker_tool.py    API Faker, generadores y exportación JSON/CSV/Excel/SQL
scripts/
  importar_clientes.py  Importador transaccional con avance cada 1,000 filas
templates/
  index.html       Login y dashboard del POS
  tienda.html      Tienda pública
  faker.html       Formulario web del generador
static/
  app.js           POS, dashboard, clientes e importación CSV
  faker-tool.js    Generación, vista previa y descargas
  style.css        Estilos del POS
  faker-tool.css   Estilos de la herramienta Faker
pos.db             SQLite local de desarrollo; no se comparte con Railway
```

El POS ya contiene los modelos SQLAlchemy de usuarios, clientes, productos,
ventas y detalle de venta, además de inventario, caja y pedidos de tienda. Se
reutiliza ese esquema para evitar una segunda base desconectada. El importador
de perfiles está en `scripts/importar_clientes.py`; valida las columnas,
normaliza el correo, omite duplicados y usa una sola transacción.

La herramienta Faker está en `/faker`. Genera clientes, productos, ventas,
empleados, proveedores, direcciones, usuarios y marcadores de tarjetas de
prueba en JSON, CSV UTF-8, Excel o SQL. Admite `es_MX`, `en_US` y `es_ES`,
hasta 10,000 registros por solicitud, y su semilla permite repetir los datos.
Sus endpoints son `GET /api/faker/tipos` y
`POST /api/faker/generar`; también se publican como `GET /tipos` y
`POST /generar` para el host `api.tools.jose.win`. `/docs` muestra Swagger.
Los números/CVV de tarjeta son marcadores inválidos y no sirven para pagos.
Los correos sintéticos usan `example.test`, dominio reservado para pruebas.

El API del POS agrega estas rutas, protegidas con el encabezado `X-API-Key`:

```text
GET    /productos?q=arroz
POST   /productos
PUT    /productos/{id}
DELETE /productos/{id}
GET    /clientes?q=ana&limite=100&offset=0
POST   /clientes
PUT    /clientes/{id}
DELETE /clientes/{id}
POST   /venta
GET    /ventas/hoy
GET    /reportes
```

También siguen disponibles las rutas autenticadas del POS bajo `/api`, incluida
la interfaz de administración `/dashboard`. En **Clientes** puedes buscar,
crear, editar, eliminar perfiles sin historial e importar el CSV desde el
navegador. La carga limita el archivo a 20 MB y 20,000 filas, valida encabezados,
normaliza correos y omite duplicados dentro del CSV o de la base. Todos los
registros importados se marcan como prueba. La herramienta de línea de comandos
`scripts/importar_clientes.py` también se conserva y muestra avance cada 1,000
filas. El borrado de clientes con historial de pedidos se rechaza para
conservar el registro de compras. La ruta `/api/clientes` del dashboard mantiene
la autenticación normal por sesión; nunca insertes `POS_API_KEY` en el navegador.

El panel usa `GET /api/reportes/dashboard` para sus métricas y gráficas. Los
gastos se consultan en `GET /api/gastos` (filtros opcionales `desde`, `hasta` y
`limite`) y se registran en `POST /api/gastos`. Estas rutas requieren sesión
autenticada con rol de administración o supervisión. En Railway, conecta una
PostgreSQL persistente antes de registrar gastos o datos que deban sobrevivir a
reinicios; SQLite efímero puede perder el historial.

Configura `POS_API_KEY` en Railway y localmente en `.env` con una clave aleatoria.
En PowerShell puedes generarla sin instalar herramientas adicionales:

```powershell
.\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_urlsafe(48))"
```

Guárdala únicamente en las variables privadas de Railway o en `.env` local
(archivo que no se sube a Git). No la pongas en JavaScript del navegador ni la
compartas en enlaces. El API responde `503` hasta que la clave esté configurada.
La venta REST se registra a nombre de la cuenta admin configurada y aplica las
mismas reglas de inventario y notificaciones que la venta del dashboard.

### Asignar los subdominios en Railway y Cloudflare

Para que la aplicación esté disponible aunque la laptop esté apagada, usa el
servicio web de Railway como servidor. Cloudflare Tunnel a `localhost` no es un
reemplazo de hosting: el equipo que ejecuta `cloudflared` debe permanecer
encendido y conectado. Railway proporciona HTTPS y SSL para los dominios
personalizados; no hace falta instalar un certificado en la laptop.

1. En Railway configura `POS_API_KEY` con una clave aleatoria y
   `PUBLIC_URL=https://pos.jose.win`; enlaza `DATABASE_URL` a la PostgreSQL
   persistente adjunta. Luego publica los cambios del repositorio y espera a que
   termine el deployment del servicio `web`.
2. En Railway abre `web` → **Settings** → **Networking / Public Networking** →
   **Custom Domain**. Agrega los hosts disponibles en tu plan:
   `pos.jose.win`, `api.pos.jose.win`, `admin.pos.jose.win`,
   `tools.jose.win` y `api.tools.jose.win`.
3. Para cada host Railway muestra los valores exactos de un registro **CNAME**
   y un registro **TXT** de verificación. Copia ambos a Cloudflare → `jose.win`
   → **DNS**. No inventes el destino CNAME ni omitas el TXT: el dominio no se
   enrutará hasta que Railway verifique los dos. Empieza con proxy de Cloudflare
   desactivado para que Railway pueda comprobar el DNS; después de la
   verificación puedes habilitarlo si quieres usar la capa de Cloudflare.
4. Espera a que Railway indique que el certificado SSL está listo. Prueba las
   cinco URLs de abajo desde el navegador:

```text
https://pos.jose.win/             POS e inicio de sesión
https://admin.pos.jose.win/       Dashboard de administración
https://api.pos.jose.win/docs     Swagger del POS
https://tools.jose.win/faker      Generador web
https://api.tools.jose.win/docs   Swagger del generador
```

Los cinco hosts llegan al mismo servicio FastAPI, pero cambian la página de
entrada y conservan una sola base de datos. En planes de Railway con límite de
dominios personalizados, puedes agregar solo `pos.jose.win` y `tools.jose.win`:
el API del POS sigue disponible en `https://pos.jose.win/productos` y
`https://pos.jose.win/docs`; el generador sigue en
`https://tools.jose.win/api/faker/...` y sus docs en `/docs`. `admin.pos.jose.win`
no es necesario para entrar al dashboard, porque también está en
`https://pos.jose.win/dashboard`. Revisa el límite actual del plan de Railway
antes de agregar los hosts.

**Persistencia:** la instancia productiva debe tener PostgreSQL adjunto y
`DATABASE_URL` enlazado a su variable de conexión. La base `pos.db` local no se
sincroniza con Railway y el SQLite del contenedor no garantiza conservar
registros después de reiniciar. Antes de importar clientes o registrar ventas en
producción, comprueba `https://pos.jose.win/api/salud`: debe informar
`"persistencia":"postgresql"` y `"persistente":true`.

### Desarrollo local y Cloudflare Tunnel opcional

En la laptop, el servidor local se inicia así:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Si necesitas probar desde otro dispositivo antes de publicar cambios, crea un
túnel administrado en Cloudflare Zero Trust y enrútalo a `http://localhost:8000`.
Los nombres del túnel apuntan todos al mismo origen. No publiques un archivo de
credenciales del túnel en Git. Esta alternativa solo está disponible mientras
la laptop y el proceso `cloudflared` estén encendidos; para uso permanente
desde cualquier dispositivo se recomienda Railway con PostgreSQL.
