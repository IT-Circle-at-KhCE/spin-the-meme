import assert from "node:assert/strict";
import { test } from "node:test";
import { wifiQrPayload } from "./wifi.ts";

test("wifi QR payloads escape special characters", () => {
  assert.equal(
    wifiQrPayload({ ssid: "Spin;Booth", password: 'p:a"ss\\' }),
    'WIFI:T:WPA;S:Spin\\;Booth;P:p\\:a\\"ss\\\\;;',
  );
  assert.equal(
    wifiQrPayload({ ssid: "Open", password: "" }),
    "WIFI:T:nopass;S:Open;;",
  );
});
