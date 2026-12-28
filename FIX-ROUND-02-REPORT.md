# 第二轮修复报告 muse/fix-round-02
基线 origin/muse-handoff-bear137 04d3463 + 第一轮 cherry-pick 至 2aa3b13；main/xuanxuan/旧分支未动。
提交：89dc57f 01Docker / 08dbd80 02+05聊天游标分页已读 / 3b81b9b 03录音会话 / d0966a2 04键盘锚点 / c227a4e 06+07历史合并request_id / e6ceccc 08浏览器验收
测试：后端52项全过，前端16项全过，verify.py --browser 全过（flow/room/companions/accounts），git diff --check干净。未删测试未降断言（flow绘本定位、room/companions入口随现行UI更新；减动模式真实缺陷已修）。
键盘模拟390x844：VisualViewport等效收缩335px，消息距底部 0px -> 0px（截图 /tmp/chat-390x844.png、/tmp/chat-kb-390x509.png，本地模拟）。
真机未验：iOS Safari/PWA键盘、中文候选、录音授权手势、Android Chrome、真实推送。未宣称真机通过。
未部署、未动正式库、未发真实通知。
