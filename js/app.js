/* ============================================================
   app.js — interfaz y lógica de Radar Científico
   ============================================================ */
(() => {
'use strict';

const $  = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const DAY = 864e5;

/* estado */
let S = Store.loadSettings();
let topics = [];
let papers = new Map();          // key -> registro
let lastSearch = [];             // resultados de la vista Buscar
let digestFilter = null;         // id de tema seleccionado en Novedades
let installEvent = null;

/* ======================= arranque ======================= */
async function boot() {
  applyTheme();
  try {
    await Store.open();
    topics = await Store.topics();
    const ps = await Store.papers();
    ps.forEach(p => papers.set(p.key, p));
  } catch (e) {
    toast('No se pudo abrir el almacenamiento local: ' + e.message);
  }
  if (!topics.length) await seedTopics();
  fillCountrySelects();
  bindUI();
  renderAll();
  route();
  setTimeout(() => { const sp = $('#splash'); sp.classList.add('gone'); setTimeout(() => sp.remove(), 300); }, 120);
  registerSW();
  maybeAutoDigest();
  pruneOld();
}

/* temas de ejemplo la primera vez */
async function seedTopics() {
  const demo = [
    { name: 'Control interno y transparencia', query: '"control interno" AND (transparencia OR "rendición de cuentas")', lang: 'es' },
    { name: 'Derecho administrativo', query: '"derecho administrativo" AND (sanción OR procedimiento)', lang: 'es' },
    { name: 'Gestión del agua potable', query: '("agua potable" OR saneamiento) AND (gestión OR municipal)', lang: 'es' }
  ];
  topics = demo.map(d => newTopic({ name: d.name, query: d.query, language: d.lang }));
  for (const t of topics) await Store.saveTopic(t);
}

function newTopic(o = {}) {
  return {
    id: uid(), name: o.name || '', query: o.query || '', exclude: o.exclude || '',
    country: o.country || '', institution: o.institution || '', journal: o.journal || '',
    language: o.language || '', type: o.type || '', minCitations: o.minCitations || '',
    oaOnly: !!o.oaOnly, active: o.active !== false,
    sources: o.sources || [...S.enabledSources],
    lastRun: 0, created: Date.now()
  };
}

/* ======================= enrutado ======================= */
const VIEWS = ['novedades', 'buscar', 'temas', 'guardados', 'fuentes', 'sitios', 'ajustes'];
function route() {
  const h = (location.hash || '#novedades').replace('#', '');
  const v = VIEWS.includes(h) ? h : 'novedades';
  $$('.view').forEach(s => s.classList.toggle('active', s.id === 'view-' + v));
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === v));
  window.scrollTo({ top: 0 });
  if (v === 'novedades') renderDigest();
  if (v === 'guardados') renderSaved();
  if (v === 'temas') renderTopics();
  if (v === 'fuentes') { renderSources(); renderFeeds(); }
  if (v === 'sitios') renderSites();
  if (v === 'ajustes') renderSettings();
}
window.addEventListener('hashchange', route);

/* ======================= utilidades UI ======================= */
let toastTimer;
function toast(msg, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}
function status(msg, { err = false, progress = null, sticky = false } = {}) {
  const b = $('#statusBar');
  if (!msg) { b.classList.add('hidden'); b.innerHTML = ''; return; }
  b.classList.remove('hidden');
  b.classList.toggle('err', err);
  b.innerHTML = `<span>${esc(msg)}</span>` + (progress !== null ? `<span class="bar"><i style="width:${Math.round(progress * 100)}%"></i></span>` : '');
  if (!sticky && !err) setTimeout(() => { if (b.textContent.includes(msg)) b.classList.add('hidden'); }, 4000);
}
function applyTheme() {
  const t = S.theme === 'auto'
    ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : S.theme;
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = t === 'dark' ? '#0f1319' : '#ffffff';
}
function fillCountrySelects() {
  const html = COUNTRIES.map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join('');
  $('#fCountry').innerHTML = html;
  $('#tCountry').innerHTML = html;
}
const MES = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
const fmtDate = d => {
  if (!d) return 'sin fecha';
  const t = new Date(d + (d.length === 10 ? 'T12:00:00' : ''));
  if (isNaN(t)) return d;
  return `${t.getDate()} ${MES[t.getMonth()]} ${t.getFullYear()}`;
};
const LANGS = { es:'español', en:'inglés', pt:'portugués', fr:'francés', de:'alemán', it:'italiano',
                ca:'catalán', nl:'neerlandés', ru:'ruso', zh:'chino', ja:'japonés' };
/* Tipos de documento en español */
const TYPES = {
  'article':'artículo', 'journal-article':'artículo', 'review':'revisión',
  'book-chapter':'capítulo de libro', 'book':'libro', 'monograph':'monografía',
  'dissertation':'tesis', 'thesis':'tesis', 'preprint':'preprint', 'posted-content':'preprint',
  'report':'informe', 'proceedings-article':'ponencia', 'proceedings':'actas',
  'dataset':'conjunto de datos', 'editorial':'editorial', 'letter':'carta',
  'journal article':'artículo', 'brief-report':'informe breve', 'english abstract':'artículo',
  'paratext':'paratexto', 'other':'otro', 'reference-entry':'entrada de referencia'
};
const typeEs = t => TYPES[String(t || '').toLowerCase()] || String(t || '').replace(/-/g, ' ');
const SRCNAMES = () => {
  const m = {};
  Sources.LIST.forEach(s => m[s.id] = s.name);
  (S.feeds || []).forEach(f => m['feed:' + f.id] = f.name);
  return m;
};

