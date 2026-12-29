# 一次性备份与定时运行

线上已启用此方案。此目录按发布时的脚本整理，安装路径已泛化，并为仓库默认 Compose 增加了可选覆盖文件。保留服务器现有的密钥、推送配置和挂载路径。不要在同一个数据目录同时启用常驻 schedule 和定时器。

## 运行条件

Linux、systemd、Bash、flock、Python 3 和 Docker Compose v2。服务脚本须由管理员拥有，部署目录不可由非管理员写入。确认 `backups/` 可写、密钥正确，并为临时恢复预留足够磁盘空间。备份容器不联网，限 0.4 核和 192 MiB，恢复失败时检查日志、磁盘和容器内存。

- 生产脚本默认读取项目根目录的 `compose.live.yaml`。线上文件已经包含 maintenance 配置，运行时指定 `docker compose -f compose.live.yaml`。镜像标签是服务器本地标签，不能直接从公共仓库拉取。
- 在新的独立部署上，可使用 `docker compose -f compose.yaml -f ops-lite/compose.maintenance.yaml --profile maintenance config -q` 校验。先按根 README 准备 DOMAIN、目录和密钥，再用相同的两个 -f 参数执行 `build backup`。正常启动 api、web 时也要带这两个文件，省略 --profile。将 service 的 ExecStart 改为实际绝对路径，并在末尾加参数 `compose.yaml`。仓库默认部署不加覆盖仍运行原有常驻备份。

## 启用与检查

先编辑 service 中的示例路径，再安装。首次手动启动会生成一份真实内容备份并执行轮换。先确认成功，再交接旧调度并启用新定时器。切勿用 `docker compose down` 停止整站来调整备份。

```sh
chmod 700 ops-lite/backup
systemd-analyze verify ops-lite/tongyitian-backup.{service,timer}
install -m 644 ops-lite/tongyitian-backup.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl start tongyitian-backup.service
journalctl -u tongyitian-backup.service -n 15 --no-pager
```

核对日志中的 `Backup verified` 和对应非空文件。确认没有重复调度后执行以下命令。

```sh
systemctl enable --now tongyitian-backup.timer
systemctl list-timers tongyitian-backup.timer --all
systemctl show tongyitian-backup.service -p Result -p ExecMainStatus
```

每天 03:15（Asia/Shanghai）运行，关机错过后补跑。任务正常结束后 service 为 inactive，timer 应为 active。失败时保留上一份已验证的备份，检查未完成的 .checking 和 .partial 文件。脚本按 UTC 日期轮换 home-*.enc，手动 pre-*.enc 单独管理。

## 回滚

回退镜像前检查原镜像、发布目录、共享依赖和原配置仍在，确认备份任务没有正在写文件。若原配置会重新启动常驻备份，先停用定时器并在切换后核对旧调度已接管。仅回滚代码无需还原内容数据库。内容恢复流程及限制见 [根 README](../README.md)。
