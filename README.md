# 大量子 · 群体投票

刘慈欣的《超新星纪元》中，超新星的辐射导致地球上只留下13岁以下的孩子，大人们留下了超级计算机 “大量子” ，能够收集四亿多孩子的每一条发言，并将其归纳为几个“虚拟公民”的意见，实现了真正的全民大会，甚至借此拯救了危难中的国家。

现在，随着AI技术的进步，身边每一次集体投票亦不应限于机械的选择。

**提出一个会议主题（团建意向，选举投票……任何需要集体商量的事），不再有固定的选项，AI 将实时整理所有参与者的回答，并将其归纳为几个漂浮的意见泡**，如同小说中的虚拟公民一般。每个意见泡后面相关的一条条详细发言都可以点开查看。

**参与者无需登录、注册或填写姓名，只需手机扫码，或者打开参会链接即可发言。**

**每个人的意见都能够被看见，每个人的意见都应该被看见。**

> **第一个议题对所有参与者开放：你希望现在的“大量子”做出哪些改进？**

[参加公开意见征集](https://quarter-therapy-benz-assume.trycloudflare.com/p/5oHx6X2MHyYDQnHqtb-U3JOw)，或扫描下方二维码。在参与页底部点 **Demo** 可先体验 50 人团建示例。

![扫码参加公开意见征集](docs/images/join.png)

该入口由主持人电脑通过 Cloudflare 临时隧道提供。主机离线或隧道重开后，原地址和二维码可能失效。

## 团建演示

![50 人团建演示的意见泡](docs/images/overview.png)

![徒步选项的需求、建议和成员原话](docs/images/details.png)

![其他表态](docs/images/preferences.png)

![团建演示的发言档案](docs/images/speeches.png)

## 在自己的电脑上主持会议

首次启动只会看到内置的 50 人团建 Demo，打开示例即可查看意见泡和成员原话。README 顶部的链接和二维码通往作者正在主持的公开征集。克隆项目后，你创建的会议、参与链接和发言记录都由自己的电脑管理。体验内置 Demo 无需 API key，新会议的 AI 归纳需要配置自己的密钥。

桌面主持端使用 Windows、Python 3.10 或更高版本和 Microsoft Edge WebView2 Runtime。手机参与者只需浏览器。下载项目后，在项目目录中打开 PowerShell，安装依赖。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

### 配置 DeepSeek

在**主持人电脑**配置密钥。打开 DeepSeek 开放平台，创建 API key，并确保账户有可用额度。[DeepSeek API 密钥](https://platform.deepseek.com/api_keys) · [官方调用文档](https://api-docs.deepseek.com/)

| 配置项 | 在哪里设置 | 用途 |
| --- | --- | --- |
| API key（必填） | Windows「编辑账户的环境变量」→「用户变量」→「新建」，变量名填 `DEEPSEEK_API_KEY`，值填自己的密钥 | 主持端调用 DeepSeek。保存后重新打开终端和应用 |
| API key 文件（另一种方式） | 在资源管理器打开 `%LOCALAPPDATA%`，创建 `QuantumVote` 文件夹，在其中新建纯文本文件 `deepseek.key`，只写一行密钥 | 未设置上述环境变量时读取。确保文件名没有额外的 `.txt` 后缀 |
| 模型（可选） | 用户环境变量 `DEEPSEEK_MODEL` | 默认 `deepseek-flash`。更换时选择账户可用且支持 JSON 输出的聊天模型 |
| API 地址 | 程序已配置 `https://api.deepseek.com/chat/completions` | 使用官方服务时无需填写 |

密钥只用于主持端发起请求，请保存在自己的电脑上。每轮归纳会将会议主题和成员的最新发言发送给 DeepSeek。会议记录和归纳结果保存在主持人项目目录下的 SQLite 数据库中。

### 启动与参与

1. 双击 **启动大量子.cmd**，或在项目目录运行 `.\.venv\Scripts\python.exe app.py`。
2. 点 **会议管理 → 新建会议**，输入讨论主题。同一局域网的参与者可以直接扫描 **邀请参与** 中的二维码。
3. 异地参会时，在主持机上安装 `cloudflared`，确保可从 PATH 运行，再点 **开启异地参与**。界面显示 **异地参与 · 公网链接** 后即可分享二维码或链接。会议期间保持主机联网、唤醒及程序运行。[Cloudflare 临时隧道说明](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
4. 扫码后即可看本场各选项的占比。提交发言后，可点球查看需求和成员原话。同一浏览器可更新自己的发言，系统按最新版本计票。换浏览器或清除 Cookie 可能会被视为另一位成员。
