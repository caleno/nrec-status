// Small enhancements; the page works without JavaScript.
(() => {
  const tip = document.querySelector('.tip');
  const showTip = (text, x, y) => {
    tip.textContent = text;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    tip.hidden = false;
  };
  const hideTip = () => { tip.hidden = true; };

  // Mobile nav toggle (no Bootstrap JS loaded, same as nrec.no).
  const toggler = document.querySelector('.navbar-toggler');
  toggler?.addEventListener('click', () => {
    const open = document.getElementById('nav').classList.toggle('show');
    toggler.setAttribute('aria-expanded', String(open));
  });

  // Tooltips on the daily uptime bars.
  document.querySelectorAll('.uptime .bar').forEach((bar) => {
    bar.addEventListener('mouseenter', () => {
      const r = bar.getBoundingClientRect();
      showTip(bar.dataset.tip, r.left + r.width / 2, r.top);
    });
    bar.addEventListener('mouseleave', hideTip);
  });

  // Hover readout on sparklines: nearest point under the pointer.
  const num = new Intl.NumberFormat('en-GB');
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  document.querySelectorAll('.spark').forEach((el) => {
    const series = JSON.parse(el.dataset.series);
    const vals = series.map((p) => p[1]);
    const min = Math.min(...vals), max = Math.max(...vals);
    const dot = el.querySelector('.spark-hover');
    const cursor = el.querySelector('.spark-cursor');
    const H = 48, pad = 5;
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const i = Math.round(f * (series.length - 1));
      const xf = i / (series.length - 1 || 1);
      const yf = (H - pad - ((vals[i] - min) / (max - min || 1)) * (H - 2 * pad)) / H;
      el.classList.add('active');
      dot.style.left = `${xf * 100}%`;
      dot.style.top = `${yf * 100}%`;
      cursor.setAttribute('x1', xf * 240);
      cursor.setAttribute('x2', xf * 240);
      showTip(`${day.format(new Date(series[i][0]))}: ${num.format(vals[i])}`, r.left + xf * r.width, r.top + yf * r.height);
    });
    el.addEventListener('pointerleave', () => { el.classList.remove('active'); hideTip(); });
  });

  // Relative "last checked" time and a warning if the checks have stopped.
  const staleMin = Number(document.body.dataset.staleMinutes || 45);
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const showAge = () => {
    const updated = document.body.dataset.checksUpdated;
    if (!updated) return;
    const ageMin = (Date.now() - Date.parse(updated)) / 6e4;
    const ago = document.querySelector('.js-ago');
    if (ago) {
      ago.textContent = ageMin < 1 ? 'just now'
        : ageMin < 60 ? rtf.format(-Math.round(ageMin), 'minute')
          : ageMin < 48 * 60 ? rtf.format(-Math.round(ageMin / 60), 'hour') : rtf.format(-Math.round(ageMin / 1440), 'day');
      ago.title = new Date(updated).toLocaleString('en-GB');
    }
    const stale = document.querySelector('.stale-warning');
    if (stale) stale.hidden = !(ageMin > staleMin);
  };
  showAge();
  setInterval(showAge, 30e3);

  // Live updates: ask UptimeRobot for each monitor's current state, so the
  // cards and headline change without waiting for the next build. Uses
  // monitor-specific keys, which can read only their own monitor's status.
  // If a request fails, the card keeps what the build put there.
  const cfgEl = document.getElementById('live-config');
  if (!cfgEl) return;
  const live = JSON.parse(cfgEl.textContent);
  const STATES = { 0: 'paused', 1: 'unknown', 2: 'up', 8: 'up', 9: 'down' };
  const LABELS = {
    up: ['fa-circle-check', 'Operational'],
    down: ['fa-circle-xmark', 'Not responding'],
    paused: ['fa-circle-pause', 'Paused'],
    unknown: ['fa-circle-question', 'No data'],
    partial: ['fa-triangle-exclamation', 'Partial outage'],
    maintenance: ['fa-screwdriver-wrench', 'Maintenance'],
    minor: ['fa-circle-info', 'Minor issue'],
  };
  const when = new Intl.DateTimeFormat('en-GB', { timeZone: live.timezone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const cards = new Map([...document.querySelectorAll('.endpoint[data-id]')].map((c) => [c.dataset.id, c]));
  const labels = new Map(live.endpoints.map((e) => [e.id, e.label]));
  const impacts = new Map(live.endpoints.map((e) => [e.id, e.impact]));
  const statusOf = (id) => cards.get(id)?.dataset.status;
  const impactOf = (id) => impacts.get(id) || ([...(cards.get(id)?.classList || [])].includes('impact-minor') ? 'minor' : 'core');
  const labelOf = (id) => labels.get(id) || cards.get(id)?.querySelector('.endpoint-name')?.textContent.trim() || id;

  async function getMonitor(key) {
    const res = await fetch('https://api.uptimerobot.com/v2/getMonitors', {
      method: 'POST',
      body: new URLSearchParams({ api_key: key, format: 'json', response_times: '1', response_times_limit: '1', logs: '1', logs_limit: '5' }),
      signal: AbortSignal.timeout(15e3),
      cache: 'no-store',
    });
    if (res.status === 429) throw Object.assign(new Error('rate limited'), { rateLimited: true });
    const json = await res.json();
    const m = json.stat === 'ok' && json.monitors?.[0];
    if (!m) throw new Error('no monitor');
    const state = STATES[m.status] || 'unknown';
    const logs = (m.logs || []).filter((l) => l.type === 1 || l.type === 2).sort((a, b) => b.datetime - a.datetime);
    const lastDown = logs.find((l) => l.type === 1);
    return {
      state,
      ms: m.response_times?.[0]?.value ?? null,
      since: logs[0] ? logs[0].datetime * 1000 : null,
      error: state === 'down' ? (lastDown?.reason?.detail || 'Down') : null,
    };
  }

  function updateCard(id, r) {
    const card = cards.get(id);
    if (!card) return;
    card.dataset.status = r.state;
    card.className = card.className.replace(/\bendpoint-(up|down|paused|unknown)\b/, `endpoint-${r.state}`);
    const chip = card.querySelector('.status-chip');
    const [icon, text] = LABELS[r.state];
    chip.className = `status-chip status-${r.state}`;
    chip.innerHTML = `<i class="fas ${icon}" aria-hidden="true"></i> `;
    chip.append(text);
    let detail = '';
    if (r.state === 'up' && r.ms != null) detail = `${r.ms.toLocaleString('en-GB')} ms`;
    else if (r.state === 'down') detail = r.error + (r.since ? ` since ${when.format(new Date(r.since))}` : '');
    card.querySelector('.js-detail').textContent = detail ? ` · ${detail}` : '';
  }

  // Same rules as the build (scripts/build.mjs): only core services make an outage.
  function updateHeadline() {
    const ids = [...cards.keys()];
    const known = ids.filter((id) => ['up', 'down'].includes(statusOf(id)));
    const core = known.filter((id) => impactOf(id) !== 'minor');
    const coreDown = core.filter((id) => statusOf(id) === 'down');
    const minorDown = known.filter((id) => impactOf(id) === 'minor' && statusOf(id) === 'down');
    let level, text;
    if (!known.length) [level, text] = ['unknown', 'Status unknown'];
    else if (coreDown.length && coreDown.length === core.length) [level, text] = ['down', 'Major outage'];
    else if (coreDown.length) [level, text] = ['partial', `${coreDown.map(labelOf).join(', ')} not responding`];
    else [level, text] = ['up', 'All systems operational'];
    if (level === 'up' || level === 'unknown') {
      if (live.incident) [level, text] = ['partial', `Ongoing incident: ${live.incident}`];
      else if (live.maintenance) [level, text] = ['maintenance', `Maintenance in progress: ${live.maintenance}`];
      else if (minorDown.length && level === 'up') [level, text] = ['minor', `Core services operational · ${minorDown.map(labelOf).join(', ')} not responding`];
    }
    const box = document.querySelector('.overall');
    box.className = `overall overall-${level}`;
    box.querySelector('i').className = `fas ${LABELS[level === 'down' ? 'down' : level][0]}`;
    box.querySelector('span').textContent = text;
  }

  // Poll only while the page is visible, and back off when UptimeRobot
  // refuses or fails, so open tabs don't use up the account's rate limit.
  // Answers are remembered in the browser for one interval, so reloading
  // the page or opening it in several tabs doesn't ask again.
  const base = live.intervalSeconds * 1000;
  const CACHE = 'nrec-status-live';
  const readCache = () => { try { return JSON.parse(localStorage.getItem(CACHE)); } catch { return null; } };
  const writeCache = (v) => { try { localStorage.setItem(CACHE, JSON.stringify(v)); } catch { /* storage off */ } };
  let delay = base, timer = null, lastPoll = 0;

  const builtAt = Date.parse(document.body.dataset.checksUpdated) || 0;
  function show(results, t) {
    if (t < builtAt) return 0; // the page itself is newer
    let ok = 0;
    for (const [id, r] of Object.entries(results)) { if (cards.has(id)) { ok++; updateCard(id, r); } }
    if (!ok) return 0;
    updateHeadline();
    document.body.dataset.checksUpdated = new Date(t).toISOString();
    document.querySelector('.js-ago')?.setAttribute('datetime', document.body.dataset.checksUpdated);
    const cadence = document.querySelector('.js-cadence');
    if (cadence) cadence.textContent = 'live from UptimeRobot';
    showAge();
    return ok;
  }

  async function poll() {
    clearTimeout(timer);
    if (document.hidden) return;
    // Fresh enough answers from an earlier load or another tab: use those.
    const cached = readCache();
    const now = Date.now();
    const age = cached ? now - cached.t : Infinity;
    // Wait if the answers are fresh, or if UptimeRobot asked us to back off.
    const wait = Math.max(age >= 0 && age < delay ? delay - age : 0, (cached?.retryAt || 0) - now);
    if (wait > 0) {
      if (age >= 0 && age < 30 * 6e4) show(cached.results, cached.t);
      lastPoll = now;
      timer = setTimeout(poll, wait + Math.random() * 10e3);
      return;
    }
    lastPoll = now;
    const settled = await Promise.allSettled(live.endpoints.map((e) => getMonitor(e.key)));
    const results = {};
    settled.forEach((r, i) => { if (r.status === 'fulfilled') results[live.endpoints[i].id] = r.value; });
    const ok = show(results, Date.now());
    const limited = settled.some((r) => r.status === 'rejected' && r.reason?.rateLimited);
    delay = ok && !limited ? base : Math.min(delay * 2, 16 * base);
    if (ok) writeCache({ t: Date.now(), results, retryAt: limited ? Date.now() + delay : 0 });
    else if (cached) writeCache({ ...cached, retryAt: Date.now() + delay });
    else writeCache({ t: 0, results: {}, retryAt: Date.now() + delay });
    timer = setTimeout(poll, delay + Math.random() * 10e3);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastPoll > delay) poll();
  });
  poll();
})();
