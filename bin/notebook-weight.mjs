#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { analyzeNotebook } from '../src/analyze.mjs';

const VERSION = '0.1.0';
const USAGE = 'Usage: notebook-weight [options] <path.ipynb|->';
const HELP = `${USAGE}

Find which notebook cells contribute the most saved output. Use - for stdin.

  --top N                Show up to N output-bearing cells (default: 5; 0: totals only)
  --json                 Print a versioned JSON report
  --markdown             Print a Markdown report suitable for a CI job summary
  --max-file-bytes N     Fail if the original input file is larger than N bytes
  --max-output-bytes N   Fail if compact JSON for individual outputs totals > N bytes
  --max-cell-output-bytes N
                         Fail if any cell's saved outputs total > N bytes
  --                     End options (for filenames beginning with a dash)
  -h, --help             Show this help
  -v, --version          Show the version

Exit codes: 0 OK; 1 budget exceeded (report still printed); 2 invalid input/usage.
All limits use integer bytes. Nothing is uploaded, executed, or written to the notebook.`;

class UsageError extends Error {}

const VALUE_FLAGS = new Map([
  ['--top', 'top'],
  ['--max-file-bytes', 'fileBytes'],
  ['--max-output-bytes', 'outputBytes'],
  ['--max-cell-output-bytes', 'cellOutputBytes'],
]);

const labels = {
  fileBytes: 'File bytes',
  outputBytes: 'Output bytes',
  cellOutputBytes: 'Largest cell output bytes',
};

function parse(args) {
  const options = { top: 5, format: 'text', path: undefined, limits: {} };
  const seen = new Set();
  let positional = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!positional && arg === '--') {
      positional = true;
    } else if (!positional && (arg === '--json' || arg === '--markdown')) {
      if (seen.has('format')) throw new UsageError('Choose only one report format.');
      seen.add('format');
      options.format = arg.slice(2);
    } else if (!positional && VALUE_FLAGS.has(arg)) {
      if (seen.has(arg)) throw new UsageError(`Only specify ${arg} once.`);
      seen.add(arg);
      const value = args[++i];
      if (!/^[0-9]+$/.test(value ?? '') || !Number.isSafeInteger(Number(value))) {
        throw new UsageError(`${arg} requires a non-negative safe integer.`);
      }
      const key = VALUE_FLAGS.get(arg);
      if (key === 'top') options.top = Number(value);
      else options.limits[key] = Number(value);
    } else if (!positional && arg.startsWith('-') && arg !== '-') {
      // Never echo arbitrary argv: a path/flag can contain terminal control sequences.
      throw new UsageError('Unknown option. Use -- before a filename starting with a dash.');
    } else {
      if (options.path !== undefined) throw new UsageError('Provide exactly one notebook or - for stdin.');
      options.path = arg;
    }
  }
  if (!options.path) throw new UsageError('Provide one notebook or - for stdin.');
  return options;
}

async function readInput(path) {
  if (path !== '-') return readFile(path);
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function makeReport(analysis, options) {
  const { fileBytes, outputBytes, cellCount, outputCount } = analysis;
  // The shared analyzer returns report-only fields and safe ASCII MIME labels;
  // reuse those exact bytes/labels rather than computing a different CLI breakdown.
  const ranked = analysis.cells.filter(c => c.outputs > 0)
    .sort((a, b) => b.outputBytes - a.outputBytes || a.index - b.index);
  const topCells = ranked.slice(0, options.top);
  const actuals = { fileBytes, outputBytes, cellOutputBytes: ranked[0]?.outputBytes ?? 0 };
  const budgets = Object.keys(labels).filter(metric => metric in options.limits)
    .map(metric => ({
      metric, limit: options.limits[metric], actual: actuals[metric],
      exceeded: actuals[metric] > options.limits[metric],
    }));
  return {
    schemaVersion: 1, fileBytes, outputBytes, cellCount, outputCount,
    topCells, budgets, overBudget: budgets.some(b => b.exceeded),
  };
}

function budgetLines(report) {
  return report.budgets.map(b =>
    `${b.exceeded ? 'FAIL' : 'PASS'}: ${labels[b.metric]} = ${b.actual} B (limit: ${b.limit} B)`);
}

function renderText(r) {
  const lines = [
    'Notebook weight',
    `File: ${r.fileBytes} B  |  Saved outputs (compact): ${r.outputBytes} B`,
    `Cells: ${r.cellCount}  |  Outputs: ${r.outputCount}`,
  ];
  if (r.topCells.length) {
    lines.push('', 'Largest output cells', 'Cell     Output bytes    Outputs    Largest MIME payload');
    for (const c of r.topCells) {
      lines.push(`${String(c.index).padStart(4)}  ${String(c.outputBytes).padStart(13)}  ${String(c.outputs).padStart(9)}    ${c.mimes[0]?.mime ?? '-'}`);
    }
  } else if (!r.outputCount) lines.push('', 'No saved outputs.');
  if (r.budgets.length) lines.push('', ...budgetLines(r));
  return lines.join('\n');
}

function renderMarkdown(r) {
  const lines = [
    '## Notebook weight', '',
    `**File:** ${r.fileBytes} B · **Saved outputs (compact):** ${r.outputBytes} B · **Cells:** ${r.cellCount} · **Outputs:** ${r.outputCount}`,
  ];
  if (r.topCells.length) {
    lines.push('', '| Cell | Output bytes | Outputs | Largest MIME payload |',
      '| ---: | ---: | ---: | :--- |');
    for (const c of r.topCells) {
      const mime = c.mimes[0]?.mime;
      lines.push(`| ${c.index} | ${c.outputBytes} | ${c.outputs} | ${mime ? '`' + mime + '`' : '—'} |`);
    }
  } else if (!r.outputCount) lines.push('', 'No saved outputs.');
  if (r.budgets.length) lines.push('', '### Budgets', '', ...budgetLines(r).map(s => '- ' + s));
  return lines.join('\n');
}

async function main(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) { console.log(HELP); return 0; }
  if (args.length === 1 && ['--version', '-v'].includes(args[0])) { console.log(VERSION); return 0; }
  let options;
  try { options = parse(args); } catch (error) {
    console.error(error instanceof UsageError ? error.message : 'Invalid arguments.');
    console.error(USAGE);
    return 2;
  }
  let buffer;
  try { buffer = await readInput(options.path); } catch {
    console.error('Cannot read notebook. Check the filename and read permissions.');
    return 2;
  }
  try {
    const report = makeReport(analyzeNotebook(buffer), options);
    console.log(options.format === 'json' ? JSON.stringify(report, null, 2) :
      options.format === 'markdown' ? renderMarkdown(report) : renderText(report));
    return report.overBudget ? 1 : 0;
  } catch {
    console.error('Cannot analyze notebook. Expected valid UTF-8 JSON in supported Jupyter notebook format.');
    return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
