import { readFileSync } from "node:fs";

import { checkUrl, LINK_NETWORKS, MAX_LINK_FRAGMENT } from "@sorosentinel/cli";
import { Networks } from "@stellar/stellar-sdk/base";
import { describe, expect, it } from "vitest";

import { decodeShare, MAX_SHARE_LENGTH } from "../src/run.ts";

const fixture = (dir: string, name: string) =>
  JSON.parse(readFileSync(new URL(`../../../fixtures/tx/${dir}/${name}.json`, import.meta.url), "utf8")) as { xdr: string; network_passphrase: string };

describe("CLI links open in the playground", () => {
  it("an envelope round-trips through decodeShare", () => {
    const { xdr } = fixture("benign", "payment_native");
    expect(decodeShare(new URL(checkUrl(xdr)).hash)).toEqual({ text: xdr, network: "input" });
  });

  it.each(LINK_NETWORKS)("every supported network (%s) round-trips through decodeShare", (network) => {
    const { xdr } = fixture("benign", "payment_native");
    expect(decodeShare(new URL(checkUrl(xdr, { network })).hash)).toEqual({ text: xdr, network });
  });

  it("JSON input arrives as its envelope with its network", () => {
    const f = fixture("benign", "change_trust");
    expect(decodeShare(new URL(checkUrl(JSON.stringify(f))).hash)).toEqual({ text: f.xdr, network: "testnet" });
  });

  it("a SEP-7 link round-trips", () => {
    const { xdr } = fixture("benign", "payment_native");
    const sep7 = `web+stellar:tx?xdr=${encodeURIComponent(xdr)}`;
    expect(decodeShare(new URL(checkUrl(sep7, { network: "public" })).hash)).toEqual({ text: sep7, network: "public" });
  });

  it("a SEP-7 link with an embedded network passphrase round-trips with that network", () => {
    const f = fixture("benign", "change_trust");
    const sep7 = `web+stellar:tx?xdr=${encodeURIComponent(f.xdr)}&network_passphrase=${encodeURIComponent(Networks.TESTNET)}`;
    expect(decodeShare(new URL(checkUrl(sep7)).hash)).toEqual({ text: sep7, network: "testnet" });
  });

  it("shares the same fragment length cap between CLI and playground", () => {
    expect(MAX_LINK_FRAGMENT).toBe(MAX_SHARE_LENGTH);
    expect(decodeShare(`#tx=${"A".repeat(MAX_SHARE_LENGTH)}`)).toBeNull();
  });
});
