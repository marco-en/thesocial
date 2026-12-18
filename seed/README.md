# The Social — seed runbook

An always-on peer of The Social: the deployed app in a headless Chromium, in a tab that never
closes, so that someone who opens The Social when nobody else is around still meets a peer that
holds the network. The design, and what it does and does not buy, is
[docs/SEED.md](../docs/SEED.md).

It is an ordinary peer. It has no privileges, no API and no special protocol; it collects
what it hears, passes it on, and never posts.

```sh
node seed.js                  # reads seed.env from beside the script
node seed.js --env ~/my.env   # or from wherever you keep it
node seed.js --help
npm run smoke                 # does the driver still fit the app? (no network, no real peers)
```

**It runs as you.** No root, no `/etc`, no system unit, nothing outside your own
directories: a seed is one Node process and one browser, and both are happy in a home
directory. The one thing that may want `sudo` is installing Node or a Chromium, and even
that is avoidable — see below.

## 1. A box

1 vCPU, 2 GB RAM, 20 GB disk is plenty — Chromium is the expensive part, not The Social. Keep the
disk under about 60% full: the browser's storage quota is a share of what is *free*, so a
full disk shrinks the archive rather than failing loudly.

```sh
git clone https://github.com/marco-en/thesocial ~/wisp  # the seed lives in the repository
cd ~/wisp/seed
npm install                                             # puppeteer, and yauzl (see below)
npm run browser                                         # the browser it drives
cp seed.env.example seed.env                            # then edit it; see §2
node seed.js                                            # watch a few lines, then Ctrl-C
```

**The clone target is `~/wisp`, not `~/thesocial`.** The repository was renamed; the
systemd unit's `WorkingDirectory=%h/wisp/seed` was not, for the reason in
[RENAME.md §7](../docs/RENAME.md) — an operator who moves the directory must edit the unit
to match.

**`npm run browser` is its own step, and it is not `npx`.** Two things go wrong otherwise,
both of them on an ordinary Ubuntu box:

- `npm install` is meant to fetch the browser through puppeteer's install script, but recent
  npm declines a package's install scripts until you allow them. Then `node seed.js` stops
  with `Could not find Chrome`, and says this.
- `npx puppeteer browsers install chrome` fetches a *copy of its own* under `~/.npm/_npx`,
  which cannot see this package's `node_modules` — and so cannot see `yauzl`, which is why
  it fails with `no zip archiver is available` on a box with no `unzip`. `npm run browser`
  runs the local CLI, where `yauzl` resolves, and extracts the download itself.

`yauzl` is in `package.json` for exactly that: the browser arrives as a zip, and a minimal
VPS has no `unzip`. Installing one (`sudo apt install unzip`) works too, but needs root,
and a seed should not. The command is safe to repeat, needs no privileges, and puts the
browser in `~/.cache/puppeteer`, where puppeteer upgrades it with the package.

**If you would rather use a browser the box already has**, `PUPPETEER_SKIP_DOWNLOAD=1 npm
install` and set `WISP_CHROME` instead:

| | |
|---|---|
| **Debian** | `apt install chromium` — a proper package with its dependencies: `/usr/bin/chromium` |
| **Ubuntu** | Google Chrome's own `.deb` (`dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb`): `/usr/bin/google-chrome-stable`. **Not** `apt install chromium`, which is a snap — a confined browser cannot open a `--user-data-dir` outside your home, and it fails in a way that looks like a bug in The Social |

If the browser is there but will not start, it is missing system libraries, and puppeteer's
troubleshooting page lists them (`libnss3`, `libatk-bridge2.0-0`, `libgbm1`,
`libxkbcommon0`, `libpango-1.0-0`, `libasound2`…) — the only `apt install` this runbook
really wants, and there is no Dockerfile on purpose (docs/SEED.md §6).

### No usable sandbox

