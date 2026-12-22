// Search and import in the Song panel. Never navigate away on submit or failure.
const library = (() => {
  const local = 'http://127.0.0.1:38765';
  const hosted = document.querySelector('meta[name="sequence-api"]')?.content;
  const localStart = location.origin === local;
  const input = $('libQuery'), order = $('libOrder'), results = $('libResults');
  const base = localStart ? local : hosted;
  let active = null, page = 1, more = false, retry = null;
  const query = () => input.value.trim();
  const validId = id => /^[1-9]\d{0,8}$/.test(id);
  function sequenceId(q) {
    if (validId(q)) return q;
    return q.match(/^(?:https?:\/\/)?(?:www\.)?onlinesequencer\.net\/(?:embed\/)?([1-9]\d{0,8})\/?(?:[?#].*)?$/i)?.[1];
  }
  function message(text, error = false) {
    $('libMessage').textContent = text;
    $('libMessage').classList.toggle('error', error);
  }
  function refresh() {
    const id = sequenceId(query());
    $('libSubmit').textContent = id ? 'Load' : query() ? 'Search' : 'Browse';
    $('libSubmit').disabled = !!active;
    order.disabled = !!id;
    $('libFooter').hidden = !results.childElementCount;
    $('libPage').textContent = 'Page ' + page;
    $('libPrev').disabled = !!active || page <= 1;
    $('libNext').disabled = !!active || !more;
    $('libRetry').disabled = !!active;
    for (const button of results.children) button.disabled = !!active;
    results.setAttribute('aria-busy', String(!!active));
  }
  function cancel() {
    if (!active) return;
    active.abort();
    active = null;
    message('');
    refresh();
  }
  function reset() {
    cancel();
    page = 1;
    more = false;
    retry = null;
    results.replaceChildren();
    $('libRetry').hidden = true;
    message('');
    refresh();
  }
  function expand(show) {
    $('library').hidden = !show;
    $('libToggle').textContent = show ? 'Hide search' : 'Search Online Sequencer';
    $('libToggle').setAttribute('aria-expanded', String(show));
    if (show) input.focus();
    else cancel();
  }
  async function fetchData(url, controller) {
    const timeout = setTimeout(() => controller.abort(), 33000);
    try {
      const response = await fetch(url, {signal:controller.signal, credentials:'omit', referrerPolicy:'no-referrer'});
      const json = response.headers.get('Content-Type')?.includes('application/json');
      const payload = json ? await response.json() : new Uint8Array(await response.arrayBuffer());
      if (!response.ok) throw new Error(payload.error || 'Could not retrieve this sequence.');
      return {payload, response};
    } finally { clearTimeout(timeout); }
  }
  async function request(path, status, done) {
    cancel();
    const controller = active = new AbortController();
    retry = () => request(path, status, done);
    $('libRetry').hidden = true;
    message(status);
    refresh();
    try {
      const data = await fetchData(base + path, controller);
      if (controller !== active) return;
      message('');
      done(data.payload, data.response);
    } catch (error) {
      if (controller !== active) return;
      $('libRetry').hidden = false;
      message(error.name === 'AbortError' ? 'The request timed out. Please try again.' :
        error instanceof TypeError ? 'Could not connect to search. Please try again.' : error.message, true);
    } finally {
      if (active === controller) { active = null; refresh(); }
    }
  }
  function load(item) {
    if (!validId(item.id)) return;
    const requestId = ++songRequest;
    request('/sequence/' + item.id, 'Loading ' + (item.title || 'sequence ' + item.id) + '…', (data, response) => {
      if (requestId !== songRequest) return;
      if (!(data instanceof Uint8Array)) throw new Error('No sequence data received.');
      const title = decodeURIComponent(response.headers.get('X-Sequence-Title') || '') || item.title || 'Sequence ' + item.id;
      loadSong(SequenceMidi.convert(data), title.replace(/\.midi?$/i,'') + '.mid', item);
      $('libToggle').focus({preventScroll:true});
    });
  }
  function row(item) {
    const button = document.createElement('button');
    const label = document.createElement('span'), title = document.createElement('b');
    const sub = document.createElement('span'), time = document.createElement('span');
    const action = document.createElement('span');
    button.className = 'libItem';
    button.type = 'button';
    title.textContent = item.title || 'Sequence ' + item.id;
    sub.className = 'muted';
    sub.textContent = [item.author || 'Anonymous', item.notes && item.notes + ' notes'].filter(Boolean).join(' · ');
    time.className = 'libDuration';
    time.textContent = item.duration || '';
    action.className = 'libAction';
    action.textContent = 'Load';
    button.setAttribute('aria-label', 'Load ' + title.textContent + ' · ' + sub.textContent + ' · ' + time.textContent);
    button.onclick = () => load(item);
    label.append(title, sub);
    button.append(label, time, action);
    return button;
  }
  function search(number = 1) {
    const q = query(), id = sequenceId(q);
    if (id) return load({id});
    if (/^(?:https?:\/\/|(?:www\.)?onlinesequencer\.net\/)/i.test(q)) {
      message('Use a song link such as https://onlinesequencer.net/516967.', true);
      return;
    }
    const params = new URLSearchParams({q, order:order.value, page:number});
    request('/search?' + params, 'Searching Online Sequencer…', data => {
      if (!Array.isArray(data.items)) throw new Error('No readable results received.');
      const items = data.items.filter(item => validId(item.id));
      page = number;
      more = !!data.more;
      results.replaceChildren(...items.map(row));
      results.scrollTop = 0;
      $('libCount').textContent = items.length + (items.length === 1 ? ' sequence' : ' sequences') + ' on this page';
      if (!items.length) message('No sequences found. Try a shorter title or a different spelling.');
    });
  }
  $('libForm').onsubmit = e => { e.preventDefault(); search(); };
  $('libToggle').onclick = () => expand($('library').hidden);
  $('libPrev').onclick = () => search(page - 1);
  $('libNext').onclick = () => search(page + 1);
  $('libRetry').onclick = () => retry?.();
  input.oninput = reset;
  order.onchange = () => { reset(); search(); };
  const params = new URLSearchParams(location.hash.slice(1));
  input.value = (params.get('q') || '').slice(0,160);
  if (params.get('order') === 'newest') order.value = 'newest';
  refresh();
  if (localStart || query() || location.hash === '#local-search') search();
  return {cancel, collapse: () => expand(false)};
})();
