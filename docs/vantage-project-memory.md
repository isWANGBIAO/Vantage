# Vantage 项目记忆

这份文件是 Vantage 项目的模型交接与操作参考，保存在 Vantage 仓库中，供 CLI、MCP 和项目 Skill 共用；它不是 AGENTS.md，也不取代仓库级协作规则。

## 事实优先级与隐私边界

出现冲突时按以下顺序核实：当前源代码 → 当前测试 → 当前运行日志和实际端点 → 设计文档 → 实施计划 → README。本文件可能落后于代码，涉及接口、参数、能力或运行状态时先核对对应源文件和测试。

Source code > tests > runtime evidence > design documents > plans > README.

Vantage 是公开仓库。不要将用户的私有提示词、聊天内容、照片、健康数据、财务工作簿、运行日志、API 密钥或机器专属路径写入仓库、示例、提交或问题报告。运行时数据写入 Vantage 配置的用户数据目录，不写入源码目录。

## 架构与运行边界

- Windows 和 macOS 的 Vantage 主后端统一以 Python 3.11 开发、测试和打包；CI 不再按 Python 版本重复测试。macOS 只支持 Apple Silicon（arm64），CI、启动器和 DMG/ZIP 打包均不再支持 Intel 或 Rosetta。启动器在同步专用环境前核对版本及架构；旧的项目运行环境按现有同步流程重建，不更改系统 Python 或可选模型环境。
- 桌面端是 Electron + React；本地 FastAPI 后端承载产品 API 和业务规则。开发默认后端地址为 127.0.0.1:8000。
- 自动化目录位于 src/services/automation_catalog.py；稳定操作名、描述、参数 JSON Schema、输出类型和可用性在这里定义。前端仍使用现有 API/Electron 能力，CLI 与 MCP 复用同一目录和 src/services/vantage_client.py，不应复制业务规则。
- HTTP 服务和既有配置服务是设置与业务数据的权威入口。src/core/user_config.py 负责配置验证/脱敏和 JSON 持久化；src/core/config.py 根据应用模式与环境变量解析用户数据、配置、历史、日志、缓存等目录。不要假定或硬编码某台机器上的绝对路径。
- 已安装 Windows 应用把 CLI/MCP 分流到现有 VantageBackend.exe；不应启动 Electron 窗口、第二个 Python runtime 或第二个 API 服务。服务端入口和 PyInstaller 配置分别见 src/scripts/run_server_background.py 与 src/core/backend_runtime_packaging.py。
- MCP 默认使用本地 stdio。启动 Vantage MCP 前须确保现有 Vantage 后端已运行；MCP 只复用它。协议数据走 stdout，诊断信息走 stderr。
- 桌面系统通知统一由 Electron 主进程发送。久坐计时仍由后端负责，经仅允许桌面主进程访问的本地临时队列交付；窗口隐藏时仍有效，不调用 PowerShell，不向浏览器页面转发，也不持久化通知事件。Never Stop 每日通知、测试通知共用同一发送器。
- Windows 覆盖安装先请求已安装的 Vantage 正常退出，沿用托盘退出的清理路径。旧版不支持此请求，可从托盘手动正常退出；超时才强制结束本次安装目录内匹配的进程。强制结束仍可能触发下次启动的未正常退出提示，不篡改诊断记录。

## 使用入口

- 源码工作区：python -m src.cli --help；MCP 为 python -m src.cli mcp。
- Windows 安装版：vantage --help；MCP 为 vantage mcp。安装版命令通过现有后端 runtime 工作，不会自行拉起桌面或后端服务。
- CLI 命令按操作名逐段生成，例如 action_plan.today.read 对应 vantage action-plan today read。先运行帮助查看参数，不要猜测命令或工具名。
- CLI 支持 text/json；流式响应按 NDJSON 逐行输出。文件下载可用 --output 指定目标；涉及复杂或敏感值时优先从标准输入传 UTF-8 JSON：--input-json -，避免把密钥放入 shell 历史或进程参数。
- MCP 工具使用 catalog 中的稳定操作名；vantage://catalog 列出全目录，vantage://operations/<操作名> 提供单项元数据。桌面专属操作仍会出现在目录中，但调用时会解释不可用原因；不能据此臆造其已支持自动化。
- 操作发现路径：CLI 用 vantage --help 和对应子命令 --help；MCP 用工具列表或 catalog 资源。优先选精确的单项能力，而不是尝试内部 API 或拼造新操作。