/* ======================= tarjeta de artículo ======================= */
function paperCard(p, opts = {}) {
  const names = SRCNAMES();
  const au = p.authors && p.authors.length
    ? p.authors.slice(0, 3).map(a => esc(a.name)).join(', ') + (p.authors.length > 3 ? ` <span style="opacity:.7">y ${p.authors.length - 3} más</span>` : '')
    : '<span style="opacity:.6">Autoría no indicada</span>';
  const inst = (p.institutions || []).slice(0, 2).map(i => esc(i.name)).join(' · ');
  const isNew = (p.unseen || []).length > 0;
  const chips = [];
  if (isNew && opts.showNew !== false) chips.push('<span class="chip new">nuevo</span>');
  if (p.isOA) chips.push('<span class="chip oa">acceso abierto</span>');
  if (Number.isFinite(p.citations)) chips.push(`<span class="chip cit">${p.citations} ${p.citations === 1 ? 'cita' : 'citas'}</span>`);
  if (p.language && LANGS[p.language]) chips.push(`<span class="chip">${LANGS[p.language]}</span>`);
  if (p.type) chips.push(`<span class="chip">${esc(typeEs(p.type))}</span>`);
  (p.sources || [p.source]).forEach(s => chips.push(`<span class="chip src">${esc(names[s] || s)}</span>`));
  (p.tags || []).forEach(t => chips.push(`<span class="chip">#${esc(t)}</span>`));

  const links = [];
  if (p.url) links.push(`<a href="${esc(p.url)}" target="_blank" rel="noopener">Ver publicación ↗</a>`);
  if (p.pdfUrl) links.push(`<a href="${esc(p.pdfUrl)}" target="_blank" rel="noopener">PDF ↗</a>`);
  if (p.oaUrl && p.oaUrl !== p.url && p.oaUrl !== p.pdfUrl) links.push(`<a href="${esc(p.oaUrl)}" target="_blank" rel="noopener">Texto completo ↗</a>`);
  if (p.doi) links.push(`<a href="https://doi.org/${esc(p.doi)}" target="_blank" rel="noopener">DOI</a>`);
  links.push(`<a href="https://scholar.google.com/scholar?q=${encodeURIComponent(p.title)}" target="_blank" rel="noopener">Scholar ↗</a>`);

  return `<article class="paper${isNew && opts.showNew !== false ? ' is-new' : ''}${p.read ? ' read' : ''}" data-key="${esc(p.key)}">
    <div class="acts">
      <button class="icobtn ${p.fav ? 'on' : ''}" data-act="fav" title="Favorito">${p.fav ? '★' : '☆'}</button>
      <button class="icobtn ${p.saved ? 'on' : ''}" data-act="save" title="${p.saved ? 'Quitar de guardados' : 'Guardar'}">${p.saved ? '▣' : '＋'}</button>
      <button class="icobtn" data-act="info" title="Detalle y citación">⋯</button>
    </div>
    <h3>${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.title)}</a>` : esc(p.title)}</h3>
    <p class="authors">${au}</p>
    <p class="where">
      ${p.journal ? `<b>${esc(p.journal)}</b>` : ''}
      <span>${fmtDate(p.date)}</span>
      ${inst ? `<span>· ${inst}</span>` : ''}
      ${(p.countries || []).length ? `<span>· ${esc(p.countries.slice(0, 3).join(', '))}</span>` : ''}
    </p>
    ${p.abstract ? `<p class="abs" data-act="abs">${esc(p.abstract)}</p>` : ''}
    <div class="chips">${chips.join('')}</div>
    <div class="links">${links.join('')}</div>
  </article>`;
}

function renderPapers(container, list, opts = {}) {
  const el = typeof container === 'string' ? $(container) : container;
  if (!list.length) {
    el.innerHTML = `<div class="empty"><div class="big">∅</div><h3>${esc(opts.emptyTitle || 'Sin resultados')}</h3><p>${esc(opts.emptyText || 'Prueba con otros términos, amplía el rango de fechas o activa más fuentes.')}</p></div>`;
    return;
  }
  if (opts.groupByTopic) {
    const byTopic = new Map();
    list.forEach(p => (p.topicIds || ['']).forEach(tid => {
      if (digestFilter && tid !== digestFilter) return;
      if (!byTopic.has(tid)) byTopic.set(tid, []);
      if (!byTopic.get(tid).includes(p)) byTopic.get(tid).push(p);
    }));
    let html = '';
    for (const [tid, arr] of byTopic) {
      const t = topics.find(x => x.id === tid);
      html += `<div class="group-head">${esc(t ? t.name : 'Sin tema')} · ${arr.length}</div>`;
      html += arr.map(p => paperCard(p, opts)).join('');
    }
    el.innerHTML = html;
  } else {
    el.innerHTML = list.map(p => paperCard(p, opts)).join('');
  }
  wirePapers(el);
}

function wirePapers(el) {
  el.querySelectorAll('.paper').forEach(card => {
    card.addEventListener('click', async ev => {
      const btn = ev.target.closest('[data-act]');
      if (!btn) return;
      const key = card.dataset.key;
      const act = btn.dataset.act;
      if (act === 'abs') { btn.classList.toggle('open'); return; }
      const rec = papers.get(key) || lastSearch.find(x => x.key === key);
      if (!rec) return;
      if (act === 'fav')  { rec.fav = !rec.fav; rec.saved = rec.saved || rec.fav; await persist(rec); }
      if (act === 'save') { rec.saved = !rec.saved; if (!rec.saved) rec.fav = false; await persist(rec); toast(rec.saved ? 'Guardado en tu biblioteca' : 'Quitado de guardados'); }
      if (act === 'info') { showPaper(rec); return; }
      refreshCurrent();
      renderBadges();
    });
  });
}

async function persist(rec) {
  rec.topicIds = rec.topicIds || [];
  rec.unseen = rec.unseen || [];
  papers.set(rec.key, rec);
  try { await Store.savePaper(rec); } catch (e) { toast('No se pudo guardar: ' + e.message); }
}

function refreshCurrent() {
  const v = (location.hash || '#novedades').replace('#', '');
  if (v === 'novedades') renderDigest();
  else if (v === 'guardados') renderSaved();
  else if (v === 'buscar') renderPapers('#searchResults', lastSearch, { showNew: false });
}

/* ======================= detalle ======================= */
function showPaper(p) {
  const names = SRCNAMES();
  const cite = `${p.authors.map(a => a.name).join(', ')}${p.authors.length ? '. ' : ''}${p.title}. ${p.journal || ''}${p.year ? ' (' + p.year + ')' : ''}.${p.doi ? ' https://doi.org/' + p.doi : ''}`;
  $('#paperBody').innerHTML = `
    <h3 style="margin:0 0 10px;font-size:16px">${esc(p.title)}</h3>
    <dl>
      <dt>Autores</dt><dd>${p.authors.length ? esc(p.authors.map(a => a.name).join(', ')) : '—'}</dd>
      <dt>Revista</dt><dd>${esc(p.journal || '—')}${p.issn ? ' · ISSN ' + esc(p.issn) : ''}</dd>
      <dt>Editorial</dt><dd>${esc(p.publisher || '—')}</dd>
      <dt>Fecha</dt><dd>${fmtDate(p.date)}</dd>
      <dt>Citas</dt><dd>${Number.isFinite(p.citations) ? p.citations : 'sin dato'}</dd>
      <dt>Instituciones</dt><dd>${p.institutions.length ? esc(p.institutions.map(i => i.name).join(' · ')) : '—'}</dd>
      <dt>Países</dt><dd>${p.countries.length ? esc(p.countries.join(', ')) : '—'}</dd>
      <dt>Idioma</dt><dd>${LANGS[p.language] || p.language || '—'}</dd>
      <dt>Tipo</dt><dd>${esc(p.type ? typeEs(p.type) : '—')}</dd>
      <dt>DOI</dt><dd>${p.doi ? `<a href="https://doi.org/${esc(p.doi)}" target="_blank" rel="noopener">${esc(p.doi)}</a>` : '—'}</dd>
      <dt>Fuentes</dt><dd>${esc((p.sources || [p.source]).map(s => names[s] || s).join(', '))}</dd>
      <dt>Palabras clave</dt><dd>${p.keywords && p.keywords.length ? esc(p.keywords.join(' · ')) : '—'}</dd>
    </dl>
    ${p.abstract ? `<h4 style="margin:16px 0 4px;font-size:13.5px">Resumen</h4><p style="font-size:13.5px;margin:0;color:var(--fg-soft)">${esc(p.abstract)}</p>` : ''}
    <h4 style="margin:16px 0 4px;font-size:13.5px">Etiquetas y notas</h4>
    <input id="pdTags" class="input" placeholder="etiquetas separadas por coma" value="${esc((p.tags || []).join(', '))}">
    <textarea id="pdNotes" class="input" rows="3" style="margin-top:8px;resize:vertical" placeholder="Tus notas sobre este artículo…">${esc(p.notes || '')}</textarea>
    <div class="btn-row">
      <button class="btn btn-primary btn-sm" id="pdSaveMeta">Guardar nota</button>
      <button class="btn btn-ghost btn-sm" id="pdCopyCite">Copiar cita</button>
      <button class="btn btn-ghost btn-sm" id="pdBib">BibTeX</button>
      <button class="btn btn-ghost btn-sm" id="pdRis">RIS</button>
    </div>`;
  $('#paperModal').classList.remove('hidden');
  $('#pdSaveMeta').onclick = async () => {
    p.tags = $('#pdTags').value.split(',').map(s => s.trim()).filter(Boolean);
    p.notes = $('#pdNotes').value.trim();
    p.saved = true;
    await persist(p); toast('Nota guardada'); $('#paperModal').classList.add('hidden'); refreshCurrent(); renderBadges();
  };
  $('#pdCopyCite').onclick = () => copy(cite);
  $('#pdBib').onclick = () => copy(Exporter.bibtex([p]));
  $('#pdRis').onclick = () => copy(Exporter.ris([p]));
}
function copy(text) {
  (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject())
    .then(() => toast('Copiado al portapapeles'))
    .catch(() => {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('Copiado'); } catch (e) { toast('No se pudo copiar'); }
      ta.remove();
    });
}

/* ======================= NOVEDADES ======================= */
function unseenList() {
  return [...papers.values()].filter(p => (p.unseen || []).length);
}
function renderDigest() {
  const all = unseenList();
  const counts = new Map();
  all.forEach(p => (p.unseen || []).forEach(t => counts.set(t, (counts.get(t) || 0) + 1)));

  $('#digestTopics').innerHTML = topics.length
    ? `<button class="topic-pill ${!digestFilter ? 'on' : ''}" data-t="">Todos <span class="n">${all.length}</span></button>` +
      topics.map(t => `<button class="topic-pill ${digestFilter === t.id ? 'on' : ''}" data-t="${t.id}">${esc(t.name)} <span class="n">${counts.get(t.id) || 0}</span></button>`).join('')
    : '';
  $('#digestTopics').querySelectorAll('.topic-pill').forEach(b => b.onclick = () => {
    digestFilter = b.dataset.t || null; renderDigest();
  });

  const last = S.lastDigest ? new Date(S.lastDigest) : null;
  $('#digestSub').textContent = last
    ? `Última revisión: ${last.toLocaleString('es-HN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · ventana de ${S.windowDays} días`
    : 'Aún no has hecho la primera revisión. Pulsa Actualizar.';

  let list = digestFilter ? all.filter(p => (p.unseen || []).includes(digestFilter)) : all;
  list = Sources.sortItems(list, $('#digestSort').value);

  if (!topics.length) {
    $('#digestResults').innerHTML = `<div class="empty"><div class="big">◉</div><h3>Primero crea un tema</h3><p>Un tema es un conjunto de palabras clave que la app vigilará por ti cada semana.</p><button class="btn btn-primary" onclick="location.hash='#temas'">Ir a Temas</button></div>`;
    return;
  }
  renderPapers('#digestResults', list, {
    groupByTopic: !digestFilter,
    emptyTitle: 'Nada nuevo por ahora',
    emptyText: S.lastDigest ? 'No hay publicaciones nuevas en tus temas dentro de la ventana configurada. Puedes ampliarla en Ajustes.' : 'Pulsa Actualizar para traer lo publicado recientemente.'
  });
  renderBadges();
}
function renderBadges() {
  const n = unseenList().length;
  const b = $('#badgeNew');
  b.textContent = n; b.classList.toggle('hidden', n === 0);
  $('#badgeSaved').textContent = [...papers.values()].filter(p => p.saved).length;
  if ('setAppBadge' in navigator) { try { n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch (e) {} }
}

/* ======================= revisión (digest) ======================= */
let running = false;
async function runDigest(onlyTopicId) {
  if (running) { toast('Ya hay una revisión en curso'); return; }
  const list = topics.filter(t => onlyTopicId ? t.id === onlyTopicId : t.active);
  if (!list.length) { toast('No hay temas activos'); return; }
  running = true;
  $('#btnRefreshAll').classList.add('loading');
  $('#btnRefreshAll').disabled = true;

  const from = daysAgo(S.windowDays);
  const fresh = new Set();   // claves de artículos realmente nuevos
  const problems = [];

  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    status(`Revisando «${t.name}» (${i + 1} de ${list.length})…`, { progress: i / list.length, sticky: true });
    try {
      const opts = topicOpts(t, { from, to: today(), sort: 'date', perSource: 50 });
      const { items, status: st } = await Sources.searchAll(t.query, opts, t.sources);
      st.filter(x => !x.ok).forEach(x => problems.push(`${x.name}: ${x.error}`));
      const filtered = Sources.postFilter(items, opts);
      for (const it of filtered) {
        const prev = papers.get(it.key);
        if (prev) {
          prev.sources = [...new Set([...(prev.sources || [prev.source]), ...(it.sources || [it.source])])];
          if (Number.isFinite(it.citations)) prev.citations = it.citations;
          if (!prev.abstract && it.abstract) prev.abstract = it.abstract;
          if (!prev.pdfUrl && it.pdfUrl) prev.pdfUrl = it.pdfUrl;
          if (!(prev.topicIds || []).includes(t.id)) {
            prev.topicIds = [...(prev.topicIds || []), t.id];
            prev.unseen = [...new Set([...(prev.unseen || []), t.id])];
            fresh.add(prev.key);
          }
          await persist(prev);
        } else {
          const rec = { ...it, sources: it.sources || [it.source], topicIds: [t.id], unseen: [t.id], firstSeen: Date.now(), saved: false, read: false, fav: false, tags: [], notes: '' };
          await persist(rec);
          fresh.add(rec.key);
        }
      }
      t.lastRun = Date.now();
      await Store.saveTopic(t);
    } catch (e) {
      problems.push(`${t.name}: ${Sources.friendly(e)}`);
    }
  }

  S.lastDigest = Date.now(); Store.set('lastDigest', S.lastDigest);
  running = false;
  $('#btnRefreshAll').classList.remove('loading');
  $('#btnRefreshAll').disabled = false;

  const totalNew = fresh.size;
  const plural = totalNew === 1 ? 'publicación nueva' : 'publicaciones nuevas';
  if (problems.length) {
    const uniq = [...new Set(problems)].slice(0, 4);
    status(`${totalNew} ${plural}. Algunas fuentes no respondieron — ${uniq.join(' | ')}`, { err: true, sticky: true });
  } else {
    status(`Revisión terminada: ${totalNew} ${plural}.`);
  }
  renderDigest(); renderTopics(); renderBadges();
  if (totalNew && S.notify) notify(totalNew);
}

function topicOpts(t, extra = {}) {
  return {
    country: t.country, institution: t.institution, journal: t.journal,
    language: t.language, type: t.type, minCitations: t.minCitations,
    oaOnly: t.oaOnly, hasAbstract: false,
    excludeWords: (t.exclude || '').split(',').map(s => s.trim()).filter(Boolean),
    ...extra
  };
}

async function maybeAutoDigest() {
  if (!S.freqDays || running || !topics.some(t => t.active)) return;
  const due = !S.lastDigest || (Date.now() - S.lastDigest) > S.freqDays * DAY;
  if (!due) return;
  if (!navigator.onLine) { status('Sin conexión: la revisión automática se hará cuando vuelva la red.'); return; }
  status('Revisión automática programada en marcha…', { sticky: true });
  runDigest();
}

function notify(n) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    new Notification('Radar Científico', {
      body: `${n} publicación(es) nueva(s) en tus temas.`,
      icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'rc-digest'
    });
  } catch (e) {}
}

