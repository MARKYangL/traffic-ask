# 设置说明

[English](SETUP.md) | 简体中文

账号所有者只需要做一次，大约 10 分钟，全程不用绑卡。之后每次推送到 `main` 都会自动测试和部署。

## 1. GitHub Pages

在仓库的 **Settings > Pages > Build and deployment > Source 选 GitHub Actions**。

## 2. Cloudflare（免费计划，不用绑卡）

1. 在 [dash.cloudflare.com](https://dash.cloudflare.com/sign-up) 用邮箱注册并验证。
2. 打开一次 **Workers & Pages**。如果它让你选一个 `workers.dev` 子域名，就选一个（API 的地址会是 `traffic-ask.<子域名>.workers.dev`）。
3. 记下你的 **Account ID**：在 Workers & Pages 概览页的右侧（或者浏览器地址栏里 `dash.cloudflare.com/` 后面那一串）。
4. 创建 API token：**My Profile > API Tokens > Create Token**，选 **Edit Cloudflare Workers** 模板，再**添加**一项权限 **Account > D1 > Edit**。*Account Resources* 里选你的账号。创建后复制 token（只显示一次）。

## 3. Gemini（Google AI Studio）

在 [Google AI Studio](https://aistudio.google.com/) 创建密钥，不要开通付费；记下 Flash-Lite 模型的名称和每日请求上限（RPD）。

## 4. 仓库的 Secrets 和 Variables

在 **Settings > Secrets and variables > Actions** 里添加：

| 名称 | 类型 | 值 |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | 第 2 步的 token |
| `CLOUDFLARE_ACCOUNT_ID` | secret | 第 2 步的 Account ID |
| `GEMINI_API_KEY` | secret | 第 3 步的密钥 |
| `GEMINI_MODEL` | variable | 第 3 步记下的 Flash-Lite 模型名称（默认 `gemini-flash-lite-latest`） |
| `DAILY_MODEL_CALLS` | variable | 第 3 步的每日上限减 120，给每周评测留出余量（默认 200） |
| `DEPLOY` | variable | `true`：打开自动部署和每日健康检查（最后再加） |

## 5. 第一次部署

1. **Actions > deploy > Run workflow**，勾选 **backfill**：它会创建数据库、部署 Worker，并加载 Traffic Watch 的全部数据。
2. **Actions > eval > Run workflow**，跑一次评测（23 道题，几分钟）。

如果每日的 **health** 检查失败（API 挂了，或者数据落后于 Traffic Watch），GitHub 会发邮件告诉你。
