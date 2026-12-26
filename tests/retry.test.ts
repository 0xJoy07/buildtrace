import { test } from "node:test";
import assert from "node:assert/strict";
import { commandFailure } from "@/lib/tools";
import { providerFailure, transient } from "@/features/jobs/jobs";

test("permanent DNS and configuration failures do not consume retry budget", () => {
  const dns = commandFailure("yt-dlp", {stderr:"[Errno 11001] getaddrinfo failed"});
  assert.match(dns.message, /DNS/);
  assert.equal(transient(dns), false);
  assert.equal(transient(commandFailure("git", {code:"ENOENT"})), false);
  assert.equal(transient(providerFailure("Model", 401)), false);
  assert.equal(transient(new Error("unclassified")), false);
});

test("backoff only for recognized temporary failures", () => {
  assert.ok(transient(commandFailure("yt-dlp", {stderr:"Temporary failure in name resolution"})));
  assert.ok(transient(commandFailure("yt-dlp", {stderr:"HTTP Error 503"})));
  assert.ok(transient(providerFailure("Model", 429)));
  assert.ok(transient(new Error("fetch", {cause:Object.assign(new Error(),{code:"ECONNRESET"})})));
});