/* ======================= BUSCAR ======================= */
function searchOpts() {
  return {
    sort: $('#fSort').value,
    from: $('#fFrom').value || '', to: $('#fTo').value || '',
    country: $('#fCountry').value, institution: $('#fInstitution').value.trim(),
    journal: $('#fJournal').value.trim(), language: $('#fLang').value,
    type: $('#fType').value, minCitations: $('#fMinCit').value,
    oaOnly: $('#fOA').checked, hasAbstract: $('#fHasAbstract').checked,
    perSource: parseInt($('#fPerSource').value, 10) || 50
  };
}
async function doSearch() {
  const q = $('#q').value.trim();
  const o = searchOpts();
  if (!q && !o.journal && !o.institution) { toast('Escribe algo que buscar'); return; }
  $('#btnSearch').classList.add('loading'); $('#btnSearch').disabled = true;
  $('#searchResults').innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel"></div>';
  $('#searchMeta').classList.add('hidden');
  try {
    const { items, status: st } = await Sources.searchAll(q, o, null,
      (d, tot) => status(`Consultando fuentes… ${d}/${tot}`, { progress: d / tot, sticky: true }));
    let list = Sources.postFilter(items, o);
    list = Sources.sortItems(list, o.sort);
    /* conserva estado guardado/leído si ya conocíamos el artículo */
    list = list.map(it => {
      const prev = papers.get(it.key);
      return prev ? { ...it, saved: prev.saved, read: prev.read, fav: prev.fav, tags: prev.tags, notes: prev.notes, topicIds: prev.topicIds, unseen: [] } : { ...it, unseen: [] };
    });
    lastSearch = list;
    $('#searchMeta').classList.remove('hidden');
    $('#searchMeta').innerHTML = `<strong>${list.length}</strong> resultado(s) tras unir y deduplicar · ` +
      st.map(s => `<span class="src-chip ${s.ok ? 'ok' : 'bad'}" title="${esc(s.ok ? (s.total ? s.total + ' coincidencias en total' : '') : s.error)}">${esc(s.name)}${s.ok ? ' ' + s.n : ' ✕'}</span>`).join(' ');
    renderPapers('#searchResults', list, { showNew: false });
    status('');
  } catch (e) {
    status('La búsqueda falló: ' + Sources.friendly(e), { err: true, sticky: true });
    $('#searchResults').innerHTML = '';
  } finally {
    $('#btnSearch').classList.remove('loading'); $('#btnSearch').disabled = false;
  }
}
function renderExternal() {
  const q = $('#q').value.trim();
  const box = $('#externalLinks');
  const sites = (S.sites || []).filter(s => s.on !== false);
  if (!q || !sites.length) { box.innerHTML = ''; return; }
  const year = $('#fFrom').value ? $('#fFrom').value.slice(0, 4) : (new Date().getFullYear() - 1);
  box.innerHTML = `<span class="pill-label">Abrir esta búsqueda en:</span>` + sites.map(s =>
    `<a class="pill" target="_blank" rel="noopener" href="${esc(s.url.replace('{q}', encodeURIComponent(q)).replace('{year}', year))}">${esc(s.name)} ↗</a>`
  ).join('');
}

