<!-- Release-notes skeleton. Entries accumulate in ./Changelog.md as PRs land;
     before publishing a release, distill them:
     - user-visible changes only — no dev tooling, CI fixes, or refactors whose
       effect is already covered by another entry
     - describe outcomes, not internals: no internal module names, IPC or
       protocol details, or implementation mechanics — write what the user
       observes, not how the code achieves it
     - one line per theme: merge entries that share a root cause
     - each entry fits a single readable line (about 60 CJK characters); if it
       overflows, it is packing multiple themes or detail that belongs in the
       linked issue/PR — split it or drop the detail
     - line grammar: open with a verb (修复/新增/优化), with the platform
       first (Windows/macOS/Linux) when the change is platform-specific;
       merge sub-symptoms as 主题：症状、症状; full-width punctuation,
       「」 for UI labels, backticks for config keys and commands
     - platform entries sit under their platform heading (bold, emoji
       prefixed, ordered Windows/macOS/Linux, combined for pairs like
       macOS/Linux) at the end of their section;
       scripts-workflow/group_platforms.sh regroups, --check verifies
     HTML comments are stripped by the update dialog's sanitizer and hidden on
     GitHub, so they never reach users. -->
## v2.5.10

<details>
<summary><strong> 🐞 修复问题 </strong></summary>

- 修复全局模式缺少 `GLOBAL` 策略组，无法单独选择全局出口
- 修复服务模式下，SSH 节点的 `private-key` 使用私钥文件时内核无法启动
- 修复服务模式下，内核更新的 GEO 数据库不会同步回应用目录，导致使用新分类的规则无法通过校验
- 修复订阅的 DNS 配置变化后，「DNS 覆写」实际已关闭但开关仍显示开启且没有提示

**🖥️ Windows**

- Windows：修复安装程序重新安装或覆盖时未提示退出运行中应用，导致卸载报错或覆盖失败

</details>

<details>
<summary><strong> ✨ 新增功能 </strong></summary>

**🖥️ Windows**

- Windows：新增应用备用线路，按优先级切换，全部不可用时跟随订阅

</details>

<details>
<summary><strong> 🚀 优化改进 </strong></summary>

**🖥️ Windows**

- Windows：优化「应用」分类，已安装应用退出后仍可配置，显示运行状态和线路延迟
- Windows：优化「应用」滚动浏览，新增网格视图、线路策略筛选和批量直连
- Windows：「应用」清单默认隐藏计算器、截图工具等常用系统工具
- Windows：优化自定义线路选择，显示代理组和节点延迟，按真实网卡和虚拟网卡显示可用出口
- Windows：「系统与后台」和「其他程序」默认直连，支持单独设置分流
- Windows：将系统自带应用归入「系统与后台」，隐藏卸载入口
- Windows：ChatGPT 与同安装包内的 Codex 进程共用一张应用卡片和线路设置
- Windows：应用列表优先显示正在运行的程序，按最近启动时间排序并高亮运行状态
- 网络管理默认开启系统代理，虚拟网卡可单独开启，应用与网站分流规则适用于经过 Super Clash 的流量
- 线路选择仅提供跟随订阅、直连和订阅代理，已保存的网卡线路可替换为新选项
- 统一应用与网站页面的页头和工具栏，修复网站长列表无法滚动
- 网站列表固定显示已保存的域名，标注连接状态并显示当前线路的测速延迟
- 更新 Super Clash 的应用、安装包和托盘图标，统一产品名称
</details>
