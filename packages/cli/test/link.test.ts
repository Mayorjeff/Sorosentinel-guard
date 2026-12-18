import { Keypair, Networks, StrKey } from "@stellar/stellar-sdk/base";
import { MAX_ENVELOPE_BASE64_LENGTH } from "@sorosentinel/guard-core";
import { describe, expect, it } from "vitest";

import { CliError } from "../src/check.ts";
import { classify } from "../src/input.ts";
import { checkUrl, LINK_NETWORKS, MAX_LINK_FRAGMENT, PLAYGROUND_URL } from "../src/link.ts";
import { EXIT } from "../src/main.ts";
import { fixture, run } from "./helpers.ts";

const payment = fixture("tx/benign", "payment_native");
const testnet = fixture("tx/benign", "change_trust");
const params = (url: string) => new URLSearchParams(new URL(url).hash.slice(1));

describe("checkUrl", () => {
  it("puts the envelope in the fragment of the playground URL", () => {
    const url = checkUrl(payment.xdr);
    expect(url.startsWith(`${PLAYGROUND_URL}#`)).toBe(true);
    expect(params(url).get("tx")).toBe(payment.xdr);
    expect(params(url).get("network")).toBeNull();
    expect(new URL(url).search).toBe("");
  });

  it("reduces JSON to its envelope and keeps its network", () => {
    const url = checkUrl(JSON.stringify({ xdr: testnet.xdr, network_passphrase: testnet.network_passphrase, note: "private" }));
    expect(params(url).get("tx")).toBe(testnet.xdr);
    expect(params(url).get("network")).toBe("testnet");
    expect(url).not.toContain("private");
  });

  it("keeps a SEP-7 link whole", () => {
    const sep7 = `web+stellar:tx?xdr=${encodeURIComponent(payment.xdr)}`;
    expect(params(checkUrl(sep7)).get("tx")).toBe(sep7);
  });

  it("a --network flag wins and must be a known name", () => {
    expect(params(checkUrl(payment.xdr, { network: "Testnet" })).get("network")).toBe("testnet");
    expect(() => checkUrl(payment.xdr, { network: "mainnet-ish" })).toThrow();
  });

  it("refuses a custom network passphrase rather than let the page assume public", () => {
    expect(() => checkUrl(JSON.stringify({ xdr: payment.xdr, network_passphrase: "My Private Net ; 2026" }))).toThrow();
  });

  it.each(LINK_NETWORKS)("round-trips every supported network (%s) through fragment parsing", (network) => {
    const url = checkUrl(payment.xdr, { network });
    const parsed = new URL(url);
    expect(parsed.search).toBe("");
    expect(parsed.hash.startsWith("#")).toBe(true);
    expect(parsed.hash.length).toBeLessThanOrEqual(MAX_LINK_FRAGMENT);
    const fragment = new URLSearchParams(parsed.hash.slice(1));
    const tx = fragment.get("tx");
    expect(tx).toBe(payment.xdr);
    expect(fragment.get("network")).toBe(network);
    const reclassified = classify(tx ?? "");
    expect(reclassified.kind).toBe("xdr");
    if (reclassified.kind === "xdr") expect(reclassified.base64).toBe(payment.xdr);
  });

  it("preserves a SEP-7 link's embedded network passphrase in the fragment", () => {
    const sep7 = `web+stellar:tx?xdr=${encodeURIComponent(testnet.xdr)}&network_passphrase=${encodeURIComponent(Networks.TESTNET)}`;
    const url = checkUrl(sep7);
    expect(params(url).get("tx")).toBe(sep7);
    expect(params(url).get("network")).toBe("testnet");
  });

  it("supports a custom base URL without altering the fragment", () => {
    const base = "https://example.test/playground/";
    const url = checkUrl(payment.xdr, { base, network: "public" });
    expect(url.startsWith(`${base}#`)).toBe(true);
    expect(params(url).get("tx")).toBe(payment.xdr);
    expect(params(url).get("network")).toBe("public");
  });

  it("rejects base64 XDR that exceeds the envelope size cap", () => {
    const oversized = "A".repeat(MAX_ENVELOPE_BASE64_LENGTH + 4);
    try {
      checkUrl(oversized);
      expect.fail("expected checkUrl to throw for oversized XDR");
    } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      const err = e as CliError;
      expect(err.exitCode).toBe(EXIT.usage);
      expect(err.code).toBe("too_large");
    }
  });

  it("rejects base64 whose percent-encoded fragment exceeds MAX_LINK_FRAGMENT", () => {
    // Each "+" encodes to "%2B" (3 chars), so 140,000 chars stays under MAX_ENVELOPE_BASE64_LENGTH
    // while its URL fragment exceeds MAX_LINK_FRAGMENT (400,000).
    const expanded = "+".repeat(140_000);
    try {
      checkUrl(expanded);
      expect.fail("expected checkUrl to throw link_too_long");
    } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      const err = e as CliError;
      expect(err.exitCode).toBe(EXIT.usage);
      expect(err.code).toBe("link_too_long");
    }
  });

  it("rejects a SEP-7 link whose fragment exceeds MAX_LINK_FRAGMENT", () => {
    const hugeSep7 = `web+stellar:tx?xdr=${encodeURIComponent(payment.xdr)}&msg=${"a".repeat(MAX_LINK_FRAGMENT)}`;
    try {
      checkUrl(hugeSep7);
      expect.fail("expected checkUrl to throw link_too_long for oversized SEP-7 link");
    } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      const err = e as CliError;
      expect(err.exitCode).toBe(EXIT.usage);
      expect(err.code).toBe("link_too_long");
    }
  });
});

