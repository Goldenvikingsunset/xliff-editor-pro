/**
 * XliffDocument — lossless DOM-based XLIFF 1.2 + 2.0 parser/serializer.
 *
 * Core invariant: parse(text).serialize() === text
 * (modulo edits applied via applyEdit)
 *
 * Uses @xmldom/xmldom for Node.js-compatible DOM parsing.
 * NEVER round-trip through JSON. Mutate DOM nodes directly.
 * See .claude/rules/xml-safety.md
 */

import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { validatePlaceholders, warningsToString } from './PlaceholderValidator';

export interface XliffUnit {
  id: string;
  source: string;
  target: string;
  state: string;
  note: string;
  /** XLIFF version this unit came from */
  version: '1.2' | '2.0';
  /** Counts of XLIFF inline placeholder elements in source (e.g. { x: 1, ph: 2 }) */
  sourceInlineElements?: Record<string, number>;
  /** Counts of XLIFF inline placeholder elements in target */
  targetInlineElements?: Record<string, number>;
  /** Human-readable placeholder mismatch warning, if any */
  placeholderWarning?: string;
  /** Translation Memory suggestion for the target (populated by the provider, not XliffDocument). */
  tmSuggestion?: string;
}

export interface EditOperation {
  id: string;
  field: 'target' | 'state';
  value: string;
}

// Silence xmldom parser noise — we handle errors via the returned document
const NOOP = (): void => undefined;
const SILENT_HANDLER = { warning: NOOP, error: NOOP, fatalError: NOOP };

export class XliffDocument {
  private _version: '1.2' | '2.0';
  // xmldom returns its own Document type; we store it as the inferred type
  // from DOMParser.parseFromString to stay strict-compatible without DOM lib.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private _doc: any;
  /** Content after the root element's closing tag (e.g. trailing newline). Preserved in serialize(). */
  private _trailingContent: string = '';

