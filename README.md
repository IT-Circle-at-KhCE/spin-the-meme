# Spin the Meme

A college-fair photo booth: spin for a meme, recreate it in front of a phone camera, capture from the laptop, and download a story-ready photo with the original stacked above the recreation. The responsive Meme Wall lets participants find, share, and download approved photos on their phones.

## Run locally

Requires Node.js 22.18 or newer.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000. This is a standard Next.js app: pages and the backend API (one route handler at `src/app/api/[...path]/route.ts`, backed by `server/`) run in the same Next server, locally or on Vercel. There is no custom server or WebSocket.

Without Supabase, local development uses the 116 bundled templates with in-memory booth sessions and camera pairings. Phone pairing, capture, composition, retakes, and local downloads work. Publishing and admin tools remain unavailable; there is no pretend persistence. Restarting the dev server clears local sessions and pairings. Deployments require Supabase, because serverless instances do not share memory.

## Pages and participant flow

- `/`: spin the existing wheel, then choose **Recreate this meme**.
- `/booth`: spin the wheel to reveal a challenge, then choose **Recreate this meme**. Connect the phone, position the participant, and use the three-second capture timer. The next participant and **Spin for a different meme** return to the wheel while keeping the camera connected.
- `/camera`: phone-only camera page, opened through the pairing QR code.
- `/gallery`: paginated, mobile-friendly Meme Wall with lightweight thumbnail files.
- `/gallery/:id`: full photo, download, and native share/link-copy controls.
- `/admin`: sign in, upload/edit/deactivate/delete templates, approve/hide/delete submissions.

After capture, download, retake, or finish privately. Sharing is an unchecked opt-in. Opted-in photos are uploaded as pending and become public only after approval. Start the next participant to clear the previous image and consent. Camera pairing stays available across participants.

A raw camera image is held only during composition, never uploaded. The output is a 1080 × 1920 (9:16) story-ready JPEG: the original stacked above the recreation, each fitted without cropping over a blurred fill, typewriter labels, a handwritten “<meme>, recreated” caption, and the event mark and date kept clear of the areas Instagram and WhatsApp overlay. The Meme Wall pins these same images, and on phones that support it, the photo page can hand the image straight to the share sheet for posting to a story. Metadata is stripped and thumbnails are generated on the server for uploaded images.

## Phone pairing and HTTPS

1. Open the booth through an HTTPS address reachable from both devices, such as the Vercel deployment. For local rehearsal, an HTTPS tunnel to port 3000 works.
2. Click **Connect phone camera**. Scan the QR code on the phone, select front or back camera, and tap **Connect camera** to grant permission.
3. Keep the camera page visible and the phone unlocked. A screen wake lock is requested when the browser supports it.
4. Confirm that the laptop displays the live stream before capturing.

A phone cannot use the laptop's `localhost` address. Plain HTTP on a LAN IP is not a secure camera context. A tunnel secures the page and signaling, but does not by itself guarantee WebRTC connectivity. Without internet, use [offline event mode](#offline-event-mode), which serves the camera page over local HTTPS.

The QR contains a 256-bit phone credential in the URL fragment, which is not sent in the HTTP page request or referrer. The laptop uses a separate credential; only SHA-256 hashes are stored. Signaling is plain HTTPS: the phone posts one WebRTC offer, the laptop polls for it and posts one answer, and each description can be written only once. Unused pairing codes expire after five minutes. Refreshing either page requires a fresh code.

Once connected, the devices talk directly. Video uses a WebRTC media track, and capture commands and the captured JPEG travel over an ordered WebRTC data channel in 16 KB chunks, prefixed by the capture request UUID, so the raw photo never passes through the server. Transfers are limited to 4 MB, checked for a JPEG signature, and capture requests time out. Closing either page closes the channel and the other side reports the disconnect. The `CameraConnection` interface keeps transport separate from the UI.

### STUN and TURN

`ICE_SERVERS` is a JSON array passed to the browser's RTCPeerConnection. The example includes a public STUN server. For networks with client isolation, blocked peer traffic, or restrictive NAT, configure a TURN service before the event:

```json
[{"urls":"stun:your-stun-host:3478"},{"urls":["turn:your-turn-host:3478","turns:your-turn-host:5349"],"username":"event-user","credential":"event-credential"}]
```

ICE configuration is necessarily visible to camera clients. Use event-scoped TURN credentials, quotas, and rotation. Never put Supabase service credentials in ICE configuration or any `NEXT_PUBLIC_*` variable.

If the phone cannot connect, select **Use laptop / USB camera**. Attach the USB webcam before opening it and choose the device through the browser's camera settings. This fallback uses the same countdown, composition, and download flow.

## Supabase setup

No Supabase project is provisioned by this repository. Create one, then:

1. Run `supabase/schema.sql` in its SQL editor. It creates metadata tables, camera pairings, the admin allowlist, publication constraints, the atomic submission function, indexes, and two private storage buckets. Tables have RLS enabled, no browser access grants, and no public storage policies.
2. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` or the host's secret settings. The service-role key is read only by the server-side API route and seed command. No client key is needed because access goes through the backend.
3. Create an operator email/password account in Supabase Auth. Copy its user UUID and grant access in the SQL editor:

```sql
insert into public.admin_users (user_id)
values ('replace-with-auth-user-uuid');
```

4. Import the bundled templates:

```bash
npm run seed
```

5. Restart the server, sign in at `/admin`, and verify an upload and a complete participant submission. The seed command is repeatable and preserves existing template edits and activation settings.

Database template IDs are UUIDs. Local-only templates use filename IDs until seeded. The wheel fetches the current active catalog through the backend, so the booth respects admin activation settings. A previously open wheel may contain a recently deactivated template; assignment rejects it and offers a fresh turn.

Admin login validates the password through Supabase Auth. The server keeps the Supabase access and refresh tokens in `HttpOnly`, `SameSite=Strict` cookies scoped to `/api/admin` (also `Secure` in production), so the session survives page changes and reloads for up to seven days without exposing tokens to page scripts. Every admin request verifies the access token and checks `admin_users` server-side; an expired access token is refreshed transparently. Signing out clears the cookies and revokes the Supabase session. Deleting an account from `admin_users` revokes admin access on the next request.

A template referenced by sessions cannot be deleted; deactivate it instead. Moderation never overrides missing consent. Images are served through authorization-checked backend endpoints, not public bucket links. Hiding an image blocks subsequent gallery/image requests; it cannot recall a copy someone already downloaded.

Submission retries are idempotent per booth session. PostgreSQL locks the session row and allows only one recreation, with atomic session completion. Session secrets are stored only as SHA-256 hashes and expire after 30 minutes. Uploads are decoded with Sharp, limited to 4 MB/25 megapixels (to fit serverless request limits; the admin page downscales larger templates in the browser first), restricted to non-animated JPEG/PNG/WebP, and re-encoded without metadata.

## Offline event mode

For a venue without reliable internet, the laptop runs the booth itself and the phones talk to it over a local Wi-Fi network. Spinning, the phone camera, the USB webcam fallback, capture, and sending photos to participants all work with no internet at all.

### Before the event (with internet)

1. Run `npm install`, set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`, and run `npm run build`.
2. Run `npm run seed` so templates added to `public/memes` are in Supabase too.
3. Run `npm run event` once while online. It caches every active Supabase template, including admin uploads, under `.event/catalog`. Bundled templates that are not in Supabase yet are still offered, from `public/memes`.
4. Set up the network: either a router that the laptop and phones join, or the laptop's own hotspot. Avoid guest networks with client isolation, because they block phone-to-laptop traffic.
5. Pair the booth phone once to install the local certificate (see below).

### At the event

```bash
npm run event
```

The terminal prints the laptop's network address and the URLs. Open http://localhost:3000/booth on the laptop. The booth uses this address automatically for the phone pairing QR code (`https://<laptop-ip>:3443`) and for participant photo links (`http://<laptop-ip>:3000`). If the laptop has more than one network, set `EVENT_HOST` to the address phones can reach.