describe("sorosentinel link", () => {
  it("prints only the URL on stdout", async () => {
    const r = await run(["link", payment.xdr]);
    expect(r.code).toBe(EXIT.noIssues);
    expect(r.out.trim()).toBe(checkUrl(payment.xdr));
  });

  it("--json prints a sorosentinel.cli.link/1 document", async () => {
    const r = await run(["link", "--json", payment.xdr]);
    expect(JSON.parse(r.out)).toMatchObject({ schema: "sorosentinel.cli.link/1", url: checkUrl(payment.xdr) });
  });

  it("reads stdin", async () => {
    const r = await run(["link"], { stdin: payment.xdr });
    expect(r.out.trim()).toBe(checkUrl(payment.xdr));
  });

  it("refuses a secret key without echoing it, and prints no URL", async () => {
    const seed = Keypair.random().secret();
    const r = await run(["link", seed]);
    expect(r.code).toBe(EXIT.usage);
    expect(r.out).toBe("");
    expect(r.out + r.err).not.toContain(seed);
  });

  it.each([
    ["an account address", Keypair.random().publicKey()],
    ["a contract address", StrKey.encodeContract(new Uint8Array(32).fill(9))],
    ["a transaction hash", "a".repeat(64)],
    ["garbage", "not base64!"],
    ["truncated base64", "AAA"],
    ["invalid JSON", "{not json"],
    ["JSON without xdr", '{"foo":"bar"}'],
    ["SEP-7 without xdr", "web+stellar:tx?msg=hello"],
    ["unsupported SEP-7 operation", `web+stellar:pay?destination=${Keypair.random().publicKey()}`],
    ["ambiguous SEP-7 xdr", "web+stellar:tx?xdr=AAAA&xdr=BBBB"],
  ])("refuses %s", async (_name, input) => {
    const r = await run(["link", input]);
    expect(r.code).toBe(EXIT.usage);
    expect(r.out).toBe("");
    expect(r.err).not.toBe("");
  });

  it("refuses an oversized XDR on the CLI without printing a URL", async () => {
    const r = await run(["link", "A".repeat(MAX_ENVELOPE_BASE64_LENGTH + 4)]);
    expect(r.code).toBe(EXIT.usage);
    expect(r.out).toBe("");
    expect(r.err).toContain(String(MAX_ENVELOPE_BASE64_LENGTH));
  });

  it("refuses a link whose fragment exceeds MAX_LINK_FRAGMENT in text and JSON modes", async () => {
    const expanded = "+".repeat(140_000);
    const text = await run(["link", expanded]);
    expect(text.code).toBe(EXIT.usage);
    expect(text.out).toBe("");
    expect(text.err).toContain(String(MAX_LINK_FRAGMENT));

    const json = await run(["link", "--json", expanded]);
    expect(json.code).toBe(EXIT.usage);
    const doc = JSON.parse(json.out) as { schema: string; error: { code: string } };
    expect(doc.schema).toBe("sorosentinel.cli.error/1");
    expect(doc.error.code).toBe("link_too_long");
  });

  it("with no input and a terminal, shows the welcome text", async () => {
    const r = await run(["link"]);
    expect(r.code).toBe(EXIT.usage);
    expect(r.out).toBe("");
  });

  it("a bad --network is a usage error", async () => {
    const r = await run(["link", "-n", "mars", payment.xdr]);
    expect(r.code).toBe(EXIT.usage);
  });
});
