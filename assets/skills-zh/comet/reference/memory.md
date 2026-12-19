# 按需使用与记录记忆

首次实质性回复、提问和选择工作区前，核对个人画像、项目偏好与项目规则。没有当前工作区有效的来源、开关和适用条件时，运行一次 `comet task . --sources --json`。切换工作区、配置或偏好文件变化后重新定位。按两类资料各自的 provider 读取，跳过 `disabled`。来源不可用时说明缺口，不沿用旧路径。

优先遵守当前指令、项目约束和已确认的决定。记忆不代替授权。把适用偏好落实到行动中。只有记忆或项目经验改变决定、避免重复提问或产生冲突时，才向用户简短说明一次依据，不复述私人记录。

- 短文件直接读，长文件先看标题或用 `rg` 定位，多文件从目录或索引选读。用文件工具或 `cat` 打开需要的原文，路径含空格时加引号。信息够用即停。
- 只打开本次提供的 `personal.profile` 和 `personal.project`。按 `conditions` 的文件与行号核对阶段、操作、路径和任务，条件未确定时暂不应用，明确后再核对。若返回 `personal.read`，用该命令补查，不能按已知文件名绕过它。不要遍历其他项目的私人文件。
- 优先查项目指引、现行规范和架构。按 `knowledge.include` 的项目相对路径模式选读团队文档，沿 `knowledge.index` 指向的 `MEMORY.md` 相对链接打开经验原文。历史归档只作参考。读过索引不代表读过正文。
- Verify 前核对适用的强制检查。可在索引所在目录用 `rg -l "^verification:" -g "*.md"` 找到带验证命令的经验，按 `paths`、`operations`、`phases` 核对适用范围。结构化策略按 `knowledge.enforced` 用 `comet knowledge list . --state enforced --json` 查阅。依据当前代码、配置与授权确认命令，保留实际结果。
- 远程个人记忆按需用 `comet memory retrieve . --task "<任务>" --json`。数据库或远程项目知识用 `comet knowledge list . --json`、`comet knowledge query . --task "<主题>" --json` 或 `comet knowledge get . --id <id> --json`。检索个人记忆或查询主题时按已知条件补 `--phase`、`--path`、`--operation`。项目记忆文件与仓库文档仍在本地。读取失败说明缺口，继续可完成的工作，不用过期缓存代替远程结果。
- 切换阶段、交接和恢复时复用仍有效的内容，只补缺失资料。直接阅读无需投递回执，不必逐阶段运行 `comet task`。

- 排查时按需查。文件线索不足时，用 `comet knowledge query <project-root> --task "<问题>" --json` 补查。
- 使用 Local 时，若本次工作核实了缺失或变化的模块、依赖或构建命令，按 `comet knowledge record --help` 记录项目事实。用 `--evidence` 引用声明该事实的项目相对文件路径，可附行号。无需额外扫描或运行构建。
- 复验通过后按需记。仅保存后续任务可复用的项目经验，用 `comet knowledge remember` 写入。用 `comet knowledge forget` 移除错误或过时的经验。
- 确认偏好或协作习惯可复用时，先用 `comet memory retrieve` 查找匹配项。用 `comet memory remember` 新增，用 `comet memory correct` 更新，用 `comet memory forget` 移除失效条目。
- 用 `comet task <project-root> --complete --workflow <native|classic> --change <change-id> --json` 记录完成。没有可复用内容时跳过保存。记忆检索或保存失败不阻断任务完成，交付时说明实际结果。
