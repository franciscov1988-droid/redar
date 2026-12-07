/* ============================================================
   store.js — persistencia local (IndexedDB + localStorage)
   ============================================================ */
const Store = (() => {
  const DB_NAME = 'radar-cientifico';
  const DB_VER = 1;
  const LS_KEY = 'rc.settings';
  let db = null;

  /* ---------- valores por defecto ---------- */
  const DEFAULT_SETTINGS = {
    theme: 'auto',
    email: '',
    oaKey: '',
    s2Key: '',
    coreKey: '',
    proxy: '',
    ghToken: '',
    gistId: '',
    freqDays: 7,
    windowDays: 14,
    notify: false,
    lastDigest: 0,
    enabledSources: ['openalex', 'crossref', 'europepmc', 'doaj', 'pubmed'],
    feeds: [],
    sites: null   // null => usar DEFAULT_SITES
  };

  /* Sitios de búsqueda externa: {q} se reemplaza por el término */
  const DEFAULT_SITES = [
    { id:'scholar',       name:'Google Scholar',   url:'https://scholar.google.com/scholar?as_sdt=0,5&as_ylo={year}&q={q}' },
    { id:'scopus',        name:'Scopus',           url:'https://www.scopus.com/results/results.uri?st1={q}&sort=plf-f' },
    { id:'wos',           name:'Web of Science',   url:'https://www.webofscience.com/wos/woscc/summary/-/relevance/1?q={q}' },
    { id:'redalyc',       name:'Redalyc',          url:'https://www.redalyc.org/buscador/?q={q}' },
    { id:'scielo',        name:'SciELO',           url:'https://search.scielo.org/?q={q}&lang=es&sort=YEAR_DESC' },
    { id:'dialnet',       name:'Dialnet',          url:'https://dialnet.unirioja.es/buscar/documentos?querysDismax.DOCUMENTAL_TODO={q}' },
    { id:'doajweb',       name:'DOAJ',             url:'https://doaj.org/search/articles?ref=homepage-box&source=%7B%22query%22%3A%7B%22query_string%22%3A%7B%22query%22%3A%22{q}%22%7D%7D%7D' },
    { id:'sciencedirect', name:'ScienceDirect',    url:'https://www.sciencedirect.com/search?qs={q}&sortBy=date' },
    { id:'researchgate',  name:'ResearchGate',     url:'https://www.researchgate.net/search/publication?q={q}' },
    { id:'academia',      name:'Academia.edu',     url:'https://www.academia.edu/search?q={q}' },
    { id:'pubmedweb',     name:'PubMed',           url:'https://pubmed.ncbi.nlm.nih.gov/?term={q}&sort=date' },
    { id:'arxivweb',      name:'arXiv',            url:'https://arxiv.org/abs/?searchtype=all&query={q}' },
    { id:'ssrn',          name:'SSRN',             url:'https://papers.ssrn.com/sol3/results.cfm?txtKey_Words={q}' },
    { id:'jstor',         name:'JSTOR',            url:'https://www.jstor.org/action/doBasicSearch?Query={q}&so=newest' },
    { id:'latindex',      name:'Latindex',         url:'https://www.latindex.org/latindex/busquedaAvanzada?titulo={q}' },
    { id:'lareferencia',  name:'LA Referencia',    url:'https://www.lareferencia.info/vufind/Search/Results?lookfor={q}&type=AllFields' },
    { id:'base',          name:'BASE',             url:'https://www.base-search.net/Search/Results?lookfor={q}&sort=dcdate_desc' },
    { id:'core',          name:'CORE',             url:'https://core.ac.uk/search?q={q}' },
    { id:'openaire',      name:'OpenAIRE',         url:'https://explore.openaire.eu/search/find?keyword={q}' },
    { id:'zenodo',        name:'Zenodo',           url:'https://zenodo.org/search?q={q}&l=list&p=1&s=10&sort=newest' },
    { id:'semanticweb',   name:'Semantic Scholar', url:'https://www.semanticscholar.org/search?q={q}&sort=pub-date' },
    { id:'lens',          name:'Lens.org',         url:'https://www.lens.org/lens/search/scholar/list?q={q}' },
    { id:'biorxiv',       name:'bioRxiv/medRxiv',  url:'https://www.biorxiv.org/search/{q}' },
    { id:'crossrefweb',   name:'Crossref Search',  url:'https://search.crossref.org/search/works?q={q}&from_ui=yes' },
    { id:'eric',          name:'ERIC (educación)', url:'https://eric.ed.gov/?q={q}' },
    { id:'repec',         name:'RePEc (economía)', url:'https://ideas.repec.org/cgi-bin/htsearch?q={q}' },
    { id:'vlex',          name:'vLex (jurídico)',  url:'https://vlex.com/search?q={q}' },
    { id:'sage',          name:'SAGE Journals',    url:'https://journals.sagepub.com/action/doSearch?AllField={q}' },
    { id:'springer',      name:'SpringerLink',     url:'https://link.springer.com/search?query={q}&date-facet-mode=between&sortBy=newestFirst' },
    { id:'wiley',         name:'Wiley Online',     url:'https://onlinelibrary.wiley.com/action/doSearch?AllField={q}' },
    { id:'tandf',         name:'Taylor & Francis', url:'https://www.tandfonline.com/action/doSearch?AllField={q}' },
    { id:'mdpi',          name:'MDPI',             url:'https://www.mdpi.com/search?q={q}&sort=pubdate' },
    { id:'plos',          name:'PLOS',             url:'https://journals.plos.org/plosone/search?q={q}&sortOrder=DATE_NEWEST_FIRST' },
    { id:'frontiers',     name:'Frontiers',        url:'https://www.frontiersin.org/search?query={q}' },
    { id:'ebsco',         name:'EBSCO Open',       url:'https://search.ebscohost.com/login.aspx?direct=true&db=edsoai&bquery={q}' },
    { id:'oatd',          name:'OATD (tesis)',     url:'https://oatd.org/oatd/search?q={q}' },
    { id:'ndltd',         name:'NDLTD (tesis)',    url:'https://search.ndltd.org/search.php?q={q}' },
    { id:'cepal',         name:'CEPAL Repositorio',url:'https://repositorio.cepal.org/search?query={q}' },
    { id:'bid',           name:'BID Publicaciones',url:'https://publications.iadb.org/es/search?keys={q}' },
    { id:'cuaed',         name:'SciSpace',         url:'https://typeset.io/search?q={q}' }
  ];

  /* ---------- settings (localStorage, síncrono) ---------- */
  let settings = { ...DEFAULT_SETTINGS };
  function loadSettings() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) settings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch (e) { /* almacenamiento no disponible */ }
    if (!settings.sites) settings.sites = DEFAULT_SITES.map(s => ({ ...s, on: true }));
    return settings;
  }
  function saveSettings() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(settings)); } catch (e) {}
    return settings;
  }
  const get = k => settings[k];
  function set(k, v) { settings[k] = v; saveSettings(); }

  /* ---------- IndexedDB ---------- */
  function open() {
    if (db) return Promise.resolve(db);
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB no disponible'));
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = ev => {
        const d = req.result;
        if (!d.objectStoreNames.contains('topics')) {
          d.createObjectStore('topics', { keyPath: 'id' });
        }
        if (!d.objectStoreNames.contains('papers')) {
          const s = d.createObjectStore('papers', { keyPath: 'key' });
          s.createIndex('topicId', 'topicId', { unique: false });
          s.createIndex('saved', 'saved', { unique: false });
          s.createIndex('firstSeen', 'firstSeen', { unique: false });
        }
      };
      req.onsuccess = () => { db = req.result; resolve(db); };
      req.onerror = () => reject(req.error);
    });
  }

  function tx(storeName, mode, fn) {
    return open().then(d => new Promise((resolve, reject) => {
      const t = d.transaction(storeName, mode);
      const s = t.objectStore(storeName);
      let out;
      try { out = fn(s); } catch (e) { reject(e); return; }
      t.oncomplete = () => resolve(out && out.__req ? out.__req.result : out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  const all = storeName => tx(storeName, 'readonly', s => {
    const r = s.getAll(); return { __req: r };
  });
  const put = (storeName, obj) => tx(storeName, 'readwrite', s => { s.put(obj); return obj; });
  const putMany = (storeName, arr) => tx(storeName, 'readwrite', s => { arr.forEach(o => s.put(o)); return arr.length; });
  const del = (storeName, key) => tx(storeName, 'readwrite', s => { s.delete(key); return true; });
  const clear = storeName => tx(storeName, 'readwrite', s => { s.clear(); return true; });
  const getOne = (storeName, key) => tx(storeName, 'readonly', s => ({ __req: s.get(key) }));

  /* ---------- API pública ---------- */
  return {
    DEFAULT_SITES,
    loadSettings, saveSettings, get, set,
    settings: () => settings,
    open,
    topics: () => all('topics'),
    saveTopic: t => put('topics', t),
    deleteTopic: id => del('topics', id),
    papers: () => all('papers'),
    getPaper: k => getOne('papers', k),
    savePaper: p => put('papers', p),
    savePapers: ps => putMany('papers', ps),
    deletePaper: k => del('papers', k),
    clearPapers: () => clear('papers'),
    clearAll: () => Promise.all([clear('papers'), clear('topics')]).then(() => {
      try { localStorage.removeItem(LS_KEY); } catch (e) {}
    }),
    estimate: () => (navigator.storage && navigator.storage.estimate)
      ? navigator.storage.estimate() : Promise.resolve(null)
  };
})();
