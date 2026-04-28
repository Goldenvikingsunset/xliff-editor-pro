/**
 * XliffSaxParser — async SAX-based XLIFF parser for large files (>5 MB).
 *
 * Chunks processing with setImmediate to avoid blocking the VS Code extension host.
 * Produces the same XliffUnit shape as XliffDocument.getUnits().
 *
 * Also provides applyLargeFileEdit() — targeted string replacement for edits
 * on large files. This is the one approved exception to the DOM-mutation rule:
 * safe because ID lookup is exact. See .claude/rules/xml-safety.md.
 *
 * Uses the `sax` npm package for robust XML event parsing.
 */

import * as sax from 'sax';
import { XliffUnit } from './XliffDocument';
import { validatePlaceholders, warningsToString } from './PlaceholderValidator';

/** Chunk size for async SAX processing (16 KB — smaller chunks yield to VS Code's event loop more often). */
const CHUNK_SIZE = 16_384;

/**
 * Parse an XLIFF XML string asynchronously using a SAX streaming parser.
 * Yields to the event loop between chunks to keep the extension host responsive.
 * Suitable for files that are too large for DOM parsing (> 5 MB).
 */
export function parseLargeXliff(xmlText: string): Promise<XliffUnit[]> {
  return new Promise((resolve, reject) => {
    // strict=true → case-sensitive tag names; trim/normalize off to preserve whitespace
    const parser = sax.parser(true, { lowercase: false, trim: false, normalize: false });
    const units: XliffUnit[] = [];

    let version: '1.2' | '2.0' = '1.2';
    let currentUnit: Partial<XliffUnit> | null = null;
    let inUnit = false;
    let inSegment = false;                 // XLIFF 2.0: inside <segment>
    let currentField: 'source' | 'target' | 'note' | null = null;
    let fieldDepth = 0;                    // nesting depth within current field element

    parser.onopentag = (tag: sax.Tag | sax.QualifiedTag): void => {
      const name = tag.name;
      const attrs = tag.attributes as Record<string, string>;

      if (name === 'xliff') {
        version = attrs['version'] === '2.0' ? '2.0' : '1.2';
        return;
      }

      if (version === '1.2') {
        if (name === 'trans-unit' && !inUnit) {
          currentUnit = {
            id: attrs['id'] ?? '',
            source: '',
            target: '',
            state: '',
            note: '',
            version: '1.2',
          };
          inUnit = true;
          currentField = null;
          fieldDepth = 0;
          return;
        }
        if (inUnit) {
          if (currentField === null) {
            if (name === 'source') { currentField = 'source'; return; }
            if (name === 'target') {
              currentField = 'target';
              currentUnit!.state = attrs['state'] ?? '';
              return;
            }
            if (name === 'note') { currentField = 'note'; return; }
          } else {
            fieldDepth++; // inline element (ph, x, g, …) nested within field
          }
        }
      } else {
        // XLIFF 2.0
        if (name === 'unit' && !inUnit) {
          currentUnit = {
            id: attrs['id'] ?? '',
            source: '',
            target: '',
            state: '',
            note: '',
            version: '2.0',
          };
          inUnit = true;
          inSegment = false;
          currentField = null;
          fieldDepth = 0;
          return;
        }
        if (inUnit) {
          if (name === 'segment') { inSegment = true; return; }
          if (currentField === null) {
            if (name === 'source') { currentField = 'source'; return; }
            if (name === 'target') {
              currentField = 'target';
              currentUnit!.state = attrs['state'] ?? '';
              return;
            }
            // note is a direct child of unit, not segment
            if (name === 'note' && !inSegment) { currentField = 'note'; return; }
          } else {
            fieldDepth++;
          }
        }
      }
    };

    parser.onclosetag = (name: string): void => {
      if (version === '1.2') {
        if (name === 'trans-unit' && inUnit) {
          _finaliseUnit();
          return;
        }
        if (inUnit) {
          if (currentField !== null && fieldDepth > 0) { fieldDepth--; return; }
          if (name === 'source' || name === 'target' || name === 'note') {
            currentField = null;
          }
        }
      } else {
        if (name === 'unit' && inUnit) {
          _finaliseUnit();
          return;
        }
        if (inUnit) {
          if (name === 'segment') { inSegment = false; return; }
          if (currentField !== null && fieldDepth > 0) { fieldDepth--; return; }
          if (name === 'source' || name === 'target' || name === 'note') {
            currentField = null;
          }
        }
      }
    };

    parser.ontext = (text: string): void => {
      if (currentUnit && currentField) {
        const prev = (currentUnit as Record<string, unknown>)[currentField] as string ?? '';
        (currentUnit as Record<string, unknown>)[currentField] = prev + text;
      }
    };

    // CDATA sections are treated as plain text content
    (parser as unknown as { oncdata: (cdata: string) => void }).oncdata = (cdata: string): void => {
      if (currentUnit && currentField) {
        const prev = (currentUnit as Record<string, unknown>)[currentField] as string ?? '';
        (currentUnit as Record<string, unknown>)[currentField] = prev + cdata;
      }
    };

    parser.onerror = (err: Error): void => reject(err);

    function _finaliseUnit(): void {
      if (!currentUnit) { return; }
      const unit = currentUnit as XliffUnit;
      const warnings = validatePlaceholders(unit);
      if (warnings.length > 0) {
        unit.placeholderWarning = warningsToString(warnings);
      }
      units.push(unit);
      currentUnit = null;
      inUnit = false;
      inSegment = false;
      currentField = null;
      fieldDepth = 0;
    }

    // Async chunked processing — yield between chunks so the extension host stays responsive
    let offset = 0;

    function processChunk(): void {
      try {
        const end = Math.min(offset + CHUNK_SIZE, xmlText.length);
        parser.write(xmlText.slice(offset, end));
        offset = end;
        if (offset < xmlText.length) {
          setImmediate(processChunk);
        } else {
          parser.close();
          resolve(units);
        }
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    }

    setImmediate(processChunk);
  });
}

/**
 * Apply a targeted edit to a large XLIFF file using exact-ID string replacement.
 * This is the approved exception to the DOM-mutation rule for large files.
 * Finds the trans-unit/unit block containing the ID and patches <target> in place.
 */
export function applyLargeFileEdit(
  xmlText: string,
  id: string,
  field: 'target' | 'state',
  value: string,
  version: '1.2' | '2.0'
): string {
  const openTagName = version === '1.2' ? 'trans-unit' : 'unit';
  const closeTag = `</${openTagName}>`;

  const unitStart = _findUnitStart(xmlText, id, openTagName);
  if (unitStart === -1) { return xmlText; }

  const unitEnd = xmlText.indexOf(closeTag, unitStart);
  if (unitEnd === -1) { return xmlText; }

  const closingEnd = unitEnd + closeTag.length;
  const unitBlock = xmlText.slice(unitStart, closingEnd);
  const newBlock = field === 'target'
    ? _patchTargetText(unitBlock, value)
    : _patchTargetState(unitBlock, value);

  return xmlText.slice(0, unitStart) + newBlock + xmlText.slice(closingEnd);
}

/**
 * Detect the target language from raw XML without a full DOM parse.
 * Searches for the first target-language (XLIFF 1.2) or trgLang (XLIFF 2.0) attribute.
 */
export function detectTargetLanguage(xmlText: string, version: '1.2' | '2.0'): string | null {
  const attr = version === '2.0' ? 'trgLang' : 'target-language';
  const m = xmlText.match(new RegExp(`${attr}\\s*=\\s*["']([^"']+)["']`));
  return m ? m[1] : null;
}

// ── Private helpers ────────────────────────────────────────────────

/** Find the start index of the opening tag for the unit with the given ID. */
function _findUnitStart(xmlText: string, id: string, tagName: string): number {
  const needle1 = `id="${id}"`;
  const needle2 = `id='${id}'`;
  let searchFrom = 0;

  while (searchFrom < xmlText.length) {
    let idPos = xmlText.indexOf(needle1, searchFrom);
    const idPos2 = xmlText.indexOf(needle2, searchFrom);

    if (idPos === -1) { idPos = idPos2; }
    else if (idPos2 !== -1 && idPos2 < idPos) { idPos = idPos2; }

    if (idPos === -1) { return -1; }

    // Walk backward to find '<' that opens this tag
    let tagStart = idPos;
    while (tagStart > 0 && xmlText[tagStart] !== '<') { tagStart--; }

    // Verify this is the correct element type (tagName followed by whitespace or '>')
    const prefix = `<${tagName}`;
    if (xmlText.startsWith(prefix, tagStart)) {
      const charAfter = xmlText[tagStart + prefix.length];
      if (charAfter === ' ' || charAfter === '\t' || charAfter === '\n' ||
          charAfter === '\r' || charAfter === '>') {
        return tagStart;
      }
    }

    searchFrom = idPos + 1;
  }
  return -1;
}

/** Replace the text content of the <target> element within a unit block. */
function _patchTargetText(block: string, value: string): string {
  const escaped = _encodeXml(value);

  // Handle self-closing <target ... /> — expand to open/close form, keeping attributes
  const selfClosing = block.replace(
    /(<target\b[^>]*?)\s*\/>/,
    (_, attrs: string) => `${attrs}>${escaped}</target>`
  );
  if (selfClosing !== block) { return selfClosing; }

  // Handle <target ...>content</target>
  return block.replace(
    /(<target\b[^>]*>)[^<]*(<\/target>)/,
    `$1${escaped}$2`
  );
}

/** Replace the state attribute of <target> within a unit block. */
function _patchTargetState(block: string, value: string): string {
  const escaped = _encodeXml(value);

  // Replace existing state attribute on <target>
  const replaced = block.replace(
    /(<target\b[^>]*?\s+state\s*=\s*)(["'])([^"']*)\2/,
    (_, prefix: string, quote: string) => `${prefix}${quote}${escaped}${quote}`
  );
  if (replaced !== block) { return replaced; }

  // No state attribute yet — inject before the closing > or />
  return block.replace(
    /(<target\b[^>]*?)(\/?>)/,
    (_, attrs: string, end: string) => `${attrs} state="${escaped}"${end}`
  );
}

/** Encode XML special characters for safe embedding in text content or attribute values. */
function _encodeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
