# 潮汐云｜输入契约 v1
以下输入位于 assets/fixtures/。运行只读 telemetry.json 和 events.json。CSV 用于独立核验，cases.json 只供测试。全部 UTF-8 无 BOM，LF，稳定键序，CSV 首行为所列字段，含逗号、引号或换行的字段包双引号，内部双引号写两次。按列类型还原后逐行与 JSON 等价。所有字段必填，不做隐式类型转换。

## 遥测
telemetry.json 根对象按下列顺序排列。

字段 | 类型及值
---|---
schema_version | 整数 1
dataset_id | 字符串 tide-20261220-v1
seed | uint32 1092101917
dataset_start | 2026-12-20T00:00:00Z
dataset_end | 2026-12-21T00:00:00Z
bucket_minutes | 整数 15
services | 三个对象，字段 service_id、display_name、environment 均为字符串
rows | 下述行对象数组

services 顺序及精确映射为 api-gateway / API 网关 / production，billing / 计费服务 / production，notification / 通知服务 / staging。时刻一律为有效公历 UTC 字符串 YYYY-MM-DDTHH:mm:ssZ，秒 00，分钟 00、15、30 或 45。不得用本地时间替换。

telemetry.csv 列及 JSON 行顺序如下，最后一列对应 JSON 字段 latencies_ms。
- bucket_start,bucket_end 表示左闭右开，二者差 900 秒，完整落在数据集内。
- service_id,environment 必须符合上表。按 bucket_end、service_id 字符串升序。每个 (service_id,bucket_start) 唯一。
- request_count,error_count 均为非负安全整数，失败不超过请求。
- latencies_ms_json 是 JSON 数组文本。原数组每请求一个 1–5000 整数毫秒值，含失败。零请求时错误 0、数组 []。
- 行示例（只讲格式） 2026-12-20T00:00:00Z,2026-12-20T00:15:00Z,billing,production,2,0,"[80,92]"

默认 strict 要求 96×3=288 行全覆盖。仅测试显式 mode='fixture' 可减少行数和覆盖范围，包括业务事件覆盖；元数据、服务表、排序、时间、类型、唯一性及数值约束不放宽。未知模式、缺字段、空行、重复、越界、非法日期、非有限数、样本数不符均拒绝。正式加载失败仅报错供重试，禁止切换模式。纯聚合允许空数组。

## 业务事件与小夹具
events.json 为对象数组，events.csv 同序列 event_id,timestamp,service_id,environment,kind,title,description。全部非空字符串。稳定唯一 ID 用 evt- 前缀，时间在 (dataset_start,dataset_end]，实例环境同遥测，kind 仅 release/config/dependency/maintenance。按 timestamp、event_id 升序。正式数据每实例至少一条，覆盖发布、调整、依赖缓解及恢复检查。示例为虚构记录，绝不参与阈值计算。

    evt-gateway-release,2026-12-20T04:00:00Z,api-gateway,production,release,网关灰度,开始模拟分批切换

cases.json 为对象，datasets 为按用例名索引的 {telemetry,events}，samples 为按用例名索引的延迟数组。含单桶 200/4（200 个样本）、两桶 10/1 与 190/3、零请求、组合筛选、边界事件、无事件、阈值等号及跨级序列。独立数学期望见 tests/expected_results.json，紧凑数字对不直接作为遥测行。

## 时间与指标
游标从数据起点至终点含两端，步长 15 分钟。to=游标，from=max(起点,to−窗口小时数)。环境和服务同时匹配，all 为不限。用 from < bucket_end ≤ to 选桶，业务与派生事件同样用 (from,to]。起点没有完成桶。以桶结束时间分组绘图，错误包含在总量内。

请求与错误分别求和。错误率百分数=100×总错误/总请求，仅显示时四舍五入到两位。比较时用 10000×错误数 ≥ 阈值基点×请求数。合并原始样本副本按数值升序取第 ceil(95N/100) 项，从 1 开始。禁止平均各桶比率或分位。空行集与零请求集都返回请求和错误 0、率及 p95 为 null，分别由 hasRows 和 hasRequests 区分。无行不显示虚假计数。

## 告警账本
每实例从数据起点扫描到游标，之后才截取窗口。错误率警告/严重默认 2%/5%，范围 (0,100]，至多两位小数。p95 默认 450/700 ms，范围 [1,5000] 整数。各对警告严格小于严重，四值一次生效。任一指标达到严重即 critical，否则任一达到警告即 warning，否则 healthy。零请求优先跳过判断，保留状态、最后有效指标和观测时间，标 stale。初始 unknown，未曾观测时间为空。

上一状态 | 新状态 | 唯一事件
---|---|---
unknown 或 healthy | warning 或 critical | trigger，直接进入实际等级
warning | critical | escalate
critical | warning | downgrade
warning 或 critical | healthy | recover，直接恢复

首次健康、同级、无观测均无事件。每实例每桶最多一次。活跃数只计匹配实例截至游标仍为 warning 或 critical 的数量，包括 stale 和窗前触发者。无匹配为 0。

派生记录字段 event_id 为 service_id、bucket_end、transition 用竖线连接，timestamp 为 bucket_end，service_id、environment 同行，kind 固定 alert，transition 见表，previous、current 保存前后状态，severity=current，errorRatePct、p95Ms 为桶实测，matched 为达到至少警告的指标名数组（错误率在前，恢复为空），thresholds 快照依次含 errorWarningPct、errorCriticalPct、p95WarningMs、p95CriticalMs。业务记录不随阈值改变。

## 场景约定
xorshift32 固定上述种子，依次左移13、无符号右移17、左移5，各步与原步输入异或并转 uint32。按行序先生成正常值再覆盖。下列 UTC 为桶起点区间，左闭右开。事件在桶结束才产生。未列指标与其他桶均有请求且低于默认警告线。
- 网关 04:00–04:30 错误率 3–4%，04:30–05:00 ≥6%，05:00–05:15 回到 3–4%。
- 计费 09:00–09:30 p95 500–600ms，09:30–10:00 ≥750ms，之后直接正常。
- 通知 17:00–17:15 两项均达严重，17:15–17:30 零请求，下一桶正常。