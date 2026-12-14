# 第三方组件与许可

以下第三方文件用于本机 OCR。程序运行时使用仓库中已包含的文件，不依赖在线 CDN。原有的 `Web/vendor/CORE-LICENSE`、`tesseract.min.js.LICENSE.txt` 和 `worker.min.js.LICENSE.txt` 均保留。

## OCR 引擎与语言数据

| 组件 | 本仓库文件 | 来源 | 许可全文 |
| --- | --- | --- | --- |
| Tesseract.js 7.0.0 | `Web/vendor/tesseract.min.js`、`worker.min.js` | [naptha/tesseract.js](https://github.com/naptha/tesseract.js) | [Apache-2.0](LICENSES/tesseract-js-LICENSE.txt) |
| Tesseract.js Core | `Web/vendor/tesseract-core*.wasm.js` | [naptha/tesseract.js-core](https://github.com/naptha/tesseract.js-core) | [Apache-2.0](LICENSES/tesseract-js-core-LICENSE.txt) |
| Tesseract 简体中文与英文识别数据 | `Web/vendor/lang/chi_sim.traineddata.gz`、`eng.traineddata.gz` | [Tesseract tessdata](https://github.com/tesseract-ocr/tessdata)；本包原始下载来源为 `tessdata.projectnaptha.com/4.0.0` | [Apache-2.0](LICENSES/tessdata-LICENSE.txt) |

Tesseract.js 版本来自内置 JavaScript 的版本字段。Core 与模型的具体分发文件以 [vendor-sha256.txt](LICENSES/vendor-sha256.txt) 中的校验值为准；不以当前上游默认分支的版本替代已打包文件的版本。

## 压缩 JavaScript 中的组件

以下组件由原始压缩文件所附的版权摘要识别，完整许可文本另行保留：

| 组件 | 版权方或原始声明 | 官方来源 | 许可全文 |
| --- | --- | --- | --- |
| regenerator-runtime | Copyright (c) 2014-present, Facebook, Inc. | [meta/regenerator](https://github.com/meta/regenerator)（原 `facebook/regenerator`） | [MIT](LICENSES/regenerator-runtime-LICENSE.txt) |
| buffer | Feross Aboukhadijeh and other contributors；包含 Node.js 来源版权段 | [feross/buffer](https://github.com/feross/buffer) | [MIT](LICENSES/buffer-LICENSE.txt) |
| ieee754 | Copyright 2008 Fair Oaks Labs, Inc. | [feross/ieee754](https://github.com/feross/ieee754) | [BSD-3-Clause](LICENSES/ieee754-LICENSE.txt) |
| zlib.js | Copyright (c) 2012 imaya | [imaya/zlib.js](https://github.com/imaya/zlib.js) | [MIT](LICENSES/zlib-js-LICENSE.txt) |

完整许可文本从上述官方仓库读取，文件来源 URL 和上游 Git blob SHA 记录于 [sources.json](LICENSES/sources.json)。这些许可适用于各自第三方组件；本项目原创代码的许可状态见 [README](README.md#许可与第三方组件)。
