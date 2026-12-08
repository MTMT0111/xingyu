# 知意 · 极简版视觉资产

## 当前界面

当前页面不使用装饰插画、油画背景或自托管字体。界面完全使用系统字体栈：中文回退到「Microsoft YaHei / PingFang SC / Noto Sans CJK」，标题与正文不下载外部字体。主色为米白、深绿与少量暖黄；favicon 与 Android 图标使用内联 SVG，不含星形或星球元素。

截图证据位于 `screenshots/readme/`，展示站使用的三张已脱敏副本位于 `site/images/`，单张均小于 90 KiB。

## 已移除的历史素材

2026-12 按审阅意见清理了零引用的早期油画版资源（合计约 4.10 MiB）：

- `site/assets/` 与 `public/assets/` 下的 LXGW WenKai、Ma Shan Zheng WOFF2 子集及 OFL 许可文本；
- `public/assets/starry-night.jpg`（Vincent van Gogh《The Starry Night》，1889；Public Domain）；
- `public/assets/rose-atelier.svg`（旧版原创玫瑰星球插画）。

删除前已全局检索 HTML、CSS、JS 与打包脚本，确认没有引用；`server.mjs` 静态白名单中的对应路由已同步移除。需要追溯时请查看 git 历史。删除后 `site/` 总体积从约 1,813 KiB 降至 400 KiB 以内。

## 许可证与归属

本仓库代码以根目录 `LICENSE`（MIT）发布。可选微信连接器基于上游 [nobiyou/wx_channel](https://github.com/nobiyou/wx_channel)，其 MIT 许可与基线提交见 `integrations/wx-channel/LICENSE` 与 `integrations/wx-channel/README.md`。
