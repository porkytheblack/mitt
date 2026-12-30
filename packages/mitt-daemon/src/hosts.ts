import { lookup as dnsLookup } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";
import { networkInterfaces } from "node:os";

/*
 * Which hosts something may reach that an attacker may have told where to go:
 * a page the agent reads, or a program in a machine it works in. It reaches
 * public addresses only, and connects to exactly the ones that were checked,
 * so a name can't lead somewhere else a moment later. The daemon listens on
 * this computer like much else, and relies on that.
 */

// ── Addresses ──────────────────────────────────────────────────────────────

/** Whether a host is reachable only from this machine. */
export function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "::1" || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/** Where an IP address leads. */
export type AddressRange =
  | "public"
  | "loopback"
  | "private"
  | "link-local"
  | "cgnat"
  | "multicast"
  | "broadcast"
  | "unspecified"
  | "reserved";

const DESCRIBED: Record<Exclude<AddressRange, "public">, string> = {
  loopback: "a loopback address",
  private: "a private network address",
  "link-local": "a link-local address",
  cgnat: "a carrier-grade NAT address",
  multicast: "a multicast address",
  broadcast: "the broadcast address",
  unspecified: "an unspecified address",
  reserved: "a reserved address",
};

interface Cidr {
  readonly base: bigint;
  readonly prefix: number;
  readonly range: AddressRange;
}

function parseIPv4(text: string): bigint {
  return text.split(".").reduce((value, octet) => (value << 8n) | BigInt(Number(octet)), 0n);
}

/** An IPv6 address as a 128-bit number. Takes the `::` shorthand and a trailing dotted IPv4 part. */
function parseIPv6(text: string): bigint {
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  const hex = dotted ? text.slice(0, dotted.index) + hexPairOf(parseIPv4(dotted[1]!)) : text;
  const [head, tail] = hex.split("::") as [string, string?];
  const groups = (part: string | undefined) => (part ? part.split(":") : []);
  const front = groups(head);
  const back = groups(tail);
  const all = tail === undefined ? front : [...front, ...Array<string>(8 - front.length - back.length).fill("0"), ...back];
  return all.reduce((value, group) => (value << 16n) | BigInt(parseInt(group, 16)), 0n);
}

const hexPairOf = (v4: bigint) => `${(v4 >> 16n).toString(16)}:${(v4 & 0xffffn).toString(16)}`;

function cidr(notation: string, range: AddressRange): Cidr {
  const [address, prefix] = notation.split("/") as [string, string];
  return { base: isIP(address) === 4 ? parseIPv4(address) : parseIPv6(address), prefix: Number(prefix), range };
}

const within = (value: bigint, width: number, { base, prefix }: Pick<Cidr, "base" | "prefix">) =>
  value >> BigInt(width - prefix) === base >> BigInt(width - prefix);

/** IANA's special-purpose IPv4 blocks; the first match wins. */
const V4_RANGES: readonly Cidr[] = [
  cidr("255.255.255.255/32", "broadcast"),
  cidr("0.0.0.0/8", "unspecified"),
  cidr("10.0.0.0/8", "private"),
  cidr("100.64.0.0/10", "cgnat"),
  cidr("127.0.0.0/8", "loopback"),
  cidr("169.254.0.0/16", "link-local"),
  cidr("172.16.0.0/12", "private"),
  cidr("192.0.0.0/24", "reserved"),
  cidr("192.0.2.0/24", "reserved"),
  cidr("192.88.99.0/24", "reserved"),
  cidr("192.168.0.0/16", "private"),
  cidr("198.18.0.0/15", "reserved"),
  cidr("198.51.100.0/24", "reserved"),
  cidr("203.0.113.0/24", "reserved"),
  cidr("224.0.0.0/4", "multicast"),
  cidr("240.0.0.0/4", "reserved"),
];

/** Special IPv6 blocks; anything else outside global unicast (2000::/3) is reserved too. */
const V6_RANGES: readonly Cidr[] = [
  cidr("::/128", "unspecified"),
  cidr("::1/128", "loopback"),
  cidr("fe80::/10", "link-local"),
  cidr("fc00::/7", "private"),
  cidr("ff00::/8", "multicast"),
  cidr("2001::/32", "reserved"),
  cidr("2001:2::/48", "reserved"),
  cidr("2001:db8::/32", "reserved"),
  cidr("3fff::/20", "reserved"),
];
const GLOBAL_UNICAST = cidr("2000::/3", "public");

