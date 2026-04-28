/**
 * Webview grid entry point — runs in the browser context inside VS Code's webview.
 * Bundled by esbuild as IIFE. No node APIs available.
 *
 * Communication:
 *   Extension → Webview: postMessage({ type: 'setState' | 'jumpToNextMissing' | 'pageData' | 'searchResults', ... })
 *   Webview → Extension: acquireVsCodeApi().postMessage({ type: 'edit' | 'save' | 'ready' | 'requestPage' | 'search', ... })
 */

declare function acquireVsCodeApi(): {
  postMessage(msg: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};

// ── Types shared with extension ───────────────────────────────────
interface XliffUnit {
  id: string;
  source: string;
  target: string;
  state: string;
  note: string;
  version: '1.2' | '2.0';
  placeholderWarning?: string;
  /** TM suggestion for the target (present only when target is empty and TM has a match). */
  tmSuggestion?: string;
}

interface SetStatePayload {
  units: XliffUnit[];
  version: '1.2' | '2.0';
  missingCount: number;
  proActivated: boolean;
  isReadOnly: boolean;
  totalUnits: number;
  totalPages: number;
  page: number;
  pageSize: number;
  fileSizeMb: string;
}

// ── Constants ─────────────────────────────────────────────────────
const STATES_12 = ['', 'new', 'needs-translation', 'translated', 'needs-review-translation', 'final'];
const STATES_20 = ['', 'initial', 'translated', 'reviewed', 'final'];

const STATE_LABEL: Record<string, string> = {
  '': '—',
  'new': 'New',
  'needs-translation': 'Needs Trans.',
  'translated': 'Translated',
  'needs-review-translation': 'Needs Review',
  'final': 'Final',
  'initial': 'Initial',
  'reviewed': 'Reviewed',
};

const STATE_CSS: Record<string, string> = {
  'new': 's-new',
  'needs-translation': 's-needs-translation',
  'translated': 's-translated',
  'needs-review-translation': 's-needs-review',
  'final': 's-final',
  'initial': 's-initial',
  'reviewed': 's-reviewed',
};

/** States considered "needs work" for the Needs Work filter. */
const NEEDS_WORK_STATES = new Set(['new', 'needs-translation', 'needs-review-translation', 'initial', '']);

// ── Filter state ──────────────────────────────────────────────────
type FilterMode = 'all' | 'missing' | 'needs-work' | 'state' | 'warnings';
let currentFilter: FilterMode = 'all';
let currentStateFilter = '';
let currentPayload: SetStatePayload | null = null;

/** Units currently rendered in the table (may be a single page of a large file). */
let currentPageUnits: XliffUnit[] = [];
let currentPage = 1;
let currentTotalPages = 1;
let currentTotalUnits = 0;
let currentIsReadOnly = false;
let currentIsLarge = false;
let currentFileSizeMb = '';
let currentVersion: '1.2' | '2.0' = '1.2';
let currentProActivated = false;
let isSearchMode = false;
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;

/** Index of the last row we jumped to, for cycling through missing units. */
let lastJumpIndex = -1;

// ── Bootstrap ─────────────────────────────────────────────────────
const vscode = acquireVsCodeApi();

// Show loading state immediately while waiting for extension data
const rootEl = document.getElementById('root');
if (rootEl) {
  rootEl.innerHTML = '<div class="loading-state">Loading...</div>';
}

// Register message listener BEFORE posting ready (avoid race)
window.addEventListener('message', (event: MessageEvent) => {
  // All extension→webview messages are flat objects (no payload wrapper).
  // Only 'setState' uses the payload field (its contents are the SetStatePayload).
  const msg = event.data as {
    type: string;
    // setState
    payload?: SetStatePayload;
    // pageData / filterResults
    units?: XliffUnit[]; page?: number; totalPages?: number; totalUnits?: number;
    // searchResults / filterResults
    totalMatches?: number; isSearch?: boolean;
    // filterResults
    filter?: string; stateFilter?: string;
    // parseError
    message?: string;
  };

  if (msg.type === 'setState') {
    renderGrid(msg.payload as SetStatePayload);
  } else if (msg.type === 'jumpToNextMissing') {
    jumpToNextMissing();
  } else if (msg.type === 'pageData') {
    currentPageUnits = msg.units ?? [];
    currentPage = msg.page ?? 1;
    if (msg.totalPages !== undefined) { currentTotalPages = msg.totalPages; }
    if (msg.totalUnits !== undefined) { currentTotalUnits = msg.totalUnits; }
    isSearchMode = false;
    _updateSearchInfo(0, false); // clear any filter/search info bar
    _rerenderTable();
    _updatePaginationBar();
  } else if (msg.type === 'searchResults') {
    currentPageUnits = msg.units ?? [];
    currentPage = 1;
    currentTotalPages = msg.totalPages ?? 1;
    currentTotalUnits = msg.totalMatches ?? 0;
    isSearchMode = msg.isSearch ?? false;
    _rerenderTable();
    _updateSearchInfo(msg.totalMatches ?? 0, msg.isSearch ?? false);
    _updatePaginationBar();
  } else if (msg.type === 'filterResults') {
    // Extension-side filter results — paginated like normal browsing.
    currentPageUnits = msg.units ?? [];
    currentPage = msg.page ?? 1;
    currentTotalPages = msg.totalPages ?? 1;
    currentTotalUnits = msg.totalMatches ?? 0;
    isSearchMode = (msg.filter ?? 'all') !== 'all'; // keep pagination bar for filter browsing
    _rerenderTable();
    _updateSearchInfo(msg.totalMatches ?? 0, (msg.filter ?? 'all') !== 'all', msg.filter ?? '');
    _updatePaginationBar();
  } else if (msg.type === 'parseError') {
    const root = document.getElementById('root');
    if (root) {
      root.innerHTML = `
        <div class="empty-state">
          <h2>Parse Error</h2>
          <p>${esc(msg.message ?? 'Unknown error')}</p>
        </div>`;
    }
  }
});

// Notify extension we are ready
vscode.postMessage({ type: 'ready' });

// Ctrl+S / Cmd+S → save via extension
document.addEventListener('keydown', (e: KeyboardEvent) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    vscode.postMessage({ type: 'save' });
  }
});

