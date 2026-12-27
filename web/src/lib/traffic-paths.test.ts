import { describe, expect, it } from "vitest"

import type { Network, Peer, Status } from "@/lib/api"
import {
  describePaths,
  exitHelp,
  gets,
  internetOf,
  isEmpty,
  publicIn,
  sitesIn,
  standing,
  waitsFor,
  withoutInternet,
} from "@/lib/traffic-paths"

const net = (id: string, over: Partial<Network> = {}) =>
  ({ id, name: id, isolate: false, egress: "none", exit_peer_id: "", ...over }) as Network
const peer = (id: string, network_id: string, over: Partial<Peer> = {}) =>
  ({
    id,
    name: id,
    network_id,
    enabled: true,
    routed_subnets: [],
    public_prefixes: [],
    public_ipv4_resolved: "",
    ...over,
  }) as unknown as Peer

const main = net("main", { egress: "nat" })
const atios = net("atios", { egress: "peer", exit_peer_id: "jeho" })
const knx = net("knx", { isolate: true })
const state = {
  settings: { wan_iface: "", wan_detected: "eth0" },
  networks: [main, atios, knx],
  peers: [
    peer("gate", "main", { public_ipv4_resolved: "203.0.113.7", routed_subnets: ["10.0.5.0/24"] }),
    peer("old", "main", { enabled: false, routed_subnets: ["10.0.6.0/24"], public_prefixes: ["2001:db8::/64"] }),
    peer("jeho", "atios"),
  ],
  links: [] as [string, string][],
  one_way: [["main", "atios"]] as [string, string][],
}

describe("standing", () => {
  it("tells the ways between two networks apart", () => {
    expect(standing(state, main, atios)).toBe("forth")
    expect(standing(state, atios, main)).toBe("back")
    expect(standing(state, main, knx)).toBe("none")
    expect(standing({ links: [["main", "knx"]], one_way: [] }, knx, main)).toBe("both")
  })
  it("knows whether a network's own peers reach each other", () => {
    expect(standing(state, main, main)).toBe("own")
    expect(standing(state, knx, knx)).toBe("isolated")
  })
  it("counts only ways that open connections", () => {
    expect((["both", "forth", "own"] as const).every(gets)).toBe(true)
    expect((["back", "none", "isolated"] as const).some(gets)).toBe(false)
  })
})

describe("what is in a network", () => {
  it("leaves out peers that are turned off", () => {
    expect(sitesIn(state, main).map((p) => p.id)).toEqual(["gate"])
    expect(publicIn(state, main).map((p) => p.id)).toEqual(["gate"])
  })
  it("knows a network without active peers", () => {
    expect(isEmpty(state, knx)).toBe(true)
    expect(isEmpty(state, main)).toBe(false)
    expect(isEmpty({ ...state, peers: [peer("a", "knx", { enabled: false })] }, knx)).toBe(true)
  })
  it("tells who doesn't use the network's internet, and only where there is some", () => {
    const peers = [
      peer("full", "main", { internet: "vps" }),
      peer("split", "main", { internet: "local" }),
      peer("off", "main", { internet: "local", no_internet: true }),
      // its own list sends everything into the tunnel
      peer("stuck", "main", { internet: "blocked", no_internet: true }),
      peer("c", "knx", { internet: "local", no_internet: true }),
    ]
    const { own, none } = withoutInternet({ ...state, peers }, main)
    expect(own.map((p) => p.id)).toEqual(["split", "off"])
    expect(none.map((p) => p.id)).toEqual(["stuck"])
    expect(withoutInternet({ ...state, peers }, knx)).toEqual({ own: [], none: [] })
  })
  it("leaves out the exit peer, which is the internet of the others", () => {
    const peers = [
      // a site has the VPN's internet switched off, and can still be the exit
      peer("jeho", "atios", { internet: "exit-node", no_internet: true }),
      peer("stuck", "atios", { internet: "blocked", no_internet: true }),
    ]
    const { own, none } = withoutInternet({ ...state, peers }, atios)
    expect(own).toEqual([])
    expect(none.map((p) => p.id)).toEqual(["stuck"])
  })
})

