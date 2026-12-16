// Un letrero de neón que dice hola. La "a" falla de vez en cuando, como los de verdad.
const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
const letrero = document.getElementById("letrero");
const falla = document.getElementById("falla");
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
let ocupado = false;

async function parpadeo(nodo, pasos) {
  for (const ms of pasos) {
    nodo.classList.toggle("off");
    await esperar(ms);
  }
  nodo.classList.remove("off");
}

async function fallar() {
  if (!document.hidden && !ocupado) await parpadeo(falla, [60, 90, 40, 700, 80, 50]);
  setTimeout(fallar, 4000 + Math.random() * 9000);
}

// Tocarlo lo apaga; tocarlo otra vez lo prende con su arranque titubeante.
letrero.addEventListener("click", async () => {
  if (ocupado) return;
  ocupado = true;
  if (!document.body.classList.contains("apagado")) {
    document.body.classList.add("apagado");
  } else {
    document.body.classList.remove("apagado");
    if (!quieto) {
      const letras = [...letrero.querySelectorAll(".letra")];
      letras.forEach((l) => l.classList.add("off"));
      for (const l of letras) {
        await esperar(120 + Math.random() * 160);
        parpadeo(l, [50, 70, 40, 110]);
      }
      await esperar(400);
    }
  }
  ocupado = false;
});

if (!quieto) setTimeout(fallar, 2500);
