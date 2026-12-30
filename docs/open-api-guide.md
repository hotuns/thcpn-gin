# IES Watch 开放 API 接入指南

[在线调试](/api/v1/open/docs) · [下载独立 OpenAPI 文件](/api/v1/open/openapi.yaml)

所有业务接口均为只读 GET。下文路径以 `/api/v1/open` 为前缀。组织获得开放 API 授权后，具备组织管理权限的成员可在[管理 → 开放 API](/open-api)创建密钥。手机从「更多 → 开放 API」进入。完整密钥仅在创建时显示一次，请及时复制并妥善保存。使用 `Authorization: Bearer <组织 API Key>`，不要使用登录令牌或将密钥放在浏览器脚本、URL 或日志里。每个密钥默认每分钟 600 次，以组织实际授权为准。设备解除分配、密钥被撤销或权益过期后不能继续拉取。

开放 API 授权独立于计费开关。管理页可查看组织授权有效期、单密钥频率、密钥上限和每个密钥本月通过认证的请求次数。组织授权与密钥各有有效期，只有两者都有效才能调用。授权到期后仍可查看用量、撤销密钥。已撤销的密钥无法恢复。

## 1. 选择设备和指标

- `/devices`：当前组织直接分配的设备；可按 `device_type`、`status`（平台启用状态，并非在线状态）筛选。展示资产编号 `asset_no`，路径参数 `device_id` 使用返回的 UUID。
- `/devices/{device_id}/nodes`：只列当前网关下的节点，不列历史空序号。每条记录提供查询用的 `device_id` 和 `data_stream_ids`。THCPN 用子设备 ID；LoRaWAN V2 用网关 ID 和该节点的指标 ID。`node_sn` 只代表当前硬件，换机后同一网关、同一序号的历史连续。
- `/devices/{device_id}/data-streams`：启用的数据流、名称、单位和用途。采集指标可返回 `observation`，其中 `standard_code` 是跨设备标准编码，`position`、`depth_cm`、`height_cm` 标识测量位置。`standard_unit` 仅供参考，实际读数沿用 `unit`，未关联的字段不能用 Key 猜测物理量。数值查询使用 `type=telemetry` 的 ID。新接口可用 `data_stream_ids` 传逗号分隔的 UUID，每组最多 64 个，省略则选取全部数值流。多组请分别保存游标。指标目录变更后请重新获取并为新指标建立同步。

## 2. 选对查询方式

- `/devices/{device_id}/latest`：每个指标最近一个有效值及时间，不同指标时间可能不同。默认回查 30 天，可用 `lookback_hours` 调整，受在线历史和系统查询限制。窗口内无值见 `missing_stream_ids`。
- `/devices/{device_id}/runtime`：网关或设备运行状态。V2 节点另传 `node_index`。连接状态未知为 `unknown`，不从电量或时间推算在线。电压、信号、RSSI、SNR 和 SD 卡百分比按设备能力返回，字段缺失不等于零。
- `/devices/{device_id}/telemetry`：兼容原有自适应趋势曲线查询，可能抽样。保存原始数据请使用以下两个接口。

## 3. 历史全量与增量续传

时间用带时区的 RFC 3339；建议用 UTC，时区偏移中的加号在 URL 中写成 `%2B`。示例中的 `API_KEY`、`DEVICE_ID` 和 `STREAM_ID` 请替换为自己的值。

```bash
curl -G "https://ieswatch.com/api/v1/open/devices/$DEVICE_ID/telemetry/raw" \
  -H "Authorization: Bearer $API_KEY" \
  --data-urlencode "data_stream_ids=$STREAM_ID" \
  --data-urlencode "start_time=2026-01-01T00:00:00+08:00" \
  --data-urlencode "end_time=2026-01-02T00:00:00+08:00" \
  --data-urlencode "page_size=1000"
```

- `telemetry/raw`：首次指定 `start_time` 和 `end_time`，含起点不含终点。按采集时间升序返回正式观测范围内的数值点，不抽样、不插值、不返回设备原始报文。计算指标按平台公式计算，非数值、缺失或无法计算的点不会补零。超过单次查询时间上限请分段。
- `telemetry/incremental`：首次只需指定 `start_time`，可带指标列表、页大小及 `overlap_seconds`。服务端固定本轮截止时间。默认每轮回看 86400 秒，可调为 0–604800 秒，且不早于首次起点。按采集时间同步，不是按入库时间订阅；比回看窗口更早的补传或修订，请定期用 `raw` 补拉。
- 每页最多 5000 个点，默认 1000，均受系统每指标条数上限约束。每页扫描有限的时间片，`items` 为空也要检查 `has_more`。下一次请求只传 `cursor=上页的 next_cursor`，不要再传其他参数。游标与密钥、设备、接口和指标集合绑定。

```bash
curl -G "https://ieswatch.com/api/v1/open/devices/$DEVICE_ID/telemetry/incremental" \
  -H "Authorization: Bearer $API_KEY" --data-urlencode "start_time=2026-01-02T00:00:00+08:00"
# 续传或下一轮轮询：CURSOR 为本地已提交的 next_cursor
curl -G "https://ieswatch.com/api/v1/open/devices/$DEVICE_ID/telemetry/incremental" \
  -H "Authorization: Bearer $API_KEY" --data-urlencode "cursor=$CURSOR"
```

先按 `device_id + data_stream_id + ts + sequence` 幂等写入，再与本页游标一起提交。`sequence` 是同一指标同一时刻内的排序序号，不是硬件 ID。`has_more=true` 就继续拉取。为 false 时，全量结束；增量仍返回 `next_cursor`，保存后等待下一轮。出错不推进游标，使用最近成功保存的游标重试。游标失效请从最后成功时间稍早处重建，重叠数据按上述方式去重。

## 4. 图片、静态箱碳汇站和导出文件

- `/devices/{device_id}/media`：按时间和类型分页获取图片等媒体，预览地址短期有效。原图通过返回的 `download_url` 带密钥请求，再使用临时地址下载，不能把 API Key 转发给文件存储服务。
- 静态箱碳汇站仍使用专用接口 `carbon/overview`、`carbon/flux`、`carbon/periods` 和 `carbon/period`，按节点、地块及周期取通量与原始采样。数值流游标不适用于这些接口或图片。
- `/exports/{export_job_id}/download`：仅下载同组织已完成且未过期的文件，不创建任务。原图及导出文件下载按组织权益与流量额度执行。

## 5. 错误处理

400 检查参数、时间和游标；401 检查密钥；403 检查权益；404 检查组织归属；409 检查数据边界或文件状态；429 延后重试。数据源异常或无法确认完整性时，不要跳过失败页。持续失败请提供 `request_id`，不要提供密钥。
