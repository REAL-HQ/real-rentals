# Tracker Health

Dolmar, Jan 2 2027: "anything with the trackers?"

## What shows
- **Vehicles list:** a red **Offline** pill beside Tracker when a car's tracker has not reported in 24 hours. A tracker that never reported shows nothing extra, so nothing changes until the sync is on.
- **Vehicles list:** a **Spare GPS Trackers** count beside Not Ready. Same rule as Fixed Costs: the billed quantity on the Spare Trackers line minus trackers installed in working cars (or the count in the line's label when it has no quantity).
- **Spare count set by the team:** click the Spare GPS Trackers pill to type the number. It is saved in app_settings (spare_gps_trackers = { count }) and wins over the Fixed Costs rule, because trackers bought outright are not on a Fixed Costs line. Display only: it never changes a Fixed Costs line or any money figure. Set to 15 on Jan 2 2027 (Dolmar).
- **Vehicle profile, Tracker tab:** **Tracker Cost** ($13.95/mo from the Default GPS line, or None without a tracker) and an **Online** / **Offline** pill on Last Reported.

## One Step GPS sync (switch `tracker_health_sync`, default Off)
- One Step GPS has a public REST API: `GET https://track.onestepgps.com/v3/api/public/device?latest_point=true&api-key=KEY` (docs at https://track.onestepgps.com/v3/apidoc/). The key is issued by One Step support (integration@onestepgps.com) or from the account's API settings.
- Secret name: **`ONESTEP_GPS_API_KEY`**. Not set. Without it the sync returns `no_key` and does nothing.
- Runs in the 5-minute automations cron (`/api/public/cron/automations`). Read only on the One Step side (one GET). Writes only `gps_last_ping_at`, `gps_last_location` and `gps_odometer` on the matched car. Matching: device id, then serial or IMEI against the device's factory id. A device matching two cars is skipped. A ping never moves Last Ping backwards. Never changes status or rentals.

## Offline alert (switch `tracker_offline_alerts`, default Off)
- One email to team@drivereal.com listing working cars quiet 24 hours. Claimed once per car per last ping in `team_alert_sends` (kind `tracker_offline`), so a car alerts again only after it reports and goes quiet again. Renters never get these.

## Turning it on
1. Add the `ONESTEP_GPS_API_KEY` secret.
2. Check each tracked car's Device ID matches One Step's device id.
3. Turn on Tracker Sync, confirm Last Ping fills in, then turn on Tracker Offline Alerts.

No migration.
