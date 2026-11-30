import assert from "node:assert/strict";
import test from "node:test";
import { webcrypto } from "node:crypto";
import runtime from "../../src/runtime/index.ts";

const accessIssuer = "https://fieldview.cloudflareaccess.com";
const accessAudience = "fieldview-runtime-admin-audience";
const accessKeys = await webcrypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true,
  ["sign", "verify"],
);
const accessPublicJwk = { ...(await webcrypto.subtle.exportKey("jwk", accessKeys.publicKey)), kid: "fieldview-test-key", alg: "RS256", use: "sig" };
const accessEncode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const accessHeader = accessEncode({ alg: "RS256", typ: "JWT", kid: "fieldview-test-key" });
const accessPayload = accessEncode({
  iss: accessIssuer, aud: [accessAudience], sub: "test-admin",
  email: "admin@example.com", iat: Math.floor(Date.now() / 1000),
  exp: Math.floor(Date.now() / 1000) + 3600,
});
const accessInput = accessHeader + "." + accessPayload;
const accessSignature = await webcrypto.subtle.sign(
  { name: "RSASSA-PKCS1-v1_5" }, accessKeys.privateKey, new TextEncoder().encode(accessInput),
);
const accessToken = accessInput + "." + Buffer.from(accessSignature).toString("base64url");


// Adapt namespace-shaped fixtures to the in-process record-store test seam.
function adaptDiscoveryFixture(namespace) {
  const stub = namespace.get(namespace.idFrom¶»§q«^