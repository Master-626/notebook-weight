import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyzeNotebook } from '../src/analyze.mjs';

test('the published walkthrough matches the bytes in the shipped notebook', async () => {
  const raw = await readFile(new URL('../examples/demo.ipynb', import.meta.url));
  const { fileBytes, outputBytes, cells, cellCount, outputCount } = analyzeNotebook(raw);
  assert.equal(fileBytes, 21815);
  assert.equal(outputBytes, 19881);
  assert.equal(cellCount, 5);
  assert.equal(outputCount, 3);
  const heaviest = cells.toSorted((a,b) => b.outputBytes - a.outputBytes)[0];
  assert.deepEqual([heaviest.index, heaviest.outputBytes, heaviest.mimes[0].mime], [3, 19500, 'image/png']);
});