// ── Rendering ─────────────────────────────────────────────────────
function renderGrid(payload: SetStatePayload): void {
  const root = document.getElementById('root');
  if (!root) { return; }

  currentPayload = payload;
  currentFilter = 'all';
  currentStateFilter = '';
  lastJumpIndex = -1;

  // Store module-level state
  currentPageUnits = payload.units;
  currentPage = payload.page;
  currentTotalPages = payload.totalPages;
  currentTotalUnits = payload.totalUnits;
  currentIsReadOnly = payload.isReadOnly;
  currentFileSizeMb = payload.fileSizeMb;
  currentVersion = payload.version;
  currentProActivated = payload.proActivated;
  currentIsLarge = parseFloat(payload.fileSizeMb) > 5 || payload.totalPages > 1;
  isSearchMode = false;

  if (!payload.units || payload.units.length === 0) {
    root.innerHTML = `
      <div class="empty-state">
        <h2>No translation units</h2>
        <p>This XLIFF file contains no translation units.</p>
      </div>`;
    return;
  }

  const states = payload.version === '2.0' ? STATES_20 : STATES_12;
  const count = payload.totalUnits;
  const missing = payload.missingCount;
  const warningCount = payload.units.filter(u => u.placeholderWarning).length;

  // Build state options for the filter select
  const usedStates = [...new Set(payload.units.map(u => u.state))].filter(s => s !== '');
  const stateOpts = usedStates.map(s => {
    const label = STATE_LABEL[s] ?? s;
    return `<option value="${esc(s)}">${esc(label)}</option>`;
  }).join('');

  const rowsHtml = payload.units.map(u => buildRow(u, states, payload.isReadOnly)).join('');

  // Banners
  const readOnlyBanner = payload.isReadOnly
    ? `<div class="banner banner-readonly" role="status">&#128214; Read-only &#8212; BC reference file (.alpackages)</div>`
    : '';

  const largeBanner = (!payload.isReadOnly && payload.totalPages > 1)
    ? `<div class="banner banner-large" role="status">&#9888; Large file (${esc(payload.fileSizeMb)} MB) &#8212; showing page ${payload.page} of ${payload.totalPages} (${payload.pageSize} units/page)</div>`
    : '';

  // Toolbar buttons — hide Pro features if read-only
  let toolbarButtons = '';
  if (!payload.isReadOnly) {
    const translateBtn = payload.proActivated
      ? `<button class="pro-btn" id="translateMissingBtn" title="Auto-translate all missing strings">&#9654; Translate Missing</button>`
      : `<button class="pro-btn locked" id="translateMissingBtn" title="Upgrade to Pro to unlock auto-translate">&#128274; Translate Missing</button>`;

    const exportBtn = payload.proActivated
      ? `<button class="pro-btn" id="exportExcelBtn" title="Export to Excel for external translators">&#8595; Export Excel</button>`
      : `<button class="pro-btn locked" id="exportExcelBtn" title="Upgrade to Pro to unlock Excel export">&#128274; Export Excel</button>`;

    const importBtn = payload.proActivated
      ? `<button class="pro-btn" id="importExcelBtn" title="Import translated Excel back into this file">&#8593; Import Excel</button>`
      : `<button class="pro-btn locked" id="importExcelBtn" title="Upgrade to Pro to unlock Excel import">&#128274; Import Excel</button>`;

    toolbarButtons = `${translateBtn}${exportBtn}${importBtn}`;
  } else {
    toolbarButtons = `<span class="readonly-badge">Read-Only</span>`;
  }

  // Jump button — hide if read-only
  const jumpBtn = (!payload.isReadOnly && missing > 0)
    ? '<button class="jump-btn" id="jumpBtn" title="Jump to next missing unit">&#8595; Next Missing</button>'
    : '';

  // Pagination bar
  const paginationBarHtml = (payload.totalPages > 1)
    ? `<div class="pagination-bar" id="paginationBar">
        <button class="pag-btn" id="pagPrev" ${payload.page <= 1 ? 'disabled' : ''}>&#171; Prev</button>
        <span class="page-info">Page ${payload.page} of ${payload.totalPages} &nbsp; (${payload.totalUnits} units)</span>
        <button class="pag-btn" id="pagNext" ${payload.page >= payload.totalPages ? 'disabled' : ''}>Next &#187;</button>
      </div>`
    : '<div class="pagination-bar" id="paginationBar" style="display:none"></div>';

  root.innerHTML = `
    ${readOnlyBanner}
    ${largeBanner}
    <div class="toolbar">
      <span class="unit-count">${count} unit${count === 1 ? '' : 's'}</span>
      ${missing > 0 ? `<span class="missing-pill">${missing} missing</span>` : ''}
      ${warningCount > 0 ? `<span class="warning-pill">${warningCount} warning${warningCount === 1 ? '' : 's'}</span>` : ''}
      <span class="toolbar-spacer"></span>
      ${toolbarButtons}
    </div>
    <div class="filter-bar">
      <span class="filter-label">Filter:</span>
      <button class="filter-btn active" data-filter="all">All</button>
      <button class="filter-btn" data-filter="missing">Missing</button>
      <button class="filter-btn" data-filter="needs-work">Needs Work</button>
      ${warningCount > 0 ? '<button class="filter-btn" data-filter="warnings">Warnings</button>' : ''}
      ${stateOpts ? `<select class="filter-state-select" title="Filter by state">
        <option value="">All States</option>
        ${stateOpts}
      </select>` : ''}
      ${jumpBtn}
      <div class="search-box">
        <input class="search-input" id="searchInput" type="text" placeholder="Search source or target..." />
      </div>
    </div>
    <div id="searchInfo" class="search-info-bar" style="display:none"></div>
    <div class="table-wrapper">
      <table class="xliff-grid" role="grid">
        <thead>
          <tr>
            <th class="col-id">ID</th>
            <th class="col-source">Source</th>
            <th class="col-target">Target</th>
            <th class="col-state">State</th>
            <th class="col-note">Note</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    ${paginationBarHtml}`;

  // Auto-size all target textareas to their content
  root.querySelectorAll<HTMLTextAreaElement>('.cell-target').forEach(autoResize);

  attachListeners(root);
  attachFilterListeners(root);
}

