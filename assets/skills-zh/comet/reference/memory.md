# 按需使用与记录记忆

开工前核对用户偏好、项目指引和当前目录的规则。已知来源和路径时直接读。来源、开关或位置不明时，在工作区运行一次 `comet task . --sources --json`。个人记忆与项目知识分别按各自的 provider 读取，跳过 disabled。切换项目或配置变化后重新定位。

- 短文件直接读，长文件先看标题或用 `rg` 定位，多文件从目录或索引选读。用文件工具或 `cat` 打开需要的原文，路径含空格时加引号。信息够用即停。
- 本地先看个人画像和当前项目偏好，按 conditions 的文件、行号、阶段、操作、路径和任务判断适用性。不要遍历其他项目的私人文件。
- 从项目记忆 `MEMORY.md` 沿相对链接打开经验。核对条目的适用条件、验证命令及当前证据。项目指引、现行规范、架构文档优先，历史归档只作参考。读过索引不代表读过正文。
- 远程个人记忆按需用 `comet memory retrieve . --task "<任务>" --phase "<阶段>" --json`。数据库或远程项目知识用 `comet knowledge list . --json`、`comet knowledge query . --task "<主题>" --json` 或 `comet knowledge get . --id <id> --json`。项目记忆文件与仓库文档仍在本地。读取失败说明缺口，继续可完成的工作，不用过期缓存代替远程结果。
- 切换阶段、交接和恢复时复用仍有效的内容，只补缺失资料。直接阅读无需投递回执，不必逐阶段运行 `comet task`。

- 排查时按需查。文件线索不足时，用 `comet knowledge query <project-root> --task "<问题>" --json` 补查。
- 复验通过后按需记。仅保存后续任务可复用的项目经验，用 `comet knowledge remember` 写入。用 `comet knowledge forget` 移除错误或过时的经验。
- 确认偏好或协作习惯可复用时，先用 `comet memory retrieve` 查找匹配项。用 `comet memory remember` 新增，用 `comet memory correct` 更新，用 `comet memory forget` 移除失效条目。
- 用 `comet task <project-root> --complete --workflow <native|classic> --change <change-id> --json` 记录完成。没有可复用内容时跳过保存。记忆检索或保存失败不阻断任务完成，交付时说明实际结果。
