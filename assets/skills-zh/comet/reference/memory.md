# 按需使用与记录记忆

- 排查时按需查。用 `comet knowledge query <project-root> --task "<问题或惯例>" --json` 检索经验。有摘要但缺少正文时，沿原任务参数追加 `--expand-context`。
- 复验通过后按需记。仅保存后续任务可复用的项目经验，用 `comet knowledge remember` 写入。用 `comet knowledge forget` 移除错误或过时的经验。
- 确认偏好或协作习惯可复用时，先用 `comet memory retrieve` 查找匹配项。用 `comet memory remember` 新增，用 `comet memory correct` 更新，用 `comet memory forget` 移除失效条目。
- 用 `comet task <project-root> --complete --workflow <native|classic> --change <change-id> --json` 记录完成。没有可复用内容时跳过保存。记忆检索或保存失败不阻断任务完成，交付时说明实际结果。