/* ======================= TEMAS ======================= */
function renderTopics() {
  const el = $('#topicList');
  if (!topics.length) {
    el.innerHTML = `<div class="empty"><div class="big">＋</div><h3>Sin temas todavía</h3><p>Crea tu primer tema con las palabras clave que quieres vigilar.</p><button class="btn btn-primary" id="emptyNewTopic">Crear tema</button></div>`;
    $('#emptyNewTopic').onclick = () => openTopic();
    return;
  }
  const names = SRCNAMES();
  el.innerHTML = topics.map(t => {
    const nNew = [...papers.values()].filter(p => (p.unseen || []).includes(t.id)).length;
    const nTot = [...papers.values()].filter(p => (p.topicIds || []).includes(t.id)).length;
    const bits = [
      t.country && (COUNTRIES.find(c => c[0] === t.country) || [, t.country])[1],
      t.institution, t.journal, t.language && LANGS[t.language],
      t.type, t.minCitations && `≥${t.minCitations} citas`, t.oaOnly && 'solo acceso abierto'
    ].filter(Boolean).join(' · ');
    return `<div class="card ${t.active ? '' : 'off'}" data-id="${t.id}">
      <label class="switch"><input type="checkbox" data-act="toggle" ${t.active ? 'checked' : ''}><span></span></label>
      <div class="grow">
        <h3>${esc(t.name)} ${nNew ? `<span class="badge">${nNew}</span>` : ''}</h3>
        <p><code>${esc(t.query || '(sin términos)')}</code></p>
        ${bits ? `<p style="margin-top:3px">${esc(bits)}</p>` : ''}
        <p style="margin-top:3px;color:var(--fg-faint);font-size:12px">
          ${nTot} artículo(s) acumulado(s) · ${t.sources.length} fuente(s): ${esc(t.sources.map(s => names[s] || s).join(', '))}
          ${t.lastRun ? ' · revisado ' + new Date(t.lastRun).toLocaleDateString('es-HN', { day: '2-digit', month: 'short' }) : ' · nunca revisado'}
        </p>
      </div>
      <div class="acts">
        <button class="btn btn-ghost btn-sm" data-act="run">⟳ Revisar</button>
        <button class="btn btn-ghost btn-sm" data-act="search">Buscar</button>
        <button class="btn btn-ghost btn-sm" data-act="edit">Editar</button>
      </div>
    </div>`;
  }).join('');

  el.querySelectorAll('.card').forEach(card => card.addEventListener('click', async ev => {
    const act = ev.target.closest('[data-act]');
    if (!act) return;
    const t = topics.find(x => x.id === card.dataset.id);
    if (!t) return;
    const a = act.dataset.act;
    if (a === 'toggle') { t.active = act.checked; await Store.saveTopic(t); card.classList.toggle('off', !t.active); }
    if (a === 'edit') openTopic(t);
    if (a === 'run') { location.hash = '#novedades'; digestFilter = t.id; runDigest(t.id); }
    if (a === 'search') {
      location.hash = '#buscar';
      $('#q').value = t.query;
      $('#fCountry').value = t.country || ''; $('#fInstitution').value = t.institution || '';
      $('#fJournal').value = t.journal || ''; $('#fLang').value = t.language || '';
      $('#fType').value = t.type || ''; $('#fMinCit').value = t.minCitations || '';
      $('#fOA').checked = !!t.oaOnly; $('#fFrom').value = daysAgo(S.windowDays);
      renderExternal(); doSearch();
    }
  }));
}

