# Zero 3 polish and boot updates

The HDMI keyboard uses fixed 46-pixel keys rather than filling vertical space.
Wolf WebP assets fall back to Pillow decoding if Qt's WebP plugin is absent.
On Debian the native plugin can also be installed with
`sudo apt install qt5-image-formats-plugins`.

For the existing dedicated installation, after this branch is reviewed and
merged to main, switch the clean checkout to main and fast-forward it.
Keep /etc/rc-printstation, the database, and systemd console overrides intact.

Run as the station user. The boot updater is opt-in, checks only main,
skips dirty or divergent checkouts, and never restarts a live station.
It does not install OS packages or perform database migrations. A failed
import smoke check restores the previous Git revision. This is not a full
hardware acceptance or database rollback mechanism. Publish only tested
deployment-compatible changes to main.

For the existing /home/jenna/RC_Print_Station installation, install the
following unit at /etc/systemd/system/rc-printstation-update.service:

```ini
[Unit]
Description=FMI Print Station boot update
Wants=network-online.target
After=network-online.target
Before=rc-printstation.service rc-printstation-admin.service rc-printstation-hdmi.service rc-printstation-web.service

[Service]
Type=oneshot
User=jenna
Environment=HOME=/home/jenna
ExecStart=/bin/bash /home/jenna/RC_Print_Station/tools/boot_update.sh
TimeoutStartSec=60
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
```

Enable with `sudo systemctl daemon-reload` and
`sudo systemctl enable rc-printstation-update.service`. Do not start it
during an examination. Disable with `sudo systemctl disable rc-printstation-update.service`.
Check the next boot log with `journalctl -b -u rc-printstation-update.service`.
Offline startup continues with the installed code. A network-online wait may
delay startup; measure this on the board.

Before deployment verify wolf display, keyboard size, touch alignment,
BENNING import and Epson printing on the actual Zero 3. Keep the previous
working checkout and a consistent SQLite backup.


## Scheduled idle updates (HDMI-only, opt-in)

Prefer this timer over the boot-only updater on the dedicated Zero 3. Do not
enable until regression tests and physical acceptance pass. The backend
requires five minutes of continuous idle eligibility and fresh HDMI
heartbeats, and rejects active drafts, receiver transfers and running jobs.
It rechecks after a three-second maintenance notice. Input during the
notice cancels the reservation. This is not a guarantee against a new
unsolicited serial transmission starting during shutdown; do not enable
automatic updates where the tester sends unattended measurements. Web and
Nextion deployments are deliberately excluded until their activity tracking
is integrated.

Install the reviewed wrapper as root-owned code outside the Git checkout:

```bash
sudo install -o root -g root -m 0755 tools/idle_update.sh /usr/local/sbin/fmi-idle-update
```

Use /etc/systemd/system/rc-printstation-idle-update.service:

```ini
[Unit]
Description=FMI idle software update
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/fmi-idle-update jenna /home/jenna/RC_Print_Station /home/jenna/.local/share/rc-printstation/station.sqlite3
TimeoutStartSec=180
```

Use /etc/systemd/system/rc-printstation-idle-update.timer:

```ini
[Unit]
Description=Check FMI software updates every ten minutes

[Timer]
OnBootSec=10min
OnUnitInactiveSec=10min
AccuracySec=15s

[Install]
WantedBy=timers.target
```

After main is validated and deployed, disable the boot-only service if
installed, reload systemd and enable the timer with
`sudo systemctl enable --now rc-printstation-idle-update.timer`.
Inspect logs using `journalctl -u rc-printstation-idle-update.service`.
The wrapper backs up SQLite before updating, runs Git and import checks as
the station user, restarts existing services, and leaves system settings
and service overrides unchanged. It does not perform automatic database
restore or dependency installation. Only publish deployment-compatible
changes to main.

## Device autocomplete catalogue

Edit `data/device_catalogue.json` in Git for shared catalogue changes, or
`/etc/rc-printstation/device_catalogue.local.json` for station-local additions.
Both use {"version":1,"devices":[{"de":"Wasserkocher","en":"Kettle","aliases":["Electric kettle"]}]}.
Optional novelty:true hides predefined joke entries in Professional Mode.
Local entries replace matching German names, and are read when suggestions
are requested; no restart is needed. Malformed local files are ignored and
logged. Use atomic file replacement when editing. The local file is outside
Git and survives updates. No API calls or keys are required. Optional future
AI-assisted suggestions must be explicitly approved and must not affect
measurement interpretation or test procedures.
