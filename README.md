<h1 align="center">
  <img src="./src-tauri/icons/icon.png" alt="" width="96" />
  <br />
  Super Clash
</h1>

Super Clash 是基于开源项目 Clash Verge 的二次开发，直接继承自 Clash Verge Rev，并使用 Mihomo 内核。它的主要功能是对电脑上各个应用和网站的网络流量进行精细化管理，为不同应用和域名指定各自的网络出口。

例如，你可以让桌面 AI 客户端走一条代理线路，让浏览器中的 AI 网站走另一条，同时让其他应用继续直连或沿用订阅规则。

## 下载

- **macOS 12 及以上 · Apple 芯片**　[下载 1.7.1 DMG](https://github.com/alexkwok213/super-clash/releases/download/super-clash-1.7.1/Super.Clash_1.7.1_aarch64.dmg) · [发布说明与校验值](https://github.com/alexkwok213/super-clash/releases/tag/super-clash-1.7.1) · [对应源码](https://github.com/alexkwok213/super-clash/archive/refs/tags/super-clash-1.7.1.zip)
- **Windows x64**　[下载 Windows 最新版](https://github.com/alexkwok213/super-clash/releases/latest)

Mac 版 1.7.1 仅供手动下载。安装包采用本地临时签名（ad hoc），没有 Developer ID 签名，未经 Apple 公证。macOS 可能会阻止打开。遇到拦截时可按下方说明从源码构建。

## 主要功能

- 按应用和域名设置分流。支持跟随订阅、直连、代理组和单个节点。
- 把多条线路组合起来，自动选择延迟最低的线路，或按指定顺序备用。
- 从正在联网的应用查看每个网站的实际出口和命中规则，按访问目标检测并更换线路。

## 使用说明

1. 在「总览」粘贴订阅链接，点击「导入并连接」。已有订阅时，点击「管理」可以切换或更新订阅。
2. 在「设置 → 连接」选择接入方式。macOS 首次连接默认使用 TUN，可能需要授权安装系统服务，通常无需再开系统代理。使用系统代理时，只有遵循系统代理设置的应用会自动接入。
3. 打开「线路 → 全部线路」，确认模式是「按规则」。选择「全部代理」或「全部直连」会暂停应用和网站分流。
4. 在「分流 → 应用」设置应用默认线路。要为特定网站指定线路，在「分流 → 网站」添加域名。手动指定的网站规则优先，适用于所有应用访问该域名和子域名的新连接。
5. 在「总览」点开正在联网的应用，按域名查看实际出口。点击对应网站的「检测」可比较线路，检测结果仅表示测试时的访问情况。「活动 → 实时连接」可查看原始链路与规则。
6. 在「线路 → 线路检测 → 应用」选择应用，查看实时或已结束连接的实际出口。若列表为空，先在该应用里发起一次网络请求。按域名比较线路时，只测试该域名的 HTTPS 首页，无法确认账号登录或应用内功能是否可用。

macOS 可识别「应用程序」文件夹中的应用和正在运行的 App，应用规则也覆盖包内的 Helper 进程。例如，Chrome 默认使用 GEMINI 时，开启「设置 → 分流 → 国内网站默认直连」可让域名库识别的国内网站优先直连。一个页面可能访问多个域名，登录接口和静态资源会分别匹配规则。变更线路后，已有连接可能继续沿用原出口。

按 `⌘K` 搜索应用、网站或设置，按 `⌘1` 至 `⌘4` 切换总览、分流、线路和活动。Windows 与 Linux 使用 `Ctrl`。切换客户端前，先关闭其他代理客户端的系统代理和 TUN。

## 从源码构建

Windows x64 构建需要 Node.js、pnpm、Rust MSVC 工具链和 Visual Studio C++ Build Tools。版本以仓库的工具链配置为准。

```powershell
pnpm install --frozen-lockfile
pnpm run prebuild x86_64-pc-windows-msvc
pnpm run build --target x86_64-pc-windows-msvc
```

### macOS（Apple 芯片）

构建目标为 macOS 12 及以上。在 Mac 上安装项目指定版本的 Node.js、pnpm 和 Rust，另外准备 Go 1.22.12 和 Xcode 命令行工具。预构建会编译 macOS 版 Mihomo，使 macOS 27 上的普通用户进程也可以按应用分流。

```sh
pnpm install --frozen-lockfile
pnpm run prebuild aarch64-apple-darwin
pnpm run build --target aarch64-apple-darwin
```

DMG 位于 `target/aarch64-apple-darwin/release/bundle/dmg/`。打开后将 Super Clash 拖到「应用程序」。

只在本机使用时，可将上面最后一条命令换成 `pnpm run build --target aarch64-apple-darwin --bundles app`。生成的应用位于 `target/aarch64-apple-darwin/release/bundle/macos/Super Clash.app`。

## 上游与许可

Super Clash 基于 [Clash Verge Rev](https://github.com/clash-verge-rev/clash-verge-rev)。Clash Verge Rev 源自 [Clash Verge](https://github.com/zzzgydi/clash-verge)。项目使用 [Mihomo](https://github.com/MetaCubeX/mihomo)、[Tauri](https://github.com/tauri-apps/tauri) 和 [Vite](https://github.com/vitejs/vite)。

源码按 [GPL-3.0 许可证](./LICENSE) 发布。