## 设置安全与验证

读取当前脱敏设置可用 settings.state.read（CLI：vantage settings state read）。写设置用 settings.update（CLI：vantage settings update），仅提交用户要求更改的最小字段，然后再次读取设置确认实际保存结果。

重要语义：

- action_plan_auto_generate 控制后端启动/跨日时缺少完整今日计划的自动生成；action_plan_check_interval_minutes 独立控制后端数据版本检查。间隔为 0 只关闭版本检查，所有自动生成均等待 onboarding_completed。多个前端不创建多份调度。
- provider_config 中省略的顶层字段保持原值；若传入 providers 字典，它会替换完整 provider 集合，包括传空字典。因此，未经用户明确要求不得把不完整 providers 字典写回。
- API key 是 write-only，响应中会脱敏；需要提供密钥时用标准输入 JSON，不能回显、记录或放到命令行参数。
- 写操作后必须从共享读取入口再次确认；若后端失败或状态不明确，不要声称设置已生效。

CLI/MCP 对 settings.update、settings.display_language.update 和 onboarding.complete 的确认仅表示共享 JSON 已保存；登录启动项、托盘标签等 Electron 原生效果由桌面 UI 应用。CLI/MCP 修改行动计划间隔由后端调度器动态读取，无需重载界面。间隔有效范围为 0–35,791 分钟。

调用 onboarding.complete 必须显式提供 skip_chat_setup。设为 true 会保留已有 provider 配置；设为 false 时必须提供 selected_provider，更新只合并该 provider，不会删除其它 provider、模型参数或已保存密钥。
启用 import_legacy_data=true 时必须显式提供 legacy_root；catalog schema 会表达此条件，服务端仍负责最终路径校验。

有副作用的读取与工具：face.live.read 的 active=true 会标记实时查看器处于可见状态；system.media.open_folder 会打开操作系统文件管理器。调用前确认这正是用户要求的动作。

## 身体分析与可选 SAM3

黑眼圈页面支持外部 ONNX（默认 BiSeNet ResNet18 19 类）和 SAM3。`face_analysis_method`、`face_analysis_python`、`face_analysis_sam3_python`、`face_analysis_onnx_model`、`face_analysis_sam3_model_dir` 由同一 settings.json 保存；SAM3 Python 留空时沿用通用 Python。公开默认路径为空，主包仅带桥接和共享采样脚本，不捆绑 ONNX Runtime/PyTorch/Transformers 或新增模型权重，不自动下载。外部进程离线串行分析，缺依赖会提示自行处理。眉眼缺失、区域不足和明显曝光/姿态/左右光照差异直接跳过，不用固定椭圆补分数。眉眼间距决定眼下皮肤带，脸颊对照不重叠；所得分数为相对外观指标，不是医学严重程度。

本地黑眼圈历史位于 history/face_local 的方法/模型/算法 profile 子目录，旧 face_analysis.db 保留、不混合；每 profile 独立趋势和采样图。覆盖图橙色表示眼下，绿色表示脸颊，受界面隐私显示开关控制。切换方法不会把旧方法分数直接画进新曲线；分析任务运行期间不允许修改模型设置。导出只读取缓存，不隐式加载模型或启动分析。

“身体分析”统一承载黑眼圈历史、数字分身、腿毛和头皮四个子页面。腿毛与头皮由本地 SAM3 脚本分析；主安装包仅带脱敏脚本，不捆绑 PyTorch、Transformers 或模型权重。`settings.json` 的 `body_analysis_enabled`、`body_analysis_leg_dir`、`body_analysis_scalp_dir`、`body_analysis_model_dir` 是唯一配置入口，默认关闭且没有机器专属路径。目录必须存在，不能与源码仓库或报告输出位置重叠。保存设置、后台启动或显式重试均由同一后端服务检查照片版本；未变化时复用上次完整报告，失败时保留旧报告。

