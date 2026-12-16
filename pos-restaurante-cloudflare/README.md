# POS de restaurante en Cloudflare Pages + D1

POS web para hamburguesas y alitas con menú D1, carrito, modificadores, órdenes, sesión de cajero, ticket térmico imprimible, resumen para WhatsApp y un **panel de administración** con reportes, CRUD de productos, clientes y gestión de órdenes. El cálculo y el precio se vuelven a validar en Pages Functions; el navegador nunca decide el total guardado.

## Novedades 3.0

- **Imágenes en todo el menú:** cada producto lleva una imagen 3D incluida (Fluent Emoji de Microsoft, licencia MIT, en `public/img/`), elegida sola por el nombre o la categoría, o escogida a mano en el panel. También se le puede **subir una foto real** desde el panel: el navegador la reduce a 640 px en WebP y se guarda en D1 (`fotos_producto`, máx. 350 KB, se revisa que sea WebP/JPEG/PNG de verdad).
- **Pantalla de cocina** (`/cocina`, requiere sesión): comandas en tres columnas (Nuevas → Preparando → Listas), con tiempo transcurrido en verde, amarillo o rojo, notas para cocina, sonido y aviso del navegador al llegar una orden.
- **Pantalla para clientes** (`/pantalla`, pública, para una TV): códigos en preparación y listos para recoger, campanita al estar listo y carrusel del menú con precios con IVA. Solo muestra el código, la inicial del nombre o la mesa.
- **Tipo de servicio:** Comer aquí (con mesa), Para llevar o Domicilio (pide teléfono y dirección). Notas para cocina por orden.
- **Descuento y propina:** descuento por % o monto con motivo (se aplica antes del IVA) y propina de 10/15/20 % (se suma después del IVA y no cuenta como venta en los reportes).
- **Agotado por hoy:** botón rápido en el panel; la tarjeta sale tachada en la caja y el servidor rechaza venderlo.
- **Descripción** corta de cada producto, visible en la caja.
- Panel con tiempo promedio de cocina, órdenes en cocina, propinas y descuentos del día, y gráfica de “¿Cómo piden?”.

Créditos: imágenes de [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) © Microsoft, licencia MIT (`public/img/LICENSE-fluentui-emoji.txt`).

### Simulación de compras

El Worker de POS Pro puede crear órdenes de prueba en este restaurante (columna `ordenes.simulada`, se ven con 🧪 en la caja, la cocina y el panel). Se prenden, apagan y borran desde la configuración de POS Pro o con `/simulacion` en su bot de Telegram.

## Novedades 2.0

**Caja**
- Tarjetas del menú con ícono por producto, color por categoría y contador de lo que ya va en la orden. El producto "vuela" a la orden al tocarlo.
- Tira de **hoy** con reloj en vivo: vendido, órdenes, ticket promedio y comparación contra ayer a la misma hora.
- **Cliente frecuente**: al escribir el teléfono busca al cliente, llena nombre, correo y dirección, y muestra cuántos pedidos lleva y cuánto ha gastado.
- **Efectivo y cambio**: montos rápidos (exacto, $350, $400, $500…) y el cambio en grande. No deja cobrar si el efectivo no alcanza, y el ticket incluye lo recibido y el cambio.
- Pantalla de cobro exitoso con palomita animada, código de recogida grande y confeti. WhatsApp abre directo el chat del cliente.
- La orden abierta se guarda en el equipo: si recargas la página no se pierde. Atajo `/` para buscar.

**Panel** (`/admin.html`)
- Sin librerías externas: las gráficas son SVG propias, animadas y a la medida de la pantalla.
- Ritmo de hoy (acumulado por hora contra ayer, con detalle al pasar el dedo), últimos 7 días, formas de pago, origen de los pedidos (30 días) y top 5 con medallas.
- Tarjetas con números animados, mini-gráfica de la semana y actualización automática cada minuto.
- Productos con búsqueda, vista previa del ícono y botón para activar o desactivar. Clientes con avatar, ⭐ para los frecuentes y WhatsApp. Órdenes paginadas con ticket y cancelación.

