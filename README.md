# 同一天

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

用两个独立浏览器或普通窗口和隐私窗口分别访问 [小熊](http://127.0.0.1:8035/demo/1) 与 [小兔](http://127.0.0.1:8035/demo/2)。本机预览自动登录，数据保存在临时目录，进程结束即清理。不要转发端口或填写真实隐私。正式镜像不含预览路由。

开发时可分别在项目根目录运行 `LOCAL_HTTP=1 .venv/bin/uvicorn main:app --app-dir backend --port 8011` 和 `(cd frontend && pnpm dev)`。在 backend 目录使用 `ORIGIN=http://localhost:5173 ../.venv/bin/python manage.py invite 1` 创建本地邀请。开发数据在 backend/data，预览、测试与正式库各自隔离。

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

Caddy 自动申请证书。邀请 1 对应小熊、2 对应小兔。链接属于私密凭证，仅在可信终端生成，24 小时内一次有效。每个身份新邀请会替代旧邀请，成功登录后替代原会话。会话有效期 180 天。更换设备可重新生成邀请。

两台手机先打开 HTTPS 根网址。iPhone 用 Safari 添加到主屏幕，Android 用支持安装的浏览器安装。**从桌面图标启动后粘贴各自的完整邀请链接登录**，以免在浏览器先消耗邀请。登录后点设置填写日期。用两台设备各记一句话，切回前台确认同步。在线前台约每 20 秒刷新一次。信件到期后在下一次同步可见，未启用系统通知。需要网络连接，离线不承诺写入。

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