let editing = null;
function openTopic(t) {
  editing = t || null;
  $('#topicModalTitle').textContent = t ? 'Editar tema' : 'Nuevo tema';
  $('#tName').value = t ? t.name : '';
  $('#tQuery').value = t ? t.query : '';
  $('#tExclude').value = t ? t.exclude : '';
  $('#tCountry').value = t ? t.country : '';
  $('#tInstitution').value = t ? t.institution : '';
  $('#tJournal').value = t ? t.journal : '';
  $('#tLang').value = t ? t.language : '';
  $('#tType').value = t ? t.type : '';
  $('#tMinCit').value = t ? t.minCitations : '';
  $('#tOA').checked = t ? !!t.oaOnly : false;
  $('#tActive').checked = t ? t.active : true;
  const sel = new Set(t ? t.sources : S.enabledSources);
  $('#tSources').innerHTML = Sources.LIST.map(s =>
    `<button type="button" class="chip-tog ${sel.has(s.id) ? 'on' : ''}" data-s="${s.id}">${esc(s.name)}</button>`).join('') +
    (S.feeds || []).map(f => `<button type="button" class="chip-tog ${sel.has('feed:' + f.id) ? 'on' : ''}" data-s="feed:${f.id}">${esc(f.name)}</button>`).join('');
  $('#tSources').querySelectorAll('.chip-tog').forEach(b => b.onclick = () => b.classList.toggle('on'));
  $('#btnDeleteTopic').classList.toggle('hidden', !t);
  $('#topicModal').classList.remove('hidden');
  $('#tName').focus();
}
async function saveTopicFromModal() {
  const name = $('#tName').value.trim();
  const query = $('#tQuery').value.trim();
  if (!name) { toast('Ponle un nombre al tema'); return; }
  if (!query) { toast('Escribe al menos un término de búsqueda'); return; }
  const srcs = [...$('#tSources').querySelectorAll('.chip-tog.on')].map(b => b.dataset.s);
  if (!srcs.length) { toast('Elige al menos una fuente'); return; }
  const data = {
    name, query, exclude: $('#tExclude').value.trim(),
    country: $('#tCountry').value, institution: $('#tInstitution').value.trim(),
    journal: $('#tJournal').value.trim(), language: $('#tLang').value,
    type: $('#tType').value, minCitations: $('#tMinCit').value,
    oaOnly: $('#tOA').checked, active: $('#tActive').checked, sources: srcs
  };
  if (editing) { Object.assign(editing, data); await Store.saveTopic(editing); }
  else { const t = newTopic(data); topics.push(t); await Store.saveTopic(t); }
  $('#topicModal').classList.add('hidden');
  renderTopics(); renderDigest();
  toast(editing ? 'Tema actualizado' : 'Tema creado — pulsa Actualizar para traer novedades');
  editing = null;
}

/* ======================= GUARDADOS ======================= */
function renderSaved() {
  const mode = $('#savedFilter').value;
  const needle = $('#savedSearch').value.trim().toLowerCase();
  let list = [...papers.values()].filter(p => p.saved || p.fav);
  if (mode === 'unread') list = list.filter(p => !p.read);
  if (mode === 'read') list = list.filter(p => p.read);
  if (mode === 'fav') list = list.filter(p => p.fav);
  if (needle) list = list.filter(p => (
    p.title + ' ' + p.authors.map(a => a.name).join(' ') + ' ' + p.journal + ' ' + (p.tags || []).join(' ') + ' ' + (p.notes || '')
  ).toLowerCase().includes(needle));
  list = Sources.sortItems(list, 'date');
  renderPapers('#savedResults', list, {
    showNew: false,
    emptyTitle: 'Tu biblioteca está vacía',
    emptyText: 'Pulsa ＋ en cualquier artículo para guardarlo aquí. Queda disponible sin conexión.'
  });
}