function buildRow(unit: XliffUnit, states: string[], isReadOnly: boolean): string {
  const isMissing = !unit.target || unit.state === 'new' || unit.state === 'needs-translation';
  const hasWarning = !!unit.placeholderWarning;
  const stateClass = STATE_CSS[unit.state] ?? 's-none';

  const rowClasses = [
    'unit-row',
    isMissing ? 'row-missing' : '',
    hasWarning ? 'row-warning' : '',
  ].filter(Boolean).join(' ');

  const opts = states.map(s => {
    const label = STATE_LABEL[s] ?? s;
    const sel = s === unit.state ? ' selected' : '';
    return `<option value="${esc(s)}"${sel}>${esc(label)}</option>`;
  }).join('');

  const warningBadge = hasWarning
    ? `<span class="ph-warning" title="${esc(unit.placeholderWarning!)}">&#9888;</span>`
    : '';

  // TM suggestion hint — only shown for editable missing units that have a TM match
  const tmHint = (!isReadOnly && isMissing && unit.tmSuggestion)
    ? `<div class="tm-hint">
        <span class="tm-label">TM:</span>
        <span class="tm-preview">${esc(unit.tmSuggestion)}</span>
        <button class="tm-accept-btn" data-suggestion="${esc(unit.tmSuggestion)}">&#10003; Use</button>
      </div>`
    : '';

  const disabledAttr = isReadOnly ? ' disabled' : '';

  return `<tr class="${rowClasses}" data-id="${esc(unit.id)}" data-state="${esc(unit.state)}" data-missing="${isMissing ? '1' : '0'}" data-warning="${hasWarning ? '1' : '0'}">
  <td class="col-id"><div class="cell-id" title="${esc(unit.id)}">${esc(unit.id)}</div></td>
  <td class="col-source"><div class="cell-readonly">${esc(unit.source)}</div></td>
  <td class="col-target">${warningBadge}<textarea class="cell-target" rows="1" spellcheck="false"${disabledAttr}>${esc(unit.target)}</textarea>${tmHint}</td>
  <td class="col-state"><select class="state-select ${stateClass}"${disabledAttr}>${opts}</select></td>
  <td class="col-note"><div class="cell-readonly cell-note">${esc(unit.note)}</div></td>
</tr>`;
}

