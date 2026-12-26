#!/bin/zsh -f
set -eu
umask 077
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd -- "${0:A:h}"
exec node --import tsx scripts/wa-sync.ts