Whenever the laptop gets internet, it refreshes the template cache and uploads opted-in Meme Wall photos every minute. Photos opted in while offline are kept in `.event/outbox` until then, and still need moderator approval. Admin tools and the Meme Wall stay on the online site; the offline booth's Meme Wall QR points to `PUBLIC_SITE_URL` when it is set.

### Booth phone certificate

Phone browsers only allow the camera on a secure (HTTPS) page. `npm run event` creates a private certificate authority for this laptop in `.event/certs` and serves the camera page over HTTPS with it. Install that certificate once on the booth phone:

1. Connect the phone to the booth network and open `http://<laptop-ip>:3000/event/booth-ca.crt` (the terminal also shows it as a QR code).
2. **iPhone:** Settings → General → VPN & Device Management → install the downloaded profile. Then Settings → General → About → Certificate Trust Settings → turn on full trust for “Spin the Meme booth”.
   **Android:** Settings → Security → Encryption & credentials → Install a certificate → CA certificate, and choose the downloaded file.
3. Scan the pairing QR code from the booth as usual.

Keep `.event/certs` private and do not install the certificate on participants' phones. The certificate authority is reused on later runs, so the phone only needs it once per laptop. If the laptop's network address changes, the server certificate is reissued automatically. If you skip this step, use **Use laptop / USB camera**.

### Sending photos to participants

After a capture, **Send to my phone** shows a QR code. The participant joins the booth Wi-Fi, scans it, and saves the photo straight from the laptop, so no internet is needed. The participant then switches back to mobile data to post it. Set `EVENT_WIFI_SSID` and `EVENT_WIFI_PASSWORD` to show a second QR code that joins the Wi-Fi in one scan, and `EVENT_SHARE_MESSAGE` for the line shown with the photo, for example "Post it to your story and tag @yourclub to collect your chocolate!".

Each link uses a 256-bit random token and lasts 30 minutes in the laptop's memory. It stops working as soon as the participant retakes or the next participant starts. These photos are never written to disk or uploaded unless the participant also opts in to the Meme Wall.

Some Android phones keep using mobile data while joined to a Wi-Fi network without internet, so the link does not open. Choose **Stay connected** when Android asks, or turn mobile data off briefly.

### Event settings

| Variable | Default | Purpose |
|---|---|---|
| `EVENT_WIFI_SSID`, `EVENT_WIFI_PASSWORD` | none | Booth Wi-Fi join QR code. |
| `EVENT_SHARE_MESSAGE` | none | Message shown with the participant's photo. |
| `PUBLIC_SITE_URL` | none | Online site for the Meme Wall QR code and link, such as your Vercel URL. |
| `EVENT_HOST` | first private network address | Address phones use to reach the laptop. |
| `EVENT_HTTP_PORT`, `EVENT_HTTPS_PORT` | `3000`, `3443` | Booth and participant port; camera phone port. |

Without internet, the public STUN server is unreachable, so pairing waits about four seconds before connecting over the local network.

## Deployment

### Vercel

1. Push the repository to GitHub and import it in Vercel. The Next.js preset needs no extra configuration.
2. In **Settings → Environment Variables**, set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and optionally `ICE_SERVERS`. Do not prefix them with `NEXT_PUBLIC_`.
3. Run the current `supabase/schema.sql` in the Supabase SQL editor. It is idempotent, so re-running it on an existing project adds the `camera_pairings` table without touching existing data.
4. Deploy, then open the production URL on the laptop and pair the phone from there.

Writes are accepted only from the page's own origin (including `X-Forwarded-Host` behind a proxy), so preview and production URLs each work for themselves. Rate limiting is in memory per serverless instance and therefore best effort; add Vercel Firewall rate limits for stricter control. Template images are cacheable at the CDN for a day; participant photos and every other response are `no-store`.

### Other hosts

Any host that runs a Node.js server works:

```bash
npm ci
npm run build
npm start
```

Serve it over HTTPS with Supabase configured. Configure proxy upload limits of at least 4 MB.
