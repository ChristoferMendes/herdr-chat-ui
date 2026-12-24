# Chat shortcuts

The chat binds these keys in its own key context only: they work while the
chat pane has the keyboard, never in a terminal pane, and none of them is one
of Herdr's keys or a key in the shipped `keys.json`. The same actions work for
every agent. An action the agent can't do (permission modes for Pi, effort for
a model without levels) says so in the hint line under the composer.

The defaults below are macOS's (`keys.default.json`).

**On Linux and Windows** `keys.default.linux.json` replaces the chords that differ there:
Ctrl where macOS has ⌘ (Super belongs to the desktop), on chords that Herdr's
own Linux keys, the desktop and the chat's text fields leave free:

| Action | Linux default |
|---|---|
| `model` / `effort` / `mode` | Ctrl+Shift+M / Ctrl+Shift+I / Ctrl+Shift+A |
| `tui` | Ctrl+Alt+Shift+T |
| `resume` | Ctrl+Shift+R |
| `latest` | Ctrl+Shift+↓ |
| `focusComposer` | Ctrl+L |
| `newChat` | Ctrl+Alt+N |

The others are the same as on macOS. Ctrl+C is a text field's copy there, so
`stop` on Ctrl+C works outside the composer and the pickers' fields only (the
Stop button's tooltip leaves it out); Esc stops the run anywhere. Checked
against Herdr 0.1.16's Linux keys, gpui-kit's text fields
(`crates/base/src/input/base/state.rs`), GNOME's defaults
(`org.gnome.desktop.wm.keybindings`, gnome-shell, gnome-settings-daemon's
media keys with Ubuntu's Ctrl+Alt+T) and KDE Plasma's (KWin, plasma-workspace,
Konsole's Ctrl+Alt+T).

| Action | Default | What it does |
|---|---|---|
| `steer` | ↩ (`enter`) | Sends the message. While the agent works, it **steers**: the message waits in the blue "On its way" lane and the agent reads it at its next step. With nothing typed, a second Enter sends the waiting message **now** (a double press doesn't). |
| `sendNow` | ⌘↩ (`cmd-enter`; `ctrl-enter` on Linux and Windows) | Sends the message **now**: what the agent is doing is interrupted, a running command included, and it reads the message first. With nothing typed, it does so for the newest waiting message, a follow-up too. |
| `followUp` | ⌥↩ (`alt-enter`) | Sends the message. While the agent works, it **queues a follow-up**: the message waits in the yellow "Follow-up" lane and is sent when the run ends, one per run. |
| `model` | ⇧⌘M (`cmd-shift-m`) | Opens the model picker. Press it again to close the picker. |
| `effort` | ⇧⌘T (`cmd-shift-t`) | Opens the model picker with the current model’s effort options. |
| `cycleEffort` | none | Switches to the next thinking level the model allows, wrapping around, and says it in the hint line ("Thinking: high"). It works only in the composer, and not while a menu is open. |
| `mode` | ⇧⌘A (`cmd-shift-a`) | Opens the picker for agents that offer permission modes, including Claude Code and Devin. |
| `cycleMode` | ⇧⇥ (`shift-tab`) | Switches to the next permission mode. For an agent with no permission modes (Pi), it switches to the next thinking level. It works only in the composer, and not while a menu is open. |
| `stop` | ⌃C (`ctrl-c`) | Stops the agent's run. Esc stops it too. |
| `tui` | ⌥⌘T (`cmd-alt-t`) | Continues the chat in the agent's own terminal UI (`/tui`), in the chat's pane. Also available as **Terminal** in the Personal pane header, where **Chat** then goes back. Quitting the terminal UI, or Continue as chat, goes back too. |
| `exitChat` | Ctrl+D (`ctrl-d`) | Closes the selected chat pane and returns to the shell, even outside its composer. With a draft or a running turn, press it again to confirm. |
| `resume` | ⇧⌘R (`cmd-shift-r`) | Opens the sessions picker (`/resume`). |
| `latest` | ⇧⌘B (`cmd-shift-b`) | Scrolls to the latest message. |
| `focusComposer` | ⌘L (`cmd-l`) | Puts the keyboard back in the composer and closes an open picker. |
| `newChat` | ⇧⌘N (`cmd-shift-n`) | Opens a new chat tab with the same agent in the same folder. |

`steer`, `sendNow` and `followUp` work in the composer only. In a menu Enter picks, and
on an approval card with nothing typed it answers. Shift+Enter is always a new
line. If you unbind `steer` (or move it to another chord), Enter in the composer
types a new line.

The composer is available while the agent connects. Enter queues an early
message for automatic delivery, and Esc can still put it back in the composer
before it has been sent. Model lists load in the background.

The picker and `cycleMode` remember the last permission mode you select for
that agent in `data/herdr-chat/settings.json`. New and resumed chats restore
it when the agent supports it. Sub-agent chats do not change this preference.

## Cards

With nothing typed in the composer, a card the agent waits on takes the keys:

- An approval card: 1–9 pick a choice, Enter the allow choice, Esc denies.
- A question card: one option is highlighted, at first the one the agent
  recommends (else the first). ↑↓ move the highlight through every question's
  options and its Other field. Enter answers the question with the highlighted
  option and moves on to the next unanswered question; when none is left, it
  sends the answers. Space ticks options of a multi-select question (Enter
  takes the highlighted one only when none is ticked); on a single-select
  question it does nothing. 1–9 pick an option of the highlighted question.
  On an Other field, Enter puts the keyboard in it. There, Enter answers with
  what you typed, and Esc hands the keyboard back to the composer. On a
  single-select question an option and Other text exclude each other: the
  card shows what it sends. Esc in the composer cancels the card.

## The queue

The lanes above the composer hold what you sent while the agent works, oldest
first. The blue lane says what a message waits for ("after $ npm test"). On each
row you can:
- **Send now**: the agent is interrupted, and reads it (with the other messages
  it hadn't read yet) at once. The follow-ups stay for after that;
- click it: the text (and its images) goes back into the composer and leaves
  the queue. Sending puts it back: a follow-up back with the follow-ups, a
  steer as a steer;
- ⇄: a follow-up goes in at the agent's next step; a steer waits for the run's end instead;
- ×: remove it.

Esc while the agent works stops it, and both lanes come back into the composer.

A steer that the agent already has can't always be taken back. Pi and Claude
Code let it go until the agent takes it. Codex has no way back, so its steer
rows have no ×, ⇄ or click. Devin and omp have a message the moment you send it,
so it goes straight into the conversation. Antigravity takes no steers: Enter while
it works queues a follow-up too. Follow-ups can always be taken back: the chat
holds them, not the agent.

Claude Code and Devin don't wait for a running command: it goes on in the
background, and they read your message at once. (Claude Code can move a command
once it has run for about 3 seconds.) Pi, Codex and omp read it when the command
ends; Send now stops the command.

The keys that open a chat (the launcher, ⌘I by default, and one per agent)
aren't chat keys: they are Herdr's global keys. Set them in the `"global"`
part of the same file, then run `./install.sh` again (it puts them in Herdr's
`keys.json`):

```json
{ "global": { "open": "cmd-i", "pi": "cmd-j p", "claude": null, "codex": null } }
```

`open` is the launcher (`mod.open:new-chat`), `pi`/`claude`/`codex` open that
agent's chat at once (`new-chat.pi`…). Left out: the default (⌘I for `open`,
⌘J A when ⌘I is taken; on Linux and Windows Ctrl+Alt+Shift+P; the others unbound). A chord you choose replaces what
had it, and uninstall puts that back. In the launcher, P, C and X pick.

macOS turns ⌘. into Esc before an app sees it, so `stop` uses ⌃C.

## Your own keys

Put your overrides in `~/.config/herdr-app/data/herdr-chat/keys.json`. It uses the
same shape as `keys.default.json` in this folder, and goes over the defaults
(on Linux, over the Linux ones):

```json
{
  "model": "cmd-shift-y",
  "stop": null,
  "latest": ["cmd-shift-b", "cmd-shift-down"]
}
```

- A string binds one chord. A list binds several.
- `null` unbinds the action.
- Actions you leave out keep their defaults.
- Chords use Herdr's spelling: `cmd`, `ctrl`, `alt`, `shift`, joined with `-`.
  A space separates the steps of a sequence. `cmd` is the platform key: ⌘ on
  macOS, Super on Linux (where the desktop often takes it), so on Linux you
  usually want `ctrl`. The chat and the installer show `cmd` as "Super" there.
- On Linux a chord that is a text field's own key (Ctrl+C, Ctrl+A, Ctrl+Z,
  Ctrl+End and the other Ctrl editing keys) works outside the chat's text
  fields only, whatever action you bind it to: inside them it stays theirs.
- A chord you give one action leaves the action that has it by default. For
  example `{"cycleEffort": "shift-tab"}` takes Shift+Tab from `cycleMode`, so
  you don't have to unbind `cycleMode` too.
- If a chord is invalid, only its own action loses its binding. The chat's
  debug dump lists the error under `keyErrors`, along with a chord you bound
  to two actions.

Pi's TUI keys, for example:

```json
{
  "model": "ctrl-l",
  "cycleEffort": "shift-tab",
  "cycleMode": null
}
```

Nothing in the composer binds ⌃L, so `ctrl-l` reaches the chat's action.

The chat reads the file when it starts. After you edit it, restart the app.
A mod reload rebinds your keys too, but a key that you removed can stay bound
until the app restarts.

In the model picker, ↑/↓ highlight a model and ←/→ lower or raise its saved
effort. You can also click the effort bar to choose a level. The pin keeps a
model at the top; **Archived** lets you restore hidden models. Pi shares
archived models and saved effort with its terminal Model Dashboard.

Tooltips (the model and mode chips, the Stop button), picker titles and
the `/` menu (`/model`, `/thinking`, `/resume`, `/tui`) show the key that is
bound now.
