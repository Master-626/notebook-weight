# Notebook Weight

Find which cells contribute the most saved output to a Jupyter notebook. Inspect a notebook locally in the browser or enforce byte budgets from the command line in CI.

[Open the interactive demo](https://master-626.github.io/notebook-weight/) · [Download the offline viewer](https://github.com/Master-626/notebook-weight/releases/download/v0.1.0/notebook-weight.html) · [简体中文](README.zh-CN.md)

![Notebook Weight displaying the included notebook, with cell 3 ranked first](docs/preview.png)

### Quick start

**Browser:** Open the demo or download the single HTML file and double-click it. A sample is already loaded. The browser accepts files up to 32 MiB; use the CLI for larger notebooks. Pick your own `.ipynb` to see its ranked cells. The viewer processes files on your device and does not render notebook HTML, execute cells or send the notebook to a server.

**Terminal:** With Node.js 22+ and Git, no package install is needed:

```sh
git clone --depth 1 https://github.com/Master-626/notebook-weight.git
cd notebook-weight
node bin/notebook-weight.mjs examples/demo.ipynb
```

In the [included notebook](examples/demo.ipynb), there are only eight readings. The file is **21,815 bytes**. Cell **3** (a saved PNG) accounts for **19,500 of 19,881** compact output bytes. Opening or executing Jupyter is not necessary to find it.

### Three ways to use it

| Question | Command (after cloning) |
| --- | --- |
| Which three cells have the largest outputs? | `node bin/notebook-weight.mjs --top 3 analysis.ipynb` |
| Can my script consume the result? | `node bin/notebook-weight.mjs --json analysis.ipynb` |
| Can a PR fail if saved outputs exceed 1 MB? | `node bin/notebook-weight.mjs --markdown --max-output-bytes 1000000 analysis.ipynb` |
| Can I cap the saved outputs of each cell at 250 kB? | `node bin/notebook-weight.mjs --max-cell-output-bytes 250000 analysis.ipynb` |

`--max-file-bytes N` checks the original file. You can combine all three budgets. Each accepts non-negative integer bytes, and a value equal to its limit passes. The per-cell budget checks the largest sum of saved output bytes in any single cell, even with `--top 0` (totals only). A notebook without saved outputs has a largest cell output size of zero. Use `-` for standard input.

| Exit code | Meaning |
| --- | --- |
| 0 | Analysis succeeded and all requested budgets passed. |
| 1 | At least one budget was exceeded. The report is still printed. |
| 2 | Input or invocation error. |

For a GitHub Actions job with your repo already checked out and Node 22+ available, add these two steps (replace the sample notebook path):

```yaml
- uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803 # v6
  with:
    repository: Master-626/notebook-weight
    ref: v0.1.0
    path: .notebook-weight
    persist-credentials: false
- name: Check the notebook budget
  shell: bash
  run: node .notebook-weight/bin/notebook-weight.mjs --markdown --max-output-bytes 1000000 notebooks/report.ipynb >> "$GITHUB_STEP_SUMMARY"
```

### What the numbers mean

| Metric | What is counted |
| --- | --- |
| **File bytes** | Exact bytes on disk, including indentation, metadata, Markdown attachments, source and any UTF-8 BOM. |
| **Output bytes** | Sum of UTF-8 sizes of individual code-cell output objects after compact JSON serialization. Includes streams and tracebacks, but not the surrounding list's brackets or separators. |
| **MIME bytes** | Compact JSON value sizes in rich outputs' MIME bundles. An embedded PNG counts as its stored base64 JSON string, **not** its decoded or in-memory image size. MIME labels are normalized. |

Cell numbers are **1-based notebook positions**, not execution counters. File and compact output sizes describe different serializations: **do not subtract them** to derive a “source size.” Big notebook but tiny reported outputs? Inspect attachments, source and metadata next.

Version 1 JSON includes totals, `topCells`, `budgets` and `overBudget`. Each ranked cell includes its index, type, number of outputs, output bytes and MIME breakdown. When you request a per-cell budget, its `budgets` entry uses the metric `cellOutputBytes`. Reports contain counts and labels, with no source text, tracebacks or display payloads. Input must be a UTF-8 v4 notebook. The tool reads one complete notebook into memory and validates the structures needed to measure outputs.

### Why not just clear outputs?

[Large saved outputs can make notebooks difficult to open](https://github.com/jupyter/notebook/issues/6077). If you want to strip outputs, [nbstripout](https://github.com/kynan/nbstripout) is a good fit. Notebook Weight is for the earlier decision: **which outputs are expensive, and are they worth keeping?** It never rewrites your file. See the [notebook format](https://nbformat.readthedocs.io/en/latest/format_description.html) for the underlying structure.

[Contributing and development](CONTRIBUTING.md) · [MIT license](LICENSE)
