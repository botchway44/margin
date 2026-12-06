#!/usr/bin/env bash
# Print the memory facts that decide whether the model will be fast, and warn when they are bad.
# Exit code: 0 = fine, 1 = at least one warning. Never stops anything.
#
# What matters is how much memory is free NOW (macOS "memory pressure"), not how full the swap files are:
# swap holds old pages that nobody is using, macOS grows and shrinks its swap files by itself, and quitting
# the programs that hold swapped memory frees it (stopping two forgotten model servers once freed 1.9 GB).
set -u
page=$(vm_stat | awk '/page size of/ {gsub(/[^0-9]/,"",$8); print $8}')
pages() { vm_stat | awk -v k="$1" '$0 ~ k {gsub(/\./,"",$NF); print $NF}'; }
avail_gb=$(( ( $(pages "Pages free") + $(pages "Pages inactive") + $(pages "Pages speculative") ) * page / 1073741824 ))
free_pct=$(memory_pressure 2>/dev/null | awk '/free percentage/ {gsub(/%/,"",$NF); print $NF}')
free_pct=${free_pct:-100}
read -r swap_total swap_used < <(sysctl -n vm.swapusage | awk '{gsub(/M/,""); print int($3), int($6)}')
webviews=$(ps -axo comm | grep -c "com.apple.WebKit.WebContent" || true)
warn=0

echo "memory free: ${free_pct}%   reclaimable: ${avail_gb} GB   swap in use: ${swap_used} MB (swap files now ${swap_total} MB, macOS resizes them)   web page processes: ${webviews}"
if [ "$free_pct" -lt 15 ]; then
  echo "WARNING: only ${free_pct}% of memory is free. The model will swap and slow down. Quit big apps first."; warn=1
elif [ "$swap_used" -gt 4000 ] && [ "$free_pct" -lt 30 ]; then
  echo "NOTE: ${swap_used} MB is swapped out and memory is getting tight (${free_pct}% free)."; warn=1
fi

# model servers nobody is looking after (their run.sh or store is gone): they hold memory for nothing
orphans=$(ps -axo pid,ppid,etime,args | awk '$2==1 && /llama-server -m/ {print $1" (up "$3")"}')
if [ -n "$orphans" ]; then
  echo "WARNING: llama-server with no parent holds memory: $(echo $orphans | tr '\n' ' ')"
  echo "         if it is not yours, stop it with: kill <pid>"; warn=1
fi

if [ "$swap_used" -gt 2000 ]; then
  echo "biggest holders of pushed-out memory (quitting one frees its share):"
  top -l 1 -o cmprs -stats pid,command,cmprs -n 4 2>/dev/null | tail -4 | sed 's/^/  /'
fi
if [ "$webviews" -gt 60 ]; then
  echo "WARNING: ${webviews} web page processes (Safari tabs or app web views). 165 of them once held ~33 GB."; warn=1
fi
exit $warn