**Técnico**
- `app.js` y el panel se reescribieron sobre `common.js` y `styles.css` (la caja anterior dependía de clases de Tailwind que ya no estaban). Ya no se carga nada de un CDN, así que el CSP queda en `script-src 'self'`.
- `/api/reportes` agrega `por_hora`, `por_origen`, `total_ayer` y `hora_actual`.
- El sitio se sirve desde la propia Function (`functions/_middleware.js`): `scripts/empaquetar.mjs` mete `public/` en `functions/_shared/assets.gen.js`. Ejecuta `npm run build` antes de `wrangler pages dev` o de publicar (los scripts `dev` y `deploy` ya lo hacen).

## Portada de jsemanper.win

- `/` es un letrero de neón que dice "hola" (`public/index.html`, `hola.css`, `hola.js`): letras y marco en blanco cálido dibujados en SVG como tubos con soportes, reflejo en el piso mojado y lluvia ligera en canvas. Se prende al abrir, la "a" falla de vez en cuando y al tocarlo se apaga y se vuelve a prender.
- `/herramientas` es la caja de herramientas gratis de ciberseguridad (`public/herramientas.html`, `portada.css`, `portada.js`), sin enlace desde la portada. La caja del restaurante sigue en `/restaurante`.
  1. **¿Qué tan segura es tu página?**: calificación de la A+ a la F (ver abajo).
  2. **¿Este link es estafa?**: se pega un link o un SMS completo y se analiza sin abrirlo: imitación de marcas mexicanas (bancos, paqueterías, SAT, tiendas) aun con letras cambiadas, IP en vez de dominio, punycode, `@`, acortadores, terminaciones baratas, palabras gancho y, con `GET /api/dominio?d=host`, si el dominio existe y qué edad tiene (DNS público + RDAP).
  3. **Contraseñas**: generador con `crypto.getRandomValues` (contraseña o frase), medidor de fuerza local y "¿ya se filtró?" con Have I Been Pwned por k-anonimato: el navegador saca el SHA-1 y solo manda los 5 primeros caracteres a `GET /api/filtrada?p=XXXXX`, que reenvía a `api.pwnedpasswords.com` con relleno.
  4. **Lo que una página sabe de ti**: `GET /api/yo` devuelve lo que Cloudflare ya sabe de la conexión (IP, ciudad aproximada, compañía, TLS) y el navegador agrega dispositivo, pantalla, idioma, zona horaria y batería. Avisa si se abrió dentro de Instagram/TikTok o si la zona horaria no cuadra con la IP (VPN). No se guarda nada.
- La caja del restaurante vive ahora en `/restaurante` (también `/caja` y `/pollos`); `/cocina`, `/pantalla` y `/admin` no cambian.
- El checador es `GET /api/escaneo?sitio=dominio` (y `?stats=1` para el contador). Solo hace lo que haría un navegador: pide la página principal y `/.well-known/security.txt`, lee las cabeceras y consulta DNS públicos (SPF, DMARC, DNSSEC, CAA). No busca archivos expuestos ni prueba vulnerabilidades. Guarda el resultado 10 minutos por dominio, limita a 8 revisiones nuevas por IP cada 10 minutos (la IP se guarda como huella y se borra al día) y 600 por hora en total. La tabla `escaneos` se crea sola.
- Por ahora la portada no lleva datos personales ni redes; la sección final invita a compartir el sitio.
- Pruebas del checador: `npm test`.

## Estructura

