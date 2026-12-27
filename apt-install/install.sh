#!/usr/bin/env bash
set -euo pipefail

missing=()
for name in $(tr '\n' ' ' <<<"$APT_PACKAGES"); do
  # Also keeps an apt option, such as -o, from being passed as a package.
  if ! [[ "$name" =~ ^[a-z0-9][a-z0-9+.-]+$ ]]; then
    echo "::error::apt-install: '$name' is not a package name"
    exit 1
  fi
  if [ "$(dpkg-query -W -f '${db:Status-Status}' "$name" 2>/dev/null || true)" != installed ]; then
    missing+=("$name")
  fi
done
if [ "${#missing[@]}" -eq 0 ]; then
  echo "Already installed."
  exit 0
fi

# A runner is thrown away after the job, so needrestart has no service to look for. The quiet
# seconds after unpacking are mostly dpkg's own `sync`; skipping it measured no faster over 12 runs.
apt() { sudo NEEDRESTART_SUSPEND=1 DEBIAN_FRONTEND=noninteractive apt-get -q -o Acquire::Retries=3 "$@"; }

if apt install -y "${missing[@]}"; then exit 0; fi

# The image's lists can be older than the mirror. Refresh Ubuntu's own only: the image also has
# third-party ones, and a broken one of those must not stop an Ubuntu package from installing.
echo "Refreshing Ubuntu's package lists and trying again."
own=$(mktemp -d)
trap 'rm -rf "$own"' EXIT
sources=${APT_SOURCES_DIR:-/etc/apt}
if [ -f "$sources/sources.list.d/ubuntu.sources" ]; then cp "$sources/sources.list.d/ubuntu.sources" "$own/"; fi
apt update \
  -o Dir::Etc::sourcelist="$sources/sources.list" \
  -o Dir::Etc::sourceparts="$own" \
  -o APT::Get::List-Cleanup=0
apt install -y "${missing[@]}"
