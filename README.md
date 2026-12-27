# Herdr Chat UI

[![CI](https://github.com/ChristoferMendes/herdr-chat-ui/actions/workflows/ci.yml/badge.svg)](https://github.com/ChristoferMendes/herdr-chat-ui/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ChristoferMendes/herdr-chat-ui)](https://github.com/ChristoferMendes/herdr-chat-ui/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

<p align="center">
  <a href="#features">features</a> · <a href="#install">install</a> · <a href="#quick-start">quick start</a> · <a href="#keys">keys</a> · <a href="#configuration">configuration</a> · <a href="#limitations">limitations</a> · <a href="CHANGELOG.md">changelog</a>
</p>

A native chat for **Pi, Claude Code, Codex, Antigravity, omp and Devin** in the
[Herdr](https://herdr.dev) desktop app, in place of their terminal UIs. Each
agent is the CLI you already use, with your login, settings, extensions,
skills and sessions. This fork builds on [Adam Chmara's herdr-chat](https://github.com/ChmaraX/herdr-chat).

> **Pairs well with**
> - [herdr-gitview](https://github.com/ChmaraX/herdr-gitview): review, stage, and commit agent changes
> - [herdr-nvim](https://github.com/ChmaraX/herdr-nvim): a persistent nvim sidebar, one key away

## Features

- **One chat for every agent** - the same timeline, keys and pickers for Pi,
  Claude Code, Codex, Antigravity, omp and Devin. Each control shows only where the agent
  supports it.
- **Readable answers** - streaming markdown, highlighted code, Mermaid
  diagrams you can zoom, and tool cards with diffs and exit codes.
- **Approvals** - allow once, always, or deny with a reason, by key.
- **Questions** - answer agent questions in the chat, with choices, typed text,
  or Cancel. Pi gets `ask_question` in RPC, or `herdr_ask_question` when another
  extension already owns the name. Claude Code, Codex and ACP agents get the
  same tool through a session-local MCP server. Native questions still
  work. An older ACP client that ignores supplied MCP servers won't expose the
  fallback. Restart an open chat's host with `/reload` to load the new tool.
- **Write at any moment** - while the agent works, Enter sends and it reads the
  message at its next step; Claude Code and Devin read it at once, and their command
  goes on in the background. Enter again, or **Send now**, interrupts for it, as
  ⌘Enter (Ctrl+Enter) does from the start. ⌥Enter leaves it for after the run. Waiting
  messages can be edited, moved or removed.
- **Pickers** - search, pin and archive models; pick a supported thinking effort
  for each model, and reuse permission choices per agent.
- **Drafts** - each chat keeps its composer text, skill pills and saved attachments
  locally across hot reloads and app restarts. Interrupted sends can return to the
  composer for review; the chat never resends them automatically.
- **The branch** - under the composer, a click copies it. It follows
  switches made anywhere, the agent's own included.
- **Usage limits** - the composer shows the subscription's 5-hour and weekly bars
  when the provider reports them. Claude Code and Codex push changes as soon as
  they have new numbers. Pi with Codex OAuth, and recent Claude Code as a fallback,
  read the account at startup, at most every 15 seconds during a run and once after
  it settles, subject to provider throttling. The bars show the latest reported
  balance, not an estimate from local tokens. Devin's ACP does not expose an
  account quota; Antigravity and omp also do not provide these windows.
- **`/usage`** - a panel with what is left of each limit, when it resets, the
  plan, and this session's context and tokens; a click on the composer's bars opens
  it too. With what the agent reports: free resets and when they expire, a model's
  own limit, credits or extra usage, tokens per day. For Claude Code, Codex, omp
  (each login) and Pi on a ChatGPT subscription; Devin and Antigravity report no
  account limits, so theirs shows the session. The panel only reads: it never
  spends a free reset.
- **Slash commands and skills** - your commands, prompt templates and
  skills, plus the built-ins (`/model`, `/compact`, `/resume`, `/fork`,
  `/tui`…). A skill becomes a pill in your message.
- **The agent's own screens** - `/login`, `/settings` and the commands that
  only exist in the agent's terminal UI open in a dialog over the chat.
  `/tui` continues the session there.
- **`/fork`** - a new session up to any earlier message, with that message
  back in the composer.
- **Continue as chat** - right-click a running Pi, Claude Code, Codex,
  Antigravity or omp terminal → **Continue as chat**: the chat takes over its session.
- **Sub-agent chats** - your agents start their helpers as chats. Click a
  helper's row in the agents list to read along or type to it.
- **A normal Herdr agent** - each chat has a status in the agents list and
  tab bar, `hc send` reaches it and `hc read` prints its transcript.

## Requirements

- The **Herdr desktop app** (0.1.12 or later), and herdr-core (`hc`) on
  `PATH`.
- **Node 20** or later.
- At least one agent on `PATH`, signed in: `pi` (1.5 or later), `claude`,
  `codex`, `agy` (Antigravity), `omp` (oh-my-pi) or `devin` (Devin CLI).
- macOS, Linux or Windows. On Linux, pasting an image needs `wl-paste`
  (wl-clipboard, Wayland) or `xclip` (X11), and large images are shrunk with
  ImageMagick when it's installed (else sent as they are). On Windows, the
  install runs in Git Bash ([Git for Windows](https://gitforwindows.org)), and
  the clipboard, the process list and image shrinking go through the built-in
  Windows PowerShell (ImageMagick's `magick` first, when installed). Agents
  installed with npm (`claude.cmd`, `codex.cmd`, `pi.cmd`) work as they are.

## Install

Start Herdr once before installing. On **macOS**, **Linux** or **Windows with Git Bash**:

```sh
curl -fsSL https://raw.githubusercontent.com/ChristoferMendes/herdr-chat-ui/refs/heads/main/install.sh | sh -s -- --app
```

Or from **Windows PowerShell** (requires Git for Windows):

```powershell
& ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/ChristoferMendes/herdr-chat-ui/refs/heads/main/install.ps1).Content))
```

Both download the same release, verify its checksum, install the mods, bind ⌘I
(Ctrl+Alt+Shift+P on Linux and Windows) to the launcher where it's free, and point the agents list and the right-click
menu at the chat. No clone, no npm install. Or ask the agent in your Herdr
window to "install github.com/ChristoferMendes/herdr-chat-ui".
An existing upstream install uses the same mod IDs and state folder, so the fork takes
its place without moving your chat history. Before replacing a version that did
not save drafts, copy any unsent text in its open chat panes. Do not run both
installers against the same Herdr home.

- **Update:** once a day the app looks for a new release and offers it
  (**Update** installs it), or run the same command again. Then it asks to
  restart the open chats on the new version: each keeps its conversation,
  and one that's working restarts when it's done. **Later** leaves a
  Restart button in each of them; `/reload` does the same.
- **Uninstall:** the same command with `--uninstall`. It puts back exactly
  what install changed.
- **Options:** `--no-subagents` (no sub-agent templates or notes),
  `--no-layout` (leave your layout alone), `--mods-only` (refresh mods and shell
  helpers without changing the layout, keys or agent setup), `--no-shell-chat`
  (disable the installer's shell hook, including on subsequent updates). The full list of what install
  changes is in [herdr-app/RECIPE.md](herdr-app/RECIPE.md).

## Quick start

1. **Open a chat.** Choose a supported local agent from **+** in the tab bar.
   It opens in Chat UI, in a new tab, without starting the agent's terminal UI.
   You can also use ⌘I (Ctrl+Alt+Shift+P on Windows/Linux) or **New agent chat**
   in the command palette. The **Terminal** entry in **+** still opens a shell.
2. **Talk to it.** Enter sends. `@` finds files; paste or drop an image to
   attach it. While it works, Enter still sends, Enter again
   interrupts for it, and ⌥Enter leaves it for after the run; Esc stops.
3. **Pick a model or effort.** Click the chips under the composer, or
   `/model` and `/thinking`.
4. **Approve.** An approval card takes 1, 2 or 3: allow once, always, deny.
5. **Go further.** `/fork` from an earlier message, `/resume` another
   session, `/tui` for the agent's own terminal UI on the same session, in the
   chat's pane (quit it, or **Continue as chat**, to come back).

## Keys

| Key | Where | What |
|---|---|---|
| ⌘I | anywhere | The launcher (⌘J A when ⌘I is taken) |
| Enter / ⌥Enter | composer | Send; while the agent works, for its next step / for after the run |
| ⌘Enter (Ctrl+Enter) | composer | Send now: interrupt the agent for it (with nothing typed, for the message that waits) |
| Esc, ⌃C | chat | Stop the run (Esc also closes a menu or dialog) |
| 1–9, ↑↓, Space, Enter | an approval or question card | Answer it, with nothing typed |
| ⇧⌘M / ⇧⌘T / ⇧⌘A | chat | Model, effort, permission-mode picker |
| ⇧Tab | composer | Next permission mode (next thinking level for Pi) |
| ⌥⌘T | chat | `/tui` |
| Ctrl+D (⌃D on macOS) | chat | Return to the terminal. If a run or draft is present, press again to confirm. |
| ⇧⌘R | chat | Resume another session |
| ⇧⌘N | chat | A new chat with the same agent, same folder |

On Linux and Windows the chat's keys use Ctrl where macOS uses ⌘: [the Linux
keys](herdr-app/mods/chat/KEYS.md).

Change them, or bind a key per agent, in
`~/.config/herdr-app/data/herdr-chat/keys.json`:
[herdr-app/mods/chat/KEYS.md](herdr-app/mods/chat/KEYS.md).

## Configuration

The model, effort, permissions, MCP servers and the rest stay in each
agent's own settings: the chat runs the same CLI you use in a terminal.
What the chat itself takes goes in
`~/.config/herdr-app/data/herdr-chat/settings.json` (install never writes
it; every key is optional):

```json
{
  "env": { "KEY": "value" },
  "pi":     { "command": "/path/to/pi", "args": ["--model", "anthropic/claude-sonnet-4-5"] },
  "claude": { "env": { "CLAUDE_CONFIG_DIR": "/path/to/config" } },
  "codex":  { "tui": ["my-wrapper", "codex"] },
  "updates": { "check": false },
  "cost": false,
  "limits": false
}
```

`env` is for every agent. Per agent: `command` (instead of the one install
found), `args` (added to the agent's), `env`, and `tui` (the program `/tui`
runs). A new chat picks up a change. `updates.check: false` stops the daily
look for a new release (a release install only); `updates.feed` points it at
another URL with GitHub's release JSON. `cost: true` shows the session cost under
answers and in the composer (hidden by default).
`limits: false` hides the usage limits. Pi's bundled quota bridge can be disabled
with `"pi": { "env": { "HERDR_CHAT_PI_QUOTA": "0" } }`; it uses Pi's own Codex
OAuth and does not store credentials in Herdr. Only limit numbers and the plan's name travel to the UI.

Pins, archives and per-model effort are local to Chat UI in
`data/herdr-chat/model-preferences.json`. They do not read or write Pi's settings.
Drafts use Herdr's local mod storage and are not shared with the agent; simply clear
or send the draft to remove it. An image pasted just before a reload can only be
restored once its attachment file exists; the text is stored on each edit.

The full installer enables the chat's pane header in your layout, including on
single-pane tabs. It leaves custom header mods alone. The header's **Terminal**
button (or `/tui`) continues the session in the agent's terminal UI in the same
pane. **Chat** brings the chat back, as does quitting the terminal UI. If the
layout doesn't draw the chat header, the chat draws its own toolbar and opens
the terminal UI in a dialog with a **Back to chat** button.

The **Default: Chat / Terminal** switch in the toolbar and in the agent launcher
saves how new agents open in Herdr. It applies to the integrated **+** menu, agent
shortcuts, and bare agent commands when the shell hook is enabled. It doesn't
switch open sessions: use **Terminal**, **Chat**, or **Continue as chat** for those.

On macOS, a full install adds a removable block to the current Bash or Zsh
startup profile. Open a new Herdr terminal after installation: a bare `pi`,
`claude`, or other supported agent name switches that pane to chat before the
terminal UI starts when Chat is the default. `Ctrl+D` restores the same shell. Commands with arguments,
existing aliases/functions, and shells outside Herdr keep their original behavior.
Use `--no-shell-chat` to skip or remove the block. On Linux the block is opt-in
with `--shell-chat`. On PowerShell, optionally dot-source
`data/herdr-chat/Enable-ShellChat.ps1` from your Herdr home in `$PROFILE`.

When a chat was opened separately, Ctrl+D returns to an idle shell or starts
one in the chat's folder. It does not switch to an agent's terminal UI. Use
`/tui` if you want to open the conversation in the agent's terminal interface.

Run the full installer (not `--mods-only`) after an upgrade to enable the pane
header, the **+** menu and the chat-scoped Ctrl+D binding. The **+** integration uses the shipped
Herdr tab bars as a base and leaves custom tab bars alone.

## Limitations

- **This computer only.** Chats run on this computer only: in another machine's space,
  New chat and Continue as chat say so.
- The host and Chat UI tests run on macOS, Linux and Windows. The real-window
  tests run on macOS or in a Linux test box (`tests/box/`).
- **Windows:** a chat's tab has two panes (the chat and its hidden host), so a
  layout that frames focused panes only in a split draws that frame around the
  chat. Continue as chat stops the TUI with `taskkill` (Windows has no SIGTERM):
  the agents keep their sessions as they go, so nothing is lost, but a TUI gets
  no chance to say goodbye.
- **Run the install again after a Herdr update.** The agents list and the
  right-click menu are copies of Herdr's, made at install time.
- **Only herdr-chat's agents list highlights the chat you're in.** Herdr's own
  list and other sidebars don't: Herdr has no way for a chat's pane to stand
  for its agent's terminal.
- **The agents list forgets its folds once.** In Herdr 0.1.19+'s sidebar,
  install and uninstall swap the agents block's mod, and Herdr keeps a mod's
  state by its name: the Idle group folds again, helpers unfold and the times
  start over. Pins stay.
- **Continue as chat on Codex guesses the session** when Codex runs on its
  shared daemon (the default): the newest session in that folder. With
  `codex --no-daemon` it's exact.
- **Codex reports no cost**, so its meter shows tokens only.
- **Not in the command palette.** Use the keys.

## Development

```sh
git clone https://github.com/ChristoferMendes/herdr-chat-ui
cd herdr-chat-ui && npm ci         # Node 22.18+ (Node 24 recommended)
./install.sh --app                # installs this checkout into the running app
./install.sh --mods-only          # deploy checked edits; Herdr hot-reloads the mod
```

`npm test` runs the host's tests (fake agents; `LIVE=1` for the real ones),
`npm run test:chat-ui` checks drafts, quotas and installation helpers, and
`npm run e2e` drives a private Herdr app. How it's built:
[docs/dev/](docs/dev/), [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
