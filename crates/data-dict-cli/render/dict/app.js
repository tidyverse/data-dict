/* The application root: the header, the searchable table index, the per-table
   detail page and the glossary, built from the components in components.js.
   The relationships diagram stays an imperative engine (diagram.js) — it
   measures real boxes and routes wires around them, which no vdom re-render
   models well — mounted and initialised here by a component that renders its
   skeleton exactly once. */

let ALL_TABLES, BASE_TITLE;

function readDict() {
  ALL_TABLES = (DICT.tables || []).filter((t) => t && t.name);
  BASE_TITLE = DICT.name ? "Data dictionary — " + DICT.name : "Data dictionary";
}

readDict();

/* ---- Permalinks -----------------------------------------------------------
   #account            -> open the account table's page
   #account.id         -> open it and jump to the id column
   #account.owner.name -> open it and jump to the name field of the owner struct
   Every result links to one of these, so any row can be copied or shared. -- */

function parseHash() {
  const h = decodeHash(location.hash.replace(/^#/, ""));
  if (!h) return null;
  const i = h.indexOf(".");
  return i < 0 ? { table: h, col: null } : { table: h.slice(0, i), col: h.slice(i + 1) };
}

/* The hash as text. A link typed by hand may hold a `%` that encodes nothing,
   which stands for itself. */
function decodeHash(raw) {
  return raw.replace(/(?:%[0-9a-f]{2})+/gi, (encoded) => {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  });
}

/* The items a dotted path leads through, ending at the one it names, or
   nothing when there is no such item. Matched against the names there are
   rather than split, since a name can hold a dot of its own; for the same
   reason an item bearing the whole path as its name comes first. */
function resolvePath(items, path) {
  const named = items.find((c) => c.name === path);
  if (named) return [named];
  for (const c of items) {
    if (!c.fields || !path.startsWith(c.name + ".")) continue;
    const below = resolvePath(c.fields, path.slice(c.name.length + 1));
    if (below.length) return [c, ...below];
  }
  return [];
}

/* Navigation itself — go, goHome, useRoute — lives in shared/route.js. */

/* ---- Matching -------------------------------------------------------------
   Where a query landed inside a table: its own prose, and/or specific
   columns and the fields nested in them. Recording `where` per hit lets each
   result show why it matched. */
function includesText(s, ql) {
  return s != null && String(s).toLowerCase().includes(ql);
}

function includesProse(s, ql) {
  return !!s && includesText(plain(s), ql);
}

/* What about a column or field matched, ignoring the fields below it. */
function matchItem(c, ql) {
  if (includesText(c.name, ql)) return "name";
  if (includesText(c.label, ql)) return "label";
  if (includesProse(c.description, ql)) return "desc";
  if (includesProse(c.details, ql)) return "details";
  if (includesText(c.type, ql)) return "type";
  if ((c.values || []).some((v) => includesText(v, ql))) return "values";
  if ((c.examples || []).some((v) => includesText(v, ql))) return "examples";
  return null;
}

function matchTable(t, ql) {
  const self = includesText(t.name, ql) || includesText(t.label, ql) ||
    includesProse(t.description, ql) || includesProse(t.details, ql);
  const hits = [];
  const search = (items, above) =>
    items.forEach((c) => {
      if (!c || !c.name) return;
      const path = [...above, c.name];
      const where = matchItem(c, ql);
      if (where) hits.push({ item: c, path, where });
      search(c.fields || [], path);
    });
  search(t.columns || [], []);
  return { self, hits };
}

/* Whether the table page's filter keeps a column or field, ignoring the fields
   below it. Its short facts read as one line of text, so that a phrase can run
   from one into the next: "id number" finds a number column named id. */
function matchesFilter(c, ql) {
  const line = [c.name, c.label, c.type, plain(c.description), (c.constraints || []).join(" "),
                (c.values || []).join(" "), (c.examples || []).join(" ")]
    .filter(Boolean).join(" ");
  return includesText(line, ql) || includesProse(c.details, ql);
}

function matchesWithin(c, ql) {
  return matchesFilter(c, ql) || (c.fields || []).some((f) => matchesWithin(f, ql));
}

/* Which marker a chip wears. The export normalises every relationship so its
   `left` side is the many end, so the side the other table sits on says which
   way the marker widens: towards the table the chip names when that is the many
   end, back towards the table you are reading when it isn't. */
function joinMarker(rel, otherIsLeft) {
  const [leftKind, rightKind] = String(rel.cardinality || "").split("-to-");
  if (leftKind === "one" && rightKind === "one") return ICONS.oneToOne;
  return (otherIsLeft ? leftKind : rightKind) === "many" ? ICONS.manyRight : ICONS.manyLeft;
}

/* Relationships arrive resolved into column pairs — one per joined column, so
   a composite key is several pairs and each column reports its own join. */
function joinsForColumn(tbl, col) {
  const out = [];
  (DICT.relationships || []).forEach((rel) => {
    (rel.pairs || []).forEach(({ left, right }) => {
      const mine = left.table === tbl && left.column === col ? "left"
                 : right.table === tbl && right.column === col ? "right"
                 : null;
      if (!mine) return;
      const other = mine === "left" ? right : left;
      out.push({ other: other.table, marker: joinMarker(rel, mine === "right"), rels: [rel] });
    });
  });
  return out;
}

/* Every table this one joins to, alphabetical, one chip each. Two tables joined
   more than one way get a single chip carrying every relationship, so its hover
   reports them all; the marker follows the first of them. */
function relatedTables(tbl) {
  const seen = new Map();
  (DICT.relationships || []).forEach((rel) => {
    (rel.pairs || []).forEach(({ left, right }) => {
      const mine = left.table === tbl ? "left" : right.table === tbl ? "right" : null;
      if (!mine) return;
      const other = mine === "left" ? right.table : left.table;
      const seenBefore = seen.get(other);
      if (!seenBefore) {
        seen.set(other, { other, marker: joinMarker(rel, mine === "right"), rels: [rel] });
      } else if (!seenBefore.rels.includes(rel)) {
        seenBefore.rels.push(rel);
      }
    });
  });
  return [...seen.values()].sort((a, b) => a.other.localeCompare(b.other));
}

/* Hovering reports what the join is for; clicking opens the table it names.
   The tip is dismissed on the way out, since navigating away from the page
   leaves no chance for the pointer to leave the chip. */
function JoinChip({ join }) {
  return html`<span class="join-chip"
    onMouseEnter=${(e) => showTip(joinTip(join.rels), e)}
    onMouseMove=${moveTip} onMouseLeave=${hideTip}
    onClick=${() => { hideTip(); go(hashOf(join.other)); }}>
    <${Icon} svg=${join.marker} />
    <span>${join.other}</span>
  </span>`;
}

/* ---- Header and lead ------------------------------------------------------ */

/* Inside a table, the dataset's name is itself the way back, led by a chevron.
   The whole title is the target rather than a separate link beside it: it is the
   biggest thing on the page and already names where it goes. */
function Header({ onGlossary, atTable }) {
  const name = DICT.name
    ? html`<${NameLabel} label=${DICT.label}><span>${DICT.name}</span><//>`
    : "Data dictionary";
  /* The chevron's slot is there on both pages — filled inside a table, empty
     outside one — so the name lands in the same place either way and navigating
     home doesn't slide the title sideways. */
  const titled = (chevron) => html`
    <span class="chev" aria-hidden="true"
      ...${chevron ? { dangerouslySetInnerHTML: { __html: ICONS.back } } : {}} />
    <span>${name}</span>`;
  return html`<header class="pagehead">
    <div class="head-title">
      <h1 id="dict-title">
        ${atTable
          ? html`<a class="homelink" href="#" title="Back to every table"
              onClick=${(e) => { e.preventDefault(); goHome(); }}>${titled(true)}</a>`
          : html`<span class="title-row">${titled(false)}</span>`}
      </h1>
      <${TodoFlag} source=${DICT.todo} />
    </div>
    <div class="head-actions">
      ${glossItems.length > 0 &&
        html`<button id="glossary-btn" class="icon-btn" type="button" aria-label="Show glossary"
          title="Glossary" onClick=${onGlossary}
          dangerouslySetInnerHTML=${{ __html: ICONS.glossary }} />`}
      <${ThemeToggle} />
    </div>
  </header>`;
}

function Lead() {
  if (!DICT.description && !DICT.details) return null;
  return html`<div class="lead" id="dict-lead">
    ${DICT.description && html`<p><${Prose} source=${DICT.description} hl="" /></p>`}
    ${DICT.details && html`<${DetailsBlock} source=${DICT.details} hl="" />`}
  </div>`;
}

/* ---- Relationships diagram ------------------------------------------------
   Renders the board's skeleton exactly once (the memoised vnode makes every
   re-render a no-op, so Preact never touches what the engine draws into it)
   and hands it to the imperative engine after mount. */
function RelationshipsDiagram() {
  useEffect(() => {
    window.DIAGRAM_INIT();
  }, []);
  return useMemo(
    () => html`<section id="relationships">
      <div id="board">
        <div id="canvas"><div id="stage">
          <svg id="wires" xmlns="http://www.w3.org/2000/svg" />
        </div></div>
        <div id="controls">
          <button id="showall" type="button" hidden
            title="Put every table back on the board">show all</button>
          <button id="tidy" type="button" disabled title="Lay the tables out again">tidy</button>
          <div id="diagram-search">
            <input id="find" type="search" placeholder="Find a column…"
              autocomplete="off" spellcheck="false" aria-label="Find a column" />
            <div id="hits" hidden />
          </div>
        </div>
      </div>
    </section>`,
    []
  );
}

/* ---- Table index ----------------------------------------------------------- */

function SearchBox({ value, onChange }) {
  const ref = useRef(null);
  /* Escape clears the search (this box and the connected diagram one) while
     it is the one focused. */
  useEffect(
    () =>
      onEscape(30, (event) => {
        if (event.target !== ref.current) return false;
        onChange("");
        ref.current.blur();
        return true;
      }),
    [onChange]
  );
  return html`<div class="toolbar">
    <input type="search" id="table-search" ref=${ref} value=${value}
      placeholder="Search tables and columns — name, description, or details…"
      autocomplete="off" onInput=${(e) => onChange(e.target.value)} />
  </div>`;
}

const MAX_SUBROWS = 5;

/* A matched column or field, nested under its table: the qualified name on the
   left, its description on the right. */
function HitRow({ table: t, hit: x, ql, hidden }) {
  const href = hashOf(t.name, ...x.path);
  const above = [t.name, ...x.path.slice(0, -1)];
  return html`<tr class=${"crow" + (hidden ? " xtra" : "")} data-href=${href}>
    <td class="csub">
      <a class="cpath" href=${href}>
        <span class="cp-tbl">${above.join(".")}.</span>
        <${Marked} text=${x.item.name} ql=${ql} cls="cp-col" />
      </a>
      ${x.where !== "name" && html`<span class="cwhere">matched in ${x.where}</span>`}
    </td>
    <td class="csub-desc">
      ${x.item.description && html`<div class="dclamp1"><${Prose} source=${x.item.description} hl=${ql} /></div>`}
    </td>
  </tr>`;
}

/* "2 columns match", "1 column and 3 fields match" */
function hitCount(hits) {
  const columns = hits.filter((x) => x.path.length === 1).length;
  const fields = hits.length - columns;
  const parts = [columns && plural(columns, "column"), fields && plural(fields, "field")];
  return parts.filter(Boolean).join(" and ") + (hits.length === 1 ? " matches" : " match");
}

function TableGroup({ table: t, ql, m }) {
  const [expanded, setExpanded] = useState(false);
  const href = hashOf(t.name);
  /* Any row is clickable; the anchors inside it handle their own navigation. */
  const open = (e) => {
    if (e.target.closest("a, button")) return;
    const tr = e.target.closest("tr[data-href]");
    if (tr) go(tr.dataset.href);
  };
  const more = m.hits.length - MAX_SUBROWS;
  return html`<tbody class=${"tgroup" + (expanded ? " expanded" : "")} onClick=${open}>
    <tr class="trow" data-href=${href}>
      <td class="name">
        <${NameLabel} label=${t.label}>
          <a class="tname" href=${href}><${Marked} text=${t.name} ql=${ql} /></a>
        <//>
        <${TodoFlag} source=${t.todo} />
      </td>
      <td class="num size">
        <span class="srows">${t.rows == null ? "—" : t.rows.toLocaleString()}</span>
        <span class="stimes">×</span>
        <span class="scols">${String((t.columns || []).length)}</span>
      </td>
    </tr>
    ${t.description &&
      html`<tr class="drow" data-href=${href}>
        <td class="desc" colSpan="2">
          <div class="dclamp"><${Prose} source=${t.description} hl=${ql} /></div>
        </td>
      </tr>`}
    ${m.hits.length > 0 &&
      html`<tr class="mhead" data-href=${href}>
        <td class="mheadcell" colSpan="2">
          <span class="mlbl">${hitCount(m.hits)}</span>
          ${more > 0 &&
            html`<button class="showall" type="button"
              onClick=${(e) => { e.stopPropagation(); e.preventDefault(); setExpanded(!expanded); }}>
              ${expanded ? "show fewer" : "show " + more + " more"}
            </button>`}
        </td>
      </tr>`}
    ${m.hits.map((x, i) =>
      html`<${HitRow} key=${x.path.join(".")} table=${t} hit=${x} ql=${ql} hidden=${i >= MAX_SUBROWS} />`)}
  </tbody>`;
}

function TableIndex({ query }) {
  const ql = query.trim().toLowerCase();
  const groups = ALL_TABLES
    .map((t) => ({ t, m: ql ? matchTable(t, ql) : { self: true, hits: [] } }))
    .filter(({ m }) => !ql || m.self || m.hits.length);

  return html`
    <div class="tlist-wrap">
      <table class="tlist" id="tlist">
        <thead><tr><th>Tables</th><th class="num" /></tr></thead>
        ${groups.length
          ? groups.map(({ t, m }) => html`<${TableGroup} key=${t.name} table=${t} ql=${ql} m=${m} />`)
          : html`<tbody><tr><td class="tables-empty" colSpan="2">
              Nothing matches “${query.trim()}”. Search covers table names, descriptions and
              details, plus the name, description, details, type, values and examples of every
              column and nested field.
            </td></tr></tbody>`}
      </table>
    </div>`;
}

/* ---- Table detail page ------------------------------------------------------ */

function missingShare(c, rows) {
  if (!c.profile || c.profile.missing == null || !rows) return -1;
  return c.profile.missing / rows;
}

function sortCols(cols, sort, rows) {
  const arr = cols.map((c, i) => ({ c, i }));
  const byName = (a, b) => String(a.c.name || "").localeCompare(String(b.c.name || ""));
  const byType = (a, b) => String(a.c.type || "~").localeCompare(String(b.c.type || "~"));
  switch (sort) {
    case "name-asc":  arr.sort(byName); break;
    case "name-desc": arr.sort((a, b) => byName(b, a)); break;
    case "type-asc":  arr.sort((a, b) => byType(a, b) || byName(a, b)); break;
    case "type-desc": arr.sort((a, b) => byType(b, a) || byName(a, b)); break;
    case "missing-desc":
      arr.sort((a, b) => missingShare(b.c, rows) - missingShare(a.c, rows) || byName(a, b));
      break;
    default:          arr.sort((a, b) => a.i - b.i);
  }
  return arr.map((x) => x.c);
}

/* A column's constraints, split by where they are shown: the keys ride beside
   the name as badges, and the rest read on their own line.

   The export lists the constraints a column implies as well as the ones it
   declares, which is right for a consumer but repetitive to read: a primary
   key is unique and required by definition, so the badge has already said so. */
function splitConstraints(constraints) {
  const all = constraints || [];
  const isKey = (k) => k === "primary_key" || k === "foreign_key";
  const keys = all.filter(isKey);
  const rest = all.filter((k) => !isKey(k));
  return {
    keys,
    rest: keys.includes("primary_key")
      ? rest.filter((k) => k !== "unique" && k !== "required")
      : rest,
  };
}

/* A name that is its own permalink. */
function ItemName({ path, label, hl }) {
  const href = hashOf(...path);
  return html`<a class="col-name" href=${href} title=${"Link to " + path.join(".")}
    onClick=${(e) => { e.preventDefault(); go(href); }}>
    <${Marked} text=${path[path.length - 1]} ql=${hl} />
    ${label && html`<span class="name-label">: ${label}</span>`}
    <span class="anchor-mark">#</span>
  </a>`;
}

/* A column, or a field nested in one, without the fields below it: `children`
   is the line its name is on, and under that goes all that is known about it.
   A field is a column that can carry less, so the lines it has no use for drop
   out by themselves. Its type is on the line of its name, which keeps a long
   list of fields short.

   `rows` is what the profile's counts are a share of, and is absent when they
   are not over rows. */
function ItemRow({ item: c, isField, rows, hl, joins = [], rowRef, children }) {
  const { rest: constraints } = splitConstraints(c.constraints);
  const p = c.profile;
  return html`<div class="col-row" ref=${rowRef}>
    <div class="col-main">
      <div class="col-head">${children}</div>
      ${c.description && html`<div class="col-desc"><${Prose} source=${c.description} hl=${hl} /></div>`}
      ${c.details && html`<${DetailsBlock} source=${c.details} hl=${hl} />`}
      ${c.type && !isField && html`<${MetaLine} label="type" items=${[c.type]} hl=${hl} />`}
      ${constraints.length > 0 &&
        html`<${MetaLine} label="constraints" hl=${hl}
          items=${constraints.map((k) => k.replace(/_/g, " "))} />`}
      ${c.values && c.values.length > 0 &&
        (c.value_labels
          ? html`<${ValueDefs} values=${c.values} labels=${c.value_labels} hl=${hl} />`
          : html`<${MetaLine} label="values" items=${c.values} hl=${hl} />`)}
      ${c.range && (c.range.min != null || c.range.max != null) &&
        html`<${RangeLine} range=${c.range} />`}
      ${p && p.distinct && p.distinct.count != null &&
        html`<${MetaText} label="distinct values"
          text=${(p.distinct.approximate ? "~" : "") + p.distinct.count.toLocaleString()} />`}
      ${c.examples && c.examples.length > 0 &&
        html`<${MetaLine} label="examples" items=${c.examples} hl=${hl} />`}
      ${c.units != null && html`<${MetaText} label="units" text=${String(c.units)} />`}
      ${p && p.sample_values && p.sample_values.length > 0 &&
        html`<${SampleValues} values=${p.sample_values} hl=${hl} />`}
      ${joins.length > 0 &&
        html`<div class="col-meta joins-line">
          <span class="lbl">joins:</span>
          ${joins.map((j) => html`<${JoinChip} join=${j} />`)}
        </div>`}
    </div>
    <div class="col-side">
      ${p && html`<${Histogram} profile=${p} rows=${rows} />`}
      ${p && rows > 0 && html`<${MissingMeter} missing=${p.missing || 0} rows=${rows} />`}
    </div>
  </div>`;
}

/* Whether the page's link leads to `item`, and a ref that brings it into view
   when it is followed: also from the table you are already reading, and also a
   second time. A link counts as followed once it has reached its item, which a
   filter may hide until it is cleared; after that the item can come and go
   without pulling the page from under the reader. */
function useLinkTarget(item, link) {
  const ref = useRef(null);
  const isTarget = link.trail[link.trail.length - 1] === item;
  useEffect(() => {
    if (isTarget && link.arrived.current !== link.route) {
      ref.current.scrollIntoView({ block: "center" });
      link.arrived.current = link.route;
    }
  }, [isTarget, link.route]);
  return [ref, isTarget];
}

function ColumnItem({ table: t, column: c, hl, link }) {
  const [ref, isTarget] = useLinkTarget(c, link);
  const { keys } = splitConstraints(c.constraints);
  const path = [t.name, c.name];
  return html`<div class=${"col-item" + (isTarget ? " is-target" : "")} data-col=${c.name || ""}>
    <${ItemRow} item=${c} rows=${t.rows} hl=${hl} rowRef=${ref}
      joins=${joinsForColumn(t.name, c.name)}>
      <h3>${c.name
        ? html`<${ItemName} path=${path} label=${c.label} hl=${hl} />`
        : html`<span class="col-name">(unnamed)</span>`}</h3>
      ${keys.map((k) =>
        k === "primary_key"
          ? html`<span class="key">PK</span>`
          : html`<span class="key fk">FK</span>`)}
      ${c.display === "restricted" &&
        html`<span class="key restricted" title="Restricted: excluded from user-facing output">restricted</span>`}
      <${TodoFlag} source=${c.todo} />
    <//>
    <${Fields} of=${c} path=${path} rows=${t.rows} hl=${hl} link=${link}
      all=${!hl || matchesFilter(c, hl)} />
  </div>`;
}

function FieldItem({ field: f, path, rows, hl, link, all }) {
  const [ref, isTarget] = useLinkTarget(f, link);
  return html`<li class=${"field-item" + (isTarget ? " is-target" : "")}>
    <${ItemRow} item=${f} isField rows=${rows} hl=${hl} rowRef=${ref}>
      <${ItemName} path=${path} hl=${hl} />
      ${f.type && html`<${MetaLine} items=${[f.type]} hl=${hl} />`}
      <${TodoFlag} source=${f.todo} />
    <//>
    <${Fields} of=${f} path=${path} rows=${rows} hl=${hl} link=${link}
      all=${all || matchesFilter(f, hl)} />
  </li>`;
}

/* The fields of a struct, or of each struct in a list, as a branch of a tree
   that can be folded away. A filter that matched nothing above this branch
   (`all` is false) leaves only the fields that lead to a match, as it does with
   the columns themselves. */
function Fields({ of: item, path, rows, hl, link, all }) {
  /* What the branch was folded under. A later link or filter leading into it
     outweighs that, and is weighed while rendering so that the fields are
     already laid out when the link's target scrolls into view. */
  const [folded, setFolded] = useState(null);
  const fields = item.fields || [];
  if (!fields.length) return null;

  const inLink = fields.some((f) => link.trail.includes(f));
  const inFilter = !!hl && fields.some((f) => matchesWithin(f, hl));
  const open = !folded || (inLink && folded.route !== link.route) || (inFilter && folded.hl !== hl);
  const shown = all ? fields : fields.filter((f) => matchesWithin(f, hl));
  const inList = String(item.type).startsWith("list(");
  const label = (shown.length < fields.length ? shown.length + " of " : "") +
    plural(fields.length, "field") + (inList ? " in each element" : "");

  return html`<div class="fields">
    <button type="button" class="fields-toggle" aria-expanded=${open}
      aria-label=${label + " of " + item.name}
      onClick=${() => setFolded(open ? { route: link.route, hl } : null)}>${label}</button>
    <ul class="fields-list" hidden=${!open}>
      ${shown.map((f) =>
        html`<${FieldItem} key=${f.name} field=${f} path=${[...path, f.name]} hl=${hl} link=${link}
          rows=${inList ? null : rows} all=${all} />`)}
    </ul>
  </div>`;
}

function RelatedTablesBox({ table: t }) {
  const related = relatedTables(t.name);
  if (!related.length) return null;
  return html`<div class="tpage-related">
    <div class="rel-lbl">Related tables</div>
    <div class="rel-chips">${related.map((j) => html`<${JoinChip} join=${j} />`)}</div>
  </div>`;
}

/* The list of tables beside the one being read, so a neighbour is one click away
   without going back to the index. It sits outside `TablePage` on purpose: that
   page is keyed by table name and remounts on every navigation, which would clear
   this filter with the very click that used it. */
function TableNav({ current }) {
  const [filter, setFilter] = useState("");
  /* Starts closed so the list costs no vertical space on a phone; the toggle
     is hidden on wide screens, where `open` is ignored. */
  const [open, setOpen] = useState(false);
  const ql = filter.trim().toLowerCase();
  /* Alphabetical, not the dictionary's order: this is for finding a table by
     name, which is what the filter above it is for too. */
  const names = ALL_TABLES.map((t) => t.name).sort((a, b) => a.localeCompare(b));
  const shown = names.filter((n) => !ql || n.toLowerCase().includes(ql));

  return html`<nav class=${"tnav" + (open ? " open" : "")} aria-label="Tables">
    <button class="tnav-toggle" type="button" aria-expanded=${open}
      onClick=${() => setOpen(!open)}>
      <span class="chev" aria-hidden="true">›</span>
      Tables (${names.length})
    </button>
    <input class="tnav-filter" type="search" placeholder="Filter tables" autocomplete="off"
      value=${filter} onInput=${(e) => setFilter(e.target.value)} />
    ${shown.length
      ? html`<ul class="tnav-list">
          ${shown.map((n) => html`<li key=${n}>
            <a class=${"tnav-item" + (n === current ? " on" : "")} href=${hashOf(n)}
              aria-current=${n === current ? "page" : null}
              onClick=${() => setOpen(false)}>${n}</a>
          </li>`)}
        </ul>`
      : html`<p class="tnav-none">No tables match.</p>`}
  </nav>`;
}

/* Mounted per table (keyed by name in App), so filter and sort state start
   fresh on every navigation. */
function TablePage({ table: t, route }) {
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("original");

  /* Only this page's own filter is highlighted. The search that brought you
     here has done its job by then, and marking its terms all over a table you
     came to read is noise. */
  const ql = filter.trim().toLowerCase();
  const cols = (t.columns || []).filter(Boolean);

  /* A link to a column scrolls to that column, so the page must not also start
     at the top — the column's own effect runs first and this would undo it. A
     link naming a column the table hasn't got scrolls nowhere, so that still
     starts at the top. */
  const arrived = useRef(null);
  const link = { route, arrived, trail: route.col ? resolvePath(cols, route.col) : [] };
  useEffect(() => {
    if (!link.trail.length) window.scrollTo(0, 0);
  }, []);
  const shown = sortCols(cols, sort, t.rows).filter((c) => !ql || matchesWithin(c, ql));

  const substat = [(t.source && t.source.parquet) || null,
                   t.rows == null ? null : t.rows.toLocaleString() + " rows",
                   cols.length + " columns"].filter(Boolean).join(" · ");

  return html`<section id="table-page">
    <div class="tpage-head">
      <div class="tpage-top">
        <div class="tpage-headmain">
          <div class="tpage-title-row">
            <h2><${NameLabel} label=${t.label}><span>${t.name}</span><//></h2>
            <${TodoFlag} source=${t.todo} />
          </div>
          <div class="tpage-substat">${substat}</div>
          <div class="tpage-main">
            ${t.description && html`<p class="tpage-desc"><${Prose} source=${t.description} hl=${ql} /></p>`}
            ${t.details && html`<div class="tpage-details"><${DetailsBlock} source=${t.details} hl=${ql} /></div>`}
          </div>
        </div>
        <${RelatedTablesBox} table=${t} />
      </div>
      <div class="tpage-controls">
        <select class="tpage-sort" aria-label="Sort columns" value=${sort}
          onChange=${(e) => setSort(e.target.value)}>
          <option value="original">Sort by Original</option>
          <option value="name-asc">Sort by Name, Ascending</option>
          <option value="name-desc">Sort by Name, Descending</option>
          <option value="type-asc">Sort by Type, Ascending</option>
          <option value="type-desc">Sort by Type, Descending</option>
          <option value="missing-desc">Sort by Percent Missing</option>
        </select>
        <input class="tpage-filter" type="search" placeholder="Filter columns…" autocomplete="off"
          value=${filter} onInput=${(e) => setFilter(e.target.value)} />
      </div>
    </div>
    <div class="tpage-list">
      ${shown.map((c) =>
        html`<${ColumnItem} key=${c.name} table=${t} column=${c} hl=${ql} link=${link} />`)}
    </div>
  </section>`;
}

/* ---- Glossary modal --------------------------------------------------------- */

function GlossaryModal({ onClose }) {
  const [filter, setFilter] = useState("");
  const filterRef = useRef(null);
  useEffect(() => {
    filterRef.current.focus();
  }, []);
  const ql = filter.trim().toLowerCase();
  const shown = glossItems.filter(([term, def]) => !ql || (term + " " + plain(def)).toLowerCase().includes(ql));
  return html`<div id="gloss-modal" class="modal-overlay"
    onMouseDown=${(e) => { if (e.target.id === "gloss-modal") onClose(); }}>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="gloss-title">
      <div class="modal-head">
        <button class="modal-close" type="button" aria-label="Close" onClick=${onClose}>×</button>
        <div class="modal-title-row"><h2 id="gloss-title">Glossary</h2></div>
        <div class="modal-substat">${glossItems.length} terms</div>
        <input class="modal-filter gloss-filter" type="search" placeholder="Filter terms…"
          autocomplete="off" ref=${filterRef} value=${filter}
          onInput=${(e) => setFilter(e.target.value)} />
      </div>
      <div class="modal-body">
        <div class="gloss-list">
          ${shown.map(([term, def]) =>
            html`<div class="gloss-item" key=${term}>
              <div class="gloss-term">${term}</div>
              <div class="gloss-def" dangerouslySetInnerHTML=${{ __html: String(def) }} />
            </div>`)}
        </div>
      </div>
    </div>
  </div>`;
}

/* ---- App ------------------------------------------------------------------- */

function App() {
  const route = useRoute();
  const [query, setQuery] = useState("");
  const [glossOpen, setGlossOpen] = useState(false);
  const openTable = (route && ALL_TABLES.find((t) => t.name === route.table)) || null;
  const hasRels = (DICT.relationships || []).length > 0;

  useEffect(() => {
    document.title = openTable ? openTable.name + " — " + BASE_TITLE : BASE_TITLE;
  }, [openTable]);

  /* The page's two search boxes stay connected: a query typed here highlights
     its columns on the relationships board too, and vice versa (the diagram
     pushes its queries through this window bridge). */
  const search = (q) => {
    setQuery(q);
    window.DIAGRAM_SEARCH?.(q);
  };
  useEffect(() => {
    window.TABLE_SEARCH = (q) => setQuery(q);
    return () => delete window.TABLE_SEARCH;
  }, []);

  /* Escape closes the glossary before leaving a table page (it opens on
     top); the diagram's own handlers never fire while either is open. */
  useEffect(
    () => onEscape(10, () => {
      if (!glossOpen) return false;
      setGlossOpen(false);
      return true;
    }),
    [glossOpen]
  );
  useEffect(
    () => onEscape(20, () => {
      if (!openTable) return false;
      goHome();
      return true;
    }),
    [openTable]
  );

  return html`
    <${Header} onGlossary=${() => setGlossOpen(true)} atTable=${!!openTable} />
    <div id="home" hidden=${!!openTable}>
      <${Lead} />
      ${hasRels && html`<${RelationshipsDiagram} />`}
      <section id="tables">
        <${SearchBox} value=${query} onChange=${search} />
        <${TableIndex} query=${query} />
      </section>
    </div>
    ${openTable &&
      html`<div id="table-view">
        <${TableNav} current=${openTable.name} />
        <${TablePage} key=${openTable.name} table=${openTable} route=${route} />
      </div>`}
    ${glossOpen && html`<${GlossaryModal} onClose=${() => setGlossOpen(false)} />`}`;
}

preact.render(html`<${App} />`, document.getElementById("app"));
