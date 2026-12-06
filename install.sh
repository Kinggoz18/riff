#!/usr/bin/env bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  printf '%s' 'Node was not found. Install it with fnm or brew? [y/N] '
  read -r ans || ans=
  if [ "$ans" = "y" ] || [ "$ans" = "Y" ]; then
    if command -v fnm >/dev/null 2>&1; then
      fnm install 22
      fnm use 22
    elif command -v brew >/dev/null 2>&1; then
      brew install node@22
    else
      echo 'Install Node 22.13 or newer, then run npm run setup.'
      exit 0
    fi
  else
    echo 'Install Node 22.13 or newer, then run npm run setup.'
    exit 0
  fi
fi
npm run setup