// ── Re-render helpers ─────────────────────────────────────────────
function _rerenderTable(): void {
  if (!currentPayload) { return; }
  const states = currentVersion === '2.0' ? STATES_20 : STATES_12;
  const filtered = _applyFilterToUnits(currentPageUnits);
  const tbody = document.querySelector<HTMLElement>('.xliff-grid tbody');
  if (!tbody) { return; }
  tbody.innerHTML = filtered.map(u => buildRow(u, states, currentIsReadOnly)).join('');
  tbody.querySelectorAll<HTMLTextAreaElement>('.cell-target').forEach(autoResize);
  const root = document.getElementById('root');
  if (root) { attachListeners(root); }
}

function _applyFilterToUnits(units: XliffUnit[]): XliffUnit[] {
  switch (currentFilter) {
    case 'missing':
      return units.filter(u => !u.target || u.state === 'new' || u.state === 'needs-translation');
    case 'needs-work':
      return units.filter(u => NEEDS_WORK_STATES.has(u.state));
    case 'warnings':
      return units.filter(u => !!u.placeholderWarning);
    case 'state':
      return units.filter(u => u.state === currentStateFilter);
    default:
      return units;
  }
}

function _updatePaginationBar(): void {
  const bar = document.getElementById('paginationBar');
  if (!bar) { return; }
  if (isSearchMode || currentTotalPages <= 1) {
    bar.style.display = 'none';
    return;
  }
  bar.style.display = '';
  const prevBtn = bar.querySelector<HTMLButtonElement>('#pagPrev');
  const nextBtn = bar.querySelector<HTMLButtonElement>('#pagNext');
  const info = bar.querySelector<HTMLElement>('.page-info');
  if (prevBtn) { prevBtn.disabled = currentPage <= 1; }
  if (nextBtn) { nextBtn.disabled = currentPage >= currentTotalPages; }
  if (info) { info.textContent = `Page ${currentPage} of ${currentTotalPages}  (${currentTotalUnits} units)`; }
}