「身体分析 → 数字分身」是独立本地预览。仅打开子页后从用户数据目录的 `models/avatar/avatar.glb` 读取 Vantage 分层 GLB v1（最多 64 MiB）；浏览器或缺文件时可临时选择本机文件，不上传、不转换通用模型。原始工程和人物、服装、发型网格都不随安装包分发。发型、搭配和颜色只记住预设编号，离开时释放绘制资源。该页面不依赖 SAM3、相机、尺码工作簿或 AI 接口。WebGPU 不可用时回退到后台线程软件绘制；不更改全局 WebGL/OpenCL 策略。服装为固定姿态的外观预览，不预测尺码或松紧。骨骼的 CT 重建与估算部分分别标注；肌肉是估算示意。

可选 GPU 环境缺失时只显示提示；唯有用户明确点击安装，才会在用户数据目录建立独立环境并下载依赖。不会自动下载受限 SAM3 权重，不会上传照片。报告与掩膜/覆盖图留在用户数据目录；接口只读取当前完整报告及其清单列出的生成图片，不提供任意源照片路径。腿毛数量、密度和头皮纹理均是照片代理指标；无检出值为 null，缺少可信拍摄时间不进入时间趋势，未验证的头皮候选不得生成趋势。真实模型效果须单独在本机验证，单元测试或安装成功不能代替。

## 行动计划工作流与边界

人工读取当前今日计划使用 action_plan.today.read；生成使用 action_plan.jobs.create，观察使用 action_plan.jobs.events，状态使用 action_plan.jobs.read。要替换今天已保存的计划，显式设置 replace_today=true。创建返回任务快照与ID，events操作返回NDJSON进度流；只有收到明确的 done=true 且未收到 error/STREAM_ERROR，才可视为生成成功。完成后再次调用 action_plan.today.read，检查最新日期、分析与计划内容是否完整，再对外说明已经更新。失败、超时、缺少完成事件或响应不完整时，不得把旧计划说成新结果，也不得向用户声称替换成功。

“每隔 N 分钟自动检查数据变化”现在由 src/services/action_plan_scheduler.py 在后端生命周期内运行。成功版本与来源指纹保存在运行目录的原子元数据文件中；失败不会推进版本。React 只读轮询任务状态、显示进度和接受用户发起/取消，不触发定时生成。统一桌面端与 CLI/MCP 使用 /api/v1/capabilities、/api/v1/operations 和 /openapi.json 发现协议，详见 docs/application-architecture.md。

行动计划只通过 canonical /api/v1/action-plan/jobs 进入单一 ActionPlanJobService。action_plan.jobs.create 返回稳定任务 ID；重复请求合并到正在运行的任务，响应 reused=true。断开观察不会取消生成；需显式调用 action_plan.jobs.cancel。任务仅在收到完成信号且验证新保存结果完整后成功。事件只做有界进程内保留；后端重启后任务 ID 可失效，已保存计划不丢失。

行动计划两轮统一使用生成时的界面语言（中文、英文或「跟随系统」的实际语言），结果记录 `meta.output_language`。成功切换到不同语言后，若今天有一份完整但语言不匹配（或未标记语言）的旧计划，后端在现有任务队列中更新一次；不依赖自动生成开关或数据检查间隔。切换不修改 Excel、个人提示词或历史计划文件。生成失败时保留旧内容，过时语言的执行不提交，两轮完整保存后才更新当前页面。

默认行动计划输入使用自适应前缀布局，不再按固定“最近一天/七天”判定稳定性。Markdown、Time 单日与财务单条记录按实际指纹变化保留稳定区/易变区；修改和新增进入尾部，至少三次独立观测且 24 小时未修改后才允许批量归档，归档批次至少间隔 24 小时。状态保存在已配置 history/cache-layout 下的私有 JSON，仅有指纹、排列、计数和时间，不存提示词正文。动态统计、当前时间、源顺序映射放尾部；源数据完整、最新、无旧值补丁。超预算必须报错，不得静默省略历史行。第二轮原样继承第一轮全部消息和完整回答。首次新布局需要预热，实际命中率以 provider 返回的 hit/miss tokens 为准，不承诺固定百分比。实现与验证见 docs/adaptive-prompt-cache.md；财务独立生成入口暂保留原显式格式。

