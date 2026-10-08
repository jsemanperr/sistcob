const COOKIE_NAME = "pos_session";
const SESSION_SECONDS = 12 * 60 * 60;

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function fromBase64Url(value) {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function matchesSecret(input, expected) {
  const encoder = new TextEncoder();
  const [inputHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(input)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const actual = new Uint8Array(inputHash);
  const wanted = new Uint8Array(expectedHash);
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) {
    difference |= actual[index] ^ wanted[index];
  }
  return difference === 0;
}

function cookieOptions(request, maxAge) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

export async function createSession(username, secret) {
  const payload = toBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        username,
        expires: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
        nonce: crypto.randomUUID(),
      }),
    ),
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret),
    new TextEncoder().encode(payload),
  );
  return `${payload}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function hasValidSession(request, secret) {
  if (!secret) return false;

  const cookie = request.headers.get("cookie") || "";
  const token = cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE_NAME}=`))
    ?.slice(COOKIE_NAME.length + 1);
  if (!token) return false;

  const [payload, encodedSignature, extra] = token.split(".");
  if (!payload || !encodedSignature || extra) return false;

  try {
    const valid = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      fromBase64Url(encodedSignature),
      new TextEncoder().encode(payload),
    );
    if (!valid) return false;

    const data = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    return typeof data.username === "string" && data.expires > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

export async function verifyCredentials(username, password, env) {
  if (!env.POS_USER || !env.POS_PASSWORD || !env.POS_SESSION_SECRET) return false;
  const [validUser, validPassword] = await Promise.all([
    matchesSecret(username, env.POS_USER),
    matchesSecret(password, env.POS_PASSWORD),
  ]);
  return validUser && validPassword;
}

export async function requireSession(request, env) {
  return hasValidSession(request, env.POS_SESSION_SECRET);
}

export async function loginResponse(request, username, env, response) {
  const token = await createSession(username, env.POS_SESSION_SECRET);
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const headers = new Headers(response.headers);
  headers.append(
    "Set-Cookie",
    `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}${secure}`,
  );
  return new Response(response.body, { status: response.status, headers });
}

export function clearSessionCookie(request) {
  return cookieOptions(request, 0);
}
