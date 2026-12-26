# KeSearch MCP

用一个 MCP 连接搜索全网、读取原文、查询个人额度，也可以一次检索多个相关问题。搜索和读取由 Keenable 提供，KeSearch 负责个人密钥、配额和批量结果合并。

[获取个人 API Key](https://search.closeapi.shop/console#tokens) · [安装说明](INSTALL.md) · [客户端使用规则](skills/kesearch/SKILL.md) · [Keenable 官方 MCP](https://docs.keenable.ai/mcp-server)

## 把这段话交给客户端

> 请按 https://raw.githubusercontent.com/huangliujiao/kesearch-mcp/v1.0.0/INSTALL.md 为当前客户端接入 KeSearch 并优先调用。使用本机 KEENRELAY_TOKEN，缺少时引导我在本机填写，不回显。用 get_billing 验证连接。

支持远程 MCP 的客户端直接连接 **`https://search.closeapi.shop/mcp`**，使用个人 API Key 进行 Bearer 认证。此仓库提供同一服务的本地 stdio 桥，供仅支持本地进程的客户端使用。只需注册一个名为 `keenrelay` 的服务。无需运行独立数据库或自行部署网关。

## 四个工具

| 工具 | 使用时机 | 返回 |
| --- | --- | --- |
| `search_web_pages` | 搜索一个明确问题 | 按上游顺序返回标题、链接、摘要等 |
| `fetch_page_content` | 获取网页原文或定向提取 | 读取最多 20 个网址，可传 `prompt` |
| `get_billing` | 查看本人用量，参数为 `{}` | 账期、剩余额度、每日和短时限制，免费只读 |
| `batch_search` | 2–5 条共用目标和筛选条件的相关问题 | 去重引用、对应原始排名、每条查询的执行情况 |

每次搜索用 `objective` 写两三句目标和来源要求。首次查询省略 `session_id`，在同一任务后续的搜索、批量搜索和读取中传回上次的值。任务标识不保存对话，也不会代替身份验证。

```json
{
  "queries": [
    "PostgreSQL EXPLAIN ANALYZE buffers documentation",
    "PostgreSQL pg_stat_statements execution time columns"
  ],
  "objective": "我需要用执行计划定位慢查询，并找到统计耗时的字段。优先查找 PostgreSQL 官方手册。",
  "site": "postgresql.org"
}
```

批量查询默认使用 pro，沿用上游每条搜索的默认条数和摘要长度，最多合并 50 条。指定 `max_results` 时同时限制每次搜索和最终合并数量。可指定 `snippet_max_length` 为 180–10000。结果中的 `matched_queries` 从 0 开始，`ranks` 记录对应查询中从 1 开始的排名。检查 `partial`、`truncated` 和 `queries`，不要自动重放整批。

## 费用与隐私

个人 Key 共享该账号的配额。搜索按成功的不同查询分别计量，读取按成功页面计量。额度值的单位为 `quota_units`，不代表货币或供应商余额。此项目独立维护，未提供 Keenable 官方账户、账单或上游密钥。

只有你调用工具时才需要连接 KeSearch。站点运营方可以查看 API 查询和网址路径，最多保留 30 天，摘要最多保留 3 天。上游另有自己的数据政策。不要将个人信息、秘密或完整私聊提交给检索工具。详情见[隐私说明](https://search.closeapi.shop/console#privacy)和[上游说明](https://keenable.ai/security)。

## 本地检查

使用 Node.js 20.19 或更高版本。项目无第三方运行依赖，`npm test` 使用合成数据，无需密钥。已在环境中设置 `KEENRELAY_TOKEN` 时，运行 `node bin/kesearch-mcp.mjs --check` 可验证在线四个工具和个人额度接口，不打印余额，也不发起搜索。桥接程序只连接固定的 HTTPS 地址，拒绝跳转，不自动重发请求。
