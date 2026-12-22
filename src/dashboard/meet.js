'use strict';

(() => {
  const api = window.copilot;
  const panel = document.getElementById('meet');
  const select = document.getElementById('meetWindow');
  const find = document.getElementById('listMeet');
  const analyze = document.getElementById('analyzeMeet');
  const result = document.getElementById('meetResult');
  let active;
  let revision = 0;

  function reset(state) {
    const id = state.canReadMeet ? state.meetingId : null;
    if (active === id) return;
    active = id;
    revision++;
    panel.classList.toggle('hidden', !id);
    find.disabled = false;
    select.replaceChildren(new Option('Select a window', ''));
    select.disabled = analyze.disabled = true;
    result.textContent = '';
  }

  select.onchange = () => {
    analyze.disabled = !select.value;
    result.textContent = '';
  };

  async function request(list) {
    const version = ++revision;
    find.disabled = select.disabled = analyze.disabled = true;
    result.textContent = list ? 'Looking for Meet windows…' : 'Reading the selected window…';
    try {
      const response = list ? await api.listMeetWindows() : await api.analyzeMeet(select.value);
      if (version !== revision) return;
      if (list || response.error) select.replaceChildren(new Option('Select a window', ''));
      if (response.error) result.textContent = response.error;
      else if (list) {
        for (const w of response.result) select.add(new Option(w.name, w.key));
        result.textContent = response.result.length ? '' : 'No visible Meet windows found.';
      } else result.textContent = response.result || 'No suggestion returned.';
    } catch {
      if (version === revision) result.textContent = 'Could not reach the app.';
    } finally {
      if (version === revision) {
        find.disabled = false;
        select.disabled = select.options.length < 2;
        analyze.disabled = !select.value;
      }
    }
  }

  find.onclick = () => request(true);
  analyze.onclick = () => request(false);
  api.on('state', reset);
  api.state().then(state => { if (!revision) reset(state); });
})();
