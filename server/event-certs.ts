import forge from "node-forge";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const DAY = 24 * 60 * 60 * 1000;
const AUTHORITY_SUBJECT = [
  { name: "commonName", value: "Spin the Meme booth" },
  { name: "organizationName", value: "Spin the Meme" },
];

type Authority = {
  key: forge.pki.rsa.PrivateKey;
  cert: forge.pki.Certificate;
};

function serialNumber() {
  return `01${forge.util.bytesToHex(forge.random.getBytesSync(15))}`;
}

function createAuthority(): Authority {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serialNumber();
  cert.validity.notBefore = new Date(Date.now() - DAY);
  cert.validity.notAfter = new Date(Date.now() + 5 * 365 * DAY);
  cert.setSubject(AUTHORITY_SUBJECT);
  cert.setIssuer(AUTHORITY_SUBJECT);
  cert.setExtensions([
    { name: "basicConstraints", cA: true, critical: true },
    { name: "keyUsage", keyCertSign: true, cRLSign: true, critical: true },
    { name: "subjectKeyIdentifier" },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { key: keys.privateKey, cert };
}

function createServerCertificate(
  authority: Authority,
  hosts: string[],
  ips: string[],
) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serialNumber();
  cert.validity.notBefore = new Date(Date.now() - DAY);
  cert.validity.notAfter = new Date(Date.now() + 365 * DAY);
  cert.setSubject([{ name: "commonName", value: ips[0] ?? hosts[0] }]);
  cert.setIssuer(authority.cert.subject.attributes);
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    {
      name: "keyUsage",
      digitalSignature: true,
      keyEncipherment: true,
      critical: true,
    },
    { name: "extKeyUsage", serverAuth: true },
    {
      name: "subjectAltName",
      altNames: [
        ...hosts.map((value) => ({ type: 2, value })),
        ...ips.map((ip) => ({ type: 7, ip })),
      ],
    },
    {
      name: "authorityKeyIdentifier",
      keyIdentifier: authority.cert.generateSubjectKeyIdentifier().getBytes(),
    },
  ]);
  cert.sign(authority.key, forge.md.sha256.create());
  return {
    key: forge.pki.privateKeyToPem(keys.privateKey),
    cert: forge.pki.certificateToPem(cert),
  };
}

async function loadAuthority(folder: string): Promise<Authority> {
  const keyFile = path.join(folder, "booth-ca-key.pem");
  const certFile = path.join(folder, "booth-ca.crt");
  const [key, cert] = await Promise.all([
    readFile(keyFile, "utf8").catch(() => null),
    readFile(certFile, "utf8").catch(() => null),
  ]);
  if (key && cert)
    return {
      key: forge.pki.privateKeyFromPem(key) as forge.pki.rsa.PrivateKey,
      cert: forge.pki.certificateFromPem(cert),
    };
  const authority = createAuthority();
  await writeFile(keyFile, forge.pki.privateKeyToPem(authority.key), {
    mode: 0o600,
  });
  await writeFile(certFile, forge.pki.certificateToPem(authority.cert));
  return authority;
}

export async function eventCertificates(
  folder: string,
  hosts: string[],
  ips: string[],
) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const authority = await loadAuthority(folder);
  const server = createServerCertificate(authority, hosts, ips);
  return { ...server, ca: forge.pki.certificateToPem(authority.cert) };
}