function _updateSearchInfo(totalMatches: number, isSearch: boolean, filterLabel = ''): void {
  const bar = document.getElementById('searchInfo');
  if (!bar) { return; }
  if (!isSearch) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }
  const label = filterLabel && filterLabel !== 'all'
    ? `${totalMatches} unit${totalMatches === 1 ? '' : 's'} (${filterLabel})`
    : `${totalMatches} result${totalMatches === 1 ? '' : 's'} found`;
  bar.style.display = '';
  bar.innerHTML = `<span>${label}</span>
    <button class="search-clear-btn" id="clearSearchBtn">&#10005; Clear</button>`;
  const clearBtn = bar.querySelector<HTMLButtonElement>('#clearSearchBtn');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      isSearchMode = false;
      // Reset filter UI to "All"
      currentFilter = 'all';
      currentStateFilter = '';
      document.querySelectorAll<HTMLButtonElement>('.filter-btn').forEach(b =>
        b.classList.toggle('active', b.dataset.filter === 'all')
      );
      const stateSelect = document.querySelector<HTMLSelectElement>('.filter-state-select');
      if (stateSelect) { stateSelect.value = ''; }
      const input = document.getElementById('searchInput') as HTMLInputElement | null;
      if (input) { input.value = ''; }
      // Restore first page
      vscode.postMessage({ type: 'requestPage', page: 1 });
    });
  }
}

// ── Filter logic ──────────────────────────────────────────────────
function getFilteredUnits(): XliffUnit[] {
  return _applyFilterToUnits(currentPageUnits);
}

function applyFilter(): void {
  if (!currentPayload) { return; }

  if (currentTotalPages > 1 && currentFilter !== 'all') {
    // Large file: ask the extension to filter all cached units server-side.
    // Result arrives as 'filterResults' message and is handled in the listener.
    vscode.postMessage({
      type: 'requestFilter',
      filter: currentFilter,
      stateFilter: currentStateFilter,
    });
    return;
  }

  if (currentTotalPages > 1 && currentFilter === 'all') {
    // Large file reset to "All" — restore page 1 from extension cache
    isSearchMode = false;
    _updateSearchInfo(0, false);
    vscode.postMessage({ type: 'requestPage', page: 1 });
    return;
  }

  // Small file: filter locally
  const filtered = _applyFilterToUnits(currentPageUnits);
  const states = currentPayload.version === '2.0' ? STATES_20 : STATES_12;
  const tbody = document.querySelector<HTMLElement>('.xliff-grid tbody');
  if (!tbody) { return; }
  tbody.innerHTML = filtered.map(u => buildRow(u, states, currentIsReadOnly)).join('');
  tbody.querySelectorAll<HTMLTextAreaElement>('.cell-target').forEach(autoResize);
  const root = document.getElementById('root');
  if (root) { attachListeners(root); }
  lastJumpIndex = -1;
}

