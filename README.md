# webtimer

A Django round-timer app based on the timer experience in the CRM project. Users can
create personal timers with work/rest rounds, run them with audio cues, and optionally
connect Spotify playback controls.

The previous multi-studio timer remains available under `/legacy/`. Its Studio, Preset,
and TimerSession data is preserved; new CRM-style timers start empty.

## Spotify music controls

The controller includes Spotify playlist, device, playback, shuffle, and volume controls.
Create a Spotify developer application and register this exact callback URL:

`https://your-domain.example/timers/spotify/callback/`

Then set `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, and `SPOTIFY_REDIRECT_URI` in the
server environment. Spotify playback control requires Spotify Premium and an active device.

## Local development

### Ably TV synchronization

Set `ABLY_API_KEY` in the server environment (or the local `.env`). The key needs
publish and subscribe permissions for `user-*-timer` channels. Keep the key on the
server; logged-in displays use `/timers/ably-token/` to obtain a signed, one-hour,
subscribe-only token request restricted to their own user's channel.

Start, pause, reset, and completion actions publish an `update` event after the
database commit. Both the controller and the TV fetch the selected timer on matching
events, on channel reattachment, and every 15 seconds while connected. If Ably is
unavailable, each polls every second. Countdown rendering runs locally between snapshots. The TV
and controller must be signed in as the same user; the display stays on the timer
selected in its URL, including ready, paused, and finished states. Publishing failures
are logged and do not undo timer actions.

The integration uses Ably's documented [signed token request format](https://ably.com/docs/api/token-request-spec)
and the existing `requests` dependency; no Python Ably SDK is required.

### Clock and Cast test build

Apply migration `0005_timer_sync` with `python manage.py migrate`. On a hosted instance
also run `python manage.py collectstatic --noinput` and reload the web app. Deploy the
templates and `timerapp/timer_sync.js` together. Reopen the controller and TV and start
a fresh Cast session. The Cast developer registration for WebTimer (480DA752) must
point to the HTTPS `/cast-receiver/` on the same deployment. Use the Cast button
inside the timer. Mirroring the whole tablet bypasses this receiver.

All three clients calibrate against `/timers/clock/` (public, time only). The initial
burst uses five samples. A rolling filter estimates time from low-delay samples and
uses performance.now() between calibrations. The sender transmits snapshots on
connection, command revision changes and every five seconds for recovery.
The app keeps immediate start and pause. New controls send the revision with
commands. Older clients without a revision remain compatible but lack stale-command
protection. The selected timer's state and actions still require login.

Tap the clock status in the toolbar for transport, best recent round trip (RTT),
age of the latest accepted sample, revision and Cast send status. SYNCED means a
recent clock estimate with a low round trip. It does not measure TV input lag.
POLLING means remote commands may take an additional poll interval to appear.
CAST SENT indicates message delivery to the SDK, not a rendered TV frame.

The controller, Cast receiver and direct TV page schedule each digit at the next
whole second of the workout. To compensate for a consistent TV processing delay,
tap the sync badge and adjust **Cast timing**. Start at zero. If the TV changes
three frames late in a 60 fps recording, try +50 ms. Move left if it changes early.
The setting is saved in this controller browser for all Cast sessions. Reset timing
restores zero. It only shifts the projected Cast countdown, not the server clock,
audio, direct TV page or the network delivery of commands.

Run `python manage.py test` and `node --test timerapp/test_sync.cjs`. For physical
validation, film the tablet and TV together at 60 or 120 fps during 10 rounds of
10 seconds with 5 seconds rest. Compare digit changes, the bell, pause/resume,
zero rest and final reset. Repeat with Open TV timer and with a full class.
Check recovery after Wi-Fi loss. Cast needs the sender for new commands.
The local projection continues during interruptions but actions require the server.

On Windows PowerShell (set `DJANGO_DEBUG` in each new terminal):

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:DJANGO_DEBUG = "1"
python manage.py migrate
python manage.py createsuperuser
python manage.py runserver 0.0.0.0:8000
```

