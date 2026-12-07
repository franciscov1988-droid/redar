/* ============================================================
   export.js — exportación a BibTeX, RIS, CSV, Markdown y JSON
   ============================================================ */
const Exporter = (() => {

  function download(filename, text, mime) {
    const blob = new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }

  const citeKey = p => {
    const first = (p.authors[0] && p.authors[0].name || 'anon').split(/\s+/).pop();
    return (first + (p.year || '') + (p.title || '').split(/\s+/)[0])
      .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]/g, '');
  };

  const esc = s => String(s || '').replace(/[{}]/g, '');

  function bibtex(papers) {
    return papers.map(p => {
      const type = /book/.test(p.type) ? 'incollection' : /thesis|dissertation/.test(p.type) ? 'phdthesis' : 'article';
      const f = [
        ['title', esc(p.title)],
        ['author', p.authors.map(a => a.name).join(' and ')],
        ['journal', esc(p.journal)],
        ['year', p.year],
        ['doi', p.doi],
        ['issn', p.issn],
        ['publisher', esc(p.publisher)],
        ['language', p.language],
        ['url', p.url],
        ['note', p.isOA ? 'Acceso abierto' : '']
      ].filter(([, v]) => v);
      return `@${type}{${citeKey(p)},\n` + f.map(([k, v]) => `  ${k} = {${v}}`).join(',\n') + '\n}';
    }).join('\n\n');
  }

  function ris(papers) {
    return papers.map(p => {
      const L = [];
      L.push('TY  - ' + (/book/.test(p.type) ? 'CHAP' : /thesis|dissertation/.test(p.type) ? 'THES' : 'JOUR'));
      L.push('TI  - ' + p.title);
      p.authors.forEach(a => L.push('AU  - ' + a.name));
      if (p.journal) L.push('JO  - ' + p.journal);
      if (p.year) L.push('PY  - ' + p.year);
      if (p.date) L.push('DA  - ' + p.date.replace(/-/g, '/'));
      if (p.doi) L.push('DO  - ' + p.doi);
      if (p.issn) L.push('SN  - ' + p.issn);
      if (p.publisher) L.push('PB  - ' + p.publisher);
      if (p.language) L.push('LA  - ' + p.language);
      if (p.abstract) L.push('AB  - ' + p.abstract.replace(/\r?\n/g, ' '));
      (p.keywords || []).forEach(k => L.push('KW  - ' + k));
      if (p.url) L.push('UR  - ' + p.url);
      L.push('ER  - ');
      return L.join('\n');
    }).join('\n\n');
  }

  function csv(papers) {
    const cols = ['Título','Autores','Revista','Fecha','Año','Citas','DOI','Acceso abierto','Idioma','Tipo','País','Institución','Fuente','Enlace'];
    const cell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""').replace(/\r?\n/g, ' ') + '"';
    const rows = papers.map(p => [
      p.title, p.authors.map(a => a.name).join('; '), p.journal, p.date, p.year,
      p.citations == null ? '' : p.citations, p.doi, p.isOA ? 'Sí' : 'No',
      p.language, p.type, p.countries.join('; '),
      p.institutions.map(i => i.name).slice(0, 3).join('; '),
      (p.sources || [p.source]).join('; '), p.url
    ].map(cell).join(','));
    return '﻿' + cols.map(cell).join(',') + '\n' + rows.join('\n');
  }

  function markdown(papers, title) {
    const head = `# ${title || 'Artículos'}\n\n_${papers.length} registro(s) · generado el ${new Date().toLocaleDateString('es-HN', { day: '2-digit', month: 'long', year: 'numeric' })}_\n`;
    const body = papers.map(p => {
      const au = p.authors.slice(0, 4).map(a => a.name).join(', ') + (p.authors.length > 4 ? ' y otros' : '');
      const bits = [p.journal, p.date || p.year, p.citations != null ? p.citations + ' citas' : '', p.isOA ? 'acceso abierto' : '']
        .filter(Boolean).join(' · ');
      return `### ${p.title}\n\n${au ? au + '\n\n' : ''}${bits}\n\n${p.abstract ? p.abstract.slice(0, 600) + (p.abstract.length > 600 ? '…' : '') + '\n\n' : ''}${p.url ? '[Ver publicación](' + p.url + ')' : ''}${p.pdfUrl ? ' · [PDF](' + p.pdfUrl + ')' : ''}\n`;
    }).join('\n---\n\n');
    return head + '\n' + body;
  }

  function run(format, papers, baseName) {
    const stamp = new Date().toISOString().slice(0, 10);
    const name = (baseName || 'radar-cientifico').replace(/[^\w\-áéíóúñ ]/gi, '').trim() || 'radar';
    if (format === 'bibtex') download(`${name}-${stamp}.bib`, bibtex(papers), 'application/x-bibtex');
    else if (format === 'ris') download(`${name}-${stamp}.ris`, ris(papers), 'application/x-research-info-systems');
    else if (format === 'csv') download(`${name}-${stamp}.csv`, csv(papers), 'text/csv');
    else if (format === 'md') download(`${name}-${stamp}.md`, markdown(papers, baseName), 'text/markdown');
    else if (format === 'json') download(`${name}-${stamp}.json`, JSON.stringify(papers, null, 2), 'application/json');
  }

  return { run, download, bibtex, ris, csv, markdown };
})();
