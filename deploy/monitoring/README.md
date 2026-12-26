# 独立健康监控

在与面板分开的主机上运行 `monitor.py`。它只需要 Python 3.10 或更高版本。开启直连探测时还需安装 PostgreSQL 客户端并确保 `psql` 在 PATH 中。监控端直接调用独立的 HTTPS Webhook，故障和待发通知保存在本机。面板队列中断时，通知仍可发送。

## 部署到 Linux

以 root 身份在本目录执行以下命令。每个站点使用独立的配置、状态文件和单个服务进程。

```sh
id -u xboard-monitor >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/xboard-monitor --shell /usr/sbin/nologin xboard-monitor
install -d -m 0755 /opt/xboard-monitor
install -d -m 0750 -g xboard-monitor /etc/xboard-monitor
install -m 0644 monitor.py /opt/xboard-monitor/
install -m 0644 xboard-monitor.service /etc/systemd/system/
test -f /etc/xboard-monitor/monitor.env || install -m 0600 .env.example /etc/xboard-monitor/monitor.env
```

编辑 `/etc/xboard-monitor/monitor.env`。先填入站点标识 `MONITOR_SITE`、公开站点根地址 `MONITOR_BASE_URL` 和独立接收地址 `MONITOR_WEBHOOK_URL`。请使用能接受下述 JSON 并直接返回 2xx 的接收服务。接收端和状态文件应放在面板的故障范围之外。监控端拒绝跟随重定向。

可选的数据库直连探测通过私网执行 `SELECT 1`。使用只需连接目标库的专用账户，限制允许连接的来源。设置 `MONITOR_POSTGRES=1`，根据实际环境填写模板中的 PG 参数，安装受信任的 CA 证书，确认数据库证书与主机名相符。将连接信息写入 `PGPASSFILE` 指定的文件，格式为 `主机:端口:数据库:用户名:密码`，文件属主为 `xboard-monitor`，权限为 0600。无私网连接时保留 0，无需配置 PG 参数。

```sh
systemctl daemon-reload
systemctl enable --now xboard-monitor
journalctl -u xboard-monitor -f
```

每次修改配置后执行 `systemctl restart xboard-monitor`。检查日志中的 `live`、`ready`、`postgres`、`pending`，其中 `postgres=null` 表示未直连。若长时间没有日志，检查监控服务和状态目录的写权限。健康接口需要经网关原样转发，禁用代理缓存。

## 规则与通知

每 30 秒并行检查一次，单次探测限时 3 秒。存活检查验证 `GET /api/v1/health` 返回的 `data.service` 和 `data.status`。就绪检查验证 `GET /api/v1/ready` 直接返回的 `service` 和 `status`，该接口在 2 秒内通过应用连接池执行数据库查询。首次健康仅建立基线，连续 3 次失败打开故障，持续期间每 30 分钟提醒，连续 2 次成功后发送一次恢复通知。

| check | 触发条件 | 首先排查 |
| --- | --- | --- |
| api | 存活探测失败 | 域名、证书、反向代理和 API 服务 |
| postgres | 独立连接或查询失败 | 监控主机到数据库的网络、凭据与数据库服务 |
| readiness | 就绪持续失败，且没有已打开的 API 或数据库故障覆盖本次异常 | 应用连接池、应用到数据库的网络及数据库可用性 |

存活和就绪均无响应且未启用直连时，仅报告 API 不可达。直连与就绪同时失败时合并为数据库探测告警。启用直连后，API 和直连均失败会产生两个独立事件。已打开的就绪故障需等 API 可以回答后才能确认恢复。

就绪失败次数独立累计。若 API 存活或数据库直连结果交替变化，但就绪始终失败，第 3 次采样仍会发出就绪告警。已有 API 或数据库告警覆盖故障时，不额外发送就绪告警。存活与就绪连续 2 次都成功才确认就绪恢复。

```json
{
  "id": "xboard-prod:postgres:1800000000:opened:1800000060",
  "site": "xboard-prod",
  "check": "postgres",
  "event": "opened",
  "at": 1800000060,
  "started_at": 1800000000,
  "duration_seconds": 60,
  "checks": {"live": true, "ready": false, "postgres": false}
}
```

事件取 `opened`、`reminder`、`recovered`。时间为 Unix 秒。每轮按发生顺序投递最多 10 条，每次限时 8 秒。投递失败会保留队列，下轮从第一条未确认的事件重试。接收端按 `id` 或 HTTP 头 `Idempotency-Key` 去重。进程重启后读取原有状态，避免重复打开故障。监控状态与日志不包含连接字符串或通知凭据。

## 故障演练

在隔离站点使用专用接收端。先确认日志中的基线正常且 `pending=0`。

1. 停止测试 API，保留数据库。观察连续三次失败后仅收到 `api` 事件，直连仍成功。重启 API，等待连续两次成功后收到恢复通知。
2. 让测试库暂时拒绝连接。确认存活接口仍为 200，就绪接口返回 503，直连探测失败，收到一条 `postgres` 故障。恢复连接并确认只通知一次恢复。
3. 让接收端暂时返回 503，观察待发数量上升。重启监控服务并恢复接收端，检查事件按顺序补发，待发数归零。
4. 在仓库根目录执行 `python3 -B -m unittest discover -s deploy/monitoring -v`，使用本机模拟接收端验证规则，不需要真实通知凭据。

停止监控时执行 `systemctl disable --now xboard-monitor`。保留状态文件可在重新启用后续发未确认的事件。
