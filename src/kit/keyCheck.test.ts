// The key check (src/kit/keyCheck.ts): what looks like a key is replaced before anything is written, what may be
// private is only counted, prose is left as it is, and no text hangs it. Every key here is made up, and put together
// from parts so no scanner takes this file for a leak.
import { describe, expect, it } from "vitest";
import { checkKeys, REMOVED } from "./keyCheck";

const fill = (n: number, from = "aB3dE5gH7jK9mN2pQ4rS6tU8vW") => from.repeat(Math.ceil(n / from.length)).slice(0, n);
const digitsAndCaps = (n: number) => fill(n, "Q7RZ4KT9XW2M");
const PEM = (kind: string, body = `${fill(64)}\n${fill(64)}\n${fill(20)}==`) => `-----BEGIN ${kind}-----\n${body}\n-----END ${kind}-----`;

const REPLACED: [name: string, kind: string, key: string][] = [
  ["OpenAI, legacy", "openai", `sk-${fill(48)}`],
  ["OpenAI, project", "openai", `sk-proj-${fill(60)}_x-${fill(60)}`],
  ["OpenAI, service account", "openai", `sk-svcacct-${fill(60)}`],
  ["OpenAI, admin", "openai", `sk-admin-${fill(60)}`],
  ["Anthropic", "anthropic", `sk-ant-api03-${fill(60)}-_${fill(30)}AA`],
  ["GitHub, classic", "github", `ghp_${fill(36)}`],
  ["GitHub, app", "github", `ghs_${fill(36)}`],
  ["GitHub, fine-grained", "github", `github_pat_${fill(22)}_${fill(59)}`],
  ["AWS, access key id", "aws", `AKIA${digitsAndCaps(16)}`],
  ["AWS, temporary", "aws", `ASIA${digitsAndCaps(16)}`],
  ["Google, API key", "google", `AIza${fill(35)}`],
  ["Google, client secret", "google", `GOCSPX-${fill(28)}`],
  ["Slack, bot", "slack", `xoxb-123456789012-123456789012-${fill(24)}`],
  ["Slack, app", "slack", `xapp-1-A0123456789-123456789012-${fill(40)}`],
  ["Slack, webhook", "slack", `hooks.slack.com/services/T0123ABCD/B0123ABCD/${fill(24)}`],
  ["Stripe, secret", "stripe", `sk_live_${fill(24)}`],
  ["Stripe, restricted", "stripe", `rk_test_${fill(24)}`],
  ["Stripe, webhook", "stripe", `whsec_${fill(32)}`],
  ["Nostr", "nostr", `nsec1${fill(58, "qpzry9x8gf2tvdw0s3jn54khce6mua7l")}`],
  ["private key, PKCS8", "private-key", PEM("PRIVATE KEY")],
  ["private key, RSA", "private-key", PEM("RSA PRIVATE KEY")],
  ["private key, OpenSSH", "private-key", PEM("OPENSSH PRIVATE KEY")],
  ["private key, encrypted", "private-key", PEM("ENCRYPTED PRIVATE KEY")],
  ["private key, PGP", "private-key", PEM("PGP PRIVATE KEY BLOCK", `Version: 1\n\n${fill(64)}\n=aB3d`)],
  ["private key, on one line as JSON holds it", "private-key", PEM("PRIVATE KEY").replace(/\n/g, "\\n")],
];

