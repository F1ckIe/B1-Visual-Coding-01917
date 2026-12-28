# 潮汐云 · 值班交接台 1.0 的来源与许可

本题由 AI Agent 根据运维监控类视觉编程任务独立设计并实现。潮汐云、值班情境、需求变更和业务事件均属虚构。题面不引用真实客户记录、个人经历或生产遥测。F1ckIe 是本版本的授权署名，仅就有权许可的部分授权。

文件 | 生成或取证方式 | 许可
---|---|---
REQUIREMENTS.md、data_dictionary.md、RUBRIC.md、README.md、本说明 | 虚构委托的演进、口径、可复现步骤和二元验收条件 | CC BY 4.0
assets/reference-layout.svg、reference-mobile.svg、status-legend.svg | 为本题编排的桌面、移动蓝图和状态符号。仅按名称引用系统字体 | CC BY 4.0
assets/fixtures/ | xorshift32 种子 1092101917 生成 288 行遥测、8 条业务事件及边界小样。JSON 与 CSV 双格式可交叉检查 | CC BY 4.0
tests/expected_results.json、tests/browser-checklist.md | 按公式和状态转换手算的预期、浏览器复核步骤 | CC BY 4.0
.gitattributes、reference/、scripts/、tests/ 中的程序与配置 | 针对本题编写，使用浏览器原生接口和 Node、Python 标准库 | MIT
evidence/ | 参考程序实际页面截图、经路径脱敏的输出、验证报告、摘要与清单。复核摘要和原始日志分列 | CC BY 4.0，仅限可授权部分

## 使用与署名

遵守[分范围许可全文](LICENSE)可训练和评测 AI 模型、改写、商用与再分发。分发代码时保留 MIT 通知。分享文档、素材或衍生作品时请按 CC BY 4.0 署名 F1ckIe，附[来源](https://github.com/F1ckIe/B1-Visual-Coding-01917)、[许可](https://creativecommons.org/licenses/by/4.0/)及修改说明。版本可结合 evidence/sha256sum.txt 识别。

未打包第三方字体、框架、运行时或外部图像。标准许可文本来自 [OSI](https://opensource.org/license/mit) 和 [Creative Commons](https://creativecommons.org/licenses/by/4.0/legalcode.txt)。第三方界面元素和工具自身的权利不转授，事实与原本不受保护的内容不因收录而增加限制。

## 独立性

本题以实例遥测、完整历史告警和 UTC 回放为核心，数据、规则与素材为本题独立制作。核对范围限于己方六项投标记录，本题是其中唯一中标实施项目，未复用其他交付物。未查阅他人未公开作品，不作全平台唯一性声明。
