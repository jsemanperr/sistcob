export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

export function invalid(message) {
  return json({ error: message }, 400);
}

export async function readJson(request, maxBytes = 16_384) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > maxBytes) {
    throw new RangeError("La solicitud excede el tamaño permitido.");
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
    throw new RangeError("La solicitud excede el tamaño permitido.");
  }

  return JSON.parse(raw);
}

// Lee un entero de la query string dentro de un rango; si no es válido usa el
// valor por defecto (evita LIMIT/OFFSET con decimales, que SQLite rechaza).
export function intParam(url, name, fallback, min, max) {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "") return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback;
}

// Valida IVA_RATE una sola vez por petición. Devuelve null si es inválido.
export function ivaRate(env) {
  const iva = Number(env.IVA_RATE ?? "0.16");
  return Number.isFinite(iva) && iva >= 0 && iva <= 0.25 ? iva : null;
}

// Convierte importes a centavos enteros para evitar errores de punto flotante.
export function toCents(value) {
  return Math.round(Number(value) * 100);
}

export function fromCents(cents) {
  return cents / 100;
}

// Parse defensivo de columnas JSON (una fila corrupta no tumba todo el menú).
export function parseJsonArray(value) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// La CDMX usa UTC-6 fijo desde que se eliminó el horario de verano (2022).
// Las fechas se guardan en UTC (ISO 8601); los reportes agrupan en hora local.
export const TIME_ZONE = "America/Mexico_City";
export const SQL_LOCAL_OFFSET = "-6 hours";
