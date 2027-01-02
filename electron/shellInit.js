/**
 * What a new shell is told before the user gets it: colours for common tools, a coloured prompt, and two invisible
 * markers the terminal listens for. It lasts for that session only; no file on the machine is touched.
 *
 * It is typed into the shell as one line, so it must stay well under the 4096 bytes a terminal accepts per line.
 */
const r = String.raw;

// Green name (red for root), blue folder, magenta git branch.
const PROMPTS = {
  short: { bash: r`\[\e[1;34m\]\W\[\e[0;35m\]$(_g)\[\e[0m\] \$ `, zsh: r`%B%F{blue}%1~%f%b%F{magenta}$(_g)%f %# ` },
  full: { bash: r`\[\e[1;$_c\]\u@\h\[\e[0m\]:\[\e[1;34m\]\w\[\e[0;35m\]$(_g)\[\e[0m\] \$ `, zsh: r`%B%F{%(!.red.green)}%n@%m%f%b:%B%F{blue}%~%f%b%F{magenta}$(_g)%f %# ` },
  two: { bash: r`\[\e[1;$_c\]\u@\h\[\e[0m\] \[\e[1;34m\]\w\[\e[0;35m\]$(_g)\[\e[0m\]\n\$ `, zsh: r`%B%F{%(!.red.green)}%n@%m%f %F{blue}%~%f%b%F{magenta}$(_g)%f` + '\n%# ' },
};

const COLORS = [
  // Aliases the user already has are left alone.
  "alias ls >/dev/null 2>&1 || { ls --color=auto -d / >/dev/null 2>&1 && alias ls='ls --color=auto'; }",
  "alias grep >/dev/null 2>&1 || alias grep='grep --color=auto'",
  "alias diff >/dev/null 2>&1 || { diff --color=auto /dev/null /dev/null >/dev/null 2>&1 && alias diff='diff --color=auto'; }",
  "command -v dircolors >/dev/null 2>&1 && [ -z \"$LS_COLORS\" ] && eval \"$(dircolors -b)\"",
  'export CLICOLOR=1 COLORTERM=truecolor',
];

/** `prompt`: auto colours a prompt that has no colours of its own, off never touches it, the rest always replace it. */
function shellInit(prompt = 'auto') {
  const style = PROMPTS[prompt] || PROMPTS.full;
  const set = (v) => `'${v}'`;
  const choose = `if [ -n "$ZSH_VERSION" ]; then setopt PROMPT_SUBST; PROMPT=${set(style.zsh)}; elif [ -n "$BASH_VERSION" ]; then PS1=${set(style.bash)}; fi`;
  return [
    ...COLORS,
    ...(prompt === 'off' ? [] : [
      '_g(){ _b=$(git symbolic-ref --short HEAD 2>/dev/null || git rev-parse --short HEAD 2>/dev/null) && printf " %s" "$_b"; }',
      '[ "$(id -u)" = 0 ] && _c=31m || _c=32m',
      PROMPTS[prompt] ? choose : `case "$PS1" in *033*|*'\\e['*|*$(printf '\\033')*|*%F*|*%{*) ;; *) ${choose};; esac`,
    ]),
    // ]777;i;CODE before a prompt: the last command is done, with this exit code. ]777;b at its end: what follows is typed by the user.
    // ]777;x: a command starts, so what follows is its output (bash 4.4 and later, and zsh).
    "_s(){ _r=$?; printf '\\033]777;i;%s\\007' $_r; return $_r; }",
    "_m(){ case \"$PS1\" in *'777;b'*) ;; *) if [ -n \"$ZSH_VERSION\" ]; then PS1=\"$PS1%{$(printf '\\033]777;b\\007')%}\"; else PS1=\"$PS1\"'\\[\\e]777;b\\a\\]'; fi;; esac; }",
    // A new line between the hooks: the user's own may already end in a semicolon.
    "if [ -n \"$ZSH_VERSION\" ]; then eval 'precmd_functions=(_s $precmd_functions _m)'; _x(){ printf '\\033]777;x\\007'; }; eval 'preexec_functions+=(_x)'; else PS0=\"$PS0\"'\\e]777;x\\a'; _n=$(printf '\\n_'); _n=${_n%_}; PROMPT_COMMAND=\"_s${PROMPT_COMMAND:+$_n$PROMPT_COMMAND}${_n}_m\"; fi",
  ].join('; ');
}

/** Only these understand the line above. Fish colours and highlights by itself. */
const understandsInit = (shell) => /(^|\/)(ba|z|da|k|a)?sh$/.test(shell || '');

module.exports = { shellInit, understandsInit };
