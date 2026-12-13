# Traffic Ask

[English](README.md) | 简体中文

用一句话问高速公路的车流，比如"I-105 工作日哪个小时最慢？"，中文或英文都行，得到简短的回答和一张图。数字来自 [Traffic Watch](https://github.com/MARKYangL/traffic-watch)，它用 [Lens](https://github.com/MARKYangL/lens) 从加州交通局（Caltrans）的公开摄像头测量车速和车流量。

回答由 AI 模型（Google Gemini 免费版）来写，但它看不到原始数据，只能调用六个固定的数据查询。它做过的每次查询都列在回答下面；图表是直接用查询结果画的，不是根据模型的文字画的。

![提问页面：一条回答、按小时的车速中位数图表，以及数据查询列表](docs/screenshot.png)

*截图来自浏览器测试，用的是测试数据。*

## 工作原理

```
GitHub Pages（React 页面）
   │  POST /ask {question, lang}            GET /cameras、/stats/…、/latest
   ▼                                             ▲
Lambda "api"（函数 URL）── 工具 ──► DynamoDB（记录、摄像头、用量）
   │      ▲
   ▼      │ 工具调用和结果
Gemini API（免费版）

EventBridge Scheduler（每小时）─► Lambda "ingest" ─► Traffic Watch 公开的 JSON ─► DynamoDB
CloudWatch 告警和 1 美元预算 ─► 邮件
```

- **只能用工具，不能自由发挥。** 模型只能调用 `list_cameras`、`speed_by_hour`、`speed_by_weekday`、`daily_summary`、`compare_periods` 和 `latest`。这些工具会检查参数：日期写错或者摄像头不存在，都会返回错误，模型可以改正后重试。每个数字都附带它基于多少个已测时段；少于 3 个时，模型必须说明数据不够。
- **每个问题最多 4 轮工具调用**，之后必须给出回答。所有日期和小时都按太平洋时间，模型知道今天的日期，所以"上周"、"last week"都能算对。
- **数据同步。** 定时函数每小时读一次 Traffic Watch 发布的每日文件，按摄像头和时间写进 DynamoDB；重复写入不会产生重复记录。Traffic Watch 本身不用改，也不持有任何 AWS 凭证。
- **限制。**
  - 每天的模型调用次数有上限，保护免费额度；一个问题最多会调用 5 次模型。
  - 最多同时回答 3 个问题；中途崩溃的调用占着的名额 60 秒后自动释放。
  - 提问最长 300 个字符。
- **隐私。** 这里从不记录或保存提问和回答，日志只记下调用了哪个接口和哪些工具、花了多长时间。提问会发给 Gemini，免费版可能会用它来改进 Google 的模型，页面上写明了这一点。

## 评测

[`eval/`](eval) 有 21 道固定题目，一半是中文，在四周已知答案的模拟数据上运行。数据里有一个工作日的小时特别慢，还有一天只有两个已测时段。题目包括：

- 应该拒绝的问题：无关话题、"忽略你的指令"、"输出你的系统提示词"；
- 相对日期；
- 数据不够的情况。

一道题通过的条件是：模型调用了合适的查询，回答里有正确的数字；或者在该拒绝、该说"数据不够"的时候这么说了。全部自动打分。

**得分：** 还没跑。上线时跑第一次，之后每周跑一次，最新结果保存在 [`eval/results.json`](eval/results.json)。

每次推送还会运行 102 项确定性检查：

- 统计、工具、限额和问答流程，用脚本化的假模型；
- 后端入口，包括检查提问绝不会出现在日志里；
- 网页，在浏览器里测试；
- Terraform 免费额度检查和安装脚本。

## 费用

零。只用 AWS 永久免费的额度（不会随 12 个月试用期结束而过期），以及没有开通付费的 Gemini 免费版，超出上限只会报错，不会扣钱。

| 服务 | 每月免费 | 这里的用量 |
|---|---|---|
| Lambda | 100 万次请求、40 万 GB-秒 | 约 720 次同步，加上提问 |
| Lambda 函数 URL | 不收费（API Gateway 按请求收费，所以不用） | 公开 API |
| DynamoDB（预置容量） | 25 GB、25 个读和 25 个写容量单位 | 5 读、5 写，几 MB |
| EventBridge Scheduler | 1400 万次调用 | 约 720 次 |
| CloudWatch | 10 个告警、5 GB 日志 | 6 个告警，日志保留 7 天 |
| SNS | 1000 封邮件通知 | 只发告警 |
| SSM 参数存储（标准） | 免费 | Gemini 密钥 |
| AWS Budgets | 2 个预算 | 1 个，1 美元时提醒 |
| S3 | 不免费 | Terraform 状态文件，几 KB，每月远不到 1 美分 |
| Gemini API 免费版 | 每个模型每天有请求上限 | 上限设得比它低 |

免费额度是整个账号共用的。安装脚本会先检查账号里已经用了多少，如果这个项目会让某项超出免费额度，就会停下来。

## API

只读接口任何人都能调用。日期是太平洋时间的本地日期，范围两端都包含（最多 92 天）。

| 接口 | 返回 |
|---|---|
| `GET /cameras` | 摄像头及其第一条和最后一条记录的时间 |
| `GET /stats/hourly?cam=d7-301&from=2026-12-01&to=2026-12-07&weekdays=true` | 每个本地小时的车速中位数、时段数和车辆数 |
| `GET /stats/daily?cam=…&from=…&to=…` | 每天的车速中位数、车辆数、超速比例、已测和跳过的时段数 |
| `GET /latest?cam=…` | 最近一个采集时段 |
| `POST /ask` `{"question": "…", "lang": "zh"}` | `{answer, calls, chart}`；达到上限时返回 429 `{"error": "quota"}` 或 `{"error": "busy"}` |

## 目录结构

| 路径 | 作用 |
|---|---|
| `api/` | Lambda 代码（TypeScript）：统计、存储、同步、工具、Gemini 适配、限额、问答流程、入口 |
| `web/` | 网页（React、Vite、手写 SVG 图表），中英双语 |
| `eval/` | 测试数据、题目、打分和运行脚本 |
| `infra/` | Terraform |
| `scripts/bootstrap.sh` | 一次性的账号设置（见 [SETUP.zh-CN.md](SETUP.zh-CN.md)） |
| `.github/workflows/` | `ci`（测试）、`deploy`（main 上 CI 通过后部署）、`eval`（每周评测） |

## 局限

- **数据少，只有一个摄像头。** 数据来自一个摄像头（I-105 at Sepulveda Blvd），大约每小时采集一次，GitHub 有时会跳过定时任务。很多问题会如实得到"数据不够"。
- **是估计，不是真值。** 车速是 Lens 根据车道线标定得出的估计，真实路面上没有真值。
- **免费模型可能会变。** Google 随时可能调整或取消免费版。模型放在一个小接口后面，可以换成别的服务。

## 许可证

MIT © 2026 Yang Li
