# GlicoPage

[Português](README.md) · **English**

**Demo:** [glicopage.folhabranca.workers.dev](https://glicopage.folhabranca.workers.dev/), the published test version, which may be behind the code in this repository. It only shows data after you connect your own Nightscout, and the browser talks to it directly (the page never sees your data).

**Your glucose. Your journey.**

> ⚠️ **In development.** GlicoPage was built for personal use and published here for the community to try. **We advise against using it to make treatment decisions:** not everything has been tested or validated by health professionals. Check the numbers against your own devices and with your care team.

This is a short summary in English. The full documentation (features in detail, how each number is calculated, development and tests) is in Portuguese in [README.md](README.md). The app itself is available in English, Spanish, French and Portuguese (Brazil and Portugal).

## What it is

GlicoPage is a web page that runs in the browser and reads your **Nightscout** data through its API. It shows your glucose more clearly and adds more features: live view with a forecast and insulin on board, a day-by-day diary, a full report to take to your appointment, meal and dose logging (Careportal), alarms, and a dashboard mode for a screen that stays on.

- **No server of its own, no database.** It is just static files (HTML, CSS and JS). The browser talks directly to your Nightscout; nothing goes through a GlicoPage server.
- **Your data stays in your Nightscout.** GlicoPage reads what is already there (readings, treatments, profile, loop status). In Careportal it writes new entries with your credential.
- **It only describes what happened.** The reports never suggest doses.

### Where your data goes

- **The page only connects to the Nightscout you enter.** Besides that, it only loads its own files from the server that hosts it, including `version.json` to check for a new version.
- **Nothing is stored on any other server.** No accounts, cookies, tracking or analytics. The only place it writes to is your Nightscout, and only when you save an entry in Careportal or delete readings on the cleanup page.
- **In the browser** it keeps the Nightscout address, the credential and your preferences (language, theme, units, target profile, print options) in the device's local storage (`glc.*` keys). They are not sent anywhere except to your Nightscout.
- **The browser enforces this:** the page's Content-Security-Policy only allows connections to its own origin and to HTTPS. If you publish your own copy with `NS_ORIGINS`, the page can only talk to the Nightscout sites you list.

GlicoPage is an independent project. It uses Nightscout only as a data source and is not affiliated with the Nightscout project.

The code was written with the help of a large language model (LLM), Claude, by Anthropic. One more reason to check the numbers before making any decision.

## How to use it

1. **Open the page**: the [demo](https://glicopage.folhabranca.workers.dev/), the one published by whoever hosts your copy, or publish your own (see below).
2. **Prepare your Nightscout:**
   - allow the page in CORS: `cors` in the `ENABLE` variable, or `CORS_ALLOW_ORIGIN` set to the page's address;
   - create an **access token** in *Admin Tools → Subjects*: role `readable` to view only, plus `careportal` to log meals and doses.
3. **Connect:** enter the Nightscout address and the token. With "Remember in this browser", the connection is saved.

Prefer an access token over the API secret. The token is exchanged once for a JWT that only travels in the `Authorization` header. Nightscout does not allow the `api-secret` header over CORS, so the secret's hash has to go in the URL, and that hash is equivalent to the admin password.

What you get after connecting:

- **Live:** current glucose, trend, chart of the last 3, 6, 12 or 24 hours with a 90-minute forecast, insulin and carbs on board, the loop card (only for loop users) and today's summary. Also browser alarms and dashboard mode.
- **Diary:** each day with its chart, meals, doses and events.
- **Report:** consensus metrics (time in range, GMI, CV), AGP, hourly and weekday patterns, insulin, profile settings, loop usage, meals, overnight, corrections, injection site rotation, sensor quality, comparison with another period, and a printout for your doctor.
- **Careportal:** logs carbs, doses, fingerstick glucose, injection site and sensor change, including past times, with a carb counter. The counter uses the Brazilian food composition tables (TACO and IBGE), with food names translated.

### Install as an app (PWA)

On your phone, use "Add to Home screen". Once installed, the app can show alarm notifications.

**Alarms only sound while the page is open and visible.** With the screen locked or the browser in the background, the phone freezes the page. GlicoPage alarms do **not** replace the alarms of your sensor app, phone or pump.

## Publishing your own copy

GlicoPage is just static files, so anything that serves files over **HTTPS** works. `sh build.sh dist` builds the site into `dist/`. The project includes two ready-made options:

- **Cloudflare Workers** (`wrangler.jsonc`, `tools/pages-build.sh`): no server to maintain, free plan. `npx wrangler deploy` publishes it at `https://glicopage.<your-subdomain>.workers.dev`, with HTTPS and no domain needed; for a custom domain, uncomment `routes` in `wrangler.jsonc`.
- **Container with Caddy** (`Dockerfile`, `compose.yml`, `Caddyfile`): for your own server. It handles HTTPS with an automatic Let's Encrypt certificate.

Either way:

- **HTTPS is required:** browsers block calls from an `http` page to an `https` Nightscout.
- **Allow the page's address in your Nightscout's CORS settings.**
- **Restrict which Nightscout sites the page can reach (recommended)** with `NS_ORIGINS`, for example `NS_ORIGINS="https://my-ns.example.com"`.

### Container (Caddy) on your server

Caddy gets and renews the Let's Encrypt certificate by itself, and serves HTTP/1.1, HTTP/2 and HTTP/3. You don't need a reverse proxy or certbot.

1. **Pick the page's name**, for example `glicopage.example.com`.
2. **Create the DNS record** for that name pointing to the server's public IP (`A`, plus `AAAA` if the server has IPv6). On Cloudflare, set it to *DNS only* (grey cloud).
3. **Open the ports** in the firewall (and forward them on your router, for a home server): `80/tcp` (Let's Encrypt checks the domain through it), `443/tcp` (HTTPS) and `443/udp` (HTTP/3, optional).
4. **Restrict the Nightscout sites (recommended):** in `compose.yml`, under `build.args`, set `NS_ORIGINS` to your Nightscout addresses, separated by spaces, for example `NS_ORIGINS: "https://my-ns.example.com"`. The default `"https:"` allows any HTTPS site, and the build prints a warning.
5. **Set the name** in a `.env` file next to `compose.yml`:

   ```bash
   echo 'DOMAIN=glicopage.example.com' > .env
   ```

6. **Start it:**

   ```bash
   docker compose up -d --build
   docker compose logs -f
   ```

   The build runs the unit tests first; if any fails, no image is built. In the log, look for `certificate obtained successfully`.

To build the image without starting it, use `docker compose build`. The domain is read when the container starts, not at build time: to change it, edit `.env` and run `docker compose up -d`. Certificates are kept in the `caddy_data` volume. Don't delete it, or each new container asks for a new certificate, and Let's Encrypt limits how many a name can get per week.

To try it on your own machine without a domain, use `DOMAIN=localhost`. Caddy then uses its own internal CA, which browsers don't trust; it's good enough to check the headers with `curl -k`.

More details (in Portuguese) are in [Publicar a sua cópia](README.md#publicar-a-sua-cópia).

## Development

```bash
deno task test     # unit tests
deno task lint     # lint
deno task build    # build the site into dist/
deno task e2e      # end-to-end tests (headless Chromium and a mock Nightscout)
```

Changes per version are listed in [CHANGELOG.md](CHANGELOG.md) (in Portuguese).

## License

GlicoPage is free software under the **GNU Affero General Public License, version 3 or later** (`AGPL-3.0-or-later`, see [LICENSE](LICENSE)), the same license as Nightscout and AndroidAPS. If you publish a modified version on the internet, you must offer its source code to the people who use it. The page footer links to the source code: in a modified version, change `SOURCE_URL` (in `app/js/config.js`) to your repository's address. There is no warranty of any kind: GlicoPage is not a medical device and does not replace advice from your care team.

Third-party components and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
