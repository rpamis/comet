# Use and save memory on demand

Check preferences and the rules for the project and current directory before starting. Open known sources directly. If the location, service or settings are unknown, run `comet task . --sources --json` once in the workspace. Check the personal and knowledge providers independently. Skip disabled sources. Locate sources again when the project or configuration changes.

- Read short files directly. For long files, scan headings or search with `rg`. For multiple files, start with the directory or index. Use a file reader or `cat`, quote paths containing spaces, and stop when you have enough evidence.
- Read the local profile and current project preferences. Check conditions by file, line, phase, operation, path and task. Leave other projects' personal files alone.
- Follow relative links from `MEMORY.md`. Check applicability, verification commands and current evidence. Prefer project guidance, current specs and architecture docs. Use archives for history. An index alone cannot verify a lesson.
- For remote preferences, use `comet memory retrieve . --task "<task>" --phase "<phase>" --json` as needed. For database or remote knowledge use `comet knowledge list . --json`, `comet knowledge query . --task "<topic>" --json` or `comet knowledge get . --id <id> --json`. Project memory files and repository docs remain local. Report unavailable sources, continue independent work and avoid substituting stale data for remote results.
- On phase change, handoff or recovery, reuse current material and read only missing information. Direct reads need no receipt or per-phase `comet task` call.

- When troubleshooting, supplement file reads with `comet knowledge query <project-root> --task "<topic>" --json` as needed.
- Save reusable lessons after a fix passes verification. Use `comet knowledge remember` to save them and `comet knowledge forget` to remove incorrect or outdated lessons.
- When a preference or collaboration habit is confirmed reusable, run `comet memory retrieve` first. Use `comet memory remember` to add it, `comet memory correct` to update an existing entry and `comet memory forget` to remove a stale entry.
- Record completion with `comet task <project-root> --complete --workflow <native|classic> --change <change-id> --json`. Skip saving when there is nothing reusable. Continue completion if lookup or saving fails and report the actual result.
