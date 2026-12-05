#!/usr/bin/env bash
# Print the memory facts that decide whether the model will be fast, and warn when they are bad.
# Exit code: 0 = fine, 1 = at least one warning. Never stops anything.
set -u
page=$(vm_stat | awk '/page size of/ {gsub(/[^0-9]/,"",$8); print $8}')
pages() { vm_stat | awk -v k="$1" '$0 ~ k {gsub(/\./,"",$NF); print $NF}'; }
avail_gb=$(( ( $(pages "Pages free") + $(pages "Pages inactive") + $(pages "Pages speculative") ) * page / 1073741824 ))
read -r swap_total swap_used < <(sysctl -n vm.swapusage | awk '{gsub(/M/,""); print int($3), int($6)}')
webviews=$(ps -axo comm | grep -c "com.apple.WebKit.WebContent" || true)
warn=0

echo "reclaimable memory: ${avail_gb} GB   swap used: ${swap_used} MB of ${swap_total} MB   web page processes: ${webviews}"
if [ "$avail_gb" -lt 6 ]; then
  echo "WARNING: under 6 GB reclaimable. The model will swap and slow down. Close apps first."; warn=1
fi
if [ "$swap_total" -gt 0 ] && [ $(( swap_used * 100 / swap_total )) -ge 70 ]; then
  echo "WARNING: swap is $(( swap_used * 100 / swap_total ))% full. A restart clears it; closing apps alone does not."; warn=1
fi
if [ "$webviews" -gt 60 ]; then
  echo "WARNING: ${webviews} web page processes (Safari tabs or app web views). 165 of them once held ~33 GB."; warn=1
fi
exit $warn
