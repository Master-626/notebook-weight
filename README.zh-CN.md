# Notebook Weight · 找出让笔记本变大的那个单元格

有时值得保留的是一张图，不值得保留的是几千行调试输出。Notebook Weight 按单元格列出保存输出的体积，让你在提交前决定保留什么，不会清空或改写笔记本。

[打开交互演示](https://master-626.github.io/notebook-weight/) · [下载单文件离线版](https://github.com/Master-626/notebook-weight/releases/download/v0.1.0/notebook-weight.html) · [English](README.md)

![内置示例的实际分析结果：第 3 个单元格的 PNG 输出居首](docs/preview.png)

**不用安装 Jupyter。** 在浏览器打开演示，可直接看样例，或选取自己的 `.ipynb`。也可以下载 HTML 后双击，断网使用。浏览器版单文件上限为 32 MiB；更大的笔记本请用命令行。两种方式都在本机解析，不会上传笔记本，不执行单元格，也不渲染笔记本里的 HTML。

### 命令行上手

需要 Node.js 22+ 和 Git；无需安装 npm 依赖。

```sh
git clone --depth 1 https://github.com/Master-626/notebook-weight.git
cd notebook-weight
node bin/notebook-weight.mjs examples/demo.ipynb
```

[样例笔记本](examples/demo.ipynb)只有 8 个读数，实际文件为 **21,815 字节**。保存输出的紧凑体积共 **19,881 字节**，其中 **19,500 字节**来自第 **3** 个单元格的 PNG 图。这里的序号是从 1 开始的单元格位置，不是执行次数。

| 你想做什么 | 在仓库目录运行 |
| --- | --- |
| 只看最重的三个单元格 | `node bin/notebook-weight.mjs --top 3 analysis.ipynb` |
| 给脚本读取结果 | `node bin/notebook-weight.mjs --json analysis.ipynb` |
| 保存输出超过 1 MB 时让 CI 失败 | `node bin/notebook-weight.mjs --markdown --max-output-bytes 1000000 analysis.ipynb` |
| 将每个单元格的保存输出限制在 250 kB | `node bin/notebook-weight.mjs --max-cell-output-bytes 250000 analysis.ipynb` |

`--max-file-bytes N` 检查原始文件大小。三种预算可以同时使用，单位均为非负整数**字节**。单元格预算检查保存输出总量最大的单元格，即使使用 `--top 0` 只看汇总也会检查。没有保存输出时，该值为零。JSON 报告中的对应预算指标为 `cellOutputBytes`。

退出码 **0** 表示通过（等于上限也通过），**1** 表示超限（仍会输出报告），**2** 表示输入或参数出错。用 `-` 从标准输入读入。[英文说明有可复制的 GitHub Actions 步骤](README.md#three-ways-to-use-it)。

### 三种体积，不要混算

- **文件体积**是磁盘上的准确字节数，包括源码、空白、附件、元数据等。
- **输出体积**是每个代码单元格输出对象转为紧凑 JSON 后的 UTF-8 字节数之和，包括日志和异常回溯，不含外层数组的括号和分隔符。不能从文件体积直接减去这个数来推算源码大小。
- **MIME 体积**只统计富输出中各 MIME 值的紧凑 JSON 大小。PNG 按保存的 base64 字符串计数，不是解码后图片的体积。

如果文件很大但输出很小，应再检查 Markdown 附件、源码和元数据。工具支持 UTF-8 编码的 v4 笔记本，整份读入内存，不是完整的格式校验器。报告展示计数和标签，不展示源码、日志或图像内容。

[贡献指南](CONTRIBUTING.md) · [MIT 许可](LICENSE)
