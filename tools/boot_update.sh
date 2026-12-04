#!/usr/bin/env bash
# Boot-only, fast-forward updates; run as the station account, never root.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(id -u) != 0 ]] || exit 1
[[ $(git branch --show-current) == main ]] || { echo "Update skipped: not on main"; exit 0; }
[[ -z $(git status --porcelain) ]] || { echo "Update skipped: dirty checkout"; exit 0; }
for unit in rc-printstation rc-printstation-admin rc-printstation-hdmi rc-printstation-web; do
    if systemctl is-active --quiet "$unit.service"; then
        echo "Update skipped: $unit running"; exit 0
    fi
done
old=$(git rev-parse HEAD)
export GIT_TERMINAL_PROMPT=0
timeout 40 git fetch origin main || { echo "Offline: keeping current version"; exit 0; }
new=$(git rev-parse FETCH_HEAD)
[[ "$old" != "$new" ]] || exit 0
git merge-base --is-ancestor "$old" "$new" || { echo "Update skipped: non-fast-forward"; exit 0; }
git merge --ff-only "$new"
if ! /usr/bin/python3 -c 'import serial, reportlab, dbus; import station_service, hdmi_frontend'; then
    git reset --keep "$old"
    echo "Update smoke check failed; restored $old" >&2
    exit 1
fi
echo "Updated $old -> $new"
