// Public Online Sequencer search. The Studio can also use the loopback helper
// when a hosted search service is unavailable. Files are converted in the tab.
const library = (() => {
  const site = 'https://onlinesequencer.net';
  const local = 'http://127.0.0.1:38765';
  const hosted = document.querySelector('meta[name="sequence-api"]')?.content || '';
  const input = $('libQuery'), order = $('libOrder'), results = $('libResults');
  const localStart = location.origin === local;
  let base = hosted, active = null, page = 1, more = false;
  const idPattern = /^[1-9]\d{0,8}$/;
  const sequenceId = q => {
    if (idPattern.test(q)) return q;
    return q.match(/^(?:https?:\/\/)?(?:www\.)?onlinesequencer\.net\/(?:embed\/)?([1-9]\d{0,8})\/?(?:[?#].*)?$/i)?.[1];
  };
  const query = () => input.value.trim();
  function externalURL(number = 1) {
    const q = query(), id = sequenceId(q);
    if (id) return site + '/' + id;
    const u = new URL('/sequences', site);
    if (q) u.searchParams.set('search', q);
    if (order.value === 'popular') u.searchParams.set('sort','2');
    if (q || order.value === 'popular') u.searchParams.set('date','4');
    if (q) u.searchParams.set('type','3');
    if (number > 1) u.searchParams.set('page', number);
    return u.href;
  }
  function message(text, error = false) {
    $('libMessage').textContent = text;
    $('libMessage').classList.toggle('error', error);
  }
  function refresh() {
    const id = sequenceId(query());
    $('libState').textContent = base === local ? 'Local search connected' : base ? '' : 'Opens in a new tab';
    $('libState').classList.toggle('ready', base === local);
    $('libHelp').hidden = !!base && !$('libMessage').classList.contains('error');
    $('libSubmit').textContent = (id ? (base ? 'Load' : 'Open') : query() ? 'Search' : 'Browse') + (base ? '' : ' ↗');
    $('libSubmit').disabled = !!active;
    order.disabled = !!id;
    $('libOpen').href = externalURL(page);
    $('libOpen').hidden = !base;
    $('libPages').hidden = !results.childElementCount;
    $('libPage').textContent = 'Page ' + page;
    $('libPrev').disabled = !!active || page <= 1;
    $('libNext').disabled = !!active || !more;
    $('localPlayer').href = local + '/#' + new URLSearchParams({q:query(), order:order.value});
    $('libConnect').disabled = !!active;
    results.querySelectorAll('button').forEach(button => button.disabled = !!active);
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
    results.replaceChildren();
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
  async function request(url, status, done) {
    cancel();
    const controller = active = new AbortController();
    const timeout = setTimeout(() => controller.abort(), url.endsWith('/health') ? 12000 : 34000);
    message(status);
    refresh();
    try {
      const response = await fetch(url, {signal: controller.signal, credentials:'omit', referrerPolicy:'no-referrer'});
      const json = response.headers.get('Content-Type')?.includes('application/json');
      const payload = json ? await response.json() : new Uint8Array(await response.arrayBuffer());
      if (controller !== active) return;
      if (!response.ok) throw new Error(payload.error || 'Unable to load this sequence.');
      message('');
      done(payload, response);
    } catch (e) {
      if (controller !== active) return;
      if (e.name === 'AbortError' && url.endsWith('/health')) {
        $('libHelp').open = true;
        message('Could not connect in this tab. Open Studio with search using the link below.', true);
      }
      else if (e.name === 'AbortError') message('The request timed out. Please try again.', true);
      else if (e instanceof TypeError && url.startsWith(local + '/')) {
        base = hosted;
        results.replaceChildren();
        $('libHelp').open = true;
        message('Local search is unavailable. Restart the helper or search on Online Sequencer.', true);
      } else {
        message(e instanceof TypeError ? 'Search is unavailable. Open Online Sequencer directly or try again.' : e.message, true);
      }
    } finally {
      clearTimeout(timeout);
      if (active === controller) { active = null; refresh(); }
    }
  }
  function load(item) {
    if (!idPattern.test(item.id)) return;
    const requestId = ++songRequest;
    request(base + '/sequence/' + item.id, 'Loading ' + (item.title || 'sequence ' + item.id) + '…', (data, response) => {
      if (requestId !== songRequest) return;
      if (!(data instanceof Uint8Array)) throw new Error('No sequence data received.');
      const title = decodeURIComponent(response.headers.get('X-Sequence-Title') || '') || item.title || 'Sequence ' + item.id;
      const name = title.replace(/\.midi?$/i,'') + '.mid';
      loadSong(SequenceMidi.convert(data), name, item);
      $('libToggle').focus({preventScroll:true});
    });
  }
  function row(item) {
    const div = document.createElement('div'), label = document.createElement('div');
    const title = document.createElement('a'), sub = document.createElement('div');
    const time = document.createElement('time'), button = document.createElement('button');
    div.className = 'libItem';
    title.href = site + '/' + item.id;
    title.target = '_blank';
    title.rel = 'noopener noreferrer';
    title.textContent = item.title || 'Sequence ' + item.id;
    title.title = 'Open on Online Sequencer';
    sub.className = 'muted';
    sub.textContent = [item.author || 'Anonymous', item.notes && item.notes + ' notes'].filter(Boolean).join(' · ');
    time.textContent = item.duration || '';
    button.textContent = 'Load';
    button.className = 'libSmall';
    button.setAttribute('aria-label', 'Load ' + title.textContent);
    button.onclick = () => load(item);
    label.append(title, sub);
    div.append(label, time, button);
    return div;
  }
  function search(number = 1) {
    const q = query(), id = sequenceId(q);
    if (!id && /^(?:https?:\/\/|(?:www\.)?onlinesequencer\.net\/)/i.test(q)) {
      message('Use a song link such as https://onlinesequencer.net/516967.', true);
      return;
    }
    if (!base) {
      window.open(externalURL(number), '_blank', 'noopener,noreferrer');
      $('libHelp').open = true;
      return;
    }
    if (id) return load({id});
    const params = new URLSearchParams({q, order:order.value, page:number});
    request(base + '/search?' + params, 'Searching Online Sequencer…', data => {
      if (!Array.isArray(data.items)) throw new Error('No readable results received.');
      const items = data.items.filter(item => idPattern.test(item.id));
      page = number;
      more = !!data.more;
      results.replaceChildren(...items.map(row));
      results.scrollTop = 0;
      message(items.length ? '' : 'No sequences found. Try a shorter title or a different spelling.');
    });
  }
  function connectLocal() {
    request(local + '/health', 'Connecting to local search…', data => {
      if (data.service !== 'sledge-search') throw new Error('The search helper is unavailable.');
      base = local;
      $('libHelp').open = false;
      queueMicrotask(() => search());
    });
  }
  $('libForm').onsubmit = e => { e.preventDefault(); search(); };
  $('libToggle').onclick = () => expand($('library').hidden);
  $('libPrev').onclick = () => search(page - 1);
  $('libNext').onclick = () => search(page + 1);
  $('libConnect').onclick = connectLocal;
  input.oninput = reset;
  order.onchange = () => { reset(); if (base) search(); };
  if (localStart) {
    const params = new URLSearchParams(location.hash.slice(1));
    input.value = (params.get('q') || '').slice(0,160);
    if (params.get('order') === 'newest') order.value = 'newest';
  }
  refresh();
  if (localStart || location.hash === '#local-search') connectLocal();
  return {cancel, collapse: () => expand(false)};
})();