/**
 * IPv6 forms that carry an IPv4 address, which is what they lead to:
 * IPv4-mapped (::ffff:127.0.0.1), NAT64 (64:ff9b::/96) and 6to4 (2002::/16).
 * NAT64 to a public address stays public: on an IPv6-only network DNS64
 * gives every IPv4-only site such an address.
 */
const EMBEDDED_V4: ReadonlyArray<{ readonly block: Cidr; readonly shift: bigint }> = [
  { block: cidr("::ffff:0:0/96", "reserved"), shift: 0n },
  { block: cidr("64:ff9b::/96", "reserved"), shift: 0n },
  { block: cidr("2002::/16", "reserved"), shift: 80n },
];

function rangeOfV4(value: bigint): AddressRange {
  return V4_RANGES.find((block) => within(value, 32, block))?.range ?? "public";
}

function rangeOfV6(value: bigint): AddressRange {
  const special = V6_RANGES.find((block) => within(value, 128, block));
  if (special) return special.range;
  return within(value, 128, GLOBAL_UNICAST) ? "public" : "reserved";
}

interface Parsed {
  readonly width: 32 | 128;
  readonly value: bigint;
}

/** An IP address as a number, and one that carries an IPv4 address as that. Throws for anything else, so a mistake fails closed. */
function parse(address: string): Parsed {
  const bare = address.replace(/%.*$/, "");
  const version = isIP(bare);
  if (version === 4) return { width: 32, value: parseIPv4(bare) };
  if (version !== 6) throw new TypeError(`${address} is not an IP address.`);
  const value = parseIPv6(bare);
  const carrier = EMBEDDED_V4.find(({ block }) => within(value, 128, block));
  return carrier ? { width: 32, value: (value >> carrier.shift) & 0xffffffffn } : { width: 128, value };
}

/** Which range an IP address is in. Throws for anything that is not an IP address. */
export function classifyAddress(address: string): AddressRange {
  const { width, value } = parse(address);
  return width === 32 ? rangeOfV4(value) : rangeOfV6(value);
}

/** An address of this computer, as `networkInterfaces` of `node:os` has it. */
export interface OwnAddress {
  readonly address: string;
  /** The network it is in: "2001:db8:1::5/64". */
  readonly cidr: string | null;
}

const ownAddresses = (): OwnAddress[] => Object.values(networkInterfaces()).flatMap((addresses) => addresses ?? []);

/** Whether an address is this computer's own, or a neighbour's on one of its networks. With IPv6 each of them has one that looks public. */
export function isNearby(address: string, own: ReadonlyArray<OwnAddress> = ownAddresses()): boolean {
  const { width, value } = parse(address);
  return own.some(({ address, cidr }) => {
    const { width: ownWidth, value: base } = parse(address);
    // No network is taken for a whole part of the internet, whatever an interface says.
    const prefix = Math.max(Number(cidr?.split("/")[1] ?? width), width / 4);
    return ownWidth === width && within(value, width, { base, prefix });
  });
}

/** What an address is that isn't somewhere out on the internet: "a private network address". */
function notPublic(address: string): string | undefined {
  const range = classifyAddress(address);
  if (range !== "public") return DESCRIBED[range];
  return isNearby(address) ? "an address on this computer's own network" : undefined;
}

// ── Hosts ──────────────────────────────────────────────────────────────────

/** Whether a host as a URL has it means whichever computer asks for it, so an address there leads nobody else to the same thing. */
export function isWhoeverAsks(hostname: string): boolean {
  const host = bareHost(hostname);
  if (isLoopbackHost(host) || host.endsWith(".localhost")) return true;
  return isIP(host) !== 0 && ["loopback", "unspecified"].includes(classifyAddress(host));
}

/** A URL's hostname as hosts are compared here: IPv6 without brackets, no trailing dot. */
export function bareHost(hostname: string): string {
  return hostname.replace(/^\[(.*)\]$/, "$1").replace(/\.$/, "");
}