describe("exitHelp", () => {
  const exit = peer("jeho", "atios")
  const open = { open: true, text: "" }

  it("offers the config to one that never connected, and has another look at one that did", () => {
    expect(exitHelp({ ...open, exit, away: "never connected" })).toMatchObject({ config: true })
    expect(exitHelp({ ...open, exit, away: "last seen 2h ago" })).toMatchObject({ config: false })
  })
  it("does not say that the internet is gone when the exit may only be quiet", () => {
    const text = (keepalive: number) =>
      exitHelp({ ...open, exit: { ...exit, keepalive }, away: "last seen 2h ago" })?.text
    expect(text(25)).toContain("has internet again once jeho connects")
    expect(text(0)).toContain("may only be quiet")
  })
  it("says nothing while it works, or for the VPS", () => {
    expect(exitHelp({ ...open, exit })).toBeUndefined()
    expect(exitHelp(open)).toBeUndefined()
  })
})

describe("internetOf", () => {
  const withPeers = (...peers: Peer[]) => ({ ...state, peers })

  it("names the way to the internet", () => {
    expect(internetOf(state, main)).toMatchObject({ open: true, text: "Through the VPS (NAT)" })
    expect(internetOf(state, atios)).toMatchObject({ open: true, text: "Through jeho", exit: { id: "jeho" } })
    expect(internetOf(state, knx)).toEqual({ open: false, text: "Not through this network" })
  })
  it("is blocked, both ways, when the VPS has no interface to the internet", () => {
    const cut = { ...state, settings: { wan_iface: "", wan_detected: "" } }
    expect(internetOf(cut, main)).toMatchObject({ open: false, fault: { settings: true } })
    expect(publicIn(cut, main)).toEqual([])
    expect(internetOf({ ...state, settings: { wan_iface: "ens3", wan_detected: "" } }, main).open).toBe(true)
  })
  it("knows when nobody uses it", () => {
    const split = peer("split", "main", { internet: "local" })
    expect(internetOf(withPeers(split), main)).toMatchObject({ open: true, unused: true })
    expect(internetOf(withPeers(split, peer("full", "main", { internet: "vps" })), main).unused).toBe(false)
    expect(internetOf(withPeers(), main).unused).toBe(true)
  })
  it("is blocked without a working exit peer, like on the server", () => {
    const off = peer("jeho", "atios", { enabled: false })
    expect(internetOf(withPeers(off), atios)).toEqual({
      open: false,
      text: "Blocked: jeho is turned off",
      fault: { peer: off },
      exit: off,
    })
    expect(internetOf(withPeers(), atios)).toMatchObject({ open: false, text: "Blocked: no exit peer", fault: {} })
    // closed on purpose is not a fault
    expect(internetOf(state, knx).fault).toBeUndefined()
  })
  it("says when the exit peer is turned on but not connected", () => {
    const status = (over: Partial<Status> = {}): Status => ({ now: 10_000, peers: {}, ...over })
    const at = (handshake: number) => status({ peers: { "key-jeho": { handshake } as Status["peers"][string] } })
    const exit = withPeers(peer("jeho", "atios", { public_key: "key-jeho" }), peer("b", "atios"))
    // still open: a peer without a keepalive may only be quiet
    expect(internetOf(exit, atios, status())).toMatchObject({
      open: true,
      away: "never connected",
      text: "Through jeho, never connected",
    })
    expect(internetOf(exit, atios, at(2800)).text).toBe("Through jeho, last seen 2h ago")
    expect(internetOf(exit, atios, status({ seen: { jeho: 9400 } })).away).toBe("last seen 10m ago")
    expect(internetOf(exit, atios, at(9990))).toMatchObject({ text: "Through jeho", away: undefined })
    // nothing is known before the status arrives
    expect(internetOf(exit, atios).away).toBeUndefined()
    expect(describePaths(exit, atios, [], status())).toContain("Internet: through jeho, never connected.")
  })
  it("is closed when it is switched off for every peer that could use it", () => {
    const off = peer("a", "atios", { no_internet: true })
    expect(internetOf(withPeers(peer("jeho", "atios"), off), atios).open).toBe(false)
    expect(internetOf(withPeers(peer("jeho", "atios"), off, peer("b", "atios")), atios).open).toBe(true)
    // nobody there yet: the way is open
    expect(internetOf(withPeers(), main).open).toBe(true)
  })
})

