#!/bin/zsh -f
# Only read the clipboard after the user enters a group code.
set -eu
umask 077
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd -- "${0:A:h}"
printf '%s\n' 'Copy the selected WhatsApp messages with dates, times and sender names.'
printf '%s\n' 'Use the same short code each time for this group and a different code for every other group.'
printf '%s\n' 'Press Return with a code to read the clipboard once and save a private local review. Leave blank to cancel.'
printf 'Group code (e.g. trip1) > '
IFS= read -r group || exit 0
[[ -n "$group" ]] || exit 0
exec node --import tsx scripts/whatsapp.ts "$group" --clipboard
