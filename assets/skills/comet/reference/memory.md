# Use and save memory on demand

- When troubleshooting, run `comet knowledge query <project-root> --task "<problem or convention>" --json`. Use `--expand-context` with the original task selectors when you need the full text.
- Save reusable lessons after a fix passes verification. Use `comet knowledge remember` to save them and `comet knowledge forget` to remove incorrect or outdated lessons.
- When a preference or collaboration habit is confirmed reusable, run `comet memory retrieve` first. Use `comet memory remember` to add it, `comet memory correct` to update an existing entry and `comet memory forget` to remove a stale entry.
- Record completion with `comet task <project-root> --complete --workflow <native|classic> --change <change-id> --json`. Skip saving when there is nothing reusable. Continue completion if lookup or saving fails and report the actual result.
