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
