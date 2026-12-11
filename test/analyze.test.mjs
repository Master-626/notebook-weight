import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { analyzeNotebook } from '../src/analyze.mjs';

const bytes = value => Buffer.byteLength(JSON.stringify(value));
const encode = obj => Buffer.from(JSON.stringify(obj));
const nb = (...cells) => ({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells });
const code = (...outputs) => ({ cell_type: 'code', source: [], metadata: {}, execution_count: null, outputs });
const display = data => ({ output_type: 'display_data', data, metadata: {} });
const stream = text => ({ output_type: 'stream', name: 'stdout', text });
const read = obj => analyzeNotebook(encode(obj));

test('empty v4 notebook has zero output bytes (no synthetic [] overhead)', () => {
  const buf = encode(nb());
  assert.deepEqual(analyzeNotebook(buf), {
    fileBytes: buf.length, outputBytes: 0, cells: [], cellCount: 0, outputCount: 0,
  });
});

test('measures the actual byte window, including BOM, indentation and CRLF', () => {
  const input = Buffer.from('\uFEFF' + JSON.stringify(nb(code()), null, 2).replaceAll('\n', '\r\n') + '\r\n');
  const padded = Buffer.concat([Buffer.from('unused'), input, Buffer.from('unused')]);
  const slice = new Uint8Array(padded.buffer, padded.byteOffset + 6, input.length);
  assert.deepEqual(analyzeNotebook(slice), {
    fileBytes: input.byteLength, outputBytes: 0, cells: [
      { index: 1, type: 'code', outputBytes: 0, outputs: 0, mimes: [] },
    ], cellCount: 1, outputCount: 0,
  });
});

test('cell order, MIME values and joined counts are independent of file formatting', () => {
  const one = display({ 'text/plain': ['猫', '👍'], 'image/png': 'AAEC' });
  const two = display({ 'text/plain': 'another\nline' });
  const three = stream(['console\n']);
  const four = { output_type: 'error', ename: 'ExampleError', evalue: '', traceback: [] };
  const a = bytes(one) + bytes(two);
  const b = bytes(three) + bytes(four);
  const notebook = nb({ cell_type: 'markdown', source: ['x'] }, code(one, two),
    { cell_type: 'raw', source: ['y'] }, code(three, four));
  const buf = Buffer.from(JSON.stringify(notebook, null, 2));
  assert.deepEqual(analyzeNotebook(buf), {
    fileBytes: buf.length, outputBytes: a + b, cellCount: 4, outputCount: 4,
    cells: [
      { index: 1, type: 'markdown', outputBytes: 0, outputs: 0, mimes: [] },
      { index: 2, type: 'code', outputBytes: a, outputs: 2, mimes: [
        { mime: 'text/plain', bytes: bytes(['猫', '👍']) + bytes('another\nline') },
        { mime: 'image/png', bytes: bytes('AAEC') },
      ] },
      { index: 3, type: 'raw', outputBytes: 0, outputs: 0, mimes: [] },
      { index: 4, type: 'code', outputBytes: b, outputs: 2, mimes: [] },
    ],
  });
  assert.equal(analyzeNotebook(buf).outputBytes, read(notebook).outputBytes);
});

test('MIME byte accounting can include arrays, objects, null and Unicode', () => {
  const payload = { rows: [null, '☕'] };
  const value = read(nb(code(display({ 'application/vnd.example+json': payload }))));
  assert.deepEqual(value.cells[0].mimes, [{ mime: 'application/vnd.example+json', bytes: bytes(payload) }]);
});

test('retains safe MIME labels, strips parameters and collapses unprintable keys', () => {
  const marker = 'SENSITIVE_OUTPUT_SHOULD_NOT_ESCAPE';
  const s = code(display({ 'TEXT/PLAIN': 'x', ['text/plain; info=' + marker]: marker,
    ['bad\x1b[2J\n' + marker]: 'ab', 'text/html': 'b' }), stream(marker));
  s.source = [marker];
  const result = read(nb(s));
  assert.ok(!JSON.stringify(result).includes(marker));
  assert.ok(!JSON.stringify(result).includes('\x1b'));
  assert.deepEqual(result.cells[0].mimes, [
    { mime: 'text/plain', bytes: bytes('x') + bytes(marker) },
    { mime: '(other)', bytes: bytes('ab') },
    { mime: 'text/html', bytes: bytes('b') },
  ]);
});

test('orders equal-size MIME entries by label', () => {
  const output = display({ 'text/z': 'z', 'text/a': 'a' });
  const ans = read(nb(code(output)));
  assert.deepEqual(ans.cells[0].mimes.map(x => x.mime), ['text/a', 'text/z']);
  assert.equal(ans.outputBytes, bytes(output));
});

test('custom outputs and non-display data count toward output bytes but are not MIME bundles', () => {
  const output = { output_type: 'my_extension', data: { 'text/unrelated': 'not a rich output' } };
  const other = { output_type: 'other_extension', data: ['not', 'a', 'bundle'] };
  const ans = read(nb(code(output, other)));
  assert.deepEqual(ans.cells[0].mimes, []);
  assert.equal(ans.outputBytes, bytes(output) + bytes(other));
});

