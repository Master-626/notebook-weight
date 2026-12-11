const encoder = new TextEncoder();
// Use the typed array's built-in tag getter so the check also works across realms.
const typedArrayTag = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag,
).get;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cellTypes = new Set(['code', 'markdown', 'raw']);
// Display only a media type, never parameters, arbitrary labels or control bytes.
// Non-standard bundle keys still contribute bytes under one safe label.
const mimeToken = /^[a-zA-Z0-9][a-zA-Z0-9.+_-]{0,126}\/[a-zA-Z0-9][a-zA-Z0-9.+_-]{0,126}$/;
const richTypes = new Set(['display_data', 'execute_result', 'update_display_data']);

function mimeLabel(key) {
  const head = key.split(';', 1)[0].trim();
  return mimeToken.test(head) ? head.toLowerCase() : '(other)';
}

function compactBytes(value) {
  try {
    const compact = JSON.stringify(value);
    // Embedded base64 is usually the biggest payload: for ASCII strings each
    // code unit is exactly one byte, so no second large buffer is necessary.
    return /[^\x00-\x7f]/.test(compact) ? encoder.encode(compact).byteLength : compact.length;
  } catch {
    // Engine messages can contain serialized user data; don't propagate them.
    throw new Error('An output is too deeply nested or too large to measure.');
  }
}

/**
 * Measure a Jupyter v4 notebook without executing or exposing its contents.
 * fileBytes is exact. Output and MIME sizes are based on normalized compact
 * JSON, not spans within the original file, and should not be subtracted from
 * fileBytes to estimate the size of other content.
 */
export function analyzeNotebook(buffer) {
  if (typedArrayTag.call(buffer) !== 'Uint8Array') {
    throw new TypeError('Expected a Buffer or Uint8Array containing UTF-8 notebook JSON.');
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new Error('Notebook is not valid UTF-8.');
  }
  let notebook;
  try {
    notebook = JSON.parse(text);
  } catch {
    throw new Error('Notebook is not valid JSON.');
  }
  if (!object(notebook) || notebook.nbformat !== 4 || !Array.isArray(notebook.cells)) {
    throw new Error('Expected a Jupyter v4 notebook with a cells array.');
  }

  let outputCount = 0;
  let outputBytes = 0;
  const cells = notebook.cells.map((cell, offset) => {
    const index = offset + 1;
    if (!object(cell) || !cellTypes.has(cell.cell_type)) {
      throw new Error(`Cell ${index}: expected a code, markdown or raw cell.`);
    }
    if (cell.cell_type !== 'code') {
      if (Object.hasOwn(cell, 'outputs')) {
        throw new Error(`Cell ${index}: outputs are only supported on code cells.`);
      }
      return { index, type: cell.cell_type, outputBytes: 0, outputs: 0, mimes: [] };
    }
    if (!Array.isArray(cell.outputs)) {
      throw new Error(`Cell ${index}: expected an outputs array.`);
    }
    const totals = new Map();
    let cellBytes = 0;
    for (const [i, out] of cell.outputs.entries()) {
      if (!object(out) || typeof out.output_type !== 'string' || out.output_type.length === 0) {
        throw new Error(`Cell ${index}, output ${i + 1}: expected an object with an output_type.`);
      }
      cellBytes += compactBytes(out);
      if (richTypes.has(out.output_type)) {
        if (!Object.hasOwn(out, 'data')) {
          throw new Error(`Cell ${index}, output ${i + 1}: missing MIME bundle in data.`);
        }
        if (!object(out.data)) {
          throw new Error(`Cell ${index}, output ${i + 1}: expected a MIME bundle object in data.`);
        }
        for (const [key, value] of Object.entries(out.data)) {
          const mime = mimeLabel(key);
          totals.set(mime, (totals.get(mime) ?? 0) + compactBytes(value));
        }
      }
    }
    outputCount += cell.outputs.length;
    outputBytes += cellBytes;
    const mimes = Array.from(totals, ([mime, bytes]) => ({ mime, bytes }))
      .sort((a, b) => b.bytes - a.bytes || (a.mime < b.mime ? -1 : a.mime > b.mime ? 1 : 0));
    return { index, type: cell.cell_type, outputBytes: cellBytes, outputs: cell.outputs.length, mimes };
  });
  return { fileBytes: buffer.byteLength, outputBytes, cells, cellCount: cells.length, outputCount };
}
