# 同一天

当前发布与回滚说明见 [接手文档](接手文档.md)。生产使用 [定时备份](ops-lite/README.md)，下文的默认 Compose 部署仍使用常驻备份。声音日记可以录制和回放，已有转写文字保留，新增录音不再提供转写。

两个固定身份，共用一个私密空间。页面在「今天」和「回忆」间切换。点自己的动物设置心情，点对方送抱抱。相爱日期和见面日期在右上角设置，按北京时间计算，相爱第一天记为第 1 天。

## 本机体验

使用 Python 3.12、Node 24、pnpm 11 和 Chrome。首次安装运行以下命令。

```sh
python3.12 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt httpx
(cd frontend && pnpm install --frozen-lockfile)
.venv/bin/python scripts/verify.py --browser
.venv/bin/python scripts/preview.py
```

用同一浏览器的两个标签页分别访问 [小熊](http://127.0.0.1:8035/demo/1) 与 [小兔](http://localhost:8035/demo/2)。保留两个不同的主机名，避免登录状态互相覆盖。画完点「交给对方」，对方从接力画画列表进入同一幅作品。本机预览自动登录，数据保存在临时目录，进程结束即清理。不要转发端口或填写真实隐私。正式镜像不含预览路由。

开发时可分别在项目根目录运行 `LOCAL_HTTP=1 .venv/bin/uvicorn main:app --app-dir backend --port 8011` 和 `(cd frontend && pnpm dev)`。在 backend 目录使用 `ORIGIN=http://localhost:5173 ../.venv/bin/python manage.py invite 1` 创建本地邀请。开发数据在 backend/data，预览、测试与正式库各自隔离。

## 双人陪伴与小屋

在「今天」点标题旁的伴侣状态进入陪伴面板。测试指尖相遇时，将两个角色放在两个并排可见的窗口。切到后台会退出在线状态。在线状态、邀请有效性和指尖位置由单个 API 进程维护，重启后需要重新邀请。离线心跳保存在数据库里。

从「回家 → 小屋生活」进入卧室、录音、养猫、种花、藏礼物和布置模式。摆件只能在布置模式里拖动。录音需要允许麦克风权限，可先试听。接收方听完后从「回忆 → 声音日记」回听。录音和礼物附件随数据库一起备份，管理员完整导出包含未到期礼物，请私下保管。

晚安期间暂停该角色的普通手机推送，保留账号安全提醒。早安或到达个人恢复时间后恢复推送。已交给推送服务的消息无法撤回。本地预览禁用真实推送。

## 两台手机正式使用

准备能运行 Docker Compose 的服务器。将域名解析到服务器，开放 TCP 80、443。仅上传源码与构建配置，排除密钥、本地数据、依赖和备份。在服务器项目根目录将 .env 的 DOMAIN 设为实际域名，不带协议或路径。

```sh
umask 077
test -e backup.key || openssl rand -hex 32 > backup.key
mkdir -p data backups
docker compose config --quiet
docker compose up --build -d
docker compose ps
docker compose exec api python manage.py invite 1
docker compose exec api python manage.py invite 2
```

Caddy 自动申请证书。邀请 1 对应小熊、2 对应小兔。未绑定的角色可用邀请链接首次登录。链接有效期 24 小时，限一次，重新签发会替换该角色的旧邀请。请在可信终端生成并私下交付。两台手机先将正式站添加到主屏幕，再从桌面进入「邀请登录」。已有会话可直接进入设置绑定。

### 账号与安全

已登录设备在「设置 → 账号与安全」绑定手机号、设置密码并单独保存恢复码。手机号只作登录名，未验证归属。普通登录保留其他设备的会话，每台设备单独开启提醒。扫码时只确认自己发起的登录。通行密钥需要浏览器和系统支持，本地测试用 localhost。

伴侣协助找回时应通话核对发起人、设备和核对码，双方拥有独立授权重设对方密码的能力。服务器应急恢复仅在核实本人后由管理员在私密终端运行 `docker compose exec api python manage.py recover 1`（另一个角色用 2）。在「找回账号 → 应急码」输入绑定手机号、15 分钟内的一次性应急码及新密码。任何找回成功后，该角色的旧设备、通行密钥及旧恢复码失效，需重新设置推送。

日常加密备份只保留共同内容，恢复后需重新邀请、绑定和登记设备。不要用内容备份代替升级前的一致性快照。正式机使用覆盖配置时，以上命令指定运行中的 Compose 文件。

## 备份、恢复与导出

- 日记照片校正方向、清除元数据并转存为 JPEG，最长边 2400 像素。照片与文字都在 data/home.sqlite。原图请另行保留。
- backup 服务启动时以及之后每 24 小时生成 AES-256-GCM 加密快照，保留最近 7 份。用 `docker compose logs backup` 检查错误，并确认 backups 中有近期文件。将备份复制到另一台设备，密钥另存于安全位置。丢失密钥将无法恢复。
- 正式数据库和管理员导出的 ZIP 是明文。限制服务器及目录访问。管理权限可读取包括未到期信件与未揭晓答案在内的完整数据。双人保密由应用接口执行。
- 完整内容导出使用 `docker compose exec api python manage.py export /data/archive.zip`，包含 JSON 和照片，不含会话与邀请。文件已存在时拒绝覆盖，导出后移到安全存储。

恢复时先停止服务。把下方文件名替换为实际快照名，确保目标文件和 data.previous 不存在。校验成功后保留原目录再切换，重新生成邀请。若恢复失败请保留原数据。

```sh
docker compose down
docker compose run --rm --no-deps backup python manage.py restore /backups/SNAPSHOT.enc /data/restored.sqlite
test ! -e data.previous && test -f data/restored.sqlite && mv data data.previous && mkdir -m 700 data && mv data.previous/restored.sqlite data/home.sqlite
docker compose up -d
```

## 验证

`scripts/verify.py` 运行后端和前端单元测试、Vue 类型检查和生产构建。附加 `--browser` 会临时占用 127.0.0.1:8037 并启动两个移动尺寸的独立 Chrome 会话。正式上线前还需在实际 iPhone 和 Android 上验证安装、拍照、下载、前台恢复、登录保持和断网提示。
