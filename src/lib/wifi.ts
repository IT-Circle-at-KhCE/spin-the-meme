import type { WifiNetwork } from "./api";

const escape = (value: string) => value.replace(/([\\;,:"])/g, "\\$1");

export function wifiQrPayload({ ssid, password }: WifiNetwork) {
  return password
    ? `WIFI:T:WPA;S:${escape(ssid)};P:${escape(password)};;`
    : `WIFI:T:nopass;S:${escape(ssid)};;`;
}
