# KeSearch MCP

用一个 MCP 连接搜索全网、读取原文、查询个人额度，也可以一次检索多个相关问题。搜索和读取由 Keenable 提供，KeSearch 负责个人密钥、配额和批量结果合并。

[获取个人 API Key](https://search.closeapi.shop/console#tokens) · [安装说明](INSTALL.md) · [客户端使用规则](skills/kesearch/SKILL.md) · [Keenable 官方 MCP](https://docs.keenable.ai/mcp-server)

## 把这段话交给客户端

> 请按 https://raw.githubusercontent.com/huangliujiao/kesearch-mcp/v1.2.0/INSTALL.md 为当前客户端接入 KeSearch 并优先调用。保留现有审批和其他设置。使用本机 KEENRELAY_TOKEN，缺少时引导我在本机填写，不回显。用 get_billing 验证连接。

DSH 默认使用 [v1.2.0 本地桥](INSTALL.md#dsh)，由客户端启动一次，在多轮工具调用之间复用连接。Codex 保持原生 Streamable HTTP，直接连接 **`https://search.closeapi.shop/mcp`**，使用个人 API Key 进行 Bearer 认证。每个客户端只注册一个 `keenrelay`。无需自行部署网关。

## 四个工具

| 工具 | 使用时机 | 返回 |
| --- | --- | --- |
| `search_web_pages` | 搜索一个明确问题 | 按上游顺序返回标题、链接、摘要等 |
| `fetch_page_content` | 获取网页原文或定向提取 | 读取最多 20 个网址，可传 `prompt` |
| `get_billing` | 查看本人用量，参数为 `{}` | 账期、剩余额度、每日和短时限制，免费只读 |
| `batch_search` | 2–5 条共用目标和筛选条件的相关问题 | 去重引用、对应原始排名、每条查询的执行情况 |

## 怎样问得更准

[Keenable 的检索说明](https://docs.keenable.ai/mcp-server)区分了检索与排序。检索只读 `query`，排序结合 `query` 和 `objective`。把完整实体、待核实的事实和必要的版本或时间写入 `query`。用两三句话在 `objective` 中说明已知条件、待确认项和来源偏好。一般先不限域，按需补查一手来源。

首次查询省略 `session_id`，同一任务后续的搜索、批量搜索和读取传回上次的值。它只关联同一任务。追问仍然要写明对象。比如查询 PostgreSQL 的两个耗时指标时，可以共用下列目标。

```json
{
  "queries": [
    "PostgreSQL EXPLAIN ANALYZE buffers documentation",
    "PostgreSQL pg_stat_statements execution time columns"
  ],
  "objective": "我需要用执行计划定位慢查询，并找到统计耗时的字段。优先查找 PostgreSQL 官方手册。"
}
```

批量查询默认使用 pro，沿用上游每条搜索的默认条数和摘要长度，最多合并 50 条。指定 `max_results` 时同时限制每次搜索和最终合并数量。可指定 `snippet_max_length` 为 180–10000。结果中的 `matched_queries` 从 0 开始，`ranks` 记录对应查询中从 1 开始的排名。检查 `partial`、`truncated` 和 `queries`，不要自动重放整批。

回答前逐项核对实体、来源、事实与时间。摘要缺少关键细节时，使用 `fetch_page_content` 的 `prompt` 定向读取原文。证据足够就停止。按需启用深度研究，普通请求不会自动改写或追加搜索。

升级后重新连接以刷新工具清单。初始化建议是否被采纳取决于客户端。可用[检索规则](INSTALL.md#检索规则)同步已有的个人规则，保留原有审批。

## 费用与隐私

个人 Key 共享该账号的配额。搜索按成功的不同查询分别计量，读取按成功页面计量。额度值的单位为 `quota_units`，不代表货币或供应商余额。此项目独立维护，未提供 Keenable 官方账户、账单或上游密钥。

只有你调用工具时才需要连接 KeSearch。站点运营方可以查看 API 查询和网址路径，最多保留 30 天，摘要最多保留 3 天。上游另有自己的数据政策。不要将个人信息、秘密或完整私聊提交给检索工具。详情见[隐私说明](https://search.closeapi.shop/console#privacy)和[上游说明](https://keenable.ai/security)。

## 本地检查

使用 Node.js 20.19 或更高版本。项目无第三方运行依赖，`npm test` 使用合成数据，无需密钥。已在环境中设置 `KEENRELAY_TOKEN` 时，运行 `node bin/kesearch-mcp.mjs --check` 可验证在线四个工具和个人额度接口，不打印余额，也不发起搜索。桥接程序只连接固定的 HTTPS 地址，拒绝跳转，不自动重发请求。

## 连续使用

本地桥随客户端的 stdio 会话运行。让客户端在多次调用之间保留同一进程。每个进程独立管理 HTTPS 连接，默认最多保留 4 条空闲连接，空闲超时为 90 秒，对端可以提前断开。客户端退出时桥接程序会释放连接。无需定时调用工具保活。使用 Node 内置环境代理模式时沿用运行时的网络设置。

每次工具调用都会重新发送授权信息，结果和额度不做本地缓存。更换账号或密钥后重启连接。使用远程 MCP 地址的客户端自行管理连接，不受本地桥设置影响。首次初始化和新开会话仍按客户端协议执行。
