#!/bin/bash
# GC-2027 自主物流底盘工作台 - 停止服务
if systemctl --user is-active gc-path-workbench.service >/dev/null 2>&1; then
  systemctl --user stop gc-path-workbench.service && echo "✅ 已停止 systemd 用户服务"
fi
pkill -f "node.*server/index\.mjs" 2>/dev/null && echo "✅ 已停止后台服务进程" || echo "服务当前未运行"
