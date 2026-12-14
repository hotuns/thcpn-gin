# Worker 定时扫描与积压处理

## 调度

导出使用独立的 Asynq 服务，沿用 WORKER_CONCURRENCY 和 EXPORT_MAX_CONCURRENT_JOBS。数据处理队列有两个执行位置，供图片扫描和源端同步使用。预警队列有两个执行位置，供用户预警和设备巡检使用。三个服务在同一个 Worker 进程中运行。

| 队列 | 定时任务 ID | 触发频率 |
| --- | --- | --- |
| processing | processing:scan | PROCESSING_POLL_SECONDS，默认 10 秒 |
| alerts | alerts:scan | 每分钟 |
| alerts | device-inspection:scan | 每分钟 |

各定时任务按固定 ID 去重。任务处于等待、执行或重试状态时，后续触发不再排队。进入归档后，下一次触发会重新排队该固定 ID 的空载荷扫描。

升级前先备份 PostgreSQL 和 Redis，确认没有进行中的导出、同步或算法执行，再切换 Worker。旧版使用随机 UUID 的三种无参数扫描由新版 Worker 正常领取并确认完成，当前扫描重新检查到期工作。带业务参数的任务、源端同步和导出任务不走此分支。不要清空 Redis 或整个队列。旧队列排空前不要同时运行新旧 Worker。

## 图片处理

第 74 版迁移增加 processing_scan_progress。每个任务版本分别存储近期查询和历史补查的起点、下次执行时间。近期查询完成后间隔一分钟再查，回看两小时，重启后从记录的起点继续。历史补查每轮最多推进四个任务窗口，单个窗口不超过系统图片查询限制和 30 天。完整补查后间隔 24 小时再开始下一轮，处理更晚补传的图片。

同一轮有多个候选任务时，每个候选最多执行五组图片。达到处理上限或窗口读取失败时保留窗口起点，取消时不推进进度。已有执行记录仍按任务版本和输入组合去重，补查不会重算已有结果。NDVI 配对时依然读取分段边界两侧的容差范围。

## 观察

检查 Worker 日志中的 scan handled，按 type 区分三类扫描，关注 duration_ms 和 failed。obsolete scan ticks acknowledged 记录旧扫描累计处理数量。processing 队列还可能包含源端同步任务，检查积压时应按任务类型计数。

```sql
SELECT historical, count(*), min(next_scan_at), max(updated_at)
FROM processing_scan_progress p
JOIN processing_tasks t ON t.id=p.task_id AND t.current_version=p.task_version
WHERE t.status='active'
GROUP BY historical;
```

回滚应用时可保留进度表，旧 Worker 不读取此表。旧 Worker 仍会定时重复入队，需观察队列增长。