行动计划组装资料、发送前校验和界面告警共用后端计算的可用输入预算。优先采用该次请求的模型及服务声明的限制，为回复和协议开销留出空间；25 万 tokens 是未知上下文时的兜底总量，不是已知大窗口模型的固定上限。两轮及重试按各次实际使用的服务与模型分别判断，不用合计用量比较单次预算。界面只显示后端记录的判断，兜底值标为“Vantage 建议值”；旧历史没有对应预算和告警信息就不补算，也不改写历史。

## 用户可见操作映射

仪表盘的活动时间轴位于时钟卡片与媒体卡片之间，按本地日历日显示 00:00–24:00。默认跟随今天；可通过日期选择器、前后一天按钮或在日期上滚动滚轮回看，再一键回到今天。只有今天显示当前时刻线。`system.activity_timeline.read` 的可选 `date` 同时选择日记和在位记录的日期，不改变系统时钟。日记读取 Time.xlsx「记录」页临时副本：在选中日期行按明确时刻识别活动，包括「洗澡」等独立活动列。有明确起止的画成紫色区段，跨午夜只画所选日的部分；单个时刻画成紫点，不推算时长。悬停或聚焦可查看活动名称和时间；时长、配速、含义不明的数字不绘制。无记录与文件暂不可读分别显示；不读取账号页、不写原表、不调用模型。

同一条轴绿色是在位采集证据，紫色仍是 Excel 活动。绿色只读取已配置的自动截图和摄像头照片目录中所选日期标准文件名的时间戳，不打开图片、不重新识别、不新增采集或独立在位记录。多屏与两类文件按分钟去重，同分钟优先自动截图；相邻样本的实际时间差不超过 3 分钟就合为一段，超过则断开。这是基于采集时间的区间估算；单个样本画点，不显示时长。重叠时可同时查看活动与在位详情，即使 Excel 暂不可读也不影响绿色标记。

设置→通用→中文字体通过同一settings.json的`chinese_font_family`保存，默认`microsoft-yahei`，可选`noto-sans-sc`、`microsoft-jhenghei`、`pingfang-sc`。字体选择独立于显示语言；成功保存后统一更新正文、标题、控件、代码/日志、Never Stop Shadow DOM及ECharts Canvas/HTML提示框，重开后保留。只使用本机字体，不下载或打包字体；所选字体缺失时明确后备到微软雅黑、苹方及系统字体。正常英文/数字保留Inter、Segoe UI或Consolas优先级。

设置→通用的字号（`font_size_percent`，85–150 的整数，默认 100）和减少透明度（`reduce_transparency`，默认 false）同样保存在 settings.json。字号可在保存前预览；保存后网页、图表和 Never Stop 统一缩放文字，不改变媒体像素和系统字号。顶部导航、分段选择器与工具按钮使用同心圆角；只有浮动控件使用背景模糊，开启减少透明度或系统高对比度时使用实色界面。

图表页可见时每30秒自动核对来源，切回图表页或恢复窗口焦点时立即核对；隐藏页面暂停请求，返回时补查。后端对Time.xlsx和Balance Sheet.xlsx全部内容计算版本，不只看最近记录，也覆盖文件替换、删除、重建和跨日财务口径。`plots.read`可传上次成功的`known_revision`；数据未变化返回`unchanged`，不重新计算或重绘。新数据完整读取后更新，保留显示模式和缩放；并发请求合并，变化中的工作簿不发布为完整缓存。暂时读取失败时保留原有对应图表、明确提示并重试；确定性无数据则清空相应旧图，不用过期数据冒充新结果。只在本机读取，不修改原表，也不触发AI分析。

图表页的蛙泳趋势与跑步共用 Time.xlsx 的只读临时副本，优先读取「记录」页的「运动」列。仅纳入明确标为蛙泳的记录；距离统一为米，配速统一为每 100 米，未记录配速时仅用同一次的距离和用时换算，心率不估算。HRC 用同一场的游速除以心率（m/beat），缺少配速或心率时留空。多轴折线按场次等距排列，同一天的多场依原记录顺序各占一列。

图表页「行为与训练」的跑步卡片在蛙泳之前，包含总览、跑姿结构、HRC 趋势三个视图。总览的 HRC 复用后端已有数据，与蛙泳同为紫色虚线；步频、步幅摘要可直接看到，有需要再切到详情。各视图保留自己的缩放，后端图表 ID、数据来源和计算口径不变。

