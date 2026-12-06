<h1 align="center">
  <img src="./src-tauri/icons/icon.png" alt="" width="96" />
  <br />
  Super Clash
</h1>

Super Clash 是基于 Mihomo 的桌面分流工具。你可以按应用或网站选择网络出口，并查看实际连接使用的线路。

## 下载

从 [GitHub Releases](https://github.com/alexkwok213/super-clash/releases) 下载 Windows x64 安装包。

## 主要功能

- 按应用和域名设置分流。支持跟随订阅、直连、代理组和单个节点。
- 为应用按顺序设置备用线路。默认开启系统代理，TUN 可在设置中单独开启。
- 查看应用运行状态、网站活动连接、当前出口和线路测速。已保存的网站会固定显示。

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
