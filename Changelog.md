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
## v1.7.1

- 新增「线路检测 → 应用」，查看实时和已结束连接的实际出口，按域名比较候选线路
- 调整主导航，将常用操作集中到「总览」「分流」「线路」「活动」
- 修复换线菜单会挡住第一次点击的问题，可直接切换页面或改选其他应用
- 新增全局搜索，支持查找应用、域名和设置，可直接打开连接详情
- 优化首次连接，隐藏订阅链接，导入后连接失败可直接重试
- 优化总览，区分应用默认线路和实际出口，显示分流暂停及订阅到期状态
- 新增从应用连接直接检测网站、单独换线或移除已有规则
- 优化线路组合编辑，可同时查看候选和已选线路，提前提示名称冲突
- 优化实时连接，支持搜索规则和线路，断开全部连接前需确认
- 整理设置，按连接、分流、偏好、内核和维护分类
- 优化总览，同时显示 TUN 和系统代理状态，窄窗口也能看清剩余流量
- 优化分流列表，按实际出口统计连接，点击可搜索域名和查看命中规则
- 优化换线菜单，将保存进度放回当前行，连续切换时不再堆叠成功提示
- 统一总览与菜单栏的连接操作，显示当前使用的接入方式
- 合并默认线路选择，应用和网站可以从同一个入口换线
- 新增按目标检测当前线路，可比较通过检测的线路并点选切换
- 统一诊断目标选择，勾选一个或多个网页即可检测，结果可添加到线路组合
- 修复临时网址输入框聚焦时边框遮住标签

**🍎 macOS**

- 修复菜单栏在轻量模式下无法唤回主窗口的问题，支持直达线路和组合
- macOS：开启「国内网站默认直连」时，Chrome 优先直连域名库识别的国内网站，手动网站线路仍优先
- macOS：默认通过虚拟网卡（TUN）连接，接入方式可在设置中切换

## v1.7.0

- 修复指定智能组或备用线路不支持 UDP 时，应用流量可能意外直连的问题
- 新增应用直连历史提示，可查看最近一次直连的时间、协议与目标
- 优化总览「已保护」状态，显示当前使用的 TUN 或系统代理模式

## v1.6.9

- 新增 macOS 应用内更新，发现新版后提醒，确认后下载并安装

**🖥️ Windows**

- 优化顶部导航与窗口按钮的默认样式，使用统一的页面背景
- 修复内核启动期间开启保护时误报系统代理错误

## v1.6.8

- 将实时吞吐曲线和订阅余量合并到总览主卡，集中查看网速、连接和订阅

## v1.6.7

- 优化总览连接动效，沿固定轨道显示流量和测速状态，空闲时保持静止

## v1.6.6

- 移除顶栏「已保护」开关，在总览中查看状态和开关代理
- 将网站「实时捕获」移入「添加网站」，可从访问记录选择域名

## v1.6.5

- 修复按分类选择测试点时误选整个目录的问题，区分本类、全部和已选
- 移除洞察中重复的「测速与解锁」标题，将操作合并到上方导航栏

## v1.6.4

- 精简整组设置的「智能」子菜单，只显示已保存的组合
- 优化「测速与解锁」的全部视图，按用途分行并突出选中状态

## v1.6.3

- 优化测速与解锁，默认勾选全部测试点，支持一键清空，标题旁可管理测试点
- 支持悬停整组菜单的「智能」展开自动最快与自定义组合

## v1.6.2

- 对齐整组与单项的分流选项，支持为整组选择智能组合、代理组或节点

## v1.6.1

- 修复升级后应用仍走旧地区智能线路的问题，自动迁移为「跟随订阅」

## v1.6.0

- 新增测速测试点的「全部」和「已选」视图，切换分类时只显示本类项目
- 支持新增、编辑和删除测速分类及测试点，删除分类时保留其中的测试点

## v1.5.0

- 精简应用分流分类为「海外」「国内」「未分类」，支持自建分类并移动应用
- 精简默认分流，原先自动智能选线的 AI 和海外应用、网站改为跟随订阅
- 简化智能选线入口，提供全部线路自动优选和「我的组合」

## v1.4.0

- 合并「组合与测速」与「洞察」，按用途检测当前订阅的全部线路，并可从结果保存智能组合
- 区分服务的地区风险、地区受限和超时，显示 Gemini 识别的中国大陆出口

## v1.3.1

- 修复「组合与测速」误报 Gemini 失败，并区分地区不支持和无法确认。

## v1.3.0

- 新增可在分流、总览和托盘复用的智能组合，支持按服务解锁与地区测速筛选节点
- 新增默认分流策略，支持按应用和网站调整规则、选择测速用途与地区偏好
- 优化应用与网站分流页，支持看板、列表和分组浏览，常用策略可在卡片上直接切换
- 优化总览与托盘主出口切换，集中显示智能预设、自定义组合与手动线路
- 修复单出口规则可能跳过指定线路的问题，并完善 AI 服务域名和选线稳定性