On Ubuntu 23.10+ (and anything else that sets
`kernel.apparmor_restrict_unprivileged_userns=1`) Chromium stops before it starts:

```
FATAL ... No usable sandbox! If you are running on Ubuntu 23.10+ or another Linux
distro that has disabled unprivileged user namespaces with AppArmor ...
```

Chromium's sandbox is built on user namespaces, and an unprivileged process is no longer
allowed to create one. Two ways out, and the seed does **not** pick one for you, because
this process renders text and images written by strangers and the sandbox is what contains
a bug in that.

**Keep the sandbox** — one file, root once, and only this browser is affected:

```sh
sudo tee /etc/apparmor.d/wisp-seed-chrome >/dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>

profile wisp-seed-chrome /home/*/.cache/puppeteer/chrome/*/chrome-linux64/chrome flags=(unconfined) {
  userns,
  include if exists <local/wisp-seed-chrome>
}
EOF
sudo apparmor_parser -r /etc/apparmor.d/wisp-seed-chrome
```

Point the path at whatever `WISP_CHROME` names if you use a system browser instead
(`/usr/bin/google-chrome-stable`, `/usr/bin/chromium`). If `apparmor_parser` rejects
`userns`, the AppArmor on that box is too old to grant it per-binary, and the blunt
equivalent is `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` (persist it
in `/etc/sysctl.d/60-apparmor-userns.conf`) — which turns the restriction off for
everything, not just this browser.

**Or drop the sandbox** — no root, immediate, in `seed.env`:

```sh
WISP_NO_SANDBOX=1
```

What it costs: a bug in Chromium's renderer would run as this user instead of being
contained. The seed's user should therefore own nothing but the seed — and remember that
what it does own is the seed's private key (§4).

### The firewall

**Nothing has to be opened inbound.** A seed makes connections; it never listens for one:

- Trackers are outbound `wss://` (TCP 443), used only to pass offers and answers.
- WebRTC is hole-punched. Both peers send UDP to each other's candidates, and a stateful
  firewall lets the replies back in — UFW's default rules accept
  `ctstate RELATED,ESTABLISHED` — which is the same mechanism that makes The Social work on a
  phone behind a home router.
- Nothing in the seed binds a TCP port. Chromium's debugging port is bound to `127.0.0.1`
  on an ephemeral port, for the driver only.

So with `ufw default deny incoming` and `allow outgoing`, the seed works as it is. Check
with `ufw status verbose` that outgoing really is allowed; if your box denies it, the seed
needs `443/tcp` out (trackers), `3478/udp` out (STUN) and high UDP out (the peers).

**One thing is worth opening anyway**, and it is the one way a box in a datacentre beats
every phone on the network. A peer behind *symmetric* NAT (~10–20% of peers) cannot
hole-punch: it sends from a port the seed never learns, because the seed's firewall drops
the packet before ICE can see it, and so neither side can address the other. Normally that
peer still gets everything through multi-hop gossip — but a newcomer who arrives when the
*seed is the only peer online* has nobody to hop through, and sees the empty feed this whole
utility exists to prevent. Letting its UDP in fixes exactly that case:

```sh
sudo ufw allow 32768:60999/udp        # Linux's ephemeral range: ip_local_port_range
```

What that exposes: nothing else on the box binds UDP there, and Chromium's ICE sockets
ignore anything that is not a valid packet for a session they are already in. Narrower, if
you prefer, is to pin the range Chromium uses with its `WebRtcUdpPortRange` policy (a file
in `/etc/opt/chrome/policies/managed/`) and open only that — I have not verified that
Chrome for Testing reads that directory, so check `chrome://policy` before trusting it.

Either way this is optional: the seed is useful without it, and `peers` in the health line
is how you will know whether it is finding anyone.

## 2. Configure it

`seed.env`, beside `seed.js`, copied from `seed.env.example` and not committed. Every line
is optional; this is a whole configuration:

