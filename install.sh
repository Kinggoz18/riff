#!/bin/sh
# Installs Riff, the AI video studio, on macOS or Linux:
#
#   curl -fsSL https://riffstudioai.com/install.sh | sh
#
# What it does, in order:
#   1. Uses Node.js 22.13 or newer if this computer has it. Otherwise it downloads Node.js 22 from nodejs.org into
#      ~/.riff/node and checks its SHA-256 checksum. No sudo; nothing is written outside ~/.riff and one PATH line.
#   2. Downloads the latest Riff release from GitHub and checks its SHA-256 checksum.
#   3. Installs Riff's packages and builds it in ~/.riff/app. This takes several minutes and about 3.5 GB of disk.
#   4. Adds the riff command to ~/.riff/bin and puts that folder on your PATH in your shell's profile.
#
# Running it again updates Riff in place; your projects and files stay in ~/.riff/data. `riff uninstall` removes it.
# Every download is over HTTPS. The installer sends nothing about you or this computer anywhere.
#
# Optional settings:
#   RIFF_HOME          where Riff goes (default ~/.riff)
#   RIFF_RELEASE_DIR   a folder holding riff.tar.gz and SHA256SUMS, installed instead of the latest release
#                      (to try a release before it is published)
set -eu

REPO=https://github.com/Kinggoz18/riff
RELEASE_URL=$REPO/releases/latest/download
NODE_URL=https://nodejs.org/dist/latest-v22.x
AGAIN='run the install command again: curl -fsSL https://riffstudioai.com/install.sh | sh'
MARK='# Added by the Riff installer'

say() { printf '%s\n' "$*"; }
fail() { printf 'Problem: %s\nFix: %s\n' "$1" "$2" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

fetch() {
  curl --proto '=https' --proto-redir '=https' --tlsv1.2 -fsSL --retry 3 -o "$2" "$1" ||
    fail "Could not download $1" "Check your internet connection, then $AGAIN"
}

sha256() {
  if has sha256sum; then sha256sum "$1" | cut -d ' ' -f 1
  elif has shasum; then shasum -a 256 "$1" | cut -d ' ' -f 1
  else openssl dgst -sha256 -r "$1" | cut -d ' ' -f 1
  fi
}

# The checksum listed for $2 in the sums file $1, or nothing.
listed() { awk -v name="$2" '$2 == name || $2 == "*" name { print $1; exit }' "$1"; }

node_ok() { "$1" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)' >/dev/null 2>&1; }

# Prints the Node to use: Riff's own if it has one, then this computer's, else a fresh Node.js 22 in $home/node.
find_node() {
  if [ -x "$home/node/bin/node" ] && node_ok "$home/node/bin/node"; then say "$home/node/bin/node"; return; fi
  if has node && node_ok "$(command -v node)"; then command -v node; return; fi
  install_node >&2
  say "$home/node/bin/node"
}

install_node() {
  os=$(uname -s)
  arch=$(uname -m)
  case $os in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) fail "This installer is for macOS and Linux, and this computer runs $os." "On Windows, open PowerShell and run: irm https://riffstudioai.com/install.ps1 | iex" ;;
  esac
  case $arch in
    x86_64 | amd64) arch=x64 ;;
    arm64 | aarch64) arch=arm64 ;;
    *) fail "nodejs.org has no Node.js 22 for this processor ($arch)." "Install Node.js 22.13 or newer yourself, then $AGAIN" ;;
  esac
  # A Terminal running under Rosetta reports x86_64 on Apple silicon; the native build is the right one.
  if [ "$os" = darwin ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then arch=arm64; fi
  if [ "$os" = linux ] && ldd --version 2>&1 | grep -qi musl; then
    fail "nodejs.org has no Node.js build for this Linux (it uses musl)." "Install Node.js 22.13 or newer with your package manager, for example apk add nodejs npm, then $AGAIN"
  fi
  say "Downloading Node.js 22 from nodejs.org"
  fetch "$NODE_URL/SHASUMS256.txt" "$work/node.sums"
  file=$(grep -o "node-v22\.[0-9.]*-$os-$arch\.tar\.gz" "$work/node.sums" | head -n 1)
  [ -n "$file" ] || fail "nodejs.org lists no Node.js 22 for $os-$arch." "Install Node.js 22.13 or newer yourself, then $AGAIN"
  fetch "$NODE_URL/$file" "$work/$file"
  [ "$(sha256 "$work/$file")" = "$(listed "$work/node.sums" "$file")" ] ||
    fail "The Node.js download does not match its checksum, so it was not used." "$AGAIN"
  mkdir "$work/node"
  tar -xzf "$work/$file" -C "$work/node" --strip-components 1
  "$work/node/bin/node" --version >/dev/null 2>&1 ||
    fail "Node.js 22 does not run on this computer; Linux needs glibc 2.28 or newer." "Install Node.js 22.13 or newer yourself, then $AGAIN"
  rm -rf "$home/node"
  mv "$work/node" "$home/node"
  say "Node.js $("$home/node/bin/node" --version) is in $home/node"
}

# Adds $home/bin to PATH in the profile of the user's shell, once.
add_to_path() {
  bin=$home/bin
  line="export PATH=\"$bin:\$PATH\" $MARK"
  case ${SHELL:-} in
    */zsh) profile=${ZDOTDIR:-$HOME}/.zshrc ;;
    */bash) if [ "$(uname -s)" = Darwin ]; then profile=$HOME/.bash_profile; else profile=$HOME/.bashrc; fi ;;
    */fish) profile=$HOME/.config/fish/conf.d/riff.fish; line="fish_add_path $bin $MARK" ;;
    *) profile=$HOME/.profile ;;
  esac
  if [ -f "$profile" ] && grep -qF "$bin" "$profile"; then return; fi
  mkdir -p "$(dirname "$profile")"
  # Start on a new line if the profile does not end with one.
  if [ -s "$profile" ] && [ -n "$(tail -c 1 "$profile")" ]; then printf '\n' >>"$profile"; fi
  printf '%s\n' "$line" >>"$profile"
  say "Added $bin to your PATH in $profile"
}