/** A host as somebody wrote it, put the way URLs carry it (lower case, punycode, dotted IPv4), or undefined if it is not a bare host. */
export function canonicalHost(host: string): string | undefined {
  if (/[/?#@\s]/.test(host)) return undefined;
  try {
    const url = new URL(`http://${isIP(host) === 6 ? `[${host}]` : host}/`);
    return url.port === "" ? bareHost(url.hostname) : undefined;
  } catch {
    return undefined;
  }
}

interface HostPattern {
  readonly host: string;
  readonly subdomains: boolean;
}

function parsePattern(entry: string): HostPattern | undefined {
  const subdomains = entry.startsWith("*.");
  const host = canonicalHost(subdomains ? entry.slice(2) : entry);
  if (host === undefined || host === "" || host.includes("*") || (subdomains && isIP(host) !== 0)) return undefined;
  return { host, subdomains };
}

const patterns = (list: readonly string[]) => list.map(parsePattern).filter((pattern) => pattern !== undefined);

/** Whether an entry of a list of hosts is one: "docs.python.org", or "*.mozilla.org" for every subdomain (not mozilla.org itself). */
export const isHostPattern = (entry: string): boolean => parsePattern(entry) !== undefined;

/** Whether a list of hosts has `host`: by name, or under a `*.domain` pattern. */
export function hostAllowed(host: string, list: readonly string[] = []): boolean {
  const name = canonicalHost(host);
  if (name === undefined) return false;
  return patterns(list).some((pattern) => (pattern.subdomains ? name.endsWith(`.${pattern.host}`) : name === pattern.host));
}

/**
 * Whether `host` is listed by name, the only way it may resolve to a
 * non-public address. A `*.domain` pattern never counts: services such as
 * nip.io hand out subdomains that resolve to 127.0.0.1.
 */
export function hostListed(host: string, list: readonly string[] = []): boolean {
  const name = canonicalHost(host);
  return name !== undefined && patterns(list).some((pattern) => !pattern.subdomains && pattern.host === name);
}

/** A host that doesn't lead out to the internet. The message says where: "intranet.example resolves to 10.0.0.5, a private network address". */
export class NotPublicError extends Error {}

/** Throws a NotPublicError unless `host`, at `address`, may be connected to: a public address, or any address for a host listed by name. */
export function assertReachable(host: string, address: string, listed: readonly string[] = []): void {
  if (hostListed(host, listed)) return;
  const what = notPublic(address);
  if (what) throw new NotPublicError(`${address === host ? host : `${host} resolves to ${address}`}, ${what}`);
}

// ── Resolving ──────────────────────────────────────────────────────────────

export interface ResolvedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

/** Turns a host name into its addresses. The system's resolver by default; tests pass their own. */
export type Resolver = (host: string) => Promise<readonly ResolvedAddress[]>;

export const systemResolver: Resolver = async (host) =>
  (await dnsLookup(host, { all: true })).map(({ address, family }) => ({ address, family: family === 6 ? 6 : 4 }));

/**
 * The addresses to connect to for a host, each one checked. One listed by
 * name may resolve anywhere; any other must resolve only to public
 * addresses, all of them: a name that also points inside is refused outright.
 */
export async function checkedAddresses(host: string, listed: readonly string[] = [], resolve: Resolver = systemResolver): Promise<readonly ResolvedAddress[]> {
  const literal = isIP(host);
  const addresses: readonly ResolvedAddress[] = literal === 0 ? await resolveName(host, resolve) : [{ address: host, family: literal === 6 ? 6 : 4 }];
  if (addresses.length === 0) throw new Error(`${host} did not resolve to any address.`);
  for (const { address } of addresses) assertReachable(host, address, listed);
  return addresses;
}

async function resolveName(host: string, resolve: Resolver): Promise<readonly ResolvedAddress[]> {
  try {
    return await resolve(host);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new Error(`Could not resolve ${host}${code ? ` (${code})` : ""}.`, { cause: error });
  }
}

/**
 * A `lookup` for the socket that answers with the addresses already checked
 * and never asks DNS again, so what was checked is what is connected to.
 */
export function pinnedLookup(addresses: readonly ResolvedAddress[]): LookupFunction {
  return (hostname, options, callback) => {
    const family = options.family === "IPv4" ? 4 : options.family === "IPv6" ? 6 : options.family;
    const usable = family === 4 || family === 6 ? addresses.filter((entry) => entry.family === family) : addresses;
    const first = usable[0];
    if (!first) {
      callback(Object.assign(new Error(`No IPv${family} address for ${hostname}`), { code: "ENOTFOUND" }), "");
    } else if (options.all) {
      callback(null, usable.map(({ address, family }) => ({ address, family })));
    } else {
      callback(null, first.address, first.family);
    }
  };
}
