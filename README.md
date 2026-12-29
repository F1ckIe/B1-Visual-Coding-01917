# 潮汐云 · 值班交接台

一套中等难度的运维监控 Visual Coding 练习。用三个虚构实例一天的模拟遥测复盘故障。所有时刻均为 UTC，刷新后回到数据末尾并暂停。

## 先运行

把整个案例目录复制到独立位置，在本文件所在目录打开终端。需要 Python 3 和支持 ES 模块的现代浏览器。无需构建、npm、账户或外部接口。

```sh
python -m http.server 8000
```

浏览器打开 [值班交接台](http://localhost:8000/reference/)。只在可信测试环境运行。仅供本机使用时可追加 `--bind 127.0.0.1`，访问 http://127.0.0.1:8000/reference/ 。结束时按 Ctrl+C。直接双击 HTML 会受浏览器对本地模块和数据请求的限制。

**Windows 兼容启动**：部分 Windows 系统把 .mjs 识别为 text/plain。即使 HTTP 返回 200，浏览器也会拒绝执行。若页面一直加载或出现模块类型错误，先用 Ctrl+C 停止上面的服务，再从案例根执行：

```sh
python scripts/serve.py
```

打开 http://127.0.0.1:8000/reference/ 。该脚本只使用 Python 标准库 http.server，限定本机访问，仅为此服务指定 .mjs、CSS 和 JSON 类型，不修改系统设置。Windows Python 3.11.4 和 Edge 的实测采用此命令。建议 Python 3.11 或 3.12。

如果一直加载，请核对工作目录、8000 端口及控制台的模块 MIME 类型。确认 .mjs 返回 JavaScript，且 /assets/fixtures/ 下两个 JSON 可读。文件缺失或损坏时先恢复原文件，再点“重试”。不要为了启动而关闭浏览器安全设置。

## 复盘路径

1. 初始应为 28,514 请求、187 失败、0.66%、293 ms、0 个活跃告警。选择 production 和 API 网关，切至 1h。回放位置从 0 到 96，每格 15 分钟，可用方向键定位。
2. 从第 17 格到第 22 格，观察 04:15 触发、04:45 升级、05:15 降级、05:30 恢复。点“详情”核对阈值和两个读数。切换业务事件只改变时间线。阈值草稿四项同时生效，取消不改已应用值。
3. 全部环境下选择通知服务，第 70 格为 17:30。最新桶无请求，告警仍为严重。窗口合计包含早先有请求的桶。点图或用图下滑块查询单桶。第 71 格直接恢复。
4. 将环境改为 production 并保留通知服务，检查无匹配。重置筛选保留游标和阈值。回到起点时尚无完成桶。从末尾播放会重新开始。1×、2×、4× 分别每 800、400、200 毫秒推进一格。

## 目录与评测隔离

- 独立作答只提供 [委托](REQUIREMENTS.md)、[数据字典](data_dictionary.md) 和 assets/。其中 reference-layout.svg、reference-mobile.svg、status-legend.svg 是布局与状态参考。fixtures/ 含 telemetry 和 events 的 JSON/CSV 双格式及 cases.json。图中示意值不作为预期。
- reference/index.html、styles/、src/ 是参考成品。仅运行 JSON 是数据源。scripts/ 提供生成、审计和清单工具。
- [验收表](RUBRIC.md)、tests/ 下的手算期望、自动测试与[浏览器清单](tests/browser-checklist.md)供评审使用。evidence/ 保存[实测映射](evidence/verification.md)、环境、输出、截图、视图摘要与文件哈希。
- [来源](PROVENANCE.md)和 [LICENSE](LICENSE) 记录权利范围。1.0 版由 F1ckIe 在有权许可范围内按文件授权。代码与配置采用 MIT，原创文档、SVG、合成数据和可授权证据采用 CC BY 4.0。遵守对应许可即可训练、评测、改写、商用和再分发。

## 复核

从案例根运行。网页无需 Node。以下工程测试用 Node 22.20.0 的标准库。浏览器脚本会启动独立临时 Edge 配置和回环服务，默认使用 Windows 标准路径，也可在各命令末尾追加带引号的 Edge 可执行文件路径。截图目录见各自输出。

```sh
node scripts/verify-fixtures.mjs
node --test tests/fixtures.test.mjs tests/metrics.test.mjs tests/alerts.test.mjs tests/state.test.mjs tests/replay.test.mjs
node tests/independent_metrics_check.mjs
node tests/independent_alerts_check.mjs
node tests/skeleton.test.mjs
node tests/components.test.mjs
node tests/browser.test.mjs
node tests/view_digest.mjs
python tests/independent_check.py
node scripts/manifest.mjs --check
```

要验证运行中的 Python 服务，请保持服务在 127.0.0.1:8000 运行，另开终端从案例根执行 `node tests/browser.test.mjs --python`。可在 --python 后追加 Edge 路径。此模式检验 Python 服务标识、16 种资源与正常交互，不启动 Node 文件服务或注入故障。

前两个浏览器脚本隔离应用脚本，只验证骨架和组件。browser.test.mjs 直接访问完整入口，故意制造一次 503 以检查重试。Python 校验建议 3.12，无需 Node，可单独读取原始输入及 evidence/view-digest.json 比较 4,656 个组合。测试成功以退出码 0 为准。核对当前 JS 时还须将 view_digest.mjs 输出与留存 JSON 比较，不能拿新值直接覆盖基准。

生成器默认写 assets/fixtures/，遇同名文件拒绝覆盖。需要重建时运行 `node scripts/generate-fixtures.mjs "独立空目录"`，再运行 `node scripts/verify-fixtures.mjs "同一目录"`，用真实绝对路径替换示意目录。自动测试还会独立生成两份临时数据并与题内文件逐字节哈希比对。

清单工具无参数时输出 UTF-8 清单，按相对路径排序，排除自身输出、.git 和 Python 缓存。仅在正式更新证据后重新生成清单。
