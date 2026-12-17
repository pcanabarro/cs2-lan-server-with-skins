"use strict";

for (const scene of document.querySelectorAll(".mirage-animada")) {
  const source = scene.querySelector("[data-mirage-motion]");
  const control = scene.querySelector("[data-pausar-mirage]");
  if (!source || !control) continue;

  let paused = false;
  function update() {
    source.media = paused ? "not all" : "(prefers-reduced-motion: no-preference)";
    const portuguese = window.I18N?.lang() === "pt-BR";
    control.textContent = paused ? (portuguese ? "Animar" : "Play") : (portuguese ? "Pausar" : "Pause");
    control.setAttribute("aria-label", paused
      ? (portuguese ? "Animar as galinhas" : "Play chicken animation")
      : (portuguese ? "Pausar animação das galinhas" : "Pause chicken animation"));
  }

  control.addEventListener("click", () => {
    paused = !paused;
    update();
  });
  update();
}
