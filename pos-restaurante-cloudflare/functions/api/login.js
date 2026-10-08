import { json, readJson } from "../_shared/http.js";
import { loginResponse, verifyCredentials } from "../_shared/auth.js";

export async function onRequestPost({ request, env }) {
  try {
    const body = await readJson(request, 4_096);
    const username =
      body && typeof body.username === "string" ? body.username : "";
    const password =
      body && typeof body.password === "string" ? body.password : "";

    if (
      !env.POS_USER ||
      !env.POS_PASSWORD ||
      !env.POS_SESSION_SECRET ||
      env.POS_SESSION_SECRET.length < 32
    ) {
      console.error("Faltan secretos de autenticación o POS_SESSION_SECRET es demasiado corto.");
      return json({ error: "La autenticación no está configurada correctamente en el servidor." }, 500);
    }

    if (
      username.length > 128 ||
      password.length > 256 ||
      !(await verifyCredentials(username, password, env))
    ) {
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
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return json(
    { ok: true },
    200,
    {
      "Set-Cookie": `pos_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`,
    },
  );
}
