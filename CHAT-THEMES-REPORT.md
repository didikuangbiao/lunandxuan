# 聊天六套皮肤交接报告 muse/chat-themes
基线 stable 0b286f5。提交：265459a阶段1悬浮胶囊820键盘 / d652687测试 / 594663b阶段2语音时长 / 阶段3六套皮肤账号同步。
六套：A奶油纸 B极简 C海边 D手帐 E星夜 F漫画，data-theme+CSS变量，点姓名胶囊开外观面板预览/使用/取消。
同步：users.chat_theme+rev，PUT /api/chat/theme X-Home只改本人A-F，state本人chatTheme字段，双方独立同账号跨设备。
语音：时长波形进度，历史可见自动补秒不点播放不批量下载。键盘适配宽屏820。
测试：verify.py --browser全过（后端68+主题1、前端39、浏览器8套），截图 ~/workspace/your_files/chat-themes/ 双角色12张。
迁移：新列可空旧代码兼容，回退保留列。未部署，未改main/stable。真机iOS键盘录音未测。
