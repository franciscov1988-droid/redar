/* ============================================================
   sources.js — adaptadores de bases de datos académicas
   Cada fuente devuelve artículos ya normalizados al mismo formato.
   ============================================================ */
const Sources = (() => {

  /* ---------------- utilidades ---------------- */
  const TIMEOUT = 25000;

  async function getJSON(url, opts = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), opts.timeout || TIMEOUT);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: opts.headers || {},
        method: opts.method || 'GET',
        body: opts.body
      });
      if (!res.ok) {
        const txt = (await res.text().catch(() => '')).slice(0, 180);
        throw new Error(`HTTP ${res.status}${txt ? ' — ' + txt : ''}`);
      }
      return await res.json();
    } finally { clearTimeout(t); }
  }

  async function getText(url, opts = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), opts.timeout || TIMEOUT);
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: opts.headers || {} });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.text();
    } finally { clearTimeout(t); }
  }

  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const stripTags = s => clean(String(s || '').replace(/<[^>]*>/g, ' '));
  const noComma = s => clean(String(s || '').replace(/,/g, ' '));

  function normDoi(doi) {
    if (!doi) return '';
    return String(doi).toLowerCase()
      .replace(/^https?:\/\/(dx\.)?doi\.org\//, '')
      .replace(/^doi:/, '').trim();
  }

  function slugTitle(t) {
    return clean(t).toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '').slice(0, 70);
  }

  /* Clave estable para deduplicar entre fuentes */
  function makeKey(p) {
    const d = normDoi(p.doi);
    if (d) return 'doi:' + d;
    const s = slugTitle(p.title);
    if (s) return 'ttl:' + s + ':' + (p.year || '');
    return 'src:' + p.source + ':' + (p.nativeId || Math.random().toString(36).slice(2));
  }

  /* OpenAlex guarda el resumen como índice invertido */
  function fromInverted(inv) {
    if (!inv) return '';
    const out = [];
    for (const w in inv) for (const pos of inv[w]) out[pos] = w;
    return clean(out.join(' '));
  }

  /* ISO 639-2 → 639-1 (Europe PMC y PubMed usan tres letras) */
  const L3 = { spa:'es', eng:'en', por:'pt', fre:'fr', fra:'fr', ger:'de', deu:'de',
               ita:'it', cat:'ca', rus:'ru', chi:'zh', zho:'zh', jpn:'ja', ara:'ar',
               dut:'nl', nld:'nl', pol:'pl', tur:'tr', kor:'ko', swe:'sv', nor:'no' };
  function lang2(code) {
    const c = String(code || '').toLowerCase().trim();
    if (!c) return '';
    if (c.length === 2) return c;
    return L3[c] || '';
  }

  function yearOf(date, fallback) {
    if (date && /^\d{4}/.test(date)) return parseInt(date.slice(0, 4), 10);
    return fallback ? parseInt(fallback, 10) : null;
  }

  const isoDate = d => {
    if (!d) return '';
    if (/^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
    const t = new Date(d);
    return isNaN(t) ? '' : t.toISOString().slice(0, 10);
  };

  function base(p) {
    const item = {
      key: '', nativeId: p.nativeId || '', doi: normDoi(p.doi),
      title: clean(p.title) || '(sin título)',
      abstract: clean(p.abstract) || '',
      authors: p.authors || [], institutions: p.institutions || [],
      countries: [...new Set((p.countries || []).filter(Boolean))],
      journal: clean(p.journal) || '', issn: p.issn || '', publisher: clean(p.publisher) || '',
      date: isoDate(p.date), year: p.year || yearOf(isoDate(p.date)),
      citations: Number.isFinite(p.citations) ? p.citations : null,
      type: p.type || '', language: (p.language || '').toLowerCase().slice(0, 2),
      languages: (p.languages || []).map(l => String(l).toLowerCase().slice(0, 2)).filter(Boolean),
      isOA: !!p.isOA, oaUrl: p.oaUrl || '', pdfUrl: p.pdfUrl || '',
      url: p.url || (normDoi(p.doi) ? 'https://doi.org/' + normDoi(p.doi) : ''),
      source: p.source, keywords: p.keywords || [],
      score: Number.isFinite(p.score) ? p.score : 0
    };
    item.key = makeKey(item);
    return item;
  }

  /* ---------------- catálogo de fuentes ---------------- */
  const LIST = [];
  const BY_ID = {};
  function register(src) { LIST.push(src); BY_ID[src.id] = src; }

  /* ============== 1. OPENALEX ============== */
  register({
    id: 'openalex',
    name: 'OpenAlex',
    desc: '260+ millones de trabajos. La fuente más completa: incluye universidad, país, número de citas y acceso abierto. Indexa Crossref, PubMed, DOAJ, arXiv y repositorios.',
    needsKey: false,
    supports: { country: true, institution: true, citations: true, language: true, type: true, oa: true, journal: true },
    async search(q, o) {
      const st = Store.settings();
      const f = [];
      if (o.from) f.push('from_publication_date:' + o.from);
      if (o.to) f.push('to_publication_date:' + o.to);
      if (o.language) f.push('language:' + o.language);
      if (o.type) f.push('type:' + o.type);
      if (o.oaOnly) f.push('is_oa:true');
      if (o.minCitations) f.push('cited_by_count:>' + (parseInt(o.minCitations, 10) - 1));
      if (o.country) f.push('authorships.institutions.country_code:' + o.country.toLowerCase());
      if (o.institution) {
        const inst = o.institution.trim();
        if (/^(https:\/\/openalex\.org\/)?I\d+$/i.test(inst)) {
          f.push('authorships.institutions.lineage:' + inst.replace(/.*\//, ''));
        } else if (/^(https:\/\/ror\.org\/)?[0-9a-z]{9}$/i.test(inst)) {
          f.push('authorships.institutions.ror:' + inst);
        } else {
          f.push('raw_affiliation_strings.search:' + noComma(inst));
        }
      }
      if (o.journal) {
        const j = o.journal.trim();
        if (/^\d{4}-\d{3}[\dxX]$/.test(j)) f.push('primary_location.source.issn:' + j);
        else f.push('primary_location.source.display_name.search:' + noComma(j));
      }
      if (o.hasAbstract) f.push('has_abstract:true');

      const sort = o.sort === 'citations' ? 'cited_by_count:desc'
                 : o.sort === 'relevance' ? 'relevance_score:desc'
                 : 'publication_date:desc';

      const p = new URLSearchParams();
      if (q) p.set('search', q);
      if (f.length) p.set('filter', f.join(','));
      if (q || o.sort !== 'relevance') p.set('sort', sort);
      p.set('per_page', String(Math.min(o.perSource || 50, 200)));
      p.set('select', 'id,doi,title,publication_date,publication_year,cited_by_count,authorships,primary_location,best_oa_location,open_access,type,language,abstract_inverted_index,keywords,relevance_score');
      if (st.email) p.set('mailto', st.email);
      if (st.oaKey) p.set('api_key', st.oaKey);

      const data = await getJSON('https://api.openalex.org/works?' + p.toString());
      const items = (data.results || []).map(w => {
        const insts = [];
        const countries = [];
        (w.authorships || []).forEach(a => {
          (a.institutions || []).forEach(i => {
            if (i.display_name) insts.push({ name: i.display_name, country: i.country_code || '' });
            if (i.country_code) countries.push(i.country_code);
          });
          (a.countries || []).forEach(c => countries.push(c));
        });
        const loc = w.primary_location || {};
        const boa = w.best_oa_location || {};
        return base({
          nativeId: (w.id || '').replace('https://openalex.org/', ''),
          doi: w.doi, title: w.title,
          abstract: fromInverted(w.abstract_inverted_index),
          authors: (w.authorships || []).map(a => ({
            name: (a.author && a.author.display_name) || a.raw_author_name || '',
            orcid: (a.author && a.author.orcid) || ''
          })).filter(a => a.name),
          institutions: insts, countries,
          journal: (loc.source && loc.source.display_name) || '',
          issn: (loc.source && loc.source.issn_l) || '',
          publisher: (loc.source && loc.source.host_organization_name) || '',
          date: w.publication_date, year: w.publication_year,
          citations: w.cited_by_count, type: w.type, language: w.language,
          isOA: !!(w.open_access && w.open_access.is_oa),
          oaUrl: (w.open_access && w.open_access.oa_url) || boa.landing_page_url || '',
          pdfUrl: boa.pdf_url || loc.pdf_url || '',
          url: loc.landing_page_url || '',
          keywords: (w.keywords || []).map(k => k.display_name || k.keyword).filter(Boolean).slice(0, 6),
          score: w.relevance_score, source: 'openalex'
        });
      });
      return { items, total: (data.meta && data.meta.count) || items.length };
    },
    /* autocompletado de instituciones */
    async institutions(text) {
      if (!text || text.length < 3) return [];
      const st = Store.settings();
      const p = new URLSearchParams({ q: text, per_page: '10' });
      if (st.email) p.set('mailto', st.email);
      if (st.oaKey) p.set('api_key', st.oaKey);
      const d = await getJSON('https://api.openalex.org/autocomplete/institutions?' + p.toString());
      return (d.results || []).map(r => ({ name: r.display_name, hint: r.hint || '', id: (r.id || '').replace('https://openalex.org/', '') }));
    }
  });

  /* ============== 2. CROSSREF ============== */
  register({
    id: 'crossref',
    name: 'Crossref',
    desc: 'El registro oficial de DOI: 165+ millones de registros de casi todas las editoriales. Excelente para lo más reciente y para datos bibliográficos exactos.',
    needsKey: false,
    supports: { citations: true, type: true, journal: true, oa: false, language: false },
    async search(q, o) {
      const st = Store.settings();
      const p = new URLSearchParams();
      if (q) p.set('query.bibliographic', q);
      const f = [];
      if (o.from) f.push('from-pub-date:' + o.from);
      if (o.to) f.push('until-pub-date:' + o.to);
      if (o.type) f.push('type:' + ({ article: 'journal-article', review: 'journal-article', 'book-chapter': 'book-chapter', book: 'book', dissertation: 'dissertation', report: 'report', preprint: 'posted-content' }[o.type] || o.type));
      if (o.hasAbstract) f.push('has-abstract:true');
      if (o.oaOnly) f.push('has-license:true');
      if (f.length) p.set('filter', f.join(','));
      if (o.journal && !/^\d{4}-\d{3}[\dxX]$/.test(o.journal.trim())) p.set('query.container-title', o.journal);
      if (o.institution) p.set('query.affiliation', o.institution);
      p.set('sort', o.sort === 'citations' ? 'is-referenced-by-count' : o.sort === 'relevance' ? 'score' : 'published');
      p.set('order', 'desc');
      p.set('rows', String(Math.min(o.perSource || 50, 200)));
      /* Ojo: 'language' no es un campo válido de select en Crossref (devuelve 400). */
      p.set('select', 'DOI,title,author,issued,published,container-title,publisher,ISSN,is-referenced-by-count,type,abstract,URL,link,subject,score');
      if (st.email) p.set('mailto', st.email);

      const data = await getJSON('https://api.crossref.org/works?' + p.toString());
      const msg = data.message || {};
      const items = (msg.items || []).map(w => {
        const iss = (w.published && w.published['date-parts'] && w.published['date-parts'][0])
                 || (w.issued && w.issued['date-parts'] && w.issued['date-parts'][0]) || [];
        const date = iss.length ? [iss[0], String(iss[1] || 1).padStart(2, '0'), String(iss[2] || 1).padStart(2, '0')].join('-') : '';
        const pdf = (w.link || []).find(l => l['content-type'] === 'application/pdf');
        return base({
          nativeId: w.DOI, doi: w.DOI,
          title: Array.isArray(w.title) ? w.title[0] : w.title,
          abstract: stripTags(w.abstract),
          authors: (w.author || []).map(a => ({
            name: clean([a.given, a.family].filter(Boolean).join(' ')) || a.name || '',
            orcid: a.ORCID || ''
          })).filter(a => a.name),
          institutions: (w.author || []).flatMap(a => (a.affiliation || []).map(x => ({ name: x.name, country: '' }))).filter(i => i.name),
          journal: Array.isArray(w['container-title']) ? w['container-title'][0] : w['container-title'],
          issn: (w.ISSN || [])[0] || '', publisher: w.publisher,
          date, year: iss[0], citations: w['is-referenced-by-count'],
          type: w.type, language: w.language,
          pdfUrl: pdf ? pdf.URL : '', url: w.URL,
          keywords: (w.subject || []).slice(0, 6),
          score: w.score, source: 'crossref'
        });
      });
      return { items, total: msg['total-results'] || items.length };
    }
  });

  /* ============== 3. EUROPE PMC ============== */
  register({
    id: 'europepmc',
    name: 'Europe PMC',
    desc: 'Literatura biomédica y de ciencias de la vida (incluye todo PubMed), más preprints. Permite filtrar por afiliación institucional y acceso abierto.',
    needsKey: false,
    supports: { citations: true, institution: true, language: true, oa: true, journal: true, type: true },
    async search(q, o) {
      const parts = [];
      parts.push(q ? '(' + q + ')' : '*');
      if (o.from || o.to) parts.push(`(FIRST_PDATE:[${o.from || '1900-01-01'} TO ${o.to || isoDate(new Date())}])`);
      if (o.language) {
        const map = { es: 'spa', en: 'eng', pt: 'por', fr: 'fre', de: 'ger', it: 'ita' };
        parts.push('LANG:"' + (map[o.language] || o.language) + '"');
      }
      if (o.oaOnly) parts.push('OPEN_ACCESS:y');
      if (o.journal) parts.push('JOURNAL:"' + o.journal.replace(/"/g, '') + '"');
      if (o.institution) parts.push('AFF:"' + o.institution.replace(/"/g, '') + '"');
      if (o.type === 'review') parts.push('PUB_TYPE:"review"');
      if (o.type === 'preprint') parts.push('SRC:"PPR"');
      if (o.hasAbstract) parts.push('HAS_ABSTRACT:y');

      const p = new URLSearchParams({
        query: parts.join(' AND '),
        format: 'json', resultType: 'core',
        pageSize: String(Math.min(o.perSource || 50, 100)),
        sort: o.sort === 'citations' ? 'CITED desc' : o.sort === 'relevance' ? '' : 'P_PDATE_D desc'
      });
      const data = await getJSON('https://www.ebi.ac.uk/europepmc/webservices/rest/search?' + p.toString());
      const items = ((data.resultList && data.resultList.result) || []).map(w => {
        const oa = w.isOpenAccess === 'Y' || w.inEPMC === 'Y';
        let pdf = '';
        const ft = (w.fullTextUrlList && w.fullTextUrlList.fullTextUrl) || [];
        const pdfEntry = ft.find(u => u.documentStyle === 'pdf');
        if (pdfEntry) pdf = pdfEntry.url;
        const affs = new Set();
        (w.authorList && w.authorList.author || []).forEach(a => {
          const l = (a.authorAffiliationDetailsList && a.authorAffiliationDetailsList.authorAffiliation) || [];
          l.forEach(x => { if (x.affiliation) affs.add(clean(x.affiliation).split(';')[0]); });
        });
        if (!affs.size && w.affiliation) affs.add(clean(w.affiliation).split(';')[0]);
        return base({
          nativeId: w.id, doi: w.doi, title: w.title, abstract: stripTags(w.abstractText),
          authors: (w.authorList && w.authorList.author || []).map(a => ({ name: clean(a.fullName || [a.firstName, a.lastName].join(' ')), orcid: a.authorId && a.authorId.type === 'ORCID' ? a.authorId.value : '' })).filter(a => a.name),
          institutions: [...affs].slice(0, 5).map(n => ({ name: n, country: '' })),
          journal: (w.journalInfo && w.journalInfo.journal && w.journalInfo.journal.title) || w.bookOrReportDetails && w.bookOrReportDetails.publisher || '',
          issn: (w.journalInfo && w.journalInfo.journal && w.journalInfo.journal.issn) || '',
          date: w.firstPublicationDate, year: w.pubYear,
          citations: w.citedByCount, type: (w.pubTypeList && w.pubTypeList.pubType || [])[0] || '',
          language: lang2(w.language),
          isOA: oa, oaUrl: ft.length ? ft[0].url : '', pdfUrl: pdf,
          url: w.doi ? 'https://doi.org/' + w.doi : (w.pmid ? 'https://europepmc.org/article/MED/' + w.pmid : ''),
          source: 'europepmc'
        });
      });
      return { items, total: data.hitCount || items.length };
    }
  });

  /* ============== 4. DOAJ ============== */
  register({
    id: 'doaj',
    name: 'DOAJ',
    desc: 'Directorio de revistas de acceso abierto revisadas por pares, con fuerte presencia iberoamericana. Todo lo que aparece aquí es de texto completo gratuito.',
    needsKey: false,
    supports: { country: true, language: true, journal: true, oa: true, citations: false },
    async search(q, o) {
      const parts = [];
      parts.push(q ? '(' + q + ')' : '*:*');
      if (o.country) parts.push('bibjson.journal.country:' + o.country.toUpperCase());
      if (o.language) parts.push('bibjson.journal.language:' + o.language.toUpperCase());
      if (o.journal) parts.push('bibjson.journal.title:"' + o.journal.replace(/"/g, '') + '"');
      const query = encodeURIComponent(parts.join(' AND '));
      const p = new URLSearchParams({ pageSize: String(Math.min(o.perSource || 50, 100)) });
      if (o.sort !== 'relevance') p.set('sort', 'created_date:desc');
      const data = await getJSON('https://doaj.org/api/search/articles/' + query + '?' + p.toString());
      let items = (data.results || []).map(r => {
        const b = r.bibjson || {};
        const ids = b.identifier || [];
        const doi = (ids.find(i => i.type === 'doi') || {}).id || '';
        const issn = (ids.find(i => i.type === 'eissn' || i.type === 'pissn') || {}).id || '';
        const link = (b.link || []).find(l => l.type === 'fulltext') || (b.link || [])[0] || {};
        const j = b.journal || {};
        const month = { January:'01',February:'02',March:'03',April:'04',May:'05',June:'06',July:'07',August:'08',September:'09',October:'10',November:'11',December:'12' }[b.month] || b.month;
        const date = b.year ? `${b.year}-${(month || '01').toString().padStart(2,'0')}-01` : '';
        return base({
          nativeId: r.id, doi, title: b.title, abstract: stripTags(b.abstract),
          authors: (b.author || []).map(a => ({ name: clean(a.name), orcid: a.orcid_id || '' })).filter(a => a.name),
          institutions: (b.author || []).filter(a => a.affiliation).map(a => ({ name: a.affiliation, country: j.country || '' })),
          countries: j.country ? [j.country] : [],
          journal: j.title, issn, publisher: j.publisher,
          date, year: b.year,
          /* Muchas revistas de DOAJ son bilingües: se conservan todos los idiomas */
          language: ((j.language || [])[0] || '').toLowerCase().slice(0, 2),
          languages: j.language || [],
          isOA: true, oaUrl: link.url || '', url: link.url || (doi ? 'https://doi.org/' + doi : ''),
          keywords: (b.keywords || []).map(k => clean(String(k).replace(/,$/, ''))).slice(0, 6),
          type: 'article', source: 'doaj'
        });
      });
      return { items, total: data.total || items.length };
    }
  });

  /* ============== 5. PUBMED ============== */
  register({
    id: 'pubmed',
    name: 'PubMed',
    desc: 'Base de datos de la Biblioteca Nacional de Medicina de EE. UU. Útil para salud pública, epidemiología y ciencias sociales aplicadas a la salud.',
    needsKey: false,
    supports: { language: true, type: true, journal: true, citations: false },
    async search(q, o) {
      const terms = [];
      terms.push(q ? '(' + q + ')' : 'all[sb]');
      if (o.from || o.to) {
        const f = (o.from || '1900-01-01').replace(/-/g, '/');
        const t = (o.to || isoDate(new Date())).replace(/-/g, '/');
        terms.push(`("${f}"[PDAT] : "${t}"[PDAT])`);
      }
      if (o.language) {
        const map = { es: 'spanish', en: 'english', pt: 'portuguese', fr: 'french', de: 'german', it: 'italian' };
        terms.push((map[o.language] || o.language) + '[la]');
      }
      if (o.journal) terms.push('"' + o.journal.replace(/"/g, '') + '"[jour]');
      if (o.type === 'review') terms.push('review[pt]');
      const p = new URLSearchParams({
        db: 'pubmed', term: terms.join(' AND '), retmode: 'json',
        retmax: String(Math.min(o.perSource || 50, 100)),
        sort: o.sort === 'relevance' ? 'relevance' : 'date'
      });
      const s = await getJSON('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?' + p.toString());
      const ids = (s.esearchresult && s.esearchresult.idlist) || [];
      if (!ids.length) return { items: [], total: 0 };
      const sum = await getJSON('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=' + ids.join(','));
      const res = sum.result || {};
      const items = ids.map(id => res[id]).filter(Boolean).map(w => {
        const doi = ((w.articleids || []).find(a => a.idtype === 'doi') || {}).value || '';
        return base({
          nativeId: w.uid, doi, title: w.title,
          authors: (w.authors || []).map(a => ({ name: clean(a.name), orcid: '' })).filter(a => a.name),
          journal: w.fulljournalname || w.source, issn: w.issn,
          date: w.sortpubdate ? w.sortpubdate.split(' ')[0].replace(/\//g, '-') : w.pubdate,
          year: yearOf(w.sortpubdate, (w.pubdate || '').slice(0, 4)),
          type: (w.pubtype || [])[0] || '', language: lang2((w.lang || [])[0]),
          url: 'https://pubmed.ncbi.nlm.nih.gov/' + w.uid + '/',
          source: 'pubmed'
        });
      });
      return { items, total: parseInt((s.esearchresult && s.esearchresult.count) || items.length, 10) };
    }
  });

  /* ============== 6. ARXIV ============== */
  register({
    id: 'arxiv',
    name: 'arXiv',
    desc: 'Preprints de física, matemáticas, computación, estadística y economía. Lo más nuevo, antes de publicarse en revista.',
    needsKey: false, offByDefault: true,
    supports: { citations: false },
    note: 'Algunos navegadores bloquean esta API por política de origen cruzado (CORS).',
    async search(q, o) {
      const term = q ? 'all:' + (q.includes(' ') ? '"' + q.replace(/"/g, '') + '"' : q) : 'all:*';
      const p = new URLSearchParams({
        search_query: term, start: '0',
        max_results: String(Math.min(o.perSource || 50, 100)),
        sortBy: o.sort === 'relevance' ? 'relevance' : 'submittedDate',
        sortOrder: 'descending'
      });
      const xml = await getText('https://export.arxiv.org/api/query?' + p.toString());
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      const entries = [...doc.getElementsByTagName('entry')];
      const txt = (el, tag) => { const n = el.getElementsByTagName(tag)[0]; return n ? clean(n.textContent) : ''; };
      const items = entries.map(e => {
        const id = txt(e, 'id');
        const pdf = [...e.getElementsByTagName('link')].find(l => l.getAttribute('title') === 'pdf');
        return base({
          nativeId: id.replace('http://arxiv.org/abs/', ''),
          doi: txt(e, 'arxiv:doi'), title: txt(e, 'title'), abstract: txt(e, 'summary'),
          authors: [...e.getElementsByTagName('author')].map(a => ({ name: txt(a, 'name'), orcid: '' })),
          journal: txt(e, 'arxiv:journal_ref') || 'arXiv (preprint)',
          date: (txt(e, 'published') || '').slice(0, 10),
          type: 'preprint', language: 'en', isOA: true,
          oaUrl: id, pdfUrl: pdf ? pdf.getAttribute('href') : '', url: id,
          keywords: [...e.getElementsByTagName('category')].map(c => c.getAttribute('term')).slice(0, 5),
          source: 'arxiv'
        });
      });
      return { items, total: items.length };
    }
  });

  /* ============== 7. SEMANTIC SCHOLAR ============== */
  register({
    id: 'semanticscholar',
    name: 'Semantic Scholar',
    desc: 'Buscador del Allen Institute con datos de citas e influencia. Sin clave de API suele responder "demasiadas solicitudes".',
    needsKey: true, keyField: 's2Key', offByDefault: true,
    supports: { citations: true, oa: true },
    async search(q, o) {
      const st = Store.settings();
      const p = new URLSearchParams({
        query: q || 'science',
        limit: String(Math.min(o.perSource || 50, 100)),
        fields: 'title,abstract,year,publicationDate,citationCount,authors,venue,externalIds,openAccessPdf,publicationTypes,journal'
      });
      if (o.from || o.to) p.set('publicationDateOrYear', (o.from || '') + ':' + (o.to || ''));
      if (o.oaOnly) p.set('openAccessPdf', '');
      const headers = st.s2Key ? { 'x-api-key': st.s2Key } : {};
      const data = await getJSON('https://api.semanticscholar.org/graph/v1/paper/search?' + p.toString(), { headers });
      const items = (data.data || []).map(w => base({
        nativeId: w.paperId, doi: (w.externalIds || {}).DOI, title: w.title, abstract: w.abstract,
        authors: (w.authors || []).map(a => ({ name: a.name, orcid: '' })),
        journal: (w.journal && w.journal.name) || w.venue, date: w.publicationDate, year: w.year,
        citations: w.citationCount, type: (w.publicationTypes || [])[0] || '',
        isOA: !!w.openAccessPdf, pdfUrl: (w.openAccessPdf || {}).url || '',
        url: (w.externalIds || {}).DOI ? 'https://doi.org/' + w.externalIds.DOI : 'https://www.semanticscholar.org/paper/' + w.paperId,
        source: 'semanticscholar'
      }));
      return { items, total: data.total || items.length };
    }
  });

  /* ============== 8. CORE ============== */
  register({
    id: 'core',
    name: 'CORE',
    desc: 'Agrega 300+ millones de documentos de repositorios institucionales de todo el mundo, incluidas tesis. Requiere clave gratuita de api.core.ac.uk.',
    needsKey: true, keyField: 'coreKey', offByDefault: true,
    supports: { language: true, oa: true, country: false },
    async search(q, o) {
      const st = Store.settings();
      if (!st.coreKey) throw new Error('Falta la clave de CORE (ver Ajustes)');
      const body = {
        q: [q || '*', o.from ? `publishedDate>=${o.from}` : '', o.to ? `publishedDate<=${o.to}` : '',
            o.language ? `language.code:${o.language}` : ''].filter(Boolean).join(' AND '),
        limit: Math.min(o.perSource || 50, 100),
        sort: o.sort === 'relevance' ? [] : [{ publishedDate: 'desc' }]
      };
      const data = await getJSON('https://api.core.ac.uk/v3/search/works', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + st.coreKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const items = (data.results || []).map(w => base({
        nativeId: w.id, doi: w.doi, title: w.title, abstract: w.abstract,
        authors: (w.authors || []).map(a => ({ name: a.name, orcid: '' })),
        institutions: (w.dataProviders || []).map(d => ({ name: d.name || '', country: '' })).filter(i => i.name),
        journal: (w.journals || [])[0] && w.journals[0].title || w.publisher || '',
        publisher: w.publisher, date: w.publishedDate, year: w.yearPublished,
        language: ((w.language || {}).code || '').slice(0, 2), isOA: true,
        pdfUrl: w.downloadUrl || '', url: w.doi ? 'https://doi.org/' + w.doi : (w.sourceFulltextUrls || [])[0] || w.downloadUrl || '',
        type: w.documentType || '', source: 'core'
      }));
      return { items, total: data.totalHits || items.length };
    }
  });

  /* ============== 9. FEEDS RSS/ATOM PROPIOS ============== */
  async function searchFeed(feed) {
    const st = Store.settings();
    const url = st.proxy ? st.proxy.replace('{url}', encodeURIComponent(feed.url)) : feed.url;
    const xml = await getText(url);
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('El feed no es XML válido');
    const nodes = [...doc.querySelectorAll('item, entry')];
    const pick = (el, tags) => {
      for (const t of tags) { const n = el.getElementsByTagName(t)[0]; if (n) return clean(n.textContent); }
      return '';
    };
    return nodes.map(n => {
      let link = pick(n, ['link']);
      const a = n.getElementsByTagName('link')[0];
      if (a && a.getAttribute && a.getAttribute('href')) link = a.getAttribute('href');
      const dc = pick(n, ['dc:date', 'pubDate', 'published', 'updated']);
      return base({
        nativeId: pick(n, ['guid', 'id']) || link,
        doi: (pick(n, ['dc:identifier', 'prism:doi']).match(/10\.\d{4,}\/[^\s"]+/) || [''])[0],
        title: pick(n, ['title']),
        abstract: stripTags(pick(n, ['description', 'summary', 'content', 'content:encoded'])),
        authors: [...n.getElementsByTagName('dc:creator'), ...n.getElementsByTagName('author')]
          .map(x => ({ name: clean(x.textContent), orcid: '' })).filter(x => x.name),
        journal: feed.name, date: dc, url: link,
        source: 'feed:' + feed.id
      });
    });
  }

  /* ============== BÚSQUEDA COMBINADA ============== */
  /**
   * @param {string} q      términos
   * @param {object} o      filtros
   * @param {string[]} ids  ids de fuentes
   * @param {function} onProgress  (done, total, srcId, result|error)
   */
  async function searchAll(q, o, ids, onProgress) {
    const st = Store.settings();
    const active = (ids && ids.length ? ids : st.enabledSources).filter(id => BY_ID[id]);
    const feeds = (st.feeds || []).filter(f => f.on !== false);
    const total = active.length + feeds.length;
    let done = 0;
    const status = [];
    const bag = [];

    const tasks = [
      ...active.map(id => (async () => {
        try {
          const r = await BY_ID[id].search(q, o);
          bag.push(...r.items);
          status.push({ id, name: BY_ID[id].name, ok: true, n: r.items.length, total: r.total });
        } catch (e) {
          status.push({ id, name: BY_ID[id].name, ok: false, error: friendly(e) });
        } finally { done++; onProgress && onProgress(done, total); }
      })()),
      ...feeds.map(f => (async () => {
        try {
          const items = await searchFeed(f);
          const needle = (q || '').toLowerCase().replace(/["()]/g, '').split(/\s+(?:and|or)\s+|\s+/).filter(w => w.length > 3);
          const filtered = needle.length
            ? items.filter(it => { const hay = (it.title + ' ' + it.abstract).toLowerCase(); return needle.some(w => hay.includes(w)); })
            : items;
          bag.push(...filtered);
          status.push({ id: 'feed:' + f.id, name: f.name, ok: true, n: filtered.length });
        } catch (e) {
          status.push({ id: 'feed:' + f.id, name: f.name, ok: false, error: friendly(e) });
        } finally { done++; onProgress && onProgress(done, total); }
      })())
    ];
    await Promise.all(tasks);
    return { items: dedupe(bag), status };
  }

  function friendly(e) {
    const m = String(e && e.message || e);
    if (/aborted|abort/i.test(m)) return 'La fuente tardó demasiado en responder';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Sin conexión o bloqueado por el navegador (CORS)';
    if (/HTTP 429/.test(m)) return 'Demasiadas solicitudes; intenta más tarde o agrega una clave de API';
    if (/HTTP 40[13]/.test(m)) return 'Acceso denegado: revisa la clave de API';
    return m.slice(0, 140);
  }

  /* Fusiona duplicados conservando el registro más rico */
  function dedupe(items) {
    const map = new Map();
    for (const it of items) {
      const prev = map.get(it.key);
      if (!prev) { map.set(it.key, { ...it, sources: [it.source] }); continue; }
      prev.sources = [...new Set([...prev.sources, it.source])];
      if (!prev.abstract && it.abstract) prev.abstract = it.abstract;
      if (!prev.doi && it.doi) prev.doi = it.doi;
      if (!prev.journal && it.journal) prev.journal = it.journal;
      if (!prev.date && it.date) prev.date = it.date;
      if (!prev.year && it.year) prev.year = it.year;
      if (!prev.pdfUrl && it.pdfUrl) prev.pdfUrl = it.pdfUrl;
      if (!prev.url && it.url) prev.url = it.url;
      if (!prev.language && it.language) prev.language = it.language;
      prev.languages = [...new Set([...(prev.languages || []), ...(it.languages || [])])];
      if (!prev.type && it.type) prev.type = it.type;
      if (it.isOA) { prev.isOA = true; prev.oaUrl = prev.oaUrl || it.oaUrl; }
      if (Number.isFinite(it.citations) && (!Number.isFinite(prev.citations) || it.citations > prev.citations)) prev.citations = it.citations;
      if (it.authors.length > prev.authors.length) prev.authors = it.authors;
      if (it.institutions.length > prev.institutions.length) prev.institutions = it.institutions;
      if (it.countries.length) prev.countries = [...new Set([...prev.countries, ...it.countries])];
      if (it.keywords.length > prev.keywords.length) prev.keywords = it.keywords;
      prev.score = Math.max(prev.score || 0, it.score || 0);
    }
    return [...map.values()];
  }

  /* Filtros que no todas las APIs aplican: se verifican aquí */
  function postFilter(items, o) {
    /* Crossref y otros registros traen a veces fechas erróneas en el futuro
       (año 2115, 2117…). Se descartan siempre. */
    const maxYear = new Date().getFullYear() + 1;
    return items.filter(it => {
      if (it.year && it.year > maxYear) return false;
      if (it.date && parseInt(it.date.slice(0, 4), 10) > maxYear) return false;
      if (o.from && it.date && it.date < o.from) return false;
      if (o.to && it.date && it.date > o.to) return false;
      if (o.oaOnly && !it.isOA) return false;
      if (o.hasAbstract && !it.abstract) return false;
      if (o.minCitations && (it.citations || 0) < parseInt(o.minCitations, 10)) return false;
      if (o.language && it.language && it.language !== o.language
          && !(it.languages || []).includes(o.language)) return false;
      if (o.excludeWords && o.excludeWords.length) {
        const hay = (it.title + ' ' + it.abstract).toLowerCase();
        if (o.excludeWords.some(w => w && hay.includes(w.toLowerCase()))) return false;
      }
      if (o.country) {
        const cc = o.country.toUpperCase();
        const hits = it.countries.map(c => c.toUpperCase());
        const instHit = it.institutions.some(i => (i.country || '').toUpperCase() === cc);
        if (hits.length || instHit) { if (!hits.includes(cc) && !instHit) return false; }
      }
      if (o.institution) {
        const needle = o.institution.toLowerCase();
        if (it.institutions.length && !it.institutions.some(i => (i.name || '').toLowerCase().includes(needle))) {
          if (!/^(https:\/\/openalex\.org\/)?I\d+$/i.test(o.institution)) return false;
        }
      }
      if (o.journal && !/^\d{4}-\d{3}[\dxX]$/.test(o.journal.trim())) {
        const needle = o.journal.toLowerCase();
        if (it.journal && !it.journal.toLowerCase().includes(needle)) return false;
      }
      return true;
    });
  }

  function sortItems(items, how) {
    const arr = [...items];
    if (how === 'citations') arr.sort((a, b) => (b.citations || 0) - (a.citations || 0) || (b.date || '').localeCompare(a.date || ''));
    else if (how === 'relevance') arr.sort((a, b) => (b.score || 0) - (a.score || 0) || (b.citations || 0) - (a.citations || 0));
    else if (how === 'journal') arr.sort((a, b) => (a.journal || 'zz').localeCompare(b.journal || 'zz', 'es') || (b.date || '').localeCompare(a.date || ''));
    else if (how === 'title') arr.sort((a, b) => a.title.localeCompare(b.title, 'es'));
    else arr.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.citations || 0) - (a.citations || 0));
    return arr;
  }

  return { LIST, BY_ID, searchAll, searchFeed, postFilter, sortItems, dedupe, makeKey, isoDate, friendly };
})();

/* Países: código ISO + nombre en español */
const COUNTRIES = [
  ['', 'Cualquier país'],
  ['HN','Honduras'],['GT','Guatemala'],['SV','El Salvador'],['NI','Nicaragua'],['CR','Costa Rica'],['PA','Panamá'],
  ['MX','México'],['CU','Cuba'],['DO','República Dominicana'],['PR','Puerto Rico'],
  ['CO','Colombia'],['VE','Venezuela'],['EC','Ecuador'],['PE','Perú'],['BO','Bolivia'],['CL','Chile'],
  ['AR','Argentina'],['UY','Uruguay'],['PY','Paraguay'],['BR','Brasil'],
  ['ES','España'],['PT','Portugal'],['US','Estados Unidos'],['CA','Canadá'],
  ['FR','Francia'],['DE','Alemania'],['IT','Italia'],['GB','Reino Unido'],['NL','Países Bajos'],
  ['BE','Bélgica'],['CH','Suiza'],['AT','Austria'],['SE','Suecia'],['NO','Noruega'],['DK','Dinamarca'],
  ['FI','Finlandia'],['PL','Polonia'],['CZ','Chequia'],['GR','Grecia'],['IE','Irlanda'],['RU','Rusia'],
  ['TR','Turquía'],['IL','Israel'],['CN','China'],['JP','Japón'],['KR','Corea del Sur'],['IN','India'],
  ['ID','Indonesia'],['AU','Australia'],['NZ','Nueva Zelanda'],['ZA','Sudáfrica'],['NG','Nigeria'],
  ['EG','Egipto'],['MA','Marruecos'],['KE','Kenia'],['SA','Arabia Saudita'],['AE','Emiratos Árabes Unidos']
];