describe("what looks like a key is replaced", () => {
  it.each(REPLACED)("%s", (_name, kind, key) => {
    const r = checkKeys(`I use (${key}), mostly.\nIt works.`);
    expect(r.text).toBe(`I use (${REMOVED}), mostly.\nIt works.`);
    expect(r).toMatchObject({ replacedCount: 1, warnedCount: 0 });
    expect(r.findings).toEqual([{ kind, action: "replaced", start: 7, end: 7 + REMOVED.length }]);
    // the finding never carries the key
    expect(JSON.stringify(r)).not.toContain(key.slice(-12));
  });

  it("an AWS secret goes and its label stays", () => {
    const r = checkKeys(`aws_secret_access_key = "${fill(18)}/${fill(10)}+${fill(10)}"`);
    expect(r.text).toBe(`aws_secret_access_key = "${REMOVED}"`);
    expect(r).toMatchObject({ replacedCount: 1, warnedCount: 0 });
  });

  it("a private key cut short before its END goes as far as it runs, and the words after it stay", () => {
    const r = checkKeys(`-----BEGIN PRIVATE KEY-----\n${fill(64)}\n${fill(64)}\n\nI also like tea.`);
    expect(r.text).toBe(`${REMOVED}\n\nI also like tea.`);
  });

  it("one cut short goes with its header lines and its short last line", () => {
    expect(checkKeys(`-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0011\n\n${fill(64)}\n${fill(64)}\n${fill(9)}=\nThanks for reading.`).text).toBe(`${REMOVED}\nThanks for reading.`);
    expect(checkKeys("-----BEGIN PRIVATE KEY-----\nNote: that is how one starts.").text).toBe(`${REMOVED}\nNote: that is how one starts.`);
  });

  it("quoted or indented, it goes the same; words on the next line stay whole", () => {
    const cut = `-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n\n${fill(64)}\n${fill(64)}\n${fill(9)}=`;
    for (const before of ["> ", "    ", " ".repeat(12)]) expect(checkKeys(cut.split("\n").map((l) => before + l).join("\n")).text).toBe(before + REMOVED);
    expect(checkKeys(`-----BEGIN PRIVATE KEY-----\n${fill(64)}\n${fill(9)}= is mine`).text).toBe(`${REMOVED} is mine`);
    expect(checkKeys(`-----BEGIN PRIVATE KEY-----\\r\\n${fill(64)}\\r\\n${fill(9)}=`).text).toBe(REMOVED);
    for (const next of ["3 kids live with me", "2026 was good", "and/or tea", "name=Bob"]) expect(checkKeys(`-----BEGIN PRIVATE KEY-----\n${fill(64)}\n${next}`).text).toBe(`${REMOVED}\n${next}`);
  });

  it.each(["AWS Secret Access Key: ", "**AWS Secret Access Key:** ", "SecretAccessKey: ", "aws_secret_key=", `"secret_access_key": "`])("an AWS secret after %j", (label) => {
    expect(checkKeys(`${label}${fill(18)}/${fill(10)}+${fill(10)}`).text).toBe(`${label}${REMOVED}`);
  });

  it("words between a BEGIN alone and a whole key later stay", () => {
    const r = checkKeys(`A key starts -----BEGIN PRIVATE KEY----- and I keep mine safe.\n${PEM("PRIVATE KEY")}\nBye.`);
    expect(r.text).toBe(`A key starts ${REMOVED} and I keep mine safe.\n${REMOVED}\nBye.`);
  });

  it("two that overlap go whole", () => {
    // a Stripe key whose end is where a project key's letters go on
    expect(checkKeys(`sk_live_${fill(20)}-sk-proj-${fill(40)}`).text).toBe(`${REMOVED}-${REMOVED}`);
    expect(checkKeys(`aws_secret_key=AKIA${digitsAndCaps(16)}/${fill(30)}`).text).toBe(`aws_secret_key=${REMOVED}`);
    expect(checkKeys(`xoxb-${fill(12)}-sk-proj-${fill(30)}_tail_of_it`).text).toBe(REMOVED);
  });

  it("several in one text are each counted, a labelled one once, and checking again changes nothing", () => {
    const r = checkKeys(`api_key=sk-ant-api03-${fill(60)}\n**Password:** ghp_${fill(36)}\n${PEM("RSA PRIVATE KEY")}`);
    expect(r.text).toBe(`api_key=${REMOVED}\n**Password:** ${REMOVED}\n${REMOVED}`);
    expect(r).toMatchObject({ replacedCount: 3, warnedCount: 0 });
    expect(checkKeys(r.text)).toEqual({ text: r.text, replacedCount: 0, warnedCount: 0, findings: [] });
  });
});