```sh
WISP_NAME=The Social — Seed
WISP_MODE=archive
WISP_DATA_DIR=/home/you/.wisp-seed
```

It is read with Node's own `process.loadEnvFile`, so **a variable already set in the
environment wins over the file** — handy for trying something for one run without editing
anything:

```sh
WISP_MODE=relay node seed.js
```

| Variable | Default | What it does |
|---|---|---|
| `WISP_URL` | `https://thesocial.website/` | The app to run. Point it at a local `dist/` for a dry run |
| `WISP_PROFILE` | `seed` | `?profile=`: which database and identity, 1–32 of `A-Za-z0-9_-` |
| `WISP_NAME` | `The Social — Seed` | Published as its name. Changing it and restarting republishes |
| `WISP_BIO` | a sentence saying what it is | Likewise. Empty for none |
| `WISP_DATA_DIR` | `~/.wisp-seed` | Chromium's profile. **This is the identity and the archive** — back it up. Keeps the old product's name on purpose (docs/RENAME.md §7) |
| `WISP_MODE` | `archive` | `archive`: follow people, keep their images. `relay`: follow nobody, text only |
| `WISP_IMAGES` | from the mode | `always` \| `unmetered` \| `never`, overriding the mode |
| `WISP_FOLLOW` | — | Author ids to follow, comma-separated, whether or not it has heard of them |
| `WISP_AUTOFOLLOW` | on in `archive` | Follow everyone the People page lists |
| `WISP_FOLLOW_MAX` | `24` | Stop auto-following there: past the app's room budget a follow buys no room |
| `WISP_RELOAD_HOURS` | `24` | Reload the page; this is how it picks up a new release. 0 to never |
| `WISP_RESTART_HOURS` | `168` | Exit for systemd to restart, bounding anything that leaks. 0 to never |
| `WISP_INTERVAL_SECONDS` | `60` | Between cycles (follow, then report health) |
| `WISP_CHROME` | puppeteer's own | `executablePath` of the browser to run |
| `WISP_TRACKERS` | — | `?trackers=`: exactly these, nothing learned or shared. Development only |
| `WISP_NO_SANDBOX` | off | Run Chromium with no sandbox. Needed on Ubuntu 23.10+ unless you grant the browser user namespaces — see §1, "No usable sandbox" |

A bad value stops the process at once with `{"event":"fatal"}`, rather than halfway
through onboarding.

## 3. Run it

A systemd **user** service, which needs no root and is managed with `--user`:

```sh
mkdir -p ~/.config/systemd/user
cp deploy/wisp-seed.service ~/.config/systemd/user/
loginctl enable-linger $USER          # keep it running when you log out
systemctl --user daemon-reload
systemctl --user enable --now wisp-seed
journalctl --user -u wisp-seed -f
```

Without `enable-linger`, systemd stops your user's services when your last session ends,
which on a VPS means the seed dies when you close the terminal.

**Check `WorkingDirectory` and the Node path first.** systemd reads no shell profile, so
`node` is not on `PATH` and an `ExecStart` that does not exist fails with
`status=203/EXEC`. The unit ships with the three forms, one live and two commented:

| Node from | `ExecStart` |
|---|---|
| **nvm** (shipped default) | `Environment=NODE_VERSION=24` plus `ExecStart=%h/.nvm/nvm-exec node seed.js`. `nvm-exec` sources nvm, selects that version and then `exec`s, so systemd supervises node itself and a patch upgrade changes nothing. Set the major to whatever `node -v` shows |
| **apt / NodeSource** | `ExecStart=/usr/bin/node seed.js` |
| **anywhere** | `mkdir -p ~/.local/bin && ln -sfn "$(nvm which default)" ~/.local/bin/node`, then `ExecStart=%h/.local/bin/node seed.js`. The unit never needs editing again; re-run the `ln` after a Node upgrade |

