# 设置说明

[English](SETUP.md) | 简体中文

账号所有者只需要做一次，大约 15 分钟。之后每次推送到 `main` 都会自动测试和部署。

## 1. GitHub

1. 新建公开仓库 `MARKYangL/traffic-ask`，把代码推送到 `main`。
2. **Settings > Pages > Build and deployment > Source 选 GitHub Actions。**

## 2. AWS（CloudShell，免费）

1. 登录 AWS 控制台，区域选 **US West (Oregon) us-west-2**，打开 **CloudShell**（顶部的 `>_` 图标）。
2. 运行：
   ```bash
   git clone https://github.com/MARKYangL/traffic-ask.git && bash traffic-ask/scripts/bootstrap.sh
   ```
3. 脚本会先检查账号已经用了多少免费额度（DynamoDB 容量、告警、预算）。如果这个项目会让某一项超出免费额度，它会停下来说明原因，什么都不创建。
4. 最后它会打印两行：`AWS_DEPLOY_ROLE=…` 和 `TF_STATE_BUCKET=…`，留着第 4 步用。

## 3. Gemini（Google AI Studio）

1. 打开 [Google AI Studio](https://aistudio.google.com/)，用任意 Google 账号登录，选 **Get API key > Create API key**。
2. **不要开通付费（billing）。** 不开通付费的话，超出免费额度只会报错，不会扣钱。
3. 在 AI Studio 里查一下 Flash-Lite 模型的**每日请求上限（RPD）**，并记下它显示的模型名称。

## 4. 仓库的 Secrets 和 Variables

在 **Settings > Secrets and variables > Actions** 里添加：

| 名称 | 类型 | 值 |
|---|---|---|
| `AWS_DEPLOY_ROLE` | secret | 第 2 步打印的值 |
| `TF_STATE_BUCKET` | secret | 第 2 步打印的值 |
| `GEMINI_API_KEY` | secret | 第 3 步创建的密钥 |
| `ALERT_EMAIL` | secret | 接收告警和预算提醒的邮箱（只保存在 secret 里） |
| `GEMINI_MODEL` | variable | 第 3 步记下的 Flash-Lite 模型名称（默认 `gemini-flash-lite-latest`） |
| `DEPLOY` | variable | `true`：打开自动部署（最后再加） |
| `DAILY_MODEL_CALLS` | variable | 第 3 步的每日上限减 120，给每周评测留出余量（默认 200） |

## 5. 第一次部署

1. **Actions > deploy > Run workflow**，勾选 **backfill**，加载 Traffic Watch 的全部数据。
2. AWS 会给 `ALERT_EMAIL` 发一封 **"Subscription Confirmation"** 邮件，点里面的链接，否则收不到告警。
3. **Actions > eval > Run workflow**，跑一次评测（23 道题，几分钟）。

## 确认没有花钱

在 AWS 控制台的 **Billing > Bills** 里，当月应该显示 $0.00（或者 S3 状态文件产生的不到 1 美分）。如果花费超过 1 美元，预算会给 `ALERT_EMAIL` 发邮件。
