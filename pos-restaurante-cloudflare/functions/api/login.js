import { json, readJson } from "../_shared/http.js";
import {
  clearSessionCookie,
  loginResponse,
  sessionUser,
  verifyCredentials,
} from "../_shared/auth.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Permite al frontend saber si ya hay una sesión activa al recargar la página.
export async function onRequestGet({ request, env }) {
  const usuario = await sessionUser(request, env);
  if (!usuario) return json({ autenticado: false }, 401);
  return json({ autenticado: true, usuario });
}

export async function onRequestPost({ request, env }) {
  try {
    if (
      !env.POS_USER ||
      !env.POS_PASSWORD ||
      !env.POS_SESSION_SECRET ||
      env.POS_SESSION_SECRET.length < 32
    ) {
      console.error("Faltan secretos de autenticación o POS_SESSION_SECRET es demasiado corto.");
      return json({ error: "La autenticación no está configurada correctamente en el servidor." }, 500);
    }

    const body = await readJson(request, 4_096);
    const username =
      body && typeof body.username === "string" ? body.username.trim() : "";
    const password =
      body && typeof body.password === "string" ? body.password : "";

    if (
      !username ||
      !password ||
      username.length > 128 ||
      password.length > 256 ||
      !(await verifyCredentials(username, password, env))
    ) {
      // Pequeño retraso para encarecer ataques de fuerza bruta.
      await sleep(600);
      return json({ error: "Usuario o contraseña incorrectos." }, 401);
    }

    const response = json({ ok: true, usuario: username });
    return await loginResponse(request, username, env, response);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) {
      return json({ error: "Solicitud inválida." }, 400);
    }
    console.error("No fue posible iniciar sesión.", error);
    return json({ error: "No se pudo iniciar sesión." }, 500);
  }
}

export async function onRequestDelete({ request }) {
  return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie(request) });
}