/* ======================= FUENTES ======================= */
function renderSources() {
  const on = new Set(S.enabledSources);
  $('#sourceList').innerHTML = Sources.LIST.map(s => {
    const miss = s.needsKey && !S[s.keyField];
    return `<div class="card ${on.has(s.id) ? '' : 'off'}" data-id="${s.id}">
      <label class="switch"><input type="checkbox" data-act="toggle" ${on.has(s.id) ? 'checked' : ''}><span></span></label>
      <div class="grow">
        <h3>${esc(s.name)} ${s.needsKey ? '<span class="tag">requiere clave</span>' : ''}</h3>
        <p>${esc(s.desc)}</p>
        ${s.note ? `<p style="color:var(--warn);margin-top:3px">⚠ ${esc(s.note)}</p>` : ''}
        ${miss ? `<p style="color:var(--warn);margin-top:3px">⚠ Falta la clave en Ajustes; esta fuente devolverá error.</p>` : ''}
      </div>
      <div class="acts"><button class="btn btn-ghost btn-sm" data-act="test">Probar</button></div>
    </div>`;
  }).join('');
  $('#sourceList').querySelectorAll('.card').forEach(card => card.addEventListener('click', async ev => {
    const act = ev.target.closest('[data-act]'); if (!act) return;
    const id = card.dataset.id;
    if (act.dataset.act === 'toggle') {
      const set = new Set(S.enabledSources);
      act.checked ? set.add(id) : set.delete(id);
      S.enabledSources = [...set]; Store.set('enabledSources', S.enabledSources);
      card.classList.toggle('off', !act.checked);
    }
    if (act.dataset.act === 'test') {
      act.textContent = 'Probando…'; act.disabled = true;
      try {
        const r = await Sources.BY_ID[id].search('salud', { sort: 'date', perSource: 3, from: daysAgo(120), to: today() });
        toast(`${Sources.BY_ID[id].name}: responde bien (${r.items.length} de prueba)`);
      } catch (e) { toast(`${Sources.BY_ID[id].name}: ${Sources.friendly(e)}`, 6000); }
      act.textContent = 'Probar'; act.disabled = false;
    }
  }));
}
function renderFeeds() {
  const el = $('#feedList');
  const feeds = S.feeds || [];
  if (!feeds.length) { el.innerHTML = '<p class="hint">Todavía no has agregado feeds propios.</p>'; return; }
  el.innerHTML = feeds.map(f => `<div class="card ${f.on === false ? 'off' : ''}" data-id="${f.id}">
    <label class="switch"><input type="checkbox" data-act="toggle" ${f.on !== false ? 'checked' : ''}><span></span></label>
    <div class="grow"><h3>${esc(f.name)}</h3><p>${esc(f.url)}</p></div>
    <div class="acts">
      <button class="btn btn-ghost btn-sm" data-act="test">Probar</button>
      <button class="btn btn-danger btn-sm" data-act="del">Quitar</button>
    </div></div>`).join('');
  el.querySelectorAll('.card').forEach(card => card.addEventListener('click', async ev => {
    const act = ev.target.closest('[data-act]'); if (!act) return;
    const f = (S.feeds || []).find(x => x.id === card.dataset.id); if (!f) return;
    if (act.dataset.act === 'toggle') { f.on = act.checked; Store.set('feeds', S.feeds); card.classList.toggle('off', !act.checked); }
    if (act.dataset.act === 'del') { S.feeds = S.feeds.filter(x => x.id !== f.id); Store.set('feeds', S.feeds); renderFeeds(); }
    if (act.dataset.act === 'test') {
      act.textContent = 'Probando…';
      try { const items = await Sources.searchFeed(f); toast(`${f.name}: ${items.length} entrada(s) leída(s)`); }
      catch (e) { toast(`${f.name}: ${Sources.friendly(e)} — puede necesitar un proxy CORS (Ajustes)`, 7000); }
      act.textContent = 'Probar';
    }
  }));
}

/* ======================= SITIOS ======================= */
function renderSites() {
  const el = $('#siteList');
  el.innerHTML = (S.sites || []).map(s => `<div class="card ${s.on === false ? 'off' : ''}" data-id="${s.id}">
    <label class="switch"><input type="checkbox" data-act="toggle" ${s.on !== false ? 'checked' : ''}><span></span></label>
    <div class="grow"><h3>${esc(s.name)}</h3><p>${esc(s.url)}</p></div>
    <div class="acts"><button class="btn btn-danger btn-sm" data-act="del">Quitar</button></div>
  </div>`).join('');
  el.querySelectorAll('.card').forEach(card => card.addEventListener('click', ev => {
    const act = ev.target.closest('[data-act]'); if (!act) return;
    const s = (S.sites || []).find(x => x.id === card.dataset.id); if (!s) return;
    if (act.dataset.act === 'toggle') { s.on = act.checked; Store.set('sites', S.sites); card.classList.toggle('off', !act.checked); }
    if (act.dataset.act === 'del') { S.sites = S.sites.filter(x => x.id !== s.id); Store.set('sites', S.sites); renderSites(); }
  }));
}

/* ======================= AJUSTES ======================= */
function renderSettings() {
  $('#setFreq').value = String(S.freqDays);
  $('#setWindow').value = S.windowDays;
  $('#setNotify').checked = !!S.notify;
  $('#setEmail').value = S.email || '';
  $('#setOaKey').value = S.oaKey || '';
  $('#setS2Key').value = S.s2Key || '';
  $('#setCoreKey').value = S.coreKey || '';
  $('#setProxy').value = S.proxy || '';
  $('#setGhToken').value = S.ghToken || '';
  $('#setGistId').value = S.gistId || '';
  $('#notifyHint').textContent = !('Notification' in window)
    ? 'Este navegador no admite notificaciones.'
    : Notification.permission === 'granted' ? 'Permiso concedido.'
    : Notification.permission === 'denied' ? 'El navegador bloqueó las notificaciones para este sitio.'
    : 'Se pedirá permiso al activarlo.';
  Store.estimate().then(e => {
    const n = papers.size;
    $('#storageInfo').textContent = e
      ? `${n} artículo(s) en caché · ${(e.usage / 1048576).toFixed(1)} MB usados de ${(e.quota / 1048576).toFixed(0)} MB disponibles.`
      : `${n} artículo(s) en caché.`;
  });
}

/* --------- respaldo --------- */
function backup() {
  const data = {
    app: 'radar-cientifico', version: 1, exported: new Date().toISOString(),
    settings: { ...S, ghToken: '' },
    topics,
    papers: [...papers.values()].filter(p => p.saved || p.fav || (p.unseen || []).length)
  };
  Exporter.download(`radar-respaldo-${today()}.json`, JSON.stringify(data, null, 2), 'application/json');
  toast('Respaldo descargado');
}
async function restore(obj, { silent = false } = {}) {
  if (!obj || obj.app !== 'radar-cientifico') throw new Error('El archivo no es un respaldo de Radar Científico');
  if (obj.settings) {
    const keep = { ghToken: S.ghToken, gistId: S.gistId || obj.settings.gistId || '' };
    const merged = { ...S, ...obj.settings, ...keep };
    Object.keys(merged).forEach(k => Store.set(k, merged[k]));
    S = Store.settings();
  }
  if (Array.isArray(obj.topics)) {
    topics = obj.topics;
    for (const t of topics) await Store.saveTopic(t);
  }
  if (Array.isArray(obj.papers)) {
    for (const p of obj.papers) { papers.set(p.key, p); await Store.savePaper(p); }
  }
  applyTheme(); renderAll(); route();
  if (!silent) toast('Respaldo restaurado');
}

