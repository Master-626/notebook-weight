import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/notebook-weight.mjs', import.meta.url));
const privateText = 'DO-NOT-PRINT-PAYLOAD';
const stream = { output_type: 'stream', name: 'stdout', text: [privateText + '\n'] };
const display = {
  output_type: 'display_data', metadata: {},
  data: { 'text/plain': 'tiny', 'image/png': 'A'.repeat(193) },
};
function code(outputs) {
  return { cell_type: 'code', metadata: {}, execution_count: null, source: [privateText], outputs };
}
function makeNotebook(cells) {
  return Buffer.from(JSON.stringify({
    nbformat: 4, nbformat_minor: 4, metadata: {}, cells,
  }, null, 2) + '\n');
}
const sample = makeNotebook([
  code([stream]), { cell_type: 'markdown', metadata: {}, source: ['📒'] },
  code([display]), code([stream]),
]);
const outBytes = Buffer.byteLength(JSON.stringify(stream)) * 2 + Buffer.byteLength(JSON.stringify(display));

function run(args, input = sample, cwd) {
  const r = spawnSync(process.execPath, [cli, ...args], {
    cwd, input, encoding: 'utf8', timeout: 10_000,
  });
  assert.ifError(r.error);
  assert.equal(r.signal, null);
  return r;
}

test('JSON contract: literal file bytes, compact outputs, rank order, no content', () => {
  const result = run(['--json', '-']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.ok(!result.stdout.includes(privateText));
  const r = JSON.parse(result.stdout);
  assert.equal(r.schemaVersion, 1);
  assert.equal(r.fileBytes, sample.length);
  assert.equal(r.outputBytes, outBytes);
  assert.equal(r.cellCount, 4);
  assert.equal(r.outputCount, 3);
  assert.deepEqual(r.topCells.map(c => c.index), [3, 1, 4]);
  assert.deepEqual(r.topCells[0], {
    index: 3, type: 'code', outputBytes: Buffer.byteLength(JSON.stringify(display)), outputs: 1,
    mimes: [{ mime: 'image/png', bytes: 195 }, { mime: 'text/plain', bytes: 6 }],
  });
  assert.deepEqual(r.budgets, []);
  assert.equal(r.overBudget, false);
});

test('integer ceilings are inclusive; budget failure still emits a complete report', () => {
  const ok = run(['--json', '--max-file-bytes', String(sample.length), '--max-output-bytes', String(outBytes), '-']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout).budgets, [
    { metric: 'fileBytes', limit: sample.length, actual: sample.length, exceeded: false },
    { metric: 'outputBytes', limit: outBytes, actual: outBytes, exceeded: false },
  ]);
  const bad = run(['--json', '--max-output-bytes', String(outBytes - 1), '-']);
  assert.equal(bad.status, 1);
  assert.equal(bad.stderr, '');
  const r = JSON.parse(bad.stdout);
  assert.equal(r.overBudget, true);
  assert.equal(r.budgets[0].exceeded, true);
});

test('default, top-N, and markdown summary report useful output and budget state', () => {
  const text = run(['-']);
  assert.equal(text.status, 0);
  assert.match(text.stdout, /Largest output cells/);
  assert.ok(!text.stdout.includes(privateText));
  const md = run(['--markdown', '--max-file-bytes', '0', '--top', '1', '-']);
  assert.equal(md.status, 1);
  assert.equal(md.stderr, '');
  assert.match(md.stdout, /^## Notebook weight/m);
  assert.match(md.stdout, /\| 3 \|.*image\/png/);
  assert.doesNotMatch(md.stdout, /\| [14] \| \d+ \|/);
  assert.match(md.stdout, /FAIL: File bytes/);
  const totals = run(['--json', '--top', '0', '-']);
  assert.equal(totals.status, 0);
  assert.deepEqual(JSON.parse(totals.stdout).topCells, []);
  assert.equal(JSON.parse(totals.stdout).outputBytes, outBytes);
});

test('no outputs is a clean pass with a zero output budget', () => {
  const n = makeNotebook([code([])]);
  const r = run(['--max-output-bytes', '0', '-'], n);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /No saved outputs/);
  assert.match(r.stdout, /PASS: Output bytes = 0 B/);
});

