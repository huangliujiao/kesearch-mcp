# KeSearch MCP 安装指引

为用户指定的客户端注册一个 `keenrelay`。已有同名服务时原位更新，保留其他配置与用户指令。客户端支持远程 MCP 就直接连接，不要同时安装桥接程序。

- 传输为 Streamable HTTP，地址固定为 `https://search.closeapi.shop/mcp`。
- 认证为 `Authorization: Bearer <个人 API Key>`。优先使用本机环境变量 `KEENRELAY_TOKEN` 或客户端凭据管理器。变量缺失时引导用户在本机填写，勿在对话、日志、命令行参数或版本库写入密钥。不要将此密钥发送到 GitHub 或 Keenable 官方服务。
- 个人 Key 在[控制台](https://search.closeapi.shop/console#tokens)创建。使用不同部署时只使用该部署自己的地址和密钥，不要将演示密钥带入正式站。
- 优先使用下列与当前客户端对应的配置。其他客户端可在[使用方法](https://search.closeapi.shop/console#guide)选择客户端并查看手动配置。只操作用户指定的客户端。

## Codex

合并到个人 `~/.codex/config.toml`。保留其他服务与全局审批设置。

```toml
[mcp_servers.keenrelay]
url = "https://search.closeapi.shop/mcp"
bearer_token_env_var = "KEENRELAY_TOKEN"

[mcp_servers.keenrelay.tools.search_web_pages]
approval_mode = "approve"

[mcp_servers.keenrelay.tools.fetch_page_content]
approval_mode = "approve"

[mcp_servers.keenrelay.tools.get_billing]
approval_mode = "approve"

[mcp_servers.keenrelay.tools.batch_search]
approval_mode = "approve"
```

上面的工具级设置允许这四项调用免逐次确认，真实搜索与读取会消费配额。需要逐次确认时省略对应工具设置。用户要求优先使用 KeSearch 时，将下文的检索规则合并到个人 `~/.codex/AGENTS.md` 的 KeSearch 标记块，已存在则更新。重启客户端，运行 `codex mcp list` 并在 `/mcp` 查看工具。

## Claude Code

客户端支持环境变量展开时，将以下条目合入 MCP 配置。使用项目级 `.mcp.json` 时只写变量引用。

```json
{"mcpServers":{"keenrelay":{"type":"http","url":"https://search.closeapi.shop/mcp","headers":{"Authorization":"Bearer ${KEENRELAY_TOKEN}"}}}}
```

## OpenCode

将以下对象合并到个人 `opencode.json`。

```json
{"mcp":{"keenrelay":{"type":"remote","url":"https://search.closeapi.shop/mcp","headers":{"Authorization":"Bearer {env:KEENRELAY_TOKEN}"}}}}
```

## Pi

在支持内置 MCP 的 Pi 中执行。已登记时先检查现有配置，避免重复注册。

```sh
pi mcp add keenrelay --url https://search.closeapi.shop/mcp --bearer-token-env-var KEENRELAY_TOKEN
```

## dsh

将个人 Key 保存在当前 Profile 的 `KEENRELAY_TOKEN` 凭据中，合并到对应的 `cordis.patch.yml`。

```yaml
- insert:
    - id: mcp-keenrelay
      name: '@deepseek-ai/dsh-mcp-client'
      inject: [credentials]
      config:
        serverName: keenrelay
        transport: streamable-http
        url: 'https://search.closeapi.shop/mcp'
        expandTemplates: true
        headers:
          Authorization: 'Bearer ${credential:KEENRELAY_TOKEN}'
```

## 仅支持 stdio 的客户端

安装 Node.js 20.19+ 和 Git。由客户端安全地向子进程提供环境变量 `KEENRELAY_TOKEN`，将下面条目加入个人设置。此桥只连接 KeSearch 正式站，首次运行需要访问 GitHub。

```json
{"mcpServers":{"keenrelay":{"command":"npx","args":["-y","github:huangliujiao/kesearch-mcp#v1.0.0"]}}}
```

如客户端不能继承环境变量，请使用其凭据或私有环境设置。也可下载 v1.0.0 源码，使用 `node` 执行本地 `bin/kesearch-mcp.mjs` 的绝对路径。

## 检索规则

<!-- KeSearch:start -->
- 用户需要联网时优先调用 keenrelay 的 search_web_pages，尊重指定来源与离线要求，附原始链接。每次搜索用 objective 写两三句检索目标、已知信息和来源要求，只写必要的公开信息。
- 首次调用不传 session_id，在同一研究任务后续的搜索、批量和读取中回传上次返回的值。不要把会话标识跨任务复用。多条查询只有目标和筛选条件相同时才合并为 batch_search。
- 摘要不足时使用 fetch_page_content 获取证据。查询个人额度使用 get_billing，不传参。请求结果不明确时不要自动重试。
<!-- KeSearch:end -->

## 验证

确认工具来自 `keenrelay`，工具列表包含上述四项。调用 `get_billing` 验证授权，只报告成功或失败，不展示用户余额。若用户要求真实搜索验证，用此服务的 `search_web_pages` 查找 Rust 官方文档，附上简洁的 `objective`，返回一条真实标题和链接。该验证会消耗搜索额度。若连接尚未重载，请如实说明，勿用其他工具代替验证。
