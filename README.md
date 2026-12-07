<h1 align="center">
  <img src="./src-tauri/icons/icon.png" alt="" width="96" />
  <br />
  Super Clash
</h1>

Super Clash 是基于开源项目 Clash Verge 的二次开发，直接继承自 Clash Verge Rev，并使用 Mihomo 内核。它的主要功能是对电脑上各个应用和网站的网络流量进行精细化管理，为不同应用和域名指定各自的网络出口。

例如，你可以让桌面 AI 客户端走一条代理线路，让浏览器中的 AI 网站走另一条，同时让其他应用继续直连或沿用订阅规则。

## 下载

从 [GitHub Releases](https://github.com/alexkwok213/super-clash/releases) 下载 Windows x64 安装包。

## 主要功能

- 按应用和域名设置分流。支持跟随订阅、直连、代理组和单个节点。
- 为应用按顺序设置备用线路。默认开启系统代理，TUN 可在设置中单独开启。
- 查看应用运行状态、网站活动连接、当前出口和线路测速。已保存的网站会固定显示。

## 使用说明

1. 在「首页」添加并选择订阅，将代理模式切换为「规则」。
2. 在「应用联网」选择要管理的程序，指定所需线路。在「网站联网」添加域名，为该网站单独选择线路。两条规则同时命中时，网站规则优先。
3. 开启系统代理，让支持系统代理的应用流量进入 Super Clash。对于不遵循系统代理设置的应用，可使用 TUN 模式。配置完成后，可在「活动连接」查看实际使用的线路。

## 从源码构建

Windows x64 构建需要 Node.js、pnpm、Rust MSVC 工具链和 Visual Studio C++ Build Tools。版本以仓库的工具链配置为准。

```powershell
pnpm install --frozen-lockfile
pnpm run prebuild x86_64-pc-windows-msvc
pnpm run build --target x86_64-pc-windows-msvc
```

## 上游与许可

Super Clash 基于 [Clash Verge Rev](https://github.com/clash-verge-rev/clash-verge-rev)。Clash Verge Rev 源自 [Clash Verge](https://github.com/zzzgydi/clash-verge)。项目使用 [Mihomo](https://github.com/MetaCubeX/mihomo)、[Tauri](https://github.com/tauri-apps/tauri) 和 [Vite](https://github.com/vitejs/vite)。

源码按 [GPL-3.0 许可证](./LICENSE) 发布。