On Bash:

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
export DJANGO_DEBUG=1            # enables an insecure dev SECRET_KEY, local hosts, media serving
python manage.py migrate
python manage.py createsuperuser # platform administrator
python manage.py runserver
python manage.py test            # run the test suite
```

### Environment variables

| Variable | Purpose |
|---|---|
| `DJANGO_SECRET_KEY` | Required when `DJANGO_DEBUG` is off. |
| `DJANGO_DEBUG` | `1` for development only. |
| `DJANGO_ALLOWED_HOSTS` | Comma-separated hosts, e.g. `yourname.pythonanywhere.com`. |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | Optional, e.g. `https://yourname.pythonanywhere.com`. |
| `DJANGO_STATIC_ROOT` / `DJANGO_MEDIA_ROOT` | Default `./staticfiles` and `./media`. |
| `DB_PATH` | SQLite file (default `./db.sqlite3`). |
| `DB_ENGINE=mysql`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_HOST` | Use MySQL instead of SQLite. |
| `DJANGO_SECURE_COOKIES` | Defaults to `1` when not in debug; set `0` only for plain HTTP. |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_REDIRECT_URI` | Optional Spotify OAuth credentials; callback URI must end in `/timers/spotify/callback/`. |

## Using the timer app

1. Run migrations, create a Django user, and log in at `/accounts/login/`.
2. Open `/timers/` and create a timer with its round count, work duration, rest interval,
   count direction, and optional finish sound.
3. Open a timer to start, pause, or reset it. Your timers are private to your account.
4. To configure Spotify, register `https://your-domain.example/timers/spotify/callback/`
   as the redirect URI in your Spotify developer application and set the Spotify
   environment variables before restarting the app.

The timer migration adds a per-user Timer table without dropping the previous Studio,
Preset, or TimerSession tables. Those legacy screens remain at `/legacy/`; the root URL
redirects to the new timer library.

## Deploying on PythonAnywhere

1. Open a Bash console, clone the repo and create a virtualenv:
   ```bash
   git clone <repo-url> ~/webtimer && cd ~/webtimer
   mkvirtualenv webtimer --python=python3.12
   pip install -r requirements.txt
   ```
2. **Web** tab → *Add a new web app* → Manual configuration (same Python version). Set the
   virtualenv to `/home/<user>/.virtualenvs/webtimer` and source code to `/home/<user>/webtimer`.
3. **Environment variables and WSGI**: edit the WSGI file shown on the Web tab to contain:
   ```python
   import os, sys
   path = "/home/<user>/webtimer"
   if path not in sys.path:
       sys.path.insert(0, path)
   os.environ["DJANGO_SECRET_KEY"] = "<long random string>"
   os.environ["DJANGO_ALLOWED_HOSTS"] = "<user>.pythonanywhere.com"
   os.environ["DJANGO_CSRF_TRUSTED_ORIGINS"] = "https://<user>.pythonanywhere.com"
   os.environ["DB_PATH"] = "/home/<user>/webtimer-data/db.sqlite3"
   os.environ["DJANGO_STATIC_ROOT"] = "/home/<user>/webtimer-static"
   os.environ["DJANGO_MEDIA_ROOT"] = "/home/<user>/webtimer-media"
   from django.core.wsgi import get_wsgi_application
   application = get_wsgi_application()
   ```
   Generate a key with `python -c "from django.core.management.utils import get_random_secret_key as g; print(g())"`.
   (For the management commands below, export the same variables in the console.)
4. **Database** (SQLite is fine for the MVP; for MySQL create a database in the *Databases*
   tab, `pip install mysqlclient` and set `DB_ENGINE=mysql`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_HOST`).
   ```bash
   mkdir -p ~/webtimer-data ~/webtimer-media
   python manage.py migrate
   python manage.py createsuperuser
   python manage.py collectstatic --noinput
   ```
5. **Static and media**: on the Web tab, *Static files*:
   - URL `/static/` → directory `/home/<user>/webtimer-static`
   - URL `/media/` → directory `/home/<user>/webtimer-media`
6. Click **Reload**, then create a user and timer as described above.

For later updates, pull the changes and run `python manage.py collectstatic --noinput`
with the same `DJANGO_STATIC_ROOT` used by the Web tab's `/static/` mapping, then
click **Reload**. Reloading Django alone does not update PythonAnywhere's served
CSS files. The timer layout stylesheet has a version query parameter to refresh
browser caches; increment it whenever that stylesheet changes.

## Manual verification

1. Create a 2-round timer with a 10-second work phase and 5-second rest. Verify the total
   excludes rest after the final round.
2. Run the timer and verify it transitions through work, rest, and finished states; test
   pause, resume, and reset.
3. Create a second user and confirm each user can only list and operate their own timers.
4. If Spotify is configured, connect an account and test playlist/device selection and
   playback controls. Without configuration, the timer should explain that Spotify is unavailable.
5. Open `/legacy/` and verify the existing Studio/Preset data remains available.