资产与消费图保留按快照日期绘制的资产折线。消费按记账日期归入自然月，同月各期实际消费相加，在独立右轴画折线，每月一个点，不累加日均值，也不把跨月期间的金额假摊到每天。月份无记录或有缺失金额时断线，不补零；本月只统计已记录部分，预测不计入月消费。

开销表的 AI Shopping Ideas / AI 购物推荐跟随界面语言。按语言分别读写缓存；可见页面切换语言后，优先加载目标语言缓存，缺失时沿用原有生成流程，新结果返回前保留并标记上一批。模型生成的商品名称与理由等正文随语言变化，分类 ID 和已隐藏记录不变。其他页预加载开销表不会自动触发购物推荐生成。

“衣服尺码”页只使用一个现有Excel、一个Sheet1作为业务数据源；默认在既有个人数据根寻找衣服尺寸工作簿，也可通过共享settings.json的`clothing_workbook_path`指定。每次先复制稳定临时快照，保存要求版本指纹一致且Excel未占用；有冲突保留草稿，禁止自动重试覆盖。原A:J历史记录不重解释或重写，K:S保存试穿记录，额外口径元数据存同表S列注释；复杂Excel结构拒绝回写，避免静默丢失。新尺寸追加，已有行仅更新试穿反馈。

截图提取只在用户点击后把该图片发送给当前选中的AI服务与模型，不自动切换备用服务，不改绘图模型配置；能否读图以实际调用为准。不上传工作簿或历史反馈，不另建模型环境；未知单位、胸围口径、衣长/袖长起点或部件必须校对，未确认不得比较或保存。本地比较按具体款式/类别、同部件和同测量口径筛选；平铺胸宽仅在明确口径下乘二并说明，误差未知不伪造确定性。身体尺寸不混入成衣比较，整件反馈不证明外壳/内胆单独合适，肩部显窄不等同活动受限。用户私人记录和截图不得加入仓库，公开测试使用合成记录。