main() {
  : "${HOME:?HOME is not set}"
  home=${RIFF_HOME:-$HOME/.riff}
  case $home in
    /*) ;;
    *) fail "RIFF_HOME must be a full path, and it is $home." "Set RIFF_HOME to a path that starts with /, or leave it unset." ;;
  esac
  case $home in
    *\'* | *\"* | *\\* | *\$* | *'`'*) fail "Riff cannot be installed in a folder whose name has quotes, \$, \` or \\ ($home)." "Set RIFF_HOME to a plainer folder, then $AGAIN" ;;
  esac
  for tool in curl tar awk; do has "$tool" || fail "This installer needs $tool, and it was not found." "Install $tool with your package manager, then $AGAIN"; done
  has sha256sum || has shasum || has openssl || fail "This installer needs sha256sum, shasum or openssl to check downloads." "Install one with your package manager, then $AGAIN"

  say "Installing Riff in $home"
  mkdir -p "$home"
  work=$(mktemp -d "$home/.install-XXXXXX")
  trap 'rm -rf "$work" "$home/app.new"' EXIT
  trap 'exit 130' INT TERM

  if [ -n "${RIFF_RELEASE_DIR:-}" ]; then
    say "Using the release in $RIFF_RELEASE_DIR"
    cp "$RIFF_RELEASE_DIR/SHA256SUMS" "$work/SHA256SUMS" || fail "$RIFF_RELEASE_DIR has no SHA256SUMS." "Point RIFF_RELEASE_DIR at the folder npm run release wrote, or unset it."
  else
    fetch "$RELEASE_URL/SHA256SUMS" "$work/SHA256SUMS"
  fi
  want=$(listed "$work/SHA256SUMS" riff.tar.gz)
  [ -n "$want" ] || fail "The release lists no checksum for riff.tar.gz." "Try again later, or report it at $REPO/issues"
  current=no
  if [ -f "$home/app/.riff-release" ] && [ "$(cat "$home/app/.riff-release")" = "$want" ]; then current=yes; fi

  if [ $current = no ]; then
    free=$(df -Pk "$home" | awk 'NR == 2 { print $4 }')
    if [ "$free" -lt $((4 * 1024 * 1024)) ]; then
      fail "Riff needs about 4 GB of free disk space, and only $((free / 1024)) MB is free." "Free some space, then $AGAIN"
    fi
  fi
  node=$(find_node)
  say "Using Node.js $("$node" --version) at $node"

  if [ $current = yes ]; then
    say "Riff is already up to date."
  else
    if [ -n "${RIFF_RELEASE_DIR:-}" ]; then
      cp "$RIFF_RELEASE_DIR/riff.tar.gz" "$work/riff.tar.gz" || fail "$RIFF_RELEASE_DIR has no riff.tar.gz." "Point RIFF_RELEASE_DIR at the folder npm run release wrote, or unset it."
    else
      say "Downloading the latest Riff release from GitHub"
      fetch "$RELEASE_URL/riff.tar.gz" "$work/riff.tar.gz"
    fi
    [ "$(sha256 "$work/riff.tar.gz")" = "$want" ] ||
      fail "The Riff download does not match its checksum, so it was not installed." "$AGAIN. If this keeps happening, report it at $REPO/issues"
    say "Checksum OK"
    rm -rf "$home/app.new"
    mkdir "$home/app.new"
    tar -xzf "$work/riff.tar.gz" -C "$home/app.new" --strip-components 1
    say "Installing and building Riff. This takes several minutes."
    RIFF_HOME=$home "$node" "$home/app.new/scripts/riff.mjs" setup </dev/null ||
      fail "Riff's setup stopped before it finished. Your projects are untouched." "Read the lines above, then $AGAIN"
    printf '%s\n' "$want" >"$home/app.new/.riff-release"
    # The new release replaces the old one only once it is built, so a failed update leaves the old one working.
    rm -rf "$home/app.old"
    if [ -d "$home/app" ]; then mv "$home/app" "$home/app.old"; fi
    mv "$home/app.new" "$home/app"
    rm -rf "$home/app.old"
  fi

  mkdir -p "$home/bin"
  cat >"$home/bin/riff" <<EOF
#!/bin/sh
# The riff command, added by Riff's installer. Run riff help to see what it does.
RIFF_HOME='$home'
export RIFF_HOME
node=\$RIFF_HOME/node/bin/node
[ -x "\$node" ] || node=\$(command -v node) || { printf 'Problem: Node.js was not found.\nFix: %s\n' '$AGAIN' >&2; exit 1; }
exec "\$node" "\$RIFF_HOME/app/scripts/riff.mjs" "\$@"
EOF
  chmod 755 "$home/bin/riff"
  add_to_path

  say ""
  say "$("$node" "$home/app/scripts/riff.mjs" version) is installed."
  say "  riff        starts it and opens it in your browser"
  say "  riff demo   tries it with recorded takes: no keys, nothing paid"
  case ":$PATH:" in
    *":$home/bin:"*) ;;
    *) say "Open a new terminal to use riff, or run $home/bin/riff now." ;;
  esac
}

main "$@"
