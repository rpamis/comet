# Comet for Claude Code

Open a project in a local Claude Desktop Code session. Install the Comet CLI version that matches the plugin and a Node.js version supported by the Comet package. Verify that `node --version` and `comet --version` work from the desktop session. If they work only in a separate terminal, check the desktop process's PATH and open a new Code session.

## Add the marketplace

Run `pnpm build:claude-plugin --language en` from the Comet repository. The generated marketplace is at `dist/claude-plugin/<version>-en` and contains `.claude-plugin/marketplace.json` and `comet/`.

Add the directory from the local Code session's plugin browser and install Comet. You can also install it from Claude Code CLI on the same machine and then open a desktop Code session:

```sh
claude plugin validate <marketplace-directory>
claude plugin validate <marketplace-directory>/comet
claude plugin marketplace add <marketplace-directory>
claude plugin install comet@comet-market --scope project
```

Choose user or local scope instead if appropriate. To distribute it to a team, place the complete build output at the root of your GitHub marketplace repository and add that repository in the plugin browser. The build command produces a local artifact.

Use the plugin manager to upgrade, disable, or uninstall Comet. Open a new local Code session after changing hook or plugin settings.

## Switch from a file-based installation

Disable the plugin first. In a new project that uses a user-level file installation, run `comet workflow resolve . --activate --json` to finish initial project activation. With Comet CLI 0.5.9 or newer, run `comet plugin migrate . --platform claude`, review the changed paths, enable the plugin, and open a new Code session. In the Hooks view, confirm Write and Edit each use one plugin Router. The command backs up recognized Routers from project and user settings. Removing a user-level Router affects other projects sharing those settings.

After disabling or uninstalling the plugin, run `comet plugin restore . --platform claude` in the original project. Open a new Code session and check the standalone skills and Router. If you removed a Router manually under the older instructions, merge its Comet hook from the backup you made at the time.

## Workflows and Dashboard

Run `/comet:comet` to start or resume work. Comet selects Native or Classic from the project configuration. Classic projects continue using their existing dependencies.

Run `/comet:dashboard` and open the returned Dashboard URL in the Code tab's Browser. The Browser menu can route links to the built-in browser. The Dashboard serves the current project from the local session and closes when that session ends.

This plugin targets local Claude Code sessions. Desktop support depends on validation against the specific operating system and client version.