## v1.2.0

- 重构主窗口为顶部悬浮胶囊导航与「总览」「分流」「洞察」三大工作区
- 新增「总览」实时光学通道舞台、一键「智能优选」最快节点与活跃应用行内一键分流
- 新增全局命令面板（⌘K）快捷优选节点与工作区直达
- 修复应用启动后前数秒导航无响应和切换错跳的问题

**🍎 macOS**

- macOS：适配原生交互式 Liquid Glass 透明玻璃窗口、滑动透镜切换与菜单栏控制中心弹窗
- macOS：优化应用列表与图标加载速度，消除首次进入「分流」卡顿

## v1.1.0

- 优化侧栏模块切换和长列表的滚动，保留应用筛选和滚动位置
- 修复切换模块后弹窗残留，以及重复点击当前模块增加历史记录
- 修复首次打开应用联网时已安装应用清单缺失
- 修复命令面板结果获得焦点后无法用 Enter 或空格执行
- 修复滚动位置记录损坏后线路页持续报错
- 修复名称含空格的代理分组测速结果无法更新

**🖥️ Windows**

- Windows：新增新版提醒，确认后才下载并安装

**🍎 macOS**

- macOS：新增 Apple 芯片安装包，支持应用与网站分流，应用规则覆盖同一安装包中的辅助进程

## v1.0.0

<details>
<summary><strong> 🐞 修复问题 </strong></summary>

- 修复「首页」切换代理时遇到设置占用会显示英文错误，现会短暂等待并可手动重试
- 修复全局模式缺少 `GLOBAL` 策略组，无法单独选择全局出口
- 修复服务模式下，SSH 节点的 `private-key` 使用私钥文件时内核无法启动
- 修复服务模式下，内核更新的 GEO 数据库不会同步回应用目录，导致使用新分类的规则无法通过校验
- 修复订阅的 DNS 配置变化后，「DNS 覆写」实际已关闭但开关仍显示开启且没有提示

**🖥️ Windows**

- Windows：修复安装程序重新安装或覆盖时未提示退出运行中应用，导致卸载报错或覆盖失败

</details>

<details>
<summary><strong> ✨ 新增功能 </strong></summary>

- 新增关联程序卡片，可将同一应用的主程序和后台服务合并显示，支持手动关联、拆分和分别设置线路
- 新增应用手动分类，支持批量移动和恢复自动分类，不影响联网规则
- 优化首页联网方式，分别显示系统代理和虚拟网卡的实际状态，两个开关与设置页同步
- 新增智能选线，支持排除香港或指定订阅中的任一地区，并按应用或网站自动选择低延迟线路
- 新增数据看板，集中查看线路和网站延迟、检测服务可用性

**🖥️ Windows**

- Windows：新增应用备用线路，按优先级切换，全部不可用时跟随订阅

</details>

<details>
<summary><strong> 🚀 优化改进 </strong></summary>

- 重新设计首页和导航，可在首页直接导入、更新和切换订阅，按需展开高级工具
- 优化分流规则和活动连接的说明，方便查看应用实际使用的线路
- 网络管理默认开启系统代理，虚拟网卡可单独开启，应用与网站分流规则适用于经过 Super Clash 的流量
- 线路选择仅提供跟随订阅、直连和订阅代理，已保存的网卡线路可替换为新选项
- 统一应用与网站页面的页头和工具栏，修复网站长列表无法滚动
- 网站列表固定显示已保存的域名，标注连接状态并显示当前线路的测速延迟
- 更新 Super Clash 的应用、安装包和托盘图标，统一产品名称

**🖥️ Windows**

- Windows：优化「应用」分类，已安装应用退出后仍可配置，显示运行状态和线路延迟
- Windows：优化「应用」归组，识别未启动的关联程序，整组默认线路可由新成员自动继承
- Windows：按产品登记归组服务和辅助程序，覆盖跨目录服务、软件包及迁移后的安装目录
- Windows：优化「应用」滚动浏览，新增网格视图、线路策略筛选和批量直连
- Windows：「应用」清单默认隐藏计算器、截图工具等常用系统工具
- Windows：优化自定义线路选择，显示代理组和节点延迟，按真实网卡和虚拟网卡显示可用出口
- Windows：「系统与后台」和「其他程序」默认直连，支持单独设置分流
- Windows：将系统自带应用归入「系统与后台」，隐藏卸载入口
- Windows：ChatGPT 与同安装包内的 Codex 进程共用一张应用卡片和线路设置
- Windows：应用列表优先显示正在运行的程序，按最近启动时间排序并高亮运行状态

</details>
