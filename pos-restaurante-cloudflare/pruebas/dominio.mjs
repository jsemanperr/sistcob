import assert from "node:assert/strict";
import { registrable } from "../functions/api/dominio.js";

assert.equal(registrable("www.mercadolibre.com.mx"), "mercadolibre.com.mx");
assert.equal(registrable("sat.gob.mx"), "sat.gob.mx");
assert.equal(registrable("a.b.bbva-mx-seguridad.xyz"), "bbva-mx-seguridad.xyz");
assert.equal(registrable("jsemanper.win"), "jsemanper.win");
assert.equal(registrable("login.amazon.co.uk"), "amazon.co.uk");
console.log("dominio: todo OK");