After changing the unit: `systemctl --user daemon-reload && systemctl --user restart wisp-seed`.

On a box with no user sessions to speak of, `tmux new -d 'node seed.js'` will do; you then
have no restarts and no journal, so prefer the service.

The first start writes `{"event":"onboarded"}` once — the identity now exists in
`WISP_DATA_DIR` and that line never appears again. Then, once a minute:

```json
{"t":"…","event":"health","up":3600,"peers":6,"trackers":[3,4],"rooms":9,
 "messages":812,"storageMB":94,"heapMB":210}
```

`trackers` is `[connected, known]`, `rooms` the author rooms it sits in, `messages` every
message it holds from anyone. **It is working when `peers` and `messages` grow.** Watch for:

| Symptom | Means |
|---|---|
| `peers: 0` for ten minutes | Nobody else is online, or discovery is broken — check `trackers` |
| `trackers: [0, n]` | No tracker answers: outbound `wss://` blocked, or they are all down |
| `messages` flat for a day while `peers > 0` | It meets peers but gets nothing: suspect a protocol version mismatch after a release |
| `heapMB` past ~1200 | Lower `WISP_RELOAD_HOURS` |
| `event: fatal`, repeatedly | Read the `detail`; systemd is restarting it in a loop |

## 4. Look after it

- **Back up `WISP_DATA_DIR`.** It holds the only copy of the seed's identity, and of
  whatever it has collected that nobody else still has. `systemctl --user stop wisp-seed`,
  `tar` it, start again — weekly is plenty. It is also the only way to move the seed to
  another box without the network seeing a brand-new stranger.
- **Run a second one**, on another provider, each following the other's id
  (`WISP_FOLLOW`). Then a reboot, an outage or a bad release leaves one standing.
- **Changing the name, the bio or the mode** is an edit to `seed.env` and
  `systemctl --user restart wisp-seed`. The identity does not change.
- **Upgrading the app** needs nothing: the daily reload picks up whatever
  `thesocial.website` is serving. Upgrading the *driver* is `git pull` and a restart.
- **The disk holds other people's posts, and in `archive` mode their pictures**,
  unencrypted and unmoderated, because that is what replication is (docs/SEED.md §8).
  Their private messages pass through as ciphertext it cannot read.
- **The box holds the seed's private key.** Stolen, someone can speak as the seed; they
  still cannot touch anyone else's log, because every message is signed. Keep it to its own
  unprivileged user, and assume the box will eventually be rooted.

## 5. When the app changes

The driver clicks what a person would click, through the class names the UI sets for the
browser tests (`.composer`, `.follow`, `.status-list`, `input[name=…]` — the full list is
in docs/SEED.md §7). `npm run smoke` builds the app, serves it with the mock tracker in a
throwaway profile, and checks that the seed onboards, publishes its profile, settles its
settings, follows an id exactly once, reads the people list without unfollowing anyone
(the same button toggles both ways), reports health with a tracker connected, and keeps its
identity and archive across a restart. Run it after touching the UI; it needs no internet
and talks to no real peer.

```sh
cd seed && CHROME_PATH="$(which chromium)" npm run smoke
```

`npm run scenario` is the other one, and it checks the reason the seed exists: Alice posts
and leaves, Bob arrives alone, and Bob must see her post with nothing online but the seed.
Three separate browsers (so none can meet over BroadcastChannel) and the mock tracker
again, about a minute, no public network. It is also the one test that exercises the seed
as a process — started like the service starts it, read through its health lines.

```
✔ alice posted
✔ the seed met her and holds her log: {…,"peers":1,"rooms":2,"messages":6,…}
✔ alice is gone
✔ bob, who met nobody but the seed, sees her post 0.7 s after opening the feed
```

Between them they leave the protocol itself to the app's own `npm test`,
`npm run test:browser` and `npm run test:live`: the seed adds no protocol code, which is
the point of running the real app rather than writing a peer.