describe("waitsFor", () => {
  const split = (id: string, network: string) => peer(id, network, { effective_routing: "split" })
  const full = peer("full", "main", { effective_routing: "full" })
  const withPeers = (...peers: Peer[]) => ({ ...state, peers })

  it("names who needs the new config of a new link", () => {
    const one = withPeers(full, split("hq", "atios"))
    expect(waitsFor(one, ["atios|main"], main, atios)).toEqual({ all: true, text: "once hq has its new config" })
    expect(waitsFor(one, ["atios|main"], atios, main)?.text).toBe("once hq has its new config")
    const custom = peer("mac", "main", { effective_routing: "custom" })
    expect(waitsFor(withPeers(custom, split("hq", "atios")), ["atios|main"], main, atios)?.text).toBe(
      "once mac and hq have their new config",
    )
    const three = withPeers(split("a", "main"), split("b", "main"), split("c", "atios"))
    expect(waitsFor(three, ["atios|main"], main, atios)?.text).toBe("once 3 devices have their new config")
  })
  it("does not hide what works already: two devices that send everything into the tunnel", () => {
    const bench = peer("bench", "atios", { effective_routing: "full" })
    const some = withPeers(full, split("hq", "atios"), bench)
    expect(waitsFor(some, ["atios|main"], main, atios)).toEqual({ all: false, text: "hq still needs its new config" })
    expect(describePaths(some, main, ["atios|main"])).toContain(
      "For the link with atios, hq still needs its new config.",
    )
    // one that is turned off gets nothing through
    const off = withPeers(full, split("hq", "atios"), { ...bench, enabled: false })
    expect(waitsFor(off, ["atios|main"], main, atios)?.all).toBe(true)
  })
  it("is nothing for other links, or when every device knows the way", () => {
    expect(waitsFor(withPeers(split("hq", "atios")), [], main, atios)).toBeUndefined()
    expect(waitsFor(withPeers(split("hq", "atios")), ["atios|knx"], main, atios)).toBeUndefined()
    expect(waitsFor(withPeers(full), ["atios|main"], main, atios)).toBeUndefined()
  })
  it("is part of the summary", () => {
    expect(describePaths(withPeers(full, split("hq", "atios")), main, ["atios|main"])).toContain(
      "Can connect to atios, which can only reply. The link with atios works once hq has its new config.",
    )
  })
})

describe("describePaths", () => {
  it("says it all in words", () => {
    expect(describePaths(state, main)).toBe(
      "Internet: through the VPS (NAT). Can connect to atios, which can only reply. Reaches the LANs behind gate. The internet can reach gate.",
    )
    expect(describePaths(state, atios)).toBe("Internet: through jeho. Can only reply to main.")
    expect(describePaths(state, knx)).toBe(
      "No active peers. Internet: not through this network. Its peers can't reach each other.",
    )
    // who gets in matters as much as who gets out
    const linked = { ...state, links: [["knx", "main"]] as [string, string][] }
    expect(describePaths(linked, main)).toContain(
      "Linked both ways with knx. Can connect to atios, which can only reply.",
    )
    const off = { ...state, peers: [peer("jeho", "atios", { enabled: false }), peer("b", "atios")] }
    expect(describePaths(off, atios)).toBe("Internet blocked: jeho is turned off. Can only reply to main.")
  })
})