```text
pos-restaurante-cloudflare/
├── functions/
│   ├── _shared/
│   │   ├── auth.js
│   │   └── http.js
│   └── api/
│       ├── login.js
│       ├── menu.js
│       ├── clientes.js
│       ├── reportes.js
│       ├── productos.js
│       ├── productos/
│       │   └── [id].js
│       ├── orders.js
│       └── orders/
│           └── [id].js
├── migrations/
│   ├── 0001_init.sql
│   └── 0002_dashboard.sql
├── public/
│   ├── app.js
│   ├── index.html          (portada: hola)
│   ├── herramientas.html   (herramientas de seguridad)
│   ├── restaurante.html    (caja)
│   ├── admin.js
│   ├── admin.html
│   └── styles.css
├── package.json
└── wrangler.toml
```

## Requisitos

- Node.js 20 o posterior y npm.
- Una cuenta de Cloudflare.
- El proyecto usa Wrangler 4, Cloudflare Pages Functions y un binding D1 llamado `DB`.

## Desarrollo local

1. Abre una terminal dentro de esta carpeta.
2. Instala la dependencia de desarrollo:

   ```powershell
   npm install
   ```

3. Crea la base D1:

   ```powershell
   npx wrangler d1 create pos-restaurante-db
   ```

4. Copia el `database_id` que devuelva Wrangler y reemplaza `REEMPLAZA_CON_EL_ID_DE_D1` en `wrangler.toml`.
5. Aplica el esquema y los productos demo a la base local:

   ```powershell
   npm run db:local
   ```

6. Crea `.dev.vars` junto a `wrangler.toml` con credenciales solo locales:

   ```text
   POS_USER=cajero
   POS_PASSWORD=elige-una-clave-local-larga
   POS_SESSION_SECRET=crea-una-clave-aleatoria-larga-de-al-menos-32-caracteres
   ```

   No agregues esos valores a Git. `.dev.vars` está en `.gitignore`.

7. Inicia Pages localmente:

   ```powershell
   npm run dev
   ```

Abre la URL que muestre Wrangler, normalmente `http://localhost:8788`.

## Crear D1 y desplegar

1. Inicia sesión con Wrangler:

   ```powershell
   npx wrangler login
   npx wrangler whoami
   ```

2. Crea una base D1 en tu cuenta:

   ```powershell
   npx wrangler d1 create pos-restaurante-db
   ```

3. Coloca el ID devuelto en `wrangler.toml`, en `database_id`. El nombre configurado debe seguir siendo `pos-restaurante-db`.
4. Si aún no existe el proyecto Pages, créalo con la rama de producción:

   ```powershell
   npx wrangler pages project create pos-restaurante --production-branch main
   ```

   El ID de D1 de este despliegue ya está colocado en `wrangler.toml`.

5. Aplica las migraciones en la base remota **una sola vez por cada migración pendiente**:

   ```powershell
   npm run db:remote
   ```

6. Configura las credenciales de cajero como secretos. Wrangler preguntará cada valor de manera interactiva; no los pongas en el archivo de configuración:

   ```powershell
   npx wrangler pages secret put POS_USER --project-name pos-restaurante
   npx wrangler pages secret put POS_PASSWORD --project-name pos-restaurante
   npx wrangler pages secret put POS_SESSION_SECRET --project-name pos-restaurante
   ```

   Usa una contraseña larga y un secreto de sesión aleatorio de al menos 32 caracteres. Para producción, genera valores nuevos; no reutilices los ejemplos locales.

7. Despliega la carpeta estática y las Pages Functions:

   ```powershell
   npm run deploy
   ```

   O directamente:

   ```powershell
   npx wrangler pages deploy ./public --project-name pos-restaurante
   ```

8. Abre el dominio `*.pages.dev` mostrado al desplegar. Si necesitas un dominio propio, asígnalo al proyecto desde **Workers & Pages → pos-restaurante → Custom domains**.

## Configuración y seguridad

