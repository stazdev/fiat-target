import assert from "node:assert/strict";
import { test } from "node:test";
import { trustedRequestOrigin } from "../lib/origin";

const publicUrl = "https://fiat.example";
const loopbackUrl = "http://127.0.0.1:3000";

function post(url: string, origin?: string, host?: string) {
  return new Request(url, { method: "POST", headers: { ...(origin && { origin }), ...(host && { host }) } });
}

test("a configured HTTPS origin is accepted behind the local tunnel", () => {
  assert.equal(trustedRequestOrigin(post(loopbackUrl, publicUrl, "fiat.example"), publicUrl), publicUrl);
});

test("the loopback browser can still make same-origin requests with a public URL configured", () => {
  assert.equal(trustedRequestOrigin(post(loopbackUrl, loopbackUrl, "127.0.0.1:3000"), publicUrl), loopbackUrl);
  assert.equal(trustedRequestOrigin(post("http://localhost:3000", loopbackUrl, "127.0.0.1:3000"), publicUrl), loopbackUrl);
});

test("a loopback origin cannot submit on a public host or another port", () => {
  assert.equal(trustedRequestOrigin(post(loopbackUrl, loopbackUrl, "fiat.example"), publicUrl), null);
  assert.equal(trustedRequestOrigin(post(loopbackUrl, "http://127.0.0.1:3001", "127.0.0.1:3001"), publicUrl), null);
});

test("unrelated origins, missing headers, and malformed values are rejected", () => {
  for (const origin of ["https://other.example", "null", "https://fiat.example/invalid", undefined]) {
    assert.equal(trustedRequestOrigin(post(loopbackUrl, origin), publicUrl), null);
  }
});

test("local and hosted same-origin requests work without a configured public URL", () => {
  assert.equal(trustedRequestOrigin(post(loopbackUrl, loopbackUrl)), loopbackUrl);
  assert.equal(trustedRequestOrigin(post(publicUrl, publicUrl)), publicUrl);
});
