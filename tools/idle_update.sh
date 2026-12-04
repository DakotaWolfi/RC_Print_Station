#!/bin/bash
# Install this reviewed wrapper as a root-owned file outside the checkout.
# Only for the dedicated HDMI-only installation; never execute Git as root.
set -euo pipefail
user="${1:?station account}"
repo="${2:?checkout path}"
db="${3:?database path}"
cd /
exec 9>/run/lock/fmi-idle-update.lock
flock -n 9 || exit 0
as_user() { runuser -u "$user" -- "$@"; }
git_user() { as_user git -C "$repo" "$@"; }
units=(rc-printstation-hdmi.service rc-printstation-admin.service rc-printstation.service)
for unit in "${units[@]}"; do systemctl is-active --quiet "$unit" || exit 0; done
systemctl is-active --quiet rc-printstation-web.service && exit 0
systemctl show -p ExecStart --value rc-printstation.service | grep -q -- '--mode hdmi ' || exit 0
[[ $(git_user branch --show-current) == main && -z $(git_user status --porcelain) ]] || exit 0
old=$(git_user rev-parse HEAD)
as_user env GIT_TERMINAL_PROMPT=0 timeout 40 git -C "$repo" fetch origin main || exit 0
new=$(git_user rev-parse FETCH_HEAD)
[[ "$old" != "$new" ]] || exit 0
git_user merge-base --is-ancestor "$old" "$new" || exit 0
claim() {
    as_user /usr/bin/python3 -c 'import json,socket,sys
with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as s:
    s.settimeout(2)
    s.connect("/run/rc-printstation/station.sock")
    s.sendall((json.dumps({"op":sys.argv[1],"client":"idle-updater"})+"\n").encode())
    data=json.loads(s.makefile("rb").readline())
    sys.exit(0 if data.get("ok") and data.get("data",{}).get("claimed") else 1)' "$1"
}
claim update.claim || exit 0
# A short notice window permits a last-minute operator input to cancel.
sleep 3
claim update.confirm || { claim update.release || true; exit 0; }
restart() { systemctl start rc-printstation.service rc-printstation-admin.service rc-printstation-hdmi.service; }
trap restart EXIT
systemctl stop "${units[@]}"
# Consistent backup of the stopped database; never restore automatically over user data.
as_user /usr/bin/python3 -c 'import sqlite3,sys
from pathlib import Path
p=Path(sys.argv[1]); b=p.with_name(p.name+".pre-update")
with sqlite3.connect(str(p)) as src, sqlite3.connect(str(b)) as dst: src.backup(dst)' "$db"
git_user merge --ff-only "$new"
if ! as_user /usr/bin/python3 -c 'import sys; sys.path.insert(0,sys.argv[1]); import station_service,hdmi_frontend' "$repo"; then
    git_user reset --keep "$old"
    exit 1
fi
echo "Updated $old -> $new"
