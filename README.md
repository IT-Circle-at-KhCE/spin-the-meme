# Spin the Meme

A college-fair photo booth: spin for a meme, recreate it in front of a phone camera, capture from the laptop, and download a side-by-side composition. The responsive Meme Wall lets participants find, share, and download approved photos on their phones.

## Run locally

Requires Node.js 22.18 or newer.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000. The custom Node/Express server serves Next.js, `/api`, and `/ws/camera` on the same port. Use these scripts rather than `next dev` or `next start` directly; the stock Next server does not include the camera or backend APIs.

Without Supabase, the booth uses the 35 bundled templates and short-lived in-memory sessions. Phone pairing, capture, composition, retakes, and local downloads work. Publishing and admin tools remain unavailable; there is no pretend persistence. Restarting the server clears local sessions and pairings. Private photos stay in the browser and are never uploaded by the UI.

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

1. Give the application an HTTPS address reachable from both devices. For rehearsal, an HTTPS tunnel to port 3000 is an option. For the event, use a persistent Node host behind an HTTPS reverse proxy.
2. Set `APP_ORIGIN` to that exact public origin, without a path, and restart the server. Open that origin on the laptop before creating the QR code.
3. Click **Connect phone camera**. Scan the QR code on the phone, select front or back camera, and tap **Connect camera** to grant permission.
4. Keep the camera page visible and the phone unlocked. A screen wake lock is requested when the browser supports it.
5. Confirm that the laptop displays the live stream before capturing.

A phone cannot use the laptop's `localhost` address. Plain HTTP on a LAN IP is not a secure camera context. A tunnel secures the page and signaling, but does not by itself guarantee WebRTC connectivity.

The QR contains a 256-bit phone credential in the URL fragment, which is not sent in the HTTP page request or referrer. The laptop uses a separate credential. Unused pairings expire after five minutes; paired rooms expire after eight hours. Only one phone and one laptop can join a room. Server heartbeat detects dead connections. A disconnect stops camera tracks and closes peer connections. Refreshing either page may require creating and scanning a fresh code.

Video uses WebRTC. Capture commands use WebSocket; the phone returns a JPEG as binary data prefixed with the capture request UUID, not a base64 JSON string. Transfers are limited to 4 MB and capture requests time out. The `CameraConnection` interface keeps transport separate from the UI.

### STUN and TURN

`ICE_SERVERS` is a JSON array passed to the browser's RTCPeerConnection. The example includes a public STUN server. For networks with client isolation, blocked peer traffic, or restrictive NAT, configure a TURN service before the event:

```json
[{"urls":"stun:your-stun-host:3478"},{"urls":["turn:your-turn-host:3478","turns:your-turn-host:5349"],"username":"event-user","credential":"event-credential"}]
```

ICE configuration is necessarily visible to camera clients. Use event-scoped TURN credentials, quotas, and rotation. Never put Supabase service credentials in ICE configuration or any `NEXT_PUBLIC_*` variable.

If the phone cannot connect, select **Use laptop / USB camera**. Attach the USB webcam before opening it and choose the device through the browser's camera settings. This fallback uses the same countdown, composition, and download flow.

## Supabase setup

No Supabase project is provisioned by this repository. Create one, then:

1. Run `supabase/schema.sql` in its SQL editor. It creates metadata tables, the admin allowlist, publication constraints, the atomic submission function, indexes, and two private storage buckets. Tables have RLS enabled, no browser access grants, and no public storage policies.
2. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` or the host's secret settings. The service-role key is read only by the Node backend and seed command. No client key is needed because access goes through the backend.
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

Submission retries are idempotent per booth session. PostgreSQL locks the session row and allows only one recreation, with atomic session completion. Session secrets are stored only as SHA-256 hashes and expire after 30 minutes. Uploads are decoded with Sharp, limited to 8 MB/25 megapixels, restricted to non-animated JPEG/PNG/WebP, and re-encoded without metadata.

## Deployment

Use one persistent Node process with WebSocket support. Pairing and rate-limit state are in memory; multiple replicas are not supported. The database and image storage are persistent in Supabase.

```bash
npm ci
npm run build
npm start
```

Set `APP_ORIGIN=https://your-booth-domain.example` in production. Terminate TLS at your host/reverse proxy and forward HTTP and WebSocket upgrades to `PORT` (3000 by default). The application rejects a production origin that is not HTTPS. Stock serverless Next-only hosting cannot run this custom signaling server.

Set `TRUST_PROXY_HOPS` to the actual number of trusted proxies in front of Node (usually `1` for a single reverse proxy). Leave it at `0` when directly connected. Keep Node's port inaccessible from the public internet when trusting forwarded headers. Configure proxy upload limits at least 8 MB and WebSocket idle timeouts above 60 seconds. Keep one stable public origin; POST and WebSocket requests from other origins are rejected.

The root layout uses Google fonts during build, so the build environment needs access or a populated font cache. No participant photos or credentials belong in source control.

## Verification

```bash
npm test
npm run typecheck
npm run lint
npm run build
npx playwright install chromium
npm run test:e2e
```

Unit/integration tests cover wheel logic, legal booth transitions, image fitting/validation, session access/expiry, camera authentication and binary transfer, consent filtering, and PostgreSQL constraints/idempotency using embedded PostgreSQL. Playwright uses a synthetic browser camera to exercise actual WebRTC signaling, capture, retake, download, reset, disconnect recovery, and narrow layouts. The mobile populated-gallery test uses API fixtures; it does not prove a live Supabase deployment.

For an existing Chromium installation, set `TEST_CHROMIUM_PATH` to its executable when running browser tests.

## Event rehearsal and operations

Software checks are not a real-device rehearsal. Before accepting participants:

- Test the intended phone browser and laptop together on the actual event network and public HTTPS origin.
- Check permission denial/retry, both camera directions, live preview, ten consecutive captures, portrait/landscape templates, retake, and full-resolution downloads.
- Close or refresh each device, interrupt Wi-Fi, and confirm a fresh pairing restores operation.
- Verify private completion makes no upload, pending submissions stay hidden, approved photos appear, and hiding/deleting removes access.
- Scan the Meme Wall link with a second phone and test downloading/sharing on Android Chrome and iOS Safari as applicable.
- Test upload retry and rapid repeated clicks; confirm one recreation per session.
- Run a one-hour rehearsal, keep both devices powered, disable screen auto-lock if wake lock is unavailable, and have a USB/laptop camera ready.
- Use admin moderation throughout the event. Agree on a post-event deletion date; no automatic retention job is enabled. Delete recreation files through the admin interface before removing related database records.

The local download-only flow needs no Supabase, but public photo distribution requires the Supabase setup and HTTPS deployment above.
