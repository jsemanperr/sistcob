import { requireSession } from "../_shared/auth.js";
import {
  fromCents,
  intParam,
  invalid,
  ivaRate,
  json,
  parseJsonArray,
  readJson,
  toCents,
} from "../_shared/http.js";

const ORIGINS = new Set(["Mostrador", "Teléfono", "DoorDash", "Uber Eats"]);
const PAYMENT_METHODS = new Set(["Efectivo", "Tarjeta", "Transferencia", "Plataforma"]);
const ESTADOS = new Set(["pendiente", "completado", "cancelado"]);
const MAX_LINEAS = 40;
const MAX_CANTIDAD = 50;

export async function onRequestGet({ request, env }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión para consultar las órdenes." }, 401);
  }

  const url = new URL(request.url);
  const limite = intParam(url, "limite", 30, 1, 100);
  const offset = intParam(url, "offset", 0, 0, 1_000_000);
  const estado = url.searchParams.get("estado");
  const filtroEstado = ESTADOS.has(estado) ? estado : null;
  const where = filtroEstado ? "WHERE estado = ?" : "";
  const filtros = filtroEstado ? [filtroEstado] : [];

  try {
    const [result, conteo] = await Promise.all([
      env.DB.prepare(
        `SELECT id, fecha, total, cliente_nombre, cliente_telefono, origen, metodo_pago, estado, codigo_recogida
         FROM ordenes
         ${where}
         ORDER BY fecha DESC
         LIMIT ? OFFSET ?`,
      )
        .bind(...filtros, limite, offset)
        .all(),
      env.DB.prepare(`SELECT COUNT(*) AS total FROM ordenes ${where}`)
        .bind(...filtros)
        .first(),
    ]);
    return json({ ordenes: result.results, total: conteo.total, limite, offset });
  } catch (error) {
    console.error("No fue posible consultar las órdenes recientes.", error);
    return json({ error: "No se pudieron consultar las órdenes." }, 500);
  }
}

function texto(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/gu, " ") : "";
}