describe("what may be private is counted and not touched", () => {
  it.each([
    ["a password", "password", "password: hunter22", "password: hunter22"],
    ["a password in a config", "password", `DB_PASSWORD="hunter22"`, `PASSWORD="hunter22"`],
    ["a password in bold", "password", "**Password:** hunter22", "Password:** hunter22"],
    ["a password, its label in bold", "password", "- **Password**: `hunter22`", "Password**: `hunter22`"],
    ["an API key in bold", "api-key", "**API key:** abc12345", "API key:** abc12345"],
    ["an api key", "api-key", "api_key=abc12345", "api_key=abc12345"],
    ["an API key in words", "api-key", "API key: abc12345", "API key: abc12345"],
    ["an access token", "api-key", "Access token: abc12345", "Access token: abc12345"],
    ["a secret key", "api-key", "Secret key: abc12345", "Secret key: abc12345"],
    ["a client secret", "api-key", "client_secret: abc12345", "client_secret: abc12345"],
    ["a long token", "token", `Bearer ${fill(40)}`, fill(40)],
    ["a web token, once", "token", `eyJ${fill(33)}.eyJ${fill(60)}.${fill(43)}`, `eyJ${fill(33)}.eyJ${fill(60)}.${fill(43)}`],
    ["a card number", "card", "Visa 4111 1111 1111 1111 12/27", "4111 1111 1111 1111"],
    ["a card number with no spaces", "card", "5555555555554444", "5555555555554444"],
    ["an Amex", "card", "3782-822463-10005", "3782-822463-10005"],
  ])("%s", (_name, kind, text, at) => {
    const r = checkKeys(text);
    expect(r.text).toBe(text);
    expect(r).toMatchObject({ replacedCount: 0, warnedCount: 1 });
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ kind, action: "counted" });
    expect(text.slice(r.findings[0].start, r.findings[0].end)).toBe(at);
  });

  it("a number that fails the card checksum isn't counted", () => {
    for (const n of ["4111 1111 1111 1112", "5555555555554445", "3782-822463-10006"]) expect(checkKeys(n).warnedCount, n).toBe(0);
  });

  it("a place in the text it returns is right after a key was replaced before it", () => {
    const r = checkKeys(`ghp_${fill(36)} then password: hunter22`);
    const w = r.findings.find((f) => f.action === "counted")!;
    expect(r.text.slice(w.start, w.end)).toBe("password: hunter22");
  });
});

describe("ordinary words stay as they are", () => {
  it.each([
    "I'm a potter in Leith. I'm working on a kiln shelf, and I've decided to sell direct. Short answers, please.",
    "I forgot my password again. The secret: practice. My API key habits are bad; token gestures help.",
    "Call +44 131 496 0000 or 07700 900123. Meeting 2026-12-22T09:30:00Z, order 1703241600000, ISBN 978-0-14-103614-4.",
    "See https://example.com/blog/2026/12/22/how-i-moved-my-studio-to-a-new-building-in-leith and ~/Code/projects/parachute/src/kit/index.ts",
    "The run is 123e4567-e89b-12d3-a456-426614174000. sk-learn, sk-hynix-memory-chips-and-prices, risk-assessment-for-the-studio-roof-repairs",
    "Ask about -----BEGIN CERTIFICATE----- or an nsec1 key. AIza is how Google's start, and AKIA is how Amazon's do.",
    "Pneumonoultramicroscopicsilicovolcanoconiosis",
    "",
  ])("%s", (text) => expect(checkKeys(text)).toEqual({ text, replacedCount: 0, warnedCount: 0, findings: [] }));
});

describe("a strange text can't hang it", () => {
  const LONG = 200_000;
  const hostile = [
    "sk-", "sk-ant-", "sk-proj-", "ghp_", "github_pat_", "AKIA", "AIza", "GOCSPX-", "xoxb-", "xoxe.xoxp-", "xapp-1-", "hooks.slack.com/services/", "sk_live_", "whsec_", "nsec1",
    "-----BEGIN ", "-----BEGIN PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----\n", "-----BEGIN RSA RSA RSA RSA RSA RSA RSA RSA ", "-----END PRIVATE KEY-----",
    "password", "password:", "password: ", "password:**", "**", "-----BEGIN PRIVATE KEY-----\nAb-c: d\n", "api_key", "api_key=", "aws_secret_access_key=", "aws_secret_", "4", "4111 ", "4111-1111-1111-1111-", "a", "a1", "a1-", "a1.", "A/", "=", " ", "\n", "\\n",
  ];
  it.each(hostile)("%j over and over", (bit) => {
    const text = bit.repeat(Math.ceil(LONG / bit.length)).slice(0, LONG);
    const t0 = performance.now();
    checkKeys(text);
    checkKeys(`${text}!`);
    // (a few ms each here; a pattern that goes back over what it read takes minutes)
    expect(performance.now() - t0).toBeLessThan(2_000);
  });
});
