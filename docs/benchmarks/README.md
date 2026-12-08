# 验收快照归档

这里保存历史测试与实测的 JSON 快照，便于追溯当时的通过数量、环境与未验证项。它们是历史证据，不代表当前分支已重新跑过。

- 生成脚本的默认输出已指向本目录；临时冒烟产物（`*-smoke-results.json`）仍在 `.gitignore` 中忽略。
- 当前分支的自动化门禁以 `npm test`、`clients/windows/build.ps1` 与 `clients/windows/test-ui.ps1` 的实时输出为准。
