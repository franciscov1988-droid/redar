# Radar Científico

PWA de vigilancia bibliográfica. Defines tus temas una vez y la app te trae cada semana
lo último publicado sobre ellos, con filtros por fecha, citas, país, universidad, revista,
idioma y acceso abierto.

Funciona sin servidor: todo corre en el navegador y los datos se guardan en tu dispositivo.

---

## 1. Publicarla en GitHub Pages

```bash
# dentro de tu repositorio nuevo o existente
git init
git add .
git commit -m "Radar Científico"
git branch -M main
git remote add origin https://github.com/franciscov1988-droid/radar-cientifico.git
git push -u origin main
```

Luego en GitHub: **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)`**.

En uno o dos minutos queda en:
`https://franciscov1988-droid.github.io/radar-cientifico/`

Debe servirse por **HTTPS** (GitHub Pages ya lo hace). Abriendo `index.html` con doble clic
desde el disco no funciona el service worker ni la instalación.

## 2. Instalarla en tus dispositivos

- **Android / Chrome:** abre la URL → menú ⋮ → *Instalar aplicación*.
- **iPhone / Safari:** abre la URL → Compartir → *Añadir a pantalla de inicio*.
- **Escritorio:** aparece el botón **⬇ Instalar** en la barra superior.

Una vez instalada abre sin conexión y conserva lo guardado.

## 3. Primeros pasos dentro de la app

1. **Ajustes → Correo**: escribe tu correo. OpenAlex y Crossref dan prioridad a quien se
   identifica. No se envía a ningún otro sitio.
2. **Ajustes → Clave de OpenAlex** (recomendado): sin clave compartes una cuota diaria
   pequeña con toda tu red. La clave es gratis en <https://openalex.org/settings/api>.
3. **Temas**: crea los tuyos con las palabras clave y los filtros que te interesen.
4. **Actualizar**: trae lo publicado dentro de la ventana configurada (14 días por defecto).

A partir de ahí, cada vez que abras la app revisa sola si toca (semanal por defecto).

---

## Fuentes de datos

### Consultadas automáticamente (APIs abiertas)

| Fuente | Qué aporta | Clave |
|---|---|---|
| **OpenAlex** | 260+ millones de trabajos; universidad, país, citas y acceso abierto. Indexa Crossref, PubMed, DOAJ, arXiv y repositorios. | opcional (recomendada) |
| **Crossref** | Registro oficial de DOI de casi todas las editoriales. | no |
| **Europe PMC** | Biomedicina y ciencias de la vida, incluye todo PubMed y preprints. | no |
| **DOAJ** | Revistas de acceso abierto revisadas por pares, fuerte en Iberoamérica. | no |
| **PubMed** | Biblioteca Nacional de Medicina de EE. UU. | no |
| **arXiv** | Preprints de física, matemáticas, computación y economía. | no (puede requerir proxy) |
| **Semantic Scholar** | Datos de citas e influencia. | sí, si no da error 429 |
| **CORE** | 300+ millones de documentos de repositorios institucionales, incluidas tesis. | sí |

### Sitios que no permiten consulta automática

Google Scholar, Scopus, Web of Science, ScienceDirect, ResearchGate, Academia.edu, Redalyc,
SciELO y Dialnet **no ofrecen API pública** o prohíben el acceso automatizado en sus términos.

Para esos, la pestaña **Sitios** guarda 40 portales con su patrón de búsqueda: al escribir
en Buscar aparecen botones que abren esa misma consulta en cada uno, ya armada. Puedes
agregar los que quieras con el formato `https://sitio.com/buscar?q={q}`.

Buena parte de lo que indexan Redalyc, SciELO, Dialnet y ScienceDirect sí aparece vía
OpenAlex, Crossref y DOAJ, porque esas revistas registran DOI.

### Fuentes propias

En **Fuentes → Fuentes propias** puedes agregar cualquier feed RSS/Atom: alertas de revistas,
repositorios institucionales, boletines. Algunos servidores bloquean la lectura directa desde
el navegador; en ese caso configura un proxy CORS en Ajustes con el formato
`https://miproxy.ejemplo.com/?url={url}`.

---

## Qué hace cada pestaña

- **Novedades** — lo nuevo desde la última revisión, agrupado por tema. Ordena por más
  recientes, más citados, relevancia o revista. Exporta el resumen en Markdown.
- **Buscar** — consulta puntual en todas las fuentes activas, con el panel de filtros
  completo y los enlaces a los portales externos.
- **Temas** — alta, edición y revisión individual. Cada tema lleva sus propios filtros y
  su propia selección de fuentes.
- **Guardados** — tu biblioteca: favoritos, leídos/por leer, etiquetas y notas. Exporta a
  BibTeX, RIS, CSV o Markdown (BibTeX y RIS entran directo en Zotero y Mendeley).
- **Fuentes** — activar/desactivar bases y probar que cada una responde.
- **Sitios** — los portales de búsqueda externa.
- **Ajustes** — frecuencia, ventana, notificaciones, claves, respaldo y sincronización.

## Sincronizar entre dispositivos

Los datos viven en cada navegador. Dos formas de moverlos:

1. **Respaldo manual** — *Ajustes → Exportar respaldo* y después *Importar* en el otro equipo.
2. **Gist privado** — con un token de GitHub con permiso `gist`, los botones *Subir* y
   *Bajar* sincronizan temas y biblioteca. El token se guarda solo en ese navegador; si usas
   un equipo compartido, mejor usa el respaldo manual.

## Cómo escribir los términos de búsqueda

```
"control interno" AND (transparencia OR "rendición de cuentas")
"agua potable" AND municipal NOT veterinaria
"derecho administrativo sancionador"
```

Las comillas buscan la frase exacta. `AND`, `OR` y `NOT` funcionan en OpenAlex, Europe PMC
y DOAJ; Crossref y PubMed los interpretan de forma más laxa. El campo *Excluir términos*
descarta resultados en cualquier fuente.

---

## Notas técnicas

- Sin dependencias ni compilación: HTML, CSS y JavaScript puro.
- `IndexedDB` para artículos y temas; `localStorage` para ajustes.
- Los resultados no guardados ni pendientes de leer se borran solos a los 120 días.
- Deduplicación por DOI y, en su defecto, por título normalizado + año; cuando el mismo
  artículo llega de varias fuentes se fusionan los datos y se conserva el registro más completo.
- Se descartan registros con fecha de publicación en el futuro (Crossref trae algunos con
  año 2115 o 2117).
- La revisión periódica en segundo plano usa `periodicSync` donde el navegador lo admite
  (Chrome/Edge en Android y escritorio); en los demás, la revisión corre al abrir la app.

### Estructura

```
index.html              interfaz
css/styles.css          estilos, tema claro y oscuro
js/store.js             IndexedDB, ajustes y lista de sitios
js/sources.js           adaptadores de cada API, deduplicación, filtros
js/export.js            BibTeX, RIS, CSV, Markdown, JSON
js/app.js               lógica, vistas y eventos
manifest.webmanifest    instalación como app
sw.js                   service worker (offline y aviso periódico)
icons/                  iconos 192, 512 y maskable
```

### Si una fuente falla

La app dice cuál y por qué debajo de la barra superior, y sigue con las demás. Las causas
habituales son: *CORS* (el servidor no permite la lectura desde el navegador — pasa con arXiv
en algunos casos), *429* (demasiadas solicitudes: agrega la clave de API) y *403* (clave
inválida). El botón **Probar** en la pestaña Fuentes revisa cada una por separado.
