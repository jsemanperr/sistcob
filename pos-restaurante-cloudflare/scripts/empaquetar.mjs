// Empaqueta public/ dentro de functions/_shared/assets.gen.js para que la
// Function sirva el sitio completo (HTML, JS y CSS) sin subir archivos
// estáticos aparte. Ejecútalo antes de `wrangler pages dev` o de publicar.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";

const RAIZ = new URL("..", import.meta.url).pathname;
const PUBLICO = join(RAIZ, "public");
const TIPOS = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

const activos = {};
for (const nombre of readdirSync(PUBLICO).sort()) {
  const tipo = TIPOS[extname(nombre)];
  if (!tipo) continue;
  const cuerpo = readFileSync(join(PUBLICO, nombre), "utf8");
  const etag = `"${createHash("sha256").update(cuerpo).digest("hex").slice(0, 16)}"`;
  activos[`/${nombre}`] = { tipo, etag, cuerpo };
}
activos["/"] = activos["/index.html"];

writeFileSync(
  join(RAIZ, "functions/_shared/assets.gen.js"),
  `// Generado por scripts/empaquetar.mjs: no lo edites a mano.\nexport const ACTIVOS = ${JSON.stringify(activos)};\n`,
);
console.log(`Empaquetados ${Object.keys(activos).length - 1} archivos.`);
