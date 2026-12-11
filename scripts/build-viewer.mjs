import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { Script } from 'node:vm';

// No bundler, HTML fetches or runtime dependencies: distribute one file.
const root = new URL('../', import.meta.url);
const path = name => new URL(name, root);
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
  console.error('Usage: node scripts/build-viewer.mjs [--check]');
  process.exitCode = 2;
} else {
  const [template, core, sample] = await Promise.all([
    readFile(path('web/viewer.html'), 'utf8'),
    readFile(path('src/analyze.mjs'), 'utf8'),
    readFile(path('examples/demo.ipynb')),
  ]);
  const slot = (text, needle, value) => {
    if (text.split(needle).length !== 2) throw new Error('Missing or repeated viewer template slot: ' + needle);
    return text.replace(needle, () => value);
  };
  const declaration = 'export function analyzeNotebook(';
  const code = slot(core, declaration, 'function analyzeNotebook(');
  if (/^\s*(export|import)\b/m.test(code) || /<\/script\b/i.test(code)) {
    throw new Error('Analyzer cannot be safely embedded as a classic script.');
  }
  // Base64 encodes the original bytes, including any BOM or final newline.
  // Neither HTML nor </script> inside a notebook can terminate our script.
  let document = slot(template, '/* {{CORE}} */', code.trimEnd());
  document = slot(document, '"{{SAMPLE_BASE64}}"', JSON.stringify(sample.toString('base64')));
  document = document.replace(/\r\n/g, '\n');
  const scripts = [...document.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  if (scripts.length !== 1) throw new Error('Expected one inline script in the standalone viewer.');
  const [script] = scripts;
  const lineOffset = document.slice(0, script.index).split('\n').length - 1;
  new Script(script[1], { filename: 'docs/index.html', lineOffset });
  const output = path('docs/index.html');
  if (args[0] === '--check') {
    const existing = await readFile(output, 'utf8').catch(e => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    if (existing?.replace(/\r\n/g, '\n') !== document) {
      console.error('Viewer missing or stale. Run: node scripts/build-viewer.mjs');
      process.exitCode = 1;
    } else {
      console.log('Viewer matches its template, analyzer and sample.');
    }
  } else {
    await mkdir(path('docs/'), { recursive: true });
    await writeFile(output, document);
    console.log('Built docs/index.html (standalone, offline).');
  }
}
