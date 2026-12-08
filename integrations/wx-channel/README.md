# 本机微信视频号连接器补丁

上游：[nobiyou/wx_channel](https://github.com/nobiyou/wx_channel)，MIT 许可见同目录 LICENSE。
基线：`434bb4df364b9e9a69e10f42cfe94e63c5eee13d`（v5.7.13）。第三方二进制、编译工具、微信缓存和令牌不随本仓库提交。

本机安装原始发布包后，实际视频页未建立 API 连接。检查发现启用 `secret_token` 后，视频页脚本使用 `window.__WX_LOCAL_TOKEN__`，但上游没有赋值；此外代理仅按 `/api/` 路径匹配，会拦截微信浏览器中的其他网站。

`local-compatibility.patch` 做以下修改：

- 只向被代理页面注入由 `secret_token` 单向 HMAC-SHA256 派生的只写上报令牌（`wx-profile-report`）；主控令牌不进入页面，页面全局也不再保留 `window.__WX_LOCAL_TOKEN__`。上报函数封装在立即执行闭包中。
- `POST /__wx_channels_api/profile` 同时接受主控令牌与上报令牌；其他接口仍只接受主控令牌，因此页面里即使取得上报令牌，也无法读取 `GET /api/local/captured-feeds`、视频或管理接口。
- 只处理相关微信域名和本机接口，其他网站直接透传。
- 修改视频 HTML 后清除旧长度、编码和缓存响应头。
- 将控制端口绑定到 `127.0.0.1`。
- 添加令牌初始化顺序、HTML 转义及无关域名透传测试。
- 修复视频资料上报遗漏 `X-Local-Auth`，仅在本人登录的视频号页面加载资料后接收。
- 默认禁用上游 `saveBrowseRecord`，浏览历史、媒体签名地址与解密密钥不再写入本地 SQLite；连接器只在内存保留最近 20 条脱敏条目，重启即清空。
- 增加受原有鉴权保护的 `GET /api/local/captured-feeds`：保留本次连接器启动以来最近 20 条实际视频标识、作者、标题、时长和时间；重启后清空，不包含媒体签名地址、解密密钥或评论者账号。推荐视频也会出现，必须核对后选择。
- 视频标识和不透明的 `nonce_id` 原样保留，不把推荐页 URL 或封面文字冒充原链接；新增去重、限量、非法标识和数据脱敏测试。

## 构建

取得上游固定提交，在上游目录执行 `git apply <本项目路径>/integrations/wx-channel/local-compatibility.patch`。
需要 Go 1.24.3 和 C/C++ 编译器，`CGO_ENABLED=1`。上游 Windows CI 使用 MinGW GCC；本机使用 Zig 0.13 的 `cc/c++`。

```sh
go test -tags=zombiezen_sqlite ./internal/handlers ./internal/router
go build -tags=zombiezen_sqlite -o wx_channel-local.exe .
```

本机配置使用 `config.yaml` 的 `secret_token` 与 `web_console_token`。`enable-wechat.ps1` 为两者分别生成独立随机值：`secret_token` 与 `.env` 中的 `CHANNELS_BRIDGE_TOKEN` 匹配，供本机桥接读取；`web_console_token` 不复用主控令牌，也不注入网页。不要把令牌放入文档、截图或提交。
`cloud_enabled`、`radar_enabled`、`auto_open_channels` 设为 `false`。

首次运行涉及安装 SunnyRoot 根证书与微信进程代理。本机用户已于 2026-10-20 明确授权，并亲自确认了 Windows 证书提示。其他设备应由设备所有者同意后安装。

不再使用时运行 `disable-wechat.cmd`：脚本会停止连接器、仅在系统代理确实指向 `127.0.0.1:2025`/`localhost:2025` 时复位代理，并在传入 `-RemoveCert` 且输入 `REMOVE` 后，只删除 Subject 精确等于 `CN=SunnyRoot` 的根证书。

本项目对真实视频链路的验证结果以 [微信链接读取](../../docs/微信链接读取.md) 为准；构建成功不代表可读取任意未打开的聊天卡片。
