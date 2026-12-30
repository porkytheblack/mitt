import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { checkedAddresses, classifyAddress, hostAllowed, hostListed, isHostPattern, isNearby, isWhoeverAsks, NotPublicError, type AddressRange, type Resolver } from "../src/hosts.js";

describe("classifyAddress", () => {
  const table: Array<[string, AddressRange]> = [
    ["8.8.8.8", "public"],
    ["93.184.216.34", "public"],
    ["172.32.0.1", "public"],
    ["100.128.0.1", "public"],
    ["127.0.0.1", "loopback"],
    ["127.255.255.254", "loopback"],
    ["10.0.0.1", "private"],
    ["172.16.0.1", "private"],
    ["172.31.255.255", "private"],
    ["192.168.1.1", "private"],
    ["169.254.169.254", "link-local"],
    ["100.64.0.1", "cgnat"],
    ["100.127.255.255", "cgnat"],
    ["224.0.0.1", "multicast"],
    ["239.255.255.250", "multicast"],
    ["255.255.255.255", "broadcast"],
    ["0.0.0.0", "unspecified"],
    ["0.1.2.3", "unspecified"],
    ["240.0.0.1", "reserved"],
    ["192.0.2.1", "reserved"],
    ["198.18.0.1", "reserved"],
    ["203.0.113.5", "reserved"],
    ["2606:4700:4700::1111", "public"],
    ["2a00:1450:4001:82a::200e", "public"],
    ["::1", "loopback"],
    ["0:0:0:0:0:0:0:1", "loopback"],
    ["::", "unspecified"],
    ["fd00::1", "private"],
    ["fc00::1", "private"],
    ["fe80::1", "link-local"],
    ["fe80::1%en0", "link-local"],
    ["ff02::1", "multicast"],
    ["2001:db8::1", "reserved"],
    ["2001::1", "reserved"],
    ["100::1", "reserved"],
    ["fec0::1", "reserved"],
    ["::127.0.0.1", "reserved"],
    // IPv4 inside IPv6 leads where the IPv4 address does.
    ["::ffff:127.0.0.1", "loopback"],
    ["::ffff:7f00:1", "loopback"],
    ["::ffff:10.1.2.3", "private"],
    ["::ffff:169.254.169.254", "link-local"],
    ["::ffff:0.0.0.0", "unspecified"],
    ["::ffff:8.8.8.8", "public"],
    ["64:ff9b::7f00:1", "loopback"],
    ["64:ff9b::808:808", "public"],
    ["2002:7f00:1::", "loopback"],
    ["2002:c0a8:101::1", "private"],
    ["2002:808:808::1", "public"],
  ];
  for (const [address, range] of table) {
    test(`${address} is ${range}`, () => assert.equal(classifyAddress(address), range));
  }

  test("anything that is not an IP address throws, so a mistake fails closed", () => {
    for (const text of ["example.com", "127.1", "010.0.0.1", "", "[::1]"]) {
      assert.throws(() => classifyAddress(text), /not an IP address/, text);
    }
  });
});

describe("a list of hosts", () => {
  const list = ["docs.python.org", "*.mozilla.org", "127.0.0.1", "::1", "Bücher.example"];

  test("covers listed hosts and the subdomains of *. patterns", () => {
    for (const host of ["docs.python.org", "DOCS.Python.org.", "developer.mozilla.org", "a.b.mozilla.org", "127.0.0.1", "[::1]", "xn--bcher-kva.example"]) {
      assert.equal(hostAllowed(host, list), true, host);
    }
    for (const host of ["python.org", "mozilla.org", "evilmozilla.org", "docs.python.org.evil.com", "127.0.0.2", "localhost"]) {
      assert.equal(hostAllowed(host, list), false, host);
    }
  });

  test("lists by name only: a *. pattern never lets a host reach a private address", () => {
    assert.equal(hostListed("docs.python.org", list), true);
    assert.equal(hostListed("[::1]", list), true);
    assert.equal(hostListed("developer.mozilla.org", list), false);
    assert.equal(hostListed("127.0.0.1.nip.io", ["*.nip.io"]), false);
  });
});