回写前的高级结构拒绝策略参考[openpyxl官方的保存警告](https://openpyxl.readthedocs.io/en/stable/tutorial.html#loading-from-a-file)；截图使用兼容对话接口的[Base64图片输入格式](https://developers.openai.com/api/docs/guides/images-vision?api-mode=chat)，实际能力仍由所选服务决定。

作息图保留原 ECharts 布局和每日曲线，提供历史平均、分段平均、平均折线、30日趋势四个互斥模式。`settings.json` 的 `sleep_chart_mode` 是唯一持久化入口，默认 `segments`，兼容原有枚举 `monthly`；前端通过共享设置接口读写，不使用独立浏览器存储。分段与折线模式按当前原生缩放可见范围自适应：不超过3日历月按周、超过3个月不超过1日历年按月、超过1年不超过3年按季度、超过3年按年，界面明确显示粒度。周为周一至周日，周／月／季度／年均值分别至少4／7／21／84个有效日期，直接按全部来源中的日记录加权计算完整日历段，不平均月均值、不因平移截断分组；缺失不补零，来源首尾未完整段显式区分。全部历史均线与向后30日均线（至少15天）口径固定，均按跨午夜连续小时与UTC日期计算。粒度为派生显示状态，不写入JSON；模式切换保留缩放与固定纵轴，原摘要仍明确标为近45条记录。

作息图的模式切换即时生效，不等待偏好读取或保存。单次设置请求最多等待 5 秒；保存失败时保留当前画面并提示重试，不把临时选择冒充为已持久化。快速切换只串行保存最后一个待提交选项，旧读取不会覆盖新选择；图表保存不触发托盘、主题或登录启动项更新。

仪表盘在 CPU 使用率下方显示 CPU、GPU 实测温度（°C）。`system.statistics.read` 的 `cpu_temperature_c`、`gpu_temperature_c` 独立返回；无可信读数时对应字段为 `null`。Windows 使用 NVIDIA 驱动的 `nvidia-smi` 和已在运行的 LibreHardwareMonitor/OpenHardwareMonitor 传感器，不自动安装驱动或申请管理员权限；不使用主板温度代替 CPU 温度。

仪表盘磁盘剩余时间由后端 `system.statistics.read` 的 `storage_forecast` 提供，按近期实际保存的照片和所有屏幕截图的字节数、采集时间推算，不使用前端轮询间隔、单张预览图大小或扫描未完成的历史总量。启动预热、样本不足、采集停滞或读取失败时显示“暂无法估算”；多目录跨卷时按最先耗尽的卷估算。仅保留有界进程内统计，不新增私人文件持久化。此为近期采集速度延续时的估算，不包括其他软件的磁盘写入。

下表由当前 automation catalog 与 CLI 命令生成规则整理。MCP 工具名与第二列相同；目录中标为 desktop_only 的工具是可发现但不能从 CLI/MCP 完成的窄桌面动作，应通过 Vantage 可见 UI/电脑操作。

| Vantage 界面能力 | Catalog / MCP 工具 | CLI 命令 |
| --- | --- | --- |
| 后端版本与能力 | system.capabilities.read | vantage system capabilities read |
| 衣服尺码与试穿历史快照 | clothing.state.read | vantage clothing state read |
| 衣服工作簿路径设置 | clothing.config.update | vantage clothing config update |
| 尺码截图提取（用户主动发送图片） | clothing.extract | vantage clothing extract |
| 已校对尺码本地比较 | clothing.compare | vantage clothing compare |
| 追加衣服或更新试穿反馈 | clothing.records.save | vantage clothing records save |
| 行动计划来源版本 | action_plan.source_revision.read | vantage action-plan source-revision read |
| 创建/加入行动计划任务 | action_plan.jobs.create | vantage action-plan jobs create |
| 列出行动计划任务 | action_plan.jobs.list | vantage action-plan jobs list |
| 读取任务 | action_plan.jobs.read | vantage action-plan jobs read |
| 观察任务事件 | action_plan.jobs.events | vantage action-plan jobs events |
| 显式取消任务 | action_plan.jobs.cancel | vantage action-plan jobs cancel |
| 后端调度状态 | action_plan.scheduler.read | vantage action-plan scheduler read |
| 服务与相机状态 | system.status.read | vantage system status read |
| 今日活动与已确认在位时段（本地只读） | system.activity_timeline.read | vantage system activity-timeline read |
| CPU、内存、磁盘及媒体存储统计 | system.statistics.read | vantage system statistics read |
| 相机检测框显示切换 | system.detection.toggle | vantage system detection toggle |
| 在系统文件管理器打开照片/截图目录 | system.media.open_folder | vantage system media open-folder |
| 当前可信位置的空气质量 | system.air_quality.read | vantage system air-quality read |
| 最新照片/截图及扫描状态 | system.media.latest.read | vantage system media latest read |
| 久坐状态 | sedentary.read | vantage sedentary read |
| 刷新仪表盘图表缓存 | plots.refresh | vantage plots refresh |
| 读取仪表盘图表 | plots.read | vantage plots read |
| 读取今日行动计划 | action_plan.today.read | vantage action-plan today read |
| 读取聊天上下文 | chat.context.read | vantage chat context read |
| 重置聊天上下文 | chat.context.reset | vantage chat context reset |
| 读取模型用量 | usage.read | vantage usage read |
| 列出已配置模型 | models.list | vantage models list |
| 保存默认服务与模型（写操作，仅接受 provider_route 与 model） | models.preference.update | vantage models preference update |
| 发现特殊 provider 模型 | providers.special_models.discover | vantage providers special-models discover |
| 发现模型 | models.discover | vantage models discover |
| 向模型发送聊天并读取流 | chat.send | vantage chat send |
| 转录本地音频文件 | media.transcribe | vantage media transcribe |
| 读取近期后端日志 | logs.read | vantage logs read |
| 读取采购建议 | finance.recommendations.read | vantage finance recommendations read |
| 重新生成采购建议 | finance.recommendations.regenerate | vantage finance recommendations regenerate |
| 隐藏一条采购建议 | finance.recommendations.dismiss | vantage finance recommendations dismiss |
| 查看已隐藏采购建议 | finance.recommendations.dismissed.list | vantage finance recommendations dismissed list |
| 恢复全部已隐藏采购建议 | finance.recommendations.dismissed.clear | vantage finance recommendations dismissed clear |
| 恢复一条已隐藏采购建议 | finance.recommendations.dismissed.restore | vantage finance recommendations dismissed restore |
| 读取资产负债表 | finance.balance_sheet.read | vantage finance balance-sheet read |
| 启动面部历史分析 | face.analyze | vantage face analyze |
| 读取实时人脸状态 | face.live.read | vantage face live read |
| 读取面部历史报告 | face.report.read | vantage face report read |
| 导出面部历史 Excel | face.export | vantage face export |
| 读取面部分析进度 | face.progress.read | vantage face progress read |
| 本地黑眼圈模型环境状态 | face.local_status.read | vantage face local-status read |
| 读取身体分析状态 | body_analysis.status.read | vantage body-analysis status read |
| 读取最新身体分析报告 | body_analysis.report.read | vantage body-analysis report read |
| 查看报告生成的掩膜/覆盖图 | body_analysis.asset.read | vantage body-analysis asset read |
| 显式安装可选本地分析环境 | body_analysis.environment.install | vantage body-analysis environment install |
| 手动重试身体分析 | body_analysis.run.retry | vantage body-analysis run retry |
| 选择照片/模型目录（仅桌面可见 UI） | body_analysis.directory.pick | vantage body-analysis directory pick |
| 读取项目进度 | project_progress.read | vantage project-progress read |
| 读取脱敏设置和运行目录 | settings.state.read | vantage settings state read |
| 更新设置和 provider 配置 | settings.update | vantage settings update |
| 打开配置路径（仅发现，不可调用；转可见 UI：设置 → 数据与日志 → 配置/历史/日志 → 打开） | settings.open_path | vantage settings open-path |
| 读取显示语言偏好 | settings.display_language.read | vantage settings display-language read |
| 更新显示语言偏好 | settings.display_language.update | vantage settings display-language update |
| 读取系统区域设置（仅发现，不可调用；转可见 UI：设置 → 通用 → 系统区域设置） | system.locale.read | vantage system locale read |
| 更新窗口标题栏主题（仅发现，不可调用；转可见 UI：设置 → 通用 → 主题） | window.title_bar_theme.update | vantage window title-bar-theme update |
| 读取首次运行引导状态 | onboarding.state.read | vantage onboarding state read |
| 选择旧数据根目录（仅发现，不可调用；转可见 UI：首次运行引导 → 迁移数据 → 选择文件夹） | onboarding.legacy_root.pick | vantage onboarding legacy-root pick |
| 完成首次运行引导 | onboarding.complete | vantage onboarding complete |

Windows对工作簿直接读取返回PermissionError时，图表版本检查使用原生文件复制创建短期只读快照后计算摘要；原文件前后身份仍须一致，快照成功或失败都会清理。不改变文件权限，不要求关闭Excel，不把临时副本当作新的业务数据源。

## 代码与测试定位

- 目录、schema、可用性和操作元数据：src/services/automation_catalog.py。
- 统一 HTTP/配置客户端：src/services/vantage_client.py。
- CLI 参数、发现、渲染与退出码：src/cli.py；MCP stdio、工具和资源：src/mcp_server.py。
- HTTP 组装入口：src/server.py；按职责划分的路由与适配：src/backend/；独立任务/调度服务：src/services/action_plan_jobs.py 与 action_plan_scheduler.py；设置 JSON 清洗及持久化：src/core/user_config.py；应用与数据目录：src/core/config.py。
- 桌面设置与窄 OS 侧效果：src/webapp/main.cjs、src/webapp/preload.cjs；行动计划 UI 和只读任务观察：src/webapp/src/components/ActionPlan.jsx、src/webapp/src/utils/actionPlanJobs.js、src/webapp/src/utils/actionPlanStream.js。
- 重点测试：tests/test_automation_catalog.py、tests/test_vantage_client.py、tests/test_cli.py、tests/test_mcp_server.py、tests/test_settings_automation_endpoint.py、tests/test_vantage_skill.py；完整操作覆盖由 tests/test_automation_parity.py 负责。

实现功能后根据改动运行 Python 测试、src/webapp 的 lint/test/build 与运行时打包测试。真实安装验收应区分源码测试、构建包、安装后运行；未执行的步骤必须明确写为未验证。