function attachFilterListeners(root: HTMLElement): void {
  // Filter buttons
  root.querySelectorAll<HTMLButtonElement>('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const filter = btn.dataset.filter as FilterMode | undefined;
      if (!filter) { return; }
      currentFilter = filter;
      currentStateFilter = '';
      // Update active state
      root.querySelectorAll<HTMLButtonElement>('.filter-btn').forEach(b =>
        b.classList.toggle('active', b === btn)
      );
      const stateSelect = root.querySelector<HTMLSelectElement>('.filter-state-select');
      if (stateSelect) { stateSelect.value = ''; }
      applyFilter();
    });
  });

  // State filter dropdown
  const stateSelect = root.querySelector<HTMLSelectElement>('.filter-state-select');
  if (stateSelect) {
    stateSelect.addEventListener('change', () => {
      const val = stateSelect.value;
      if (val === '') {
        currentFilter = 'all';
        root.querySelectorAll<HTMLButtonElement>('.filter-btn').forEach(b =>
          b.classList.toggle('active', b.dataset.filter === 'all')
        );
      } else {
        currentFilter = 'state';
        currentStateFilter = val;
        root.querySelectorAll<HTMLButtonElement>('.filter-btn').forEach(b =>
          b.classList.remove('active')
        );
      }
      applyFilter();
    });
  }

  // Jump to next missing button in toolbar
  const jumpBtn = root.querySelector<HTMLButtonElement>('#jumpBtn');
  if (jumpBtn) {
    jumpBtn.addEventListener('click', () => jumpToNextMissing());
  }

  // Search input
  const searchInput = root.querySelector<HTMLInputElement>('#searchInput');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      const query = searchInput.value;
      if (searchDebounceTimer !== null) { clearTimeout(searchDebounceTimer); }
      searchDebounceTimer = setTimeout(() => {
        vscode.postMessage({ type: 'search', query });
      }, 300);
    });
  }

  // Pagination
  const pagPrev = root.querySelector<HTMLButtonElement>('#pagPrev');
  if (pagPrev) {
    pagPrev.addEventListener('click', () => {
      if (currentPage > 1) {
        vscode.postMessage({ type: 'requestPage', page: currentPage - 1 });
      }
    });
  }
  const pagNext = root.querySelector<HTMLButtonElement>('#pagNext');
  if (pagNext) {
    pagNext.addEventListener('click', () => {
      if (currentPage < currentTotalPages) {
        vscode.postMessage({ type: 'requestPage', page: currentPage + 1 });
      }
    });
  }

  // Pro buttons — locked ones trigger upgrade prompt, unlocked ones trigger the feature
  const translateBtn = root.querySelector<HTMLButtonElement>('#translateMissingBtn');
  if (translateBtn) {
    translateBtn.addEventListener('click', () => {
      if (translateBtn.classList.contains('locked')) {
        vscode.postMessage({ type: 'requestUpgrade', feature: 'Auto-Translate' });
      } else {
        vscode.postMessage({ type: 'requestTranslateMissing' });
      }
    });
  }

  const exportBtn = root.querySelector<HTMLButtonElement>('#exportExcelBtn');
  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      if (exportBtn.classList.contains('locked')) {
        vscode.postMessage({ type: 'requestUpgrade', feature: 'Excel Export' });
      } else {
        vscode.postMessage({ type: 'requestExportExcel' });
      }
    });
  }

  const importBtn = root.querySelector<HTMLButtonElement>('#importExcelBtn');
  if (importBtn) {
    importBtn.addEventListener('click', () => {
      if (importBtn.classList.contains('locked')) {
        vscode.postMessage({ type: 'requestUpgrade', feature: 'Excel Import' });
      } else {
        vscode.postMessage({ type: 'requestImportExcel' });
      }
    });
  }
}

