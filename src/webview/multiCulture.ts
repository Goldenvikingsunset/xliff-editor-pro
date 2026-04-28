/**
 * Multi-culture webview entry point — runs in the browser context inside VS Code's webview.
 * Bundled by esbuild as IIFE. No node APIs available.
 *
 * Communication:
 *   Extension → Webview: postMessage({ type: 'setMultiCultureState', payload })
 *   Webview → Extension: postMessage({ type: 'editLang' | 'ready' | 'requestUpgrade' })
 */

declare function acquireVsCodeApi(): {
  postMessage(msg: unknown): void;
};

// ── Types ─────────────────────────────────────────────────────────
interface MultiCultureUnit {
  id: string;
  source: string;
  note: string;
  targets: Record<string, { target: string; state: string; isOrphaned: boolean }>;
}

interface MultiCulturePayload {
  units: MultiCultureUnit[];
  filePaths: string[];
  fileLabels: Record<string, string>;
  proActivated: boolean;
  isBcAl: boolean;
}

// ── Bootstrap ─────────────────────────────────────────────────────
const vscode = acquireVsCodeApi();
const root = document.getElementById('root');
if (root) { root.innerHTML = '<div class="loading-state">Loading...</div>'; }

window.addEventListener('message', (event: MessageEvent) => {
  const msg = event.data as { type: string; payload: unknown };
  if (msg.type === 'setMultiCultureState') {
    renderMultiCulture(msg.payload as MultiCulturePayload);
  }
});

vscode.postMessage({ type: 'ready' });

document.addEventListener('keydown', (e: KeyboardEvent) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    // Edits are applied immediately on blur — Ctrl+S is a no-op here
  }
});

// ── Rendering ─────────────────────────────────────────────────────
function renderMultiCulture(payload: MultiCulturePayload): void {
  if (!root) { return; }

  if (!payload.proActivated) {
    root.innerHTML = `
      <div class="pro-gate-overlay">
        <div class="pro-gate-content">
          <div class="pro-gate-icon">&#128274;</div>
          <h2>Multi-Culture View &mdash; Pro Feature</h2>
          <p>See all language files side-by-side, edit inline, and detect orphaned keys.</p>
          <button class="pro-btn" id="upgradeBtn">Upgrade to Pro</button>
        </div>
      </div>`;
    document.getElementById('upgradeBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'requestUpgrade', feature: 'Multi-Culture View' });
    });
    return;
  }

  const { units, filePaths, fileLabels, isBcAl } = payload;

  if (units.length === 0) {
    root.innerHTML = `
      <div class="empty-state">
        <h2>No translation units found</h2>
        <p>No XLIFF files with shared unit IDs were found in this directory.</p>
      </div>`;
    return;
  }

  if (filePaths.length === 0) {
    root.innerHTML = `
      <div class="empty-state">
        <h2>No sibling language files found</h2>
        <p>Place translation files in the same directory as the base file to enable the multi-culture view.</p>
      </div>`;
    return;
  }

  // Count orphaned keys (any unit where at least one language column is orphaned)
  let orphanedCount = 0;
  for (const unit of units) {
    for (const fp of filePaths) {
      if (unit.targets[fp]?.isOrphaned) { orphanedCount++; break; }
    }
  }

  // Column headers
  const langHeaders = filePaths.map(fp => {
    const label = fileLabels[fp] ?? baseName(fp);
    return `<th class="col-lang">${esc(label)}</th>`;
  }).join('');

  // Rows
  const rowsHtml = units.map(u => buildMcRow(u, filePaths)).join('');

  root.innerHTML = `
    <div class="toolbar">
      <span class="unit-count">${units.length} unit${units.length === 1 ? '' : 's'}</span>
      ${orphanedCount > 0 ? `<span class="warning-pill" title="${orphanedCount} unit${orphanedCount === 1 ? '' : 's'} missing in at least one language file">${orphanedCount} orphaned</span>` : ''}
      ${isBcAl ? '<span class="bc-al-badge" title="Business Central AL XLIFF file">BC AL</span>' : ''}
      <span class="toolbar-spacer"></span>
      <span class="mc-hint">Edits are saved automatically on cell blur</span>
    </div>
    <div class="table-wrapper">
      <table class="xliff-grid mc-grid" role="grid">
        <thead>
          <tr>
            <th class="col-id">ID</th>
            <th class="col-source">Source</th>
            ${langHeaders}
            <th class="col-note">Note</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>`;

  root.querySelectorAll<HTMLTextAreaElement>('.cell-target').forEach(autoResize);
  attachMcListeners(root);
}

function buildMcRow(unit: MultiCultureUnit, filePaths: string[]): string {
  const langCells = filePaths.map(fp => {
    const t = unit.targets[fp];
    const target = t?.target ?? '';
    const isOrphaned = t?.isOrphaned ?? true;
    const orphanClass = isOrphaned ? ' col-orphaned' : '';
    const orphanTitle = isOrphaned
      ? ` title="Orphaned — this key is missing in one or more language files"`
      : '';
    return `<td class="col-lang${orphanClass}"${orphanTitle}>
  <textarea class="cell-target" rows="1" spellcheck="false"
    data-unit-id="${esc(unit.id)}"
    data-file-path="${esc(fp)}"
    ${isOrphaned ? 'disabled title="Orphaned key — add this key to the language file to enable editing"' : ''}
  >${esc(target)}</textarea>
</td>`;
  }).join('');

  return `<tr class="unit-row" data-id="${esc(unit.id)}">
  <td class="col-id"><div class="cell-id" title="${esc(unit.id)}">${esc(unit.id)}</div></td>
  <td class="col-source"><div class="cell-readonly">${esc(unit.source)}</div></td>
  ${langCells}
  <td class="col-note"><div class="cell-readonly cell-note">${esc(unit.note)}</div></td>
</tr>`;
}

// ── Interaction ───────────────────────────────────────────────────
function attachMcListeners(root: HTMLElement): void {
  root.querySelectorAll<HTMLTextAreaElement>('.cell-target:not([disabled])').forEach(ta => {
    ta.dataset.saved = ta.value;
    ta.addEventListener('input', () => autoResize(ta));

    ta.addEventListener('blur', () => {
      const current = ta.value;
      if (current !== ta.dataset.saved) {
        ta.dataset.saved = current;
        const unitId = ta.dataset.unitId ?? '';
        const filePath = ta.dataset.filePath ?? '';
        if (unitId && filePath) {
          vscode.postMessage({ type: 'editLang', unitId, filePath, field: 'target', value: current });
        }
      }
    });

    ta.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        // Move to the same column in the next row
        const tr = ta.closest('tr');
        const nextTr = tr?.nextElementSibling as HTMLElement | null;
        if (nextTr) {
          // Find the textarea in the same column position
          const currentTas = Array.from(tr?.querySelectorAll<HTMLTextAreaElement>('.cell-target:not([disabled])') ?? []);
          const idx = currentTas.indexOf(ta);
          const nextTas = Array.from(nextTr.querySelectorAll<HTMLTextAreaElement>('.cell-target:not([disabled])'));
          if (idx >= 0 && nextTas[idx]) {
            nextTas[idx].focus();
          } else if (nextTas.length > 0) {
            nextTas[0].focus();
          }
        }
      }
    });
  });
}

// ── Helpers ───────────────────────────────────────────────────────
function autoResize(ta: HTMLTextAreaElement): void {
  ta.style.height = 'auto';
  ta.style.height = `${ta.scrollHeight}px`;
}

function baseName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() ?? filePath;
}

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