- `IVA_RATE` se define como variable no secreta en `wrangler.toml`, en decimal: `0.16`.
- `STORE_NAME` y `TIME_ZONE` también son variables informativas.
- Cambia `POS_USER`, `POS_PASSWORD` o `POS_SESSION_SECRET` con `wrangler pages secret put ...` para rotarlos.
- La sesión es una cookie firmada HMAC, `HttpOnly`, `SameSite=Strict` y `Secure` en HTTPS; vence en 12 horas.
- El inicio de sesión comparte una cuenta de cajero configurada por secretos de entorno. Para varios cajeros identificados individualmente se necesitaría una tabla de usuarios y administración de contraseñas.
- Tarjeta, efectivo y transferencia son métodos registrados en la orden; no hay integración con un adquirente ni se capturan números de tarjeta. No marques pagos como confirmados por una plataforma externa hasta verificar su pago.
- Usa siempre `https://` en producción. El HTML carga Tailwind desde su CDN, así que hace falta conexión para descargar los estilos de interfaz. El ticket usa CSS propio y no tiene bordes redondeados.

## API implementada

| Método | Ruta | Acceso | Función |
|---|---|---|---|
| `GET` | `/api/menu` | Público | Lee productos activos de D1 |
| `POST` | `/api/login` | Público | Inicia sesión y crea cookie firmada |
| `DELETE` | `/api/login` | Público | Cierra sesión |
| `GET` | `/api/orders` | Cajero/Admin | Lista órdenes recientes (acepta `limite`, `offset`, `estado`) |
| `POST` | `/api/orders` | Cajero | Valida precios/modificadores, guarda orden + detalle en un batch D1 atómico y actualiza el historial del cliente |
| `GET` | `/api/orders/{id}` | Cajero | Obtiene orden para reimprimir el ticket |
| `PATCH` | `/api/orders/{id}` | Admin | Cancela una orden (`{"estado":"cancelado"}`) |
| `GET` | `/api/productos` | Admin | Lista todos los productos, incluidos los inactivos |
| `POST` | `/api/productos` | Admin | Crea un producto nuevo |
| `PUT` | `/api/productos/{id}` | Admin | Actualiza nombre/precio/categoría/modificadores/estado |
| `DELETE` | `/api/productos/{id}` | Admin | Baja lógica (`activo = 0`), no borra historial |
| `GET` | `/api/clientes` | Admin | Busca (`q`) y pagina (`limite`, `offset`) los clientes derivados del historial de órdenes |
| `GET` | `/api/reportes` | Admin | Ventas de los últimos 7 días, top 5 productos, ventas por método de pago y totales de hoy/del mes |

## Panel de administración (`/admin.html`)

Reutiliza la misma cookie de sesión del cajero (no hay cuentas separadas). Incluye 4 pestañas:

- **Resumen**: tarjetas de ventas de hoy, del mes, ticket promedio y clientes, y gráficas SVG: ritmo por hora contra ayer, últimos 7 días, método de pago, origen y top 5 productos.
- **Productos**: tabla con todos los productos (activos e inactivos), alta, edición y baja lógica.
- **Clientes**: búsqueda por nombre/teléfono y tabla paginada (20 por página) con pedidos totales y gasto acumulado. Los clientes se generan automáticamente a partir del teléfono capturado en cada orden; no hay un formulario de alta manual.
- **Órdenes**: listado filtrable por estado con botón para cancelar órdenes no canceladas.

La migración `0002_dashboard.sql` agrega la tabla `clientes` (clave natural: `telefono`) y rellena el historial a partir de las órdenes ya guardadas; actualiza tanto la base local como la remota con `npm run db:local` / `npm run db:remote` antes de usar el panel.

## Modificar el menú

Los productos demo se insertan en `migrations/0001_init.sql`. Para cambiar un menú ya desplegado, crea una nueva migración SQL y aplícala con `npm run db:local` o `npm run db:remote`. No vuelvas a ejecutar manualmente el archivo inicial contra una base ya poblada, porque contiene los productos de demostración.

## Impresión

El ticket se prepara en 80 mm, tipografía Courier, blanco y negro y sin controles al imprimir. Selecciona papel de 80 mm y desactiva encabezados/pies de página desde el diálogo del navegador. El resultado físico puede variar según el driver y las opciones de la impresora térmica.
