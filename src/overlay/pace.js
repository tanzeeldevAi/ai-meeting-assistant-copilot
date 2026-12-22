'use strict';
(() => {
  const slider = document.querySelector('.livePace input');
  const out = slider.nextElementSibling;
  let timer, revision = 0;
  function show(seconds) {
    slider.value = seconds;
    out.textContent = seconds === 0 ? '0s' : seconds + 's';
    slider.setAttribute('aria-valuetext',seconds === 0 ? 'No delay' : seconds+' seconds');
  }
  async function apply() {
    clearTimeout(timer);
    const own = revision;
    try {
      const saved = await window.copilot.setPace(slider.valueAsNumber);
      if (revision === own) show(saved);
    } catch { if (revision === own) out.textContent = 'Error'; }
  }
  slider.oninput = () => {
    revision++;
    show(slider.valueAsNumber);
    clearTimeout(timer);
    timer = setTimeout(apply,80);
  };
  slider.onchange = apply;
  window.copilot.state().then(s => { if (!revision) show(s.sayInterval ?? 0); });
})();