  private constructor(doc: unknown, version: '1.2' | '2.0') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this._doc = doc as any;
    this._version = version;
  }

  /** Parse an XLIFF XML string. Preserves the original structure for lossless serialization. */
  static parse(xmlString: string): XliffDocument {
    const parser = new DOMParser({ errorHandler: SILENT_HANDLER });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const doc: any = parser.parseFromString(xmlString, 'text/xml');

    const xliffEl = doc.documentElement;
    if (!xliffEl) {
      throw new Error('Invalid XLIFF: no root element');
    }

    const versionAttr: string | null = xliffEl.getAttribute('version');
    const version: '1.2' | '2.0' = versionAttr === '2.0' ? '2.0' : '1.2';

    const instance = new XliffDocument(doc, version);
    // Preserve any trailing content after the root closing tag (e.g. trailing newline)
    const lastAngle = xmlString.lastIndexOf('>');
    instance._trailingContent = lastAngle >= 0 ? xmlString.slice(lastAngle + 1) : '';
    return instance;
  }

  /** Return all translation units as a flat array for the grid. */
  getUnits(): XliffUnit[] {
    return this._version === '1.2' ? this._getUnits12() : this._getUnits20();
  }

  private _getUnits12(): XliffUnit[] {
    const units: XliffUnit[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const transUnits: any = this._doc.getElementsByTagName('trans-unit');

    for (let i = 0; i < transUnits.length; i++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tu: any = transUnits[i];
      const id: string = tu.getAttribute('id') ?? '';

      const sourceEls = tu.getElementsByTagName('source');
      const targetEls = tu.getElementsByTagName('target');
      const noteEls   = tu.getElementsByTagName('note');

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sourceEl: any = sourceEls.length > 0 ? sourceEls[0] : null;
      const source: string = sourceEl ? (sourceEl.textContent ?? '') : '';
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const targetEl: any = targetEls.length > 0 ? targetEls[0] : null;
      const target: string = targetEl ? (targetEl.textContent ?? '') : '';
      const state: string  = targetEl ? (targetEl.getAttribute('state') ?? '') : '';
      const note: string   = noteEls.length > 0 ? (noteEls[0].textContent ?? '') : '';

      const sourceInlineElements = sourceEl ? this._countInlineTags(sourceEl) : {};
      const targetInlineElements = targetEl ? this._countInlineTags(targetEl) : {};

      const unit: XliffUnit = { id, source, target, state, note, version: '1.2',
        sourceInlineElements, targetInlineElements };
      const warnings = validatePlaceholders(unit);
      if (warnings.length > 0) {
        unit.placeholderWarning = warningsToString(warnings);
      }
      units.push(unit);
    }

    return units;
  }

  private _getUnits20(): XliffUnit[] {
    const units: XliffUnit[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const unitEls: any = this._doc.getElementsByTagName('unit');

    for (let i = 0; i < unitEls.length; i++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const unitEl: any = unitEls[i];
      const id: string = unitEl.getAttribute('id') ?? '';

      const segments = unitEl.getElementsByTagName('segment');
      const noteEls  = unitEl.getElementsByTagName('note');

      let source = '';
      let target = '';
      let state  = '';
      let sourceInlineElements: Record<string, number> = {};
      let targetInlineElements: Record<string, number> = {};

      if (segments.length > 0) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const seg: any = segments[0];
        const sourceEls = seg.getElementsByTagName('source');
        const targetEls = seg.getElementsByTagName('target');

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const sourceEl: any = sourceEls.length > 0 ? sourceEls[0] : null;
        source = sourceEl ? (sourceEl.textContent ?? '') : '';
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const targetEl: any = targetEls.length > 0 ? targetEls[0] : null;
        target = targetEl ? (targetEl.textContent ?? '') : '';
        state  = targetEl ? (targetEl.getAttribute('state') ?? '') : '';

        sourceInlineElements = sourceEl ? this._countInlineTags(sourceEl) : {};
        targetInlineElements = targetEl ? this._countInlineTags(targetEl) : {};
      }

      const note: string = noteEls.length > 0 ? (noteEls[0].textContent ?? '') : '';

      const unit: XliffUnit = { id, source, target, state, note, version: '2.0',
        sourceInlineElements, targetInlineElements };
      const warnings = validatePlaceholders(unit);
      if (warnings.length > 0) {
        unit.placeholderWarning = warningsToString(warnings);
      }
      units.push(unit);
    }

    return units;
  }

  /** Count XLIFF inline placeholder element types within an element's subtree. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private _countInlineTags(el: any): Record<string, number> {
    const counts: Record<string, number> = {};
    const inlineTags = ['ph', 'x', 'bx', 'ex', 'it', 'g'];
    for (const tag of inlineTags) {
      const found = el.getElementsByTagName(tag);
      if (found.length > 0) {
        counts[tag] = found.length;
      }
    }
    return counts;
  }

  /**
   * Apply a single edit to the underlying DOM.
   * Only the specified unit/field changes — everything else is untouched.
   */
  applyEdit(op: EditOperation): void {
    if (this._version === '1.2') {
      this._applyEdit12(op);
    } else {
      this._applyEdit20(op);
    }
  }

  private _applyEdit12(op: EditOperation): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const transUnits: any = this._doc.getElementsByTagName('trans-unit');

    for (let i = 0; i < transUnits.length; i++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tu: any = transUnits[i];
      if (tu.getAttribute('id') !== op.id) { continue; }

      const targetEls = tu.getElementsByTagName('target');
      if (targetEls.length === 0) { return; }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const targetEl: any = targetEls[0];

      if (op.field === 'target') {
        targetEl.textContent = op.value;
      } else if (op.field === 'state') {
        targetEl.setAttribute('state', op.value);
      }
      return;
    }
  }

  private _applyEdit20(op: EditOperation): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const unitEls: any = this._doc.getElementsByTagName('unit');

    for (let i = 0; i < unitEls.length; i++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const unit: any = unitEls[i];
      if (unit.getAttribute('id') !== op.id) { continue; }

      const segments = unit.getElementsByTagName('segment');
      if (segments.length === 0) { return; }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const targetEls = (segments[0] as any).getElementsByTagName('target');
      if (targetEls.length === 0) { return; }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const targetEl: any = targetEls[0];

      if (op.field === 'target') {
        targetEl.textContent = op.value;
      } else if (op.field === 'state') {
        targetEl.setAttribute('state', op.value);
      }
      return;
    }
  }

  /** Serialize the (possibly mutated) DOM back to an XML string. */
  serialize(): string {
    return new XMLSerializer().serializeToString(this._doc) + this._trailingContent;
  }

  get version(): '1.2' | '2.0' {
    return this._version;
  }

  /**
   * Return the target language declared in the XLIFF file, or null if absent.
   * XLIFF 1.2: `target-language` attribute on the first `<file>` element.
   * XLIFF 2.0: `trgLang` attribute on the root `<xliff>` element.
   */
  getTargetLanguage(): string | null {
    if (this._version === '2.0') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const lang: string = (this._doc.documentElement as any)?.getAttribute('trgLang') ?? '';
      return lang || null;
    }
    // XLIFF 1.2 — target-language lives on <file>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fileEls: any = this._doc.getElementsByTagName('file');
    if (fileEls.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const lang: string = (fileEls[0] as any).getAttribute('target-language') ?? '';
      return lang || null;
    }
    return null;
  }

  /**
   * Return the source language declared in the XLIFF file, or null if absent.
   * XLIFF 1.2: `source-language` attribute on the first `<file>` element.
   * XLIFF 2.0: `srcLang` attribute on the root `<xliff>` element.
   */
  getSourceLanguage(): string | null {
    if (this._version === '2.0') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const lang: string = (this._doc.documentElement as any)?.getAttribute('srcLang') ?? '';
      return lang || null;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fileEls: any = this._doc.getElementsByTagName('file');
    if (fileEls.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const lang: string = (fileEls[0] as any).getAttribute('source-language') ?? '';
      return lang || null;
    }
    return null;
  }

  /**
   * Returns true if this is a Business Central AL `.g.xlf` base file.
   * Detection: the `original` attribute on the first `<file>` element ends with `.g.xlf`.
   * (BC AL translation files use non-.g.xlf names, e.g. `App.de-DE.xlf`.)
   */
  isBcAlFile(): boolean {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fileEls: any = this._doc.getElementsByTagName('file');
    if (fileEls.length === 0) { return false; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const original: string = (fileEls[0] as any).getAttribute('original') ?? '';
    return original.endsWith('.g.xlf');
  }

  /** Returns count of units with no target text or state="new" */
  getMissingCount(): number {
    return this.getUnits().filter(
      u => !u.target || u.state === 'new' || u.state === 'needs-translation'
    ).length;
  }

  /**
   * Add a new translation unit to the document.
   * Appended in source-file order (call in source order for correct sequencing).
   * Uses DOM mutation — never string ops. Lossless on existing units.
   */
  addUnit(id: string, source: string, target: string, state: string, note: string): void {
    if (this._version === '1.2') {
      this._addUnit12(id, source, target, state, note);
    } else {
      this._addUnit20(id, source, target, state, note);
    }
  }

  private _addUnit12(id: string, source: string, target: string, state: string, note: string): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bodyEls: any = this._doc.getElementsByTagName('body');
    if (bodyEls.length === 0) { return; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body: any = bodyEls[0];

    const tu = this._doc.createElement('trans-unit');
    tu.setAttribute('id', id);
    tu.setAttribute('translate', 'yes');

    tu.appendChild(this._doc.createTextNode('\n        '));
    const sourceEl = this._doc.createElement('source');
    sourceEl.textContent = source;
    tu.appendChild(sourceEl);

    tu.appendChild(this._doc.createTextNode('\n        '));
    const targetEl = this._doc.createElement('target');
    targetEl.setAttribute('state', state);
    if (target) { targetEl.textContent = target; }
    tu.appendChild(targetEl);

    if (note) {
      tu.appendChild(this._doc.createTextNode('\n        '));
      const noteEl = this._doc.createElement('note');
      noteEl.setAttribute('from', 'Developer');
      noteEl.setAttribute('annotates', 'general');
      noteEl.setAttribute('priority', '2');
      noteEl.textContent = note;
      tu.appendChild(noteEl);
    }
    tu.appendChild(this._doc.createTextNode('\n      '));

    // Insert before the last text node of body (closing whitespace) to preserve formatting
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lastChild: any = body.lastChild;
    if (lastChild && lastChild.nodeType === 3 /* TEXT_NODE */) {
      body.insertBefore(this._doc.createTextNode('\n      '), lastChild);
      body.insertBefore(tu, lastChild);
    } else {
      body.appendChild(this._doc.createTextNode('\n      '));
      body.appendChild(tu);
      body.appendChild(this._doc.createTextNode('\n    '));
    }
  }

  private _addUnit20(id: string, source: string, target: string, state: string, note: string): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fileEls: any = this._doc.getElementsByTagName('file');
    if (fileEls.length === 0) { return; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const file: any = fileEls[0];

    const unitEl = this._doc.createElement('unit');
    unitEl.setAttribute('id', id);

    const segment = this._doc.createElement('segment');
    const sourceEl = this._doc.createElement('source');
    sourceEl.textContent = source;
    segment.appendChild(sourceEl);
    const targetEl = this._doc.createElement('target');
    targetEl.setAttribute('state', state);
    if (target) { targetEl.textContent = target; }
    segment.appendChild(targetEl);
    unitEl.appendChild(segment);

    if (note) {
      const noteEl = this._doc.createElement('note');
      noteEl.textContent = note;
      unitEl.appendChild(noteEl);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lastChild: any = file.lastChild;
    if (lastChild && lastChild.nodeType === 3) {
      file.insertBefore(this._doc.createTextNode('\n  '), lastChild);
      file.insertBefore(unitEl, lastChild);
    } else {
      file.appendChild(this._doc.createTextNode('\n  '));
      file.appendChild(unitEl);
    }
  }

  /**
   * Append a note to an existing translation unit.
   * Used for change-tracking during sync (e.g. recording old source text).
   * Lossless: only adds a new <note> child, never modifies existing nodes.
   */
  appendNote(id: string, noteText: string): void {
    if (this._version === '1.2') {
      this._appendNote12(id, noteText);
    } else {
      this._appendNote20(id, noteText);
    }
  }

  private _appendNote12(id: string, noteText: string): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const transUnits: any = this._doc.getElementsByTagName('trans-unit');
    for (let i = 0; i < transUnits.length; i++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tu: any = transUnits[i];
      if (tu.getAttribute('id') !== id) { continue; }

      const noteEl = this._doc.createElement('note');
      noteEl.textContent = noteText;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const lastChild: any = tu.lastChild;
      if (lastChild && lastChild.nodeType === 3) {
        tu.insertBefore(this._doc.createTextNode('\n        '), lastChild);
        tu.insertBefore(noteEl, lastChild);
      } else {
        tu.appendChild(this._doc.createTextNode('\n        '));
        tu.appendChild(noteEl);
      }
      return;
    }
  }

  private _appendNote20(id: string, noteText: string): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const unitEls: any = this._doc.getElementsByTagName('unit');
    for (let i = 0; i < unitEls.length; i++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const unitEl: any = unitEls[i];
      if (unitEl.getAttribute('id') !== id) { continue; }

      const noteEl = this._doc.createElement('note');
      noteEl.textContent = noteText;
      unitEl.appendChild(noteEl);
      return;
    }
  }

  /**
   * Create a new XliffDocument scaffolded from a source file.
   * All trans-units are copied with empty targets and state="new".
   * Sets the target-language attribute to the given locale.
   * Used for creating a new language file from a .g.xlf source.
   */
  static scaffoldFrom(source: XliffDocument, targetLocale: string): XliffDocument {
    const sourceXml = source.serialize();
    const parser = new DOMParser({ errorHandler: SILENT_HANDLER });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const doc: any = parser.parseFromString(sourceXml, 'text/xml');
    const instance = new XliffDocument(doc, source._version);
    instance._trailingContent = source._trailingContent;

    if (source._version === '1.2') {
      // Set target-language on <file> element
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fileEls: any = doc.getElementsByTagName('file');
      if (fileEls.length > 0) {
        fileEls[0].setAttribute('target-language', targetLocale);
      }

      // Add/reset <target state="new"/> on all trans-units
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const transUnits: any = doc.getElementsByTagName('trans-unit');
      for (let i = 0; i < transUnits.length; i++) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const tu: any = transUnits[i];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const targetEls: any = tu.getElementsByTagName('target');
        if (targetEls.length > 0) {
          // Reset existing target
          targetEls[0].textContent = '';
          targetEls[0].setAttribute('state', 'new');
        } else {
          // Insert <target state="new"/> after <source>
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const sourceEls: any = tu.getElementsByTagName('source');
          const targetEl = doc.createElement('target');
          targetEl.setAttribute('state', 'new');
          if (sourceEls.length > 0) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const afterSource: any = sourceEls[0].nextSibling;
            if (afterSource) {
              tu.insertBefore(doc.createTextNode('\n        '), afterSource);
              tu.insertBefore(targetEl, afterSource);
            } else {
              tu.appendChild(doc.createTextNode('\n        '));
              tu.appendChild(targetEl);
            }
          } else {
            tu.appendChild(targetEl);
          }
        }
      }
    } else {
      // XLIFF 2.0
      doc.documentElement.setAttribute('trgLang', targetLocale);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const unitEls: any = doc.getElementsByTagName('unit');
      for (let i = 0; i < unitEls.length; i++) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const unitEl: any = unitEls[i];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const segments: any = unitEl.getElementsByTagName('segment');
        if (segments.length > 0) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const targetEls: any = segments[0].getElementsByTagName('target');
          if (targetEls.length > 0) {
            targetEls[0].textContent = '';
            targetEls[0].setAttribute('state', 'new');
          } else {
            const targetEl = doc.createElement('target');
            targetEl.setAttribute('state', 'new');
            segments[0].appendChild(targetEl);
          }
        }
      }
    }

    return instance;
  }
}
