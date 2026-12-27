# Source from ~/.zshrc or ~/.bashrc to send bare agent commands to Chat UI.
# A script, pipeline, alias, existing function, or any arguments keep the CLI.
case $- in *i*) ;; *) return 0 ;; esac
case ${HC_TERMINAL_ID-} in t[0-9a-z]*) ;; *) return 0 ;; esac

_herdr_chat_open_from_shell() {
  [ -t 0 ] && [ -t 1 ] && [ -t 2 ] || return 1
  local dir="${HERDR_APP_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app}/data/herdr-chat"
  if [ -r "$dir/run-shell-chat.sh" ]; then
    /bin/sh "$dir/run-shell-chat.sh" "$1" "$HC_TERMINAL_ID" "$PWD"
  elif [ -r "$dir/shell-chat.mjs" ]; then
    command node "$dir/shell-chat.mjs" "$1" "$HC_TERMINAL_ID" "$PWD"
  else
    return 1
  fi
}

for _herdr_chat_agent in pi claude codex agy omp devin; do
  if [ -n "${ZSH_VERSION-}" ]; then
    [ "$(whence -w "$_herdr_chat_agent")" = "$_herdr_chat_agent: command" ] || continue
    _herdr_chat_top_level='[[ $ZSH_SUBSHELL = 0 && $ZSH_EVAL_CONTEXT = toplevel:shfunc ]]'
  elif [ -n "${BASH_VERSION-}" ]; then
    [ "$(type -t "$_herdr_chat_agent")" = file ] || continue
    _herdr_chat_top_level='[[ $BASH_SUBSHELL = 0 && ${#FUNCNAME[@]} = 1 ]]'
  else
    break
  fi
  # Names are from the fixed list above, not user or agent input.
  eval "$_herdr_chat_agent() {
    if [ \"\$#\" -eq 0 ] && $_herdr_chat_top_level && _herdr_chat_open_from_shell $_herdr_chat_agent; then return 0; fi
    command $_herdr_chat_agent \"\$@\"
  }"
done
unset _herdr_chat_agent _herdr_chat_top_level