test('file and stdin agree; dash-prefixed file is unmodified and path is not echoed', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nb-weight-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const name = '-PRIVATE-NAME[link].ipynb';
  const path = join(dir, name);
  writeFileSync(path, sample);
  const disk = run(['--json', '--', name], undefined, dir);
  assert.equal(disk.status, 0, disk.stderr);
  assert.equal(disk.stdout, run(['--json', '-']).stdout);
  assert.deepEqual(readFileSync(path), sample);
  assert.ok(!disk.stdout.includes('PRIVATE-NAME'));
});

test('unknown MIME strings cannot add terminal escapes, links or rows to a report', () => {
  const hostileKey = 'text/[click](https://invalid.example)\n|fake row|\x1b[31m';
  const n = makeNotebook([code([{ output_type: 'display_data', metadata: {}, data: {
    [hostileKey]: privateText, 'text/a`|row': 'also private',
  } }])]);
  for (const args of [['-'], ['--json', '-'], ['--markdown', '-']]) {
    const r = run(args, n);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr, /\x1b|invalid\.example|fake row|DO-NOT-PRINT|a`\|row/);
  }
});

test('malformed notebook/UTF-8 and unreadable file fail closed without echoing input', t => {
  const bad = Buffer.from(`{"private":"${privateText}", BROKEN`);
  for (const input of [bad, Buffer.from([0xff, 0xfe]), Buffer.from('{}')]) {
    const r = run(['--json', '--max-file-bytes', '0', '-'], input);
    assert.equal(r.status, 2);
    assert.equal(r.stdout, '');
    assert.ok(r.stderr);
    assert.ok(!r.stderr.includes(privateText));
  }
  const dir = mkdtempSync(join(tmpdir(), 'nb-weight-missing-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const missing = run([join(dir, 'missing-' + privateText)], '');
  assert.equal(missing.status, 2);
  assert.equal(missing.stdout, '');
  assert.ok(!missing.stderr.includes(privateText));
});

test('bad flags and ambiguous usage fail before input with exit 2', () => {
  for (const args of [
    [], ['--json', '--markdown', '-'], ['--json', '--json', '-'], ['--top', '-1', '-'],
    ['--top', '1.5', '-'], ['--top', '9007199254740992', '-'], ['--max-file-bytes'],
    ['--max-output-bytes', '0', '--max-output-bytes', '1', '-'], ['-', '-'], ['--'],
    ['--unknown-' + privateText, '-'],
  ]) {
    const r = run(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /Usage:/);
    assert.ok(!r.stderr.includes(privateText));
  }
});

test('help and version work without a notebook', () => {
  const help = run(['--help'], '');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--max-output-bytes/);
  const version = run(['--version'], '');
  assert.equal(version.status, 0);
  assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test('per-cell budget measures combined outputs in the largest cell even with totals-only reports', () => {
  const input = makeNotebook([code([stream]), code([stream, stream])]);
  const largest = Buffer.byteLength(JSON.stringify(stream)) * 2;
  for (const limit of [largest, largest - 1]) {
    const r = run([
      '--json', '--top', '0', '--max-output-bytes', String(largest * 2),
      '--max-cell-output-bytes', String(limit), '-',
    ], input);
    const exceeded = limit < largest;
    assert.equal(r.status, exceeded ? 1 : 0, r.stderr);
    const report = JSON.parse(r.stdout);
    assert.deepEqual(report.topCells, []);
    assert.equal(report.budgets[0].exceeded, false);
    assert.deepEqual(report.budgets[1], {
      metric: 'cellOutputBytes', limit, actual: largest, exceeded,
    });
    assert.equal(report.overBudget, exceeded);
  }
});

test('per-cell budget passes at zero for notebooks without outputs', () => {
  const r = run(['--markdown', '--max-cell-output-bytes', '0', '-'], makeNotebook([code([])]));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /PASS: Largest cell output bytes = 0 B/);
});

test('per-cell budget rejects missing, negative and duplicate limits', () => {
  for (const args of [
    ['-', '--max-cell-output-bytes'],
    ['--max-cell-output-bytes', '-1', '-'],
    ['--max-cell-output-bytes', '1', '--max-cell-output-bytes', '2', '-'],
  ]) {
    const r = run(args);
    assert.equal(r.status, 2);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /--max-cell-output-bytes/);
  }
});
