# Contributing

A useful report includes a **tiny synthetic notebook**, the command or viewer action, and expected versus actual results. Please do not upload a work notebook, personal data or unredacted output. For a browser problem, include the browser and whether you opened the viewer from disk.

Use Node.js 22 or newer. No dependency installation is needed:

```sh
node --test
node scripts/build-viewer.mjs
node scripts/build-viewer.mjs --check
```

Change the accounting rules in `src/analyze.mjs` (shared by both interfaces). Edit `web/viewer.html` rather than the generated `docs/index.html`, and commit the regenerated page. If you change a metric, include a small fixture and explain how it affects existing budgets.

This project was developed with AI assistance. The bundled example uses synthetic readings and a real PNG rendered from those readings.