// ── Jump to next missing ──────────────────────────────────────────
function jumpToNextMissing(): void {
  const rows = Array.from(
    document.querySelectorAll<HTMLElement>('.unit-row[data-missing="1"]')
  );
  if (rows.length === 0) { return; }

  // Find the next visible missing row after lastJumpIndex
  let nextRow: HTMLElement | null = null;
  for (let i = 0; i < rows.length; i++) {
    const idx = (lastJumpIndex + 1 + i) % rows.length;
    const row = rows[idx];
    if (row.offsetParent !== null) { // skip display:none rows
      lastJumpIndex = idx;
      nextRow = row;
      break;
    }
  }

  if (nextRow) {
    nextRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
    nextRow.querySelector<HTMLTextAreaElement>('.cell-target')?.focus();
  }
}

// ── Interaction listeners ─────────────────────────────────────────
function attachListeners(root: HTMLElement): void {
  const tbody = root.querySelector<HTMLElement>('.xliff-grid tbody');
  if (!tbody) { return; }

  tbody.querySelectorAll<HTMLTextAreaElement>('.cell-target').forEach(ta => {
    // Track original value to avoid posting unchanged edits
    ta.dataset.saved = ta.value;

    ta.addEventListener('input', () => autoResize(ta));

    ta.addEventListener('blur', () => {
      const current = ta.value;
      if (current !== ta.dataset.saved) {
        const id = rowId(ta);
        if (id) {
          ta.dataset.saved = current;
          vscode.postMessage({ type: 'edit', id, field: 'target', value: current });
        }
      }
    });

    ta.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Tab' && !e.shiftKey) {
        // Tab → state select of same row
        e.preventDefault();
        ta.closest('tr')?.querySelector<HTMLSelectElement>('.state-select')?.focus();
      } else if (e.key === 'Enter' && !e.shiftKey) {
        // Enter → next row's target
        e.preventDefault();
        nextTarget(ta)?.focus();
      }
    });
  });

  // TM accept buttons — fill the target textarea and post an edit
  tbody.querySelectorAll<HTMLButtonElement>('.tm-accept-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const suggestion = btn.dataset.suggestion ?? '';
      const ta = btn.closest('td')?.querySelector<HTMLTextAreaElement>('.cell-target');
      if (!ta || !suggestion) { return; }
      ta.value = suggestion;
      ta.dataset.saved = suggestion;
      autoResize(ta);
      const id = rowId(btn);
      if (id) {
        vscode.postMessage({ type: 'edit', id, field: 'target', value: suggestion });
      }
      // Remove the hint row after accepting
      btn.closest<HTMLElement>('.tm-hint')?.remove();
    });
  });

  tbody.querySelectorAll<HTMLSelectElement>('.state-select').forEach(sel => {
    sel.addEventListener('change', () => {
      const id = rowId(sel);
      if (!id) { return; }
      const newState = sel.value;
      sel.className = `state-select ${STATE_CSS[newState] ?? 's-none'}`;
      vscode.postMessage({ type: 'edit', id, field: 'state', value: newState });
    });

    sel.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Tab' && !e.shiftKey) {
        // Tab → next row's target
        e.preventDefault();
        nextTarget(sel)?.focus();
      } else if (e.key === 'Enter') {
        // Enter → next row's target
        e.preventDefault();
        nextTarget(sel)?.focus();
      }
    });
  });
}

// ── Helpers ───────────────────────────────────────────────────────
function autoResize(ta: HTMLTextAreaElement): void {
  ta.style.height = 'auto';
  ta.style.height = `${ta.scrollHeight}px`;
}

function rowId(el: Element): string | null {
  return (el.closest('tr') as HTMLElement | null)?.dataset.id ?? null;
}

function nextTarget(el: Element): HTMLTextAreaElement | null {
  const nextRow = el.closest('tr')?.nextElementSibling;
  return nextRow?.querySelector<HTMLTextAreaElement>('.cell-target') ?? null;
}

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