test('MIME labels are printable in Markdown as well as plain text and HTML', () => {
  const data = { 'application/x.a_b+c-d': 1, 'text/bad|pipe': 2, 'text/bad`tick': 3,
    'text/K': 4, 'text/*': 5, 'x HTML': 6 };
  const ans = read(nb(code(display(data))));
  assert.deepEqual(ans.cells[0].mimes, [
    { mime: '(other)', bytes: 5 }, { mime: 'application/x.a_b+c-d', bytes: 1 },
  ]);
});

test('measures large ASCII payloads exactly without treating base64 as decoded bytes', () => {
  const image = 'Ab+/'.repeat(262144);
  const output = display({ 'image/png': image, 'text/plain': 'preview' });
  const ans = read(nb(code(output)));
  assert.equal(ans.cells[0].mimes[0].bytes, image.length + 2);
  assert.equal(ans.outputBytes, bytes(output));
});

test('a deeply nested JSON payload is measured or yields only a controlled error', () => {
  const value = '['.repeat(30000) + '"PRIVATE_MARKER"' + ']'.repeat(30000);
  const out = '{"output_type":"display_data","data":{"application/json":' + value + '}}';
  const raw = '{"nbformat":4,"cells":[{"cell_type":"code","outputs":[' + out + ']}]}';
  let ans;
  try { ans = analyzeNotebook(Buffer.from(raw)); }
  catch (err) {
    assert.equal(err.message, 'An output is too deeply nested or too large to measure.');
    return;
  }
  assert.equal(ans.outputBytes, Buffer.byteLength(out));
  assert.equal(ans.cells[0].mimes[0].bytes, Buffer.byteLength(value));
});

test('UTF-8 and JSON errors never expose a parser snippet', () => {
  assert.throws(() => analyzeNotebook('not bytes'), /Buffer or Uint8Array/);
  assert.throws(() => analyzeNotebook(Buffer.from([0xc0, 0x80])), /^Error: Notebook is not valid UTF-8\.$/);
  assert.throws(() => analyzeNotebook(Buffer.from('{"PRIVATE_TOKEN":BROKEN}')), /^Error: Notebook is not valid JSON\.$/);
});

test('rejects wrong notebook version and malformed size-relevant structures', () => {
  for (const notebook of [[], null, { cells: [] }, { nbformat: 3, worksheets: [] },
    { nbformat: 4, cells: {} }]) {
    assert.throws(() => read(notebook), /v4 notebook/);
  }
  for (const [cell, msg] of [
    [null, /Cell 1: expected a code/],
    [{ cell_type: '私人' }, /Cell 1: expected a code/],
    [{ cell_type: 'code' }, /Cell 1: expected an outputs array/],
    [{ cell_type: 'markdown', outputs: [] }, /Cell 1: outputs are only/],
    [code(42), /Cell 1, output 1: expected an object/],
    [code({}), /Cell 1, output 1: expected an object/],
    [code(display(null)), /Cell 1, output 1: expected a MIME bundle/],
    [code(display([])), /Cell 1, output 1: expected a MIME bundle/],
    [code({ output_type: 'execute_result' }), /Cell 1, output 1: missing MIME bundle/],
  ]) {
    assert.throws(() => read(nb(cell)), msg);
  }
});

test('source, markdown attachments and notebook metadata do not count as outputs', () => {
  const c = code();
  c.source = ['x'.repeat(2000)];
  const n = nb(c, { cell_type: 'markdown', source: [], attachments: { icon: { 'image/png': 'xxxx' } } });
  n.metadata = { note: 'y'.repeat(2000) };
  const value = read(n);
  assert.equal(value.outputBytes, 0);
  assert.ok(value.fileBytes > 4000);
});

test('accepts Uint8Array input created in another JavaScript context', () => {
  const input = encode(nb(code(stream('跨上下文'))));
  const foreign = runInNewContext('Uint8Array.from(input)', { input });
  assert.deepEqual(analyzeNotebook(foreign), analyzeNotebook(input));
  const wrongType = runInNewContext('Uint8ClampedArray.from(input)', { input });
  assert.throws(() => analyzeNotebook(wrongType), /Buffer or Uint8Array/);
});

test('measures MIME payloads for execute results and display updates', () => {
  const result = { ...display({ 'text/plain': 'result' }), output_type: 'execute_result', execution_count: 7 };
  const update = { ...display({ 'text/plain': 'update' }), output_type: 'update_display_data' };
  const analysis = read(nb(code(result, update)));
  assert.equal(analysis.outputBytes, bytes(result) + bytes(update));
  assert.equal(analysis.outputCount, 2);
  assert.deepEqual(analysis.cells[0].mimes, [
    { mime: 'text/plain', bytes: bytes('result') + bytes('update') },
  ]);
});