/* --------- sincronización con Gist --------- */
const GIST_FILE = 'radar-cientifico.json';
async function gistPush() {
  if (!S.ghToken) { toast('Falta el token de GitHub'); return; }
  $('#gistStatus').textContent = 'Subiendo…';
  const payload = {
    app: 'radar-cientifico', version: 1, exported: new Date().toISOString(),
    settings: { ...S, ghToken: '' }, topics,
    papers: [...papers.values()].filter(p => p.saved || p.fav || (p.unseen || []).length)
  };
  const body = { description: 'Radar Científico — respaldo', public: false, files: { [GIST_FILE]: { content: JSON.stringify(payload) } } };
  try {
    const url = S.gistId ? 'https://api.github.com/gists/' + S.gistId : 'https://api.github.com/gists';
    const res = await fetch(url, {
      method: S.gistId ? 'PATCH' : 'POST',
      headers: { 'Authorization': 'Bearer ' + S.ghToken, 'Accept': 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    if (j.id && j.id !== S.gistId) { S.gistId = j.id; Store.set('gistId', j.id); $('#setGistId').value = j.id; }
    $('#gistStatus').textContent = `Subido el ${new Date().toLocaleString('es-HN')}. Gist: ${j.id}`;
    toast('Sincronizado con el Gist');
  } catch (e) {
    $('#gistStatus').textContent = 'Error al subir: ' + e.message;
  }
}
async function gistPull() {
  if (!S.ghToken || !S.gistId) { toast('Falta el token o el ID del Gist'); return; }
  $('#gistStatus').textContent = 'Bajando…';
  try {
    const res = await fetch('https://api.github.com/gists/' + S.gistId, {
      headers: { 'Authorization': 'Bearer ' + S.ghToken, 'Accept': 'application/vnd.github+json' }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    const f = j.files && j.files[GIST_FILE];
    if (!f) throw new Error('El Gist no contiene ' + GIST_FILE);
    await restore(JSON.parse(f.content), { silent: true });
    $('#gistStatus').textContent = 'Datos traídos del Gist.';
    toast('Datos sincronizados desde el Gist');
  } catch (e) {
    $('#gistStatus').textContent = 'Error al bajar: ' + e.message;
  }
}

/* --------- limpieza --------- */
async function pruneOld() {
  const limit = Date.now() - 120 * DAY;
  const doomed = [...papers.values()].filter(p => !p.saved && !p.fav && !(p.unseen || []).length && (p.firstSeen || 0) < limit);
  for (const p of doomed) { papers.delete(p.key); try { await Store.deletePaper(p.key); } catch (e) {} }
}

/* ======================= render global ======================= */
function renderAll() {
  renderBadges();
  renderDigest(); renderTopics(); renderSaved();
  renderSources(); renderFeeds(); renderSites(); renderSettings();
}

/* ======================= service worker ======================= */
function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('sw.js').then(async reg => {
    if ('periodicSync' in reg) {
      try {
        const st = await navigator.permissions.query({ name: 'periodic-background-sync' });
        if (st.state === 'granted') await reg.periodicSync.register('radar-digest', { minInterval: Math.max(S.freqDays, 1) * DAY });
      } catch (e) {}
    }
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('message', ev => {
    if (ev.data && ev.data.type === 'run-digest') runDigest();
  });
}

/* ======================= eventos ======================= */
function bindUI() {
  /* barra superior */
  $('#btnRefreshAll').onclick = () => { location.hash = '#novedades'; runDigest(); };
  $('#btnTheme').onclick = () => {
    const order = ['auto', 'light', 'dark'];
    S.theme = order[(order.indexOf(S.theme) + 1) % 3];
    Store.set('theme', S.theme); applyTheme();
    toast('Tema: ' + ({ auto: 'automático', light: 'claro', dark: 'oscuro' })[S.theme]);
  };
  window.addEventListener('beforeinstallprompt', ev => {
    ev.preventDefault(); installEvent = ev; $('#btnInstall').classList.remove('hidden');
  });
  $('#btnInstall').onclick = async () => {
    if (!installEvent) return;
    installEvent.prompt(); await installEvent.userChoice;
    installEvent = null; $('#btnInstall').classList.add('hidden');
  };

  /* novedades */
  $('#digestSort').onchange = renderDigest;
  $('#btnMarkAllRead').onclick = async () => {
    const list = unseenList().filter(p => !digestFilter || (p.unseen || []).includes(digestFilter));
    for (const p of list) {
      p.unseen = digestFilter ? (p.unseen || []).filter(t => t !== digestFilter) : [];
      p.read = true; await persist(p);
    }
    renderDigest(); toast('Marcado como leído');
  };
  $('#btnExportDigest').onclick = () => {
    const list = unseenList().filter(p => !digestFilter || (p.unseen || []).includes(digestFilter));
    if (!list.length) { toast('No hay novedades que exportar'); return; }
    const t = topics.find(x => x.id === digestFilter);
    Exporter.run('md', Sources.sortItems(list, $('#digestSort').value), t ? t.name : 'Novedades');
    toast('Resumen descargado en Markdown');
  };

  /* buscar */
  $('#btnSearch').onclick = doSearch;
  $('#q').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
  $('#q').addEventListener('input', debounce(renderExternal, 250));
  $('#btnToggleFilters').onclick = () => {
    const f = $('#filters'); f.classList.toggle('hidden');
    $('#btnToggleFilters').textContent = f.classList.contains('hidden') ? 'Filtros ▾' : 'Filtros ▴';
  };
  $('#btnClearFilters').onclick = () => {
    ['fFrom','fTo','fInstitution','fJournal','fMinCit'].forEach(i => $('#' + i).value = '');
    ['fCountry','fLang','fType'].forEach(i => $('#' + i).value = '');
    $('#fSort').value = 'date'; $('#fOA').checked = false; $('#fHasAbstract').checked = false;
    renderExternal(); toast('Filtros limpiados');
  };
  $('#btnSaveAsTopic').onclick = () => {
    const o = searchOpts();
    openTopic();
    $('#tName').value = $('#q').value.trim().slice(0, 60);
    $('#tQuery').value = $('#q').value.trim();
    $('#tCountry').value = o.country; $('#tInstitution').value = o.institution;
    $('#tJournal').value = o.journal; $('#tLang').value = o.language;
    $('#tType').value = o.type; $('#tMinCit').value = o.minCitations; $('#tOA').checked = o.oaOnly;
  };
  $('#fInstitution').addEventListener('input', debounce(async e => {
    const v = e.target.value.trim();
    if (v.length < 3) return;
    try {
      const res = await Sources.BY_ID.openalex.institutions(v);
      $('#instList').innerHTML = res.map(r => `<option value="${esc(r.name)}">${esc(r.hint)}</option>`).join('');
    } catch (err) {}
  }, 450));
  $('#tInstitution').addEventListener('input', debounce(async e => {
    const v = e.target.value.trim(); if (v.length < 3) return;
    try {
      const res = await Sources.BY_ID.openalex.institutions(v);
      $('#instList').innerHTML = res.map(r => `<option value="${esc(r.name)}">${esc(r.hint)}</option>`).join('');
    } catch (err) {}
  }, 450));

  /* temas */
  $('#btnNewTopic').onclick = () => openTopic();
  $('#btnSaveTopic').onclick = saveTopicFromModal;
  $('#btnCancelTopic').onclick = $('#btnCloseTopic').onclick = () => { $('#topicModal').classList.add('hidden'); editing = null; };
  $('#btnDeleteTopic').onclick = async () => {
    if (!editing) return;
    if (!confirmBox(`¿Eliminar el tema «${editing.name}»? Los artículos guardados se conservan.`)) return;
    const id = editing.id;
    topics = topics.filter(t => t.id !== id);
    await Store.deleteTopic(id);
    for (const p of papers.values()) {
      if ((p.topicIds || []).includes(id)) {
        p.topicIds = p.topicIds.filter(x => x !== id);
        p.unseen = (p.unseen || []).filter(x => x !== id);
        if (!p.saved && !p.fav && !p.topicIds.length) { papers.delete(p.key); await Store.deletePaper(p.key); }
        else await persist(p);
      }
    }
    $('#topicModal').classList.add('hidden'); editing = null;
    renderTopics(); renderDigest(); toast('Tema eliminado');
  };
  $('#btnClosePaper').onclick = () => $('#paperModal').classList.add('hidden');
  [$('#topicModal'), $('#paperModal')].forEach(m => m.addEventListener('click', e => { if (e.target === m) m.classList.add('hidden'); }));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { $('#topicModal').classList.add('hidden'); $('#paperModal').classList.add('hidden'); }
  });

  /* guardados */
  $('#savedFilter').onchange = renderSaved;
  $('#savedSearch').addEventListener('input', debounce(renderSaved, 200));
  $('#savedExport').onchange = e => {
    const f = e.target.value; if (!f) return;
    const list = [...papers.values()].filter(p => p.saved || p.fav);
    if (!list.length) { toast('No hay nada guardado'); e.target.value = ''; return; }
    Exporter.run(f, Sources.sortItems(list, 'date'), 'biblioteca');
    e.target.value = ''; toast('Archivo descargado');
  };

  /* fuentes y feeds */
  $('#btnAddFeed').onclick = () => {
    const name = $('#newFeedName').value.trim(), url = $('#newFeedUrl').value.trim();
    if (!name || !/^https?:\/\//.test(url)) { toast('Indica un nombre y una URL que empiece con http'); return; }
    S.feeds = [...(S.feeds || []), { id: uid(), name, url, on: true }];
    Store.set('feeds', S.feeds);
    $('#newFeedName').value = ''; $('#newFeedUrl').value = '';
    renderFeeds(); toast('Feed agregado — actívalo también dentro de cada tema');
  };

  /* sitios */
  $('#btnAddSite').onclick = () => {
    const name = $('#newSiteName').value.trim(), url = $('#newSiteUrl').value.trim();
    if (!name || !/^https?:\/\//.test(url)) { toast('Indica un nombre y una URL válida'); return; }
    if (!url.includes('{q}')) { toast('La URL debe incluir {q} donde va el término de búsqueda'); return; }
    S.sites = [...(S.sites || []), { id: uid(), name, url, on: true }];
    Store.set('sites', S.sites);
    $('#newSiteName').value = ''; $('#newSiteUrl').value = '';
    renderSites(); renderExternal(); toast('Sitio agregado');
  };
  $('#btnRestoreSites').onclick = () => {
    if (!confirmBox('¿Restaurar la lista original de sitios? Se perderán los que hayas agregado.')) return;
    S.sites = Store.DEFAULT_SITES.map(s => ({ ...s, on: true }));
    Store.set('sites', S.sites); renderSites(); renderExternal();
  };

  /* ajustes */
  const bindSetting = (sel, key, parse = v => v) => {
    $(sel).addEventListener('change', e => {
      S[key] = parse(e.target.type === 'checkbox' ? e.target.checked : e.target.value);
      Store.set(key, S[key]);
    });
  };
  bindSetting('#setFreq', 'freqDays', v => parseInt(v, 10));
  bindSetting('#setWindow', 'windowDays', v => Math.min(Math.max(parseInt(v, 10) || 14, 1), 365));
  bindSetting('#setEmail', 'email');
  bindSetting('#setOaKey', 'oaKey');
  bindSetting('#setS2Key', 's2Key');
  bindSetting('#setCoreKey', 'coreKey');
  bindSetting('#setProxy', 'proxy');
  bindSetting('#setGhToken', 'ghToken');
  bindSetting('#setGistId', 'gistId');
  $('#setNotify').addEventListener('change', async e => {
    if (e.target.checked && 'Notification' in window && Notification.permission !== 'granted') {
      const p = await Notification.requestPermission();
      if (p !== 'granted') { e.target.checked = false; toast('El navegador no concedió el permiso'); renderSettings(); return; }
    }
    S.notify = e.target.checked; Store.set('notify', S.notify); renderSettings();
  });
  $('#btnBackup').onclick = backup;
  $('#fileRestore').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try { await restore(JSON.parse(await f.text())); }
    catch (err) { toast('No se pudo restaurar: ' + err.message, 5000); }
    e.target.value = '';
  });
  $('#btnGistPush').onclick = gistPush;
  $('#btnGistPull').onclick = gistPull;
  $('#btnClearCache').onclick = async () => {
    if (!confirmBox('¿Vaciar los resultados en caché? Se conservan tus temas y lo guardado.')) return;
    const keep = [...papers.values()].filter(p => p.saved || p.fav);
    await Store.clearPapers(); papers.clear();
    for (const p of keep) { p.unseen = []; await persist(p); }
    renderAll(); toast('Caché vaciada');
  };
  $('#btnWipe').onclick = async () => {
    if (!confirmBox('¿Borrar TODO: temas, artículos y ajustes? Esta acción no se puede deshacer.')) return;
    await Store.clearAll();
    location.reload();
  };

  window.addEventListener('online', () => { status('Conexión restablecida.'); maybeAutoDigest(); });
  window.addEventListener('offline', () => status('Sin conexión: puedes leer lo guardado.', { sticky: true }));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (S.theme === 'auto') applyTheme(); });
}

/* confirmación propia (alert/confirm pueden estar bloqueados) */
function confirmBox(msg) {
  try { return window.confirm(msg); } catch (e) { return true; }
}
function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

boot();
})();
