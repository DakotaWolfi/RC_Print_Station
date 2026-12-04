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