test("a host that means whoever asks leads nobody else anywhere", () => {
  for (const host of ["localhost", "localhost.", "shop.localhost", "127.0.0.1", "127.8.0.1", "0.0.0.0", "[::1]", "[::]", "[::ffff:7f00:1]"]) assert.equal(isWhoeverAsks(host), true, host);
  for (const host of ["shop.example", "localhost.example", "192.168.1.20", "10.0.0.7", "[2606:4700:4700::1111]"]) assert.equal(isWhoeverAsks(host), false, host);
});

test("this computer and its neighbours are nearby, however public their addresses look", () => {
  const own = [
    { address: "192.168.1.20", cidr: "192.168.1.20/24" },
    { address: "203.0.113.9", cidr: "203.0.113.9/32" },
    { address: "2a02:8108:1:2::5", cidr: "2a02:8108:1:2::5/64" },
    { address: "fe80::1%en0", cidr: "fe80::1/64" },
    { address: "198.51.100.7", cidr: null },
    { address: "11.0.0.1", cidr: "11.0.0.1/0" },
  ];
  for (const address of ["2a02:8108:1:2::5", "2a02:8108:1:2:aaaa::1", "192.168.1.77", "203.0.113.9", "::ffff:203.0.113.9", "198.51.100.7", "11.200.0.1"]) assert.equal(isNearby(address, own), true, address);
  for (const address of ["2a02:8108:1:3::5", "2606:4700:4700::1111", "203.0.113.10", "198.51.100.8", "8.8.8.8"]) assert.equal(isNearby(address, own), false, address);
});

describe("the addresses to connect to", () => {
  const names: Readonly<Record<string, ReadonlyArray<string>>> = {
    "shop.example": ["93.184.216.34", "2606:4700:4700::1111"],
    "mixed.example": ["93.184.216.34", "10.0.0.7"],
    "intranet.example": ["10.0.0.7"],
    "empty.example": [],
  };
  const resolve: Resolver = async (host) => {
    const found = names[host];
    if (!found) throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
    return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };

  test("are public ones, all of them, or any of a host that is listed by name", async () => {
    assert.deepEqual(await checkedAddresses("shop.example", [], resolve), [
      { address: "93.184.216.34", family: 4 },
      { address: "2606:4700:4700::1111", family: 6 },
    ]);
    assert.deepEqual(await checkedAddresses("1.1.1.1", [], resolve), [{ address: "1.1.1.1", family: 4 }]);
    assert.deepEqual(await checkedAddresses("intranet.example", ["intranet.example"], resolve), [{ address: "10.0.0.7", family: 4 }]);
    for (const list of [[], ["*.example"]]) await assert.rejects(checkedAddresses("mixed.example", list, resolve), new NotPublicError("mixed.example resolves to 10.0.0.7, a private network address"));
    await assert.rejects(checkedAddresses("127.0.0.1", [], resolve), new NotPublicError("127.0.0.1, a loopback address"));
  });

  test("a name that leads nowhere says so", async () => {
    await assert.rejects(checkedAddresses("nowhere.example", [], resolve), { message: "Could not resolve nowhere.example (ENOTFOUND)." });
    await assert.rejects(checkedAddresses("empty.example", [], resolve), { message: "empty.example did not resolve to any address." });
  });
});

test("an entry of a list is a host or a pattern, not a URL, a port or a bare wildcard", () => {
  for (const entry of ["docs.python.org", "*.mozilla.org", "127.0.0.1", "::1", "localhost"]) assert.equal(isHostPattern(entry), true, entry);
  for (const entry of ["https://docs.python.org", "docs.python.org:443", "docs.python.org/3", "*", "*.127.0.0.1", "a*b.com", ""]) assert.equal(isHostPattern(entry), false, entry);
});