export async function onRequestPost({ request, env }) {
  if (!(await requireSession(request, env))) {
    return json({ error: "Inicia sesión antes de cobrar." }, 401);
  }

  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) {
      return invalid("El contenido de la orden no es válido.");
    }
    console.error("No fue posible leer la orden.", error);
    return json({ error: "No se pudo leer la orden." }, 500);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return invalid("El contenido de la orden no es válido.");
  }

  const nombre = texto(body.cliente_nombre);
  const telefonoCapturado = texto(body.cliente_telefono);
  const correo = texto(body.cliente_correo).toLowerCase();
  const direccion = texto(body.cliente_direccion);
  if (nombre.length < 2 || nombre.length > 100) {
    return invalid("Escribe el nombre del cliente (2-100 caracteres).");
  }
  if (!/^\+?[0-9 ()-]{7,20}$/u.test(telefonoCapturado)) {
    return invalid("El teléfono no tiene un formato válido.");
  }
  // El teléfono es la clave del cliente: se normaliza para que
  // "55 1234-5678" y "5512345678" sean el mismo cliente.
  const telefono = telefonoCapturado.replace(/[\s()-]/gu, "");
  const digitos = telefono.replace(/\D/gu, "").length;
  if (digitos < 7 || digitos > 15) return invalid("El teléfono debe tener entre 7 y 15 dígitos.");
  if (correo && (correo.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(correo))) {
    return invalid("El correo no tiene un formato válido.");
  }
  if (direccion.length > 200) return invalid("La dirección es demasiado larga.");
  if (!ORIGINS.has(body.origen)) return invalid("Selecciona un origen de pedido válido.");
  if (!PAYMENT_METHODS.has(body.metodo_pago)) return invalid("Selecciona un método de pago válido.");
  if (!Array.isArray(body.productos) || body.productos.length < 1 || body.productos.length > MAX_LINEAS) {
    return invalid(`La orden debe contener entre 1 y ${MAX_LINEAS} productos.`);
  }

  // 1) Validación estructural de cada línea (sin tocar la base).
  const solicitadas = [];
  for (const item of body.productos) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return invalid("Uno de los productos de la orden no es válido.");
    }
    const productoId = Number(item.producto_id);
    const cantidad = Number(item.cantidad);
    if (!Number.isSafeInteger(productoId) || productoId < 1) return invalid("Producto inválido.");
    if (!Number.isSafeInteger(cantidad) || cantidad < 1 || cantidad > MAX_CANTIDAD) {
      return invalid(`La cantidad debe ser de 1 a ${MAX_CANTIDAD} por producto.`);
    }
    const modificadores = item.modificadores ?? [];
    if (!Array.isArray(modificadores) || modificadores.length > 12) {
      return invalid("Los modificadores seleccionados no son válidos.");
    }
    if (modificadores.some((modificador) => typeof modificador !== "string")) {
      return invalid("Los modificadores seleccionados no son válidos.");
    }
    solicitadas.push({ productoId, cantidad, modificadores: [...new Set(modificadores)] });
  }

  const iva = ivaRate(env);
  if (iva === null) {
    console.error("IVA_RATE debe ser un número entre 0 y 0.25.");
    return json({ error: "La configuración de impuestos no es válida." }, 500);
  }

  try {
    // 2) Una sola consulta para todos los productos: el precio siempre sale
    //    de la base, nunca del navegador.
    const ids = [...new Set(solicitadas.map((linea) => linea.productoId))];
    const { results } = await env.DB.prepare(
      `SELECT id, nombre, precio, modificadores_disponibles
       FROM productos
       WHERE activo = 1 AND id IN (${ids.map(() => "?").join(", ")})`,
    )
      .bind(...ids)
      .all();
    const catalogo = new Map(results.map((producto) => [producto.id, producto]));

    const lineas = [];
    for (const solicitada of solicitadas) {
      const producto = catalogo.get(solicitada.productoId);
      if (!producto) return invalid("Uno de los productos ya no está disponible. Actualiza el menú.");

      const disponibles = parseJsonArray(producto.modificadores_disponibles);
      if (solicitada.modificadores.some((modificador) => !disponibles.includes(modificador))) {
        return invalid(`Los modificadores de ${producto.nombre} no son válidos.`);
      }

      const precioCentavos = toCents(producto.precio);
      if (!Number.isSafeInteger(precioCentavos) || precioCentavos < 0 || precioCentavos > 10_000_000) {
        console.error(`El precio del producto ${producto.id} no es válido.`);
        return json({ error: "La configuración de un producto no es válida." }, 500);
      }
      lineas.push({
        id: producto.id,
        nombre: producto.nombre,
        cantidad: solicitada.cantidad,
        modificadores: solicitada.modificadores,
        precioCentavos,
        subtotalCentavos: precioCentavos * solicitada.cantidad,
      });
    }

    // 3) Totales en centavos enteros; el IVA se redondea una sola vez.
    const subtotalCentavos = lineas.reduce((total, linea) => total + linea.subtotalCentavos, 0);
    const impuestoCentavos = Math.round(subtotalCentavos * iva);
    const totalCentavos = subtotalCentavos + impuestoCentavos;
    const id = crypto.randomUUID();
    const fecha = new Date().toISOString();
    const codigoRecogida = id.slice(0, 6).toUpperCase();

    // 4) Orden + detalle + cliente en un único batch: D1 lo ejecuta como una
    //    transacción, así que o se guarda todo o nada.
    const statements = [
      env.DB.prepare(
        `INSERT INTO ordenes (
           id, fecha, enviado_en, subtotal, impuesto, total, cliente_nombre,
           cliente_telefono, cliente_correo, cliente_direccion, origen, metodo_pago, estado, codigo_recogida
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completado', ?)`,
      ).bind(
        id,
        fecha,
        fecha,
        fromCents(subtotalCentavos),
        fromCents(impuestoCentavos),
        fromCents(totalCentavos),
        nombre,
        telefono,
        correo || null,
        direccion || null,
        body.origen,
        body.metodo_pago,
        codigoRecogida,
      ),
      ...lineas.map((linea) =>
        env.DB.prepare(
          `INSERT INTO detalle_orden (
             orden_id, producto_id, nombre_producto, cantidad, precio_unitario,
             subtotal, modificadores_seleccionados
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          id,
          linea.id,
          linea.nombre,
          linea.cantidad,
          fromCents(linea.precioCentavos),
          fromCents(linea.subtotalCentavos),
          JSON.stringify(linea.modificadores),
        ),
      ),
      env.DB.prepare(
        `INSERT INTO clientes (nombre, telefono, correo, direccion, primera_compra, ultima_compra, pedidos_total, gastado_total)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(telefono) DO UPDATE SET
           nombre = excluded.nombre,
           correo = COALESCE(NULLIF(excluded.correo, ''), clientes.correo),
           direccion = COALESCE(NULLIF(excluded.direccion, ''), clientes.direccion),
           ultima_compra = excluded.ultima_compra,
           pedidos_total = clientes.pedidos_total + 1,
           gastado_total = ROUND(clientes.gastado_total + excluded.gastado_total, 2)`,
      ).bind(nombre, telefono, correo || null, direccion || null, fecha, fecha, fromCents(totalCentavos)),
    ];

    await env.DB.batch(statements);

    return json(
      {
        orden: {
          id,
          fecha,
          enviado_en: fecha,
          subtotal: fromCents(subtotalCentavos),
          impuesto: fromCents(impuestoCentavos),
          total: fromCents(totalCentavos),
          cliente_nombre: nombre,
          cliente_telefono: telefono,
          cliente_correo: correo || null,
          cliente_direccion: direccion || null,
          origen: body.origen,
          metodo_pago: body.metodo_pago,
          estado: "completado",
          codigo_recogida: codigoRecogida,
          productos: lineas.map((linea) => ({
            producto_id: linea.id,
            nombre: linea.nombre,
            cantidad: linea.cantidad,
            precio_unitario: fromCents(linea.precioCentavos),
            subtotal: fromCents(linea.subtotalCentavos),
            modificadores: linea.modificadores,
          })),
        },
      },
      201,
    );
  } catch (error) {
    console.error("No fue posible registrar la orden.", error);
    return json({ error: "No se pudo registrar la orden. No se completó el cobro." }, 500);
  }
}
