import { describe, expect, it } from "vitest"

import {
  atOnce,
  changes,
  describeAway,
  describeChanges,
  describeLans,
  describeLate,
  reachesWith,
  reason,
  withLinks,
} from "@/lib/access"
import type { Network, Peer, Status } from "@/lib/api"
import { lateFor, type Links, setWay } from "@/lib/links"

const net = (id: string, over: Partial<Network> = {}) => ({ id, name: id, isolate: false, ...over }) as Network
const peer = (id: string, network_id: string, address: string, over: Partial<Peer> = {}) =>
  ({
    id,
    name: id,
    network_id,
    address,
    enabled: true,
    effective_routing: "split",
    client_allowed_ips: [],
    ...over,
  }) as Peer

/** With what the server would say about who reaches whom. */
function setup(networks: Network[], peers: Peer[], links: Links) {
  const state = { networks, peers, ...links }
  for (const a of peers) a.reaches = peers.filter((b) => reachesWith(state, links, a, b)).map((b) => b.id)
  return state
}
const custom = (...client_allowed_ips: string[]) => ({ effective_routing: "custom" as const, client_allowed_ips })
const oneWay: Links = { links: [], one_way: [["main", "atios"]] }
const base = () => [
  peer("mac", "main", "10.8.0.2"),
  peer("jeho", "atios", "10.9.0.2"),
  peer("janick", "atios", "10.9.0.3"),
  peer("roin", "knx", "10.10.0.2"),
  peer("pve", "knx", "10.10.0.4"),
]
const nets = [net("main"), net("atios"), net("knx", { isolate: true })]

describe("reason", () => {
  it("names the LAN behind the other peer, if the first one sends there", () => {
    const lan = { routed_subnets: ["192.168.1.0/24"] }
    const answer = (over: Partial<Peer>, links: Links = oneWay) => {
      const peers = [peer("mac", "main", "10.8.0.2", over), peer("jeho", "atios", "10.9.0.2", lan)]
      return reason(setup(nets, peers, links), peers[0], peers[1]).text
    }
    const also = "mac also gets to the LAN behind jeho (192.168.1.0/24)."
    expect(answer({})).toBe(`mac can connect to jeho, which can only reply. ${also}`)
    expect(answer({}, { links: [["atios", "main"]], one_way: [] })).toBe(
      `mac and jeho can connect to each other. ${also}`,
    )
    expect(answer(custom("10.9.0.0/24"))).not.toContain("LAN")
    expect(answer(custom("10.9.0.0/24", "192.168.0.0/16"))).toContain(also)
  })
})

describe("describeLate", () => {
  const none: Links = { links: [], one_way: [] }
  const late = (links: Links, notes: string[] = [], over: Partial<Peer> = {}) => {
    const s = setup(
      nets,
      base().map((p) => (p.id === "mac" ? { ...p, ...over } : p)),
      links,
    )
    return describeLate(s, changes(s, setWay(s, "atios", "main", true)), "atios", "main", notes)
  }

  it("names the devices a new link would wait for", () => {
    expect(late(none)).toBe("mac, jeho and janick would need new configs first.")
    expect(late(none, [], { effective_routing: "full" })).toBe("jeho and janick would need new configs first.")
  })
  it("knows that the way back needs no other config, unless the first one is still missing", () => {
    expect(late(oneWay)).toBe("")
    expect(late(oneWay, ["atios|main", "atios|main|mac", "atios|main|jeho"])).toBe(
      "janick would need a new config first.",
    )
  })
  it("says nothing when nobody could connect anyway", () => {
    expect(late(none, [], { enabled: false })).toBe("")
  })
})

describe("describeAway", () => {
  const did = { gained: new Set(["mac>jeho", "mac>janick", "roin>jeho"]), lost: new Set<string>() }
  const status = (seen: Record<string, number>) => ({ now: 10_000, peers: {}, seen }) as unknown as Status
  const say = (seen: Record<string, number>) => describeAway({ networks: nets, peers: base() }, did, status(seen))

  it("tells those that never connected from those that did", () => {
    expect(say({ mac: 9990, jeho: 9990, roin: 9990 })).toBe("janick has never connected.")
    expect(say({ mac: 9990, jeho: 500, roin: 500 })).toBe(
      "janick has never connected. jeho and roin are not connected lately.",
    )
  })
  it("says nothing when all are there, or before anyone knows", () => {
    expect(say({ mac: 9990, jeho: 9990, janick: 9990, roin: 9990 })).toBe("")
    expect(describeAway({ networks: nets, peers: base() }, did)).toBe("")
  })
})

describe("describeLans", () => {
  const lan = (id: string, over: Partial<Peer> = {}) =>
    base().map((p) => (p.id === id ? { ...p, routed_subnets: ["192.168.1.0/24"], ...over } : p))
  const links: Links = { links: [], one_way: [] }
  const open = (peers: Peer[]) => {
    const s = setup(nets, peers, links)
    return [s, changes(s, setWay(s, "main", "atios", true))] as const
  }

  it("names the LANs that a link opens as well", () => {
    expect(describeLans(...open(lan("jeho")))).toBe("The LAN behind jeho (192.168.1.0/24) would open too.")
    expect(describeLans(...open(lan("jeho")), true)).toBe("The LAN behind jeho (192.168.1.0/24) is open to main too.")
  })
  it("leaves out LANs on the side that connects, of other networks, and of peers that are off", () => {
    expect(describeLans(...open(lan("mac")))).toBe("")
    expect(describeLans(...open(lan("roin")))).toBe("")
    expect(describeLans(...open(lan("jeho", { enabled: false })))).toBe("")
  })
  it("says which of them still wait for their config, once it is done", () => {
    const [s, did] = open(lan("jeho"))
    const [jeho, janick] = ["jeho", "janick"].map((id) => s.peers.find((p) => p.id === id)!)
    expect(describeLans(s, did, true, [jeho])).toBe(
      "The LAN behind jeho (192.168.1.0/24) is open to main too, but jeho needs its new config first.",
    )
    expect(describeLans(s, did, true, [], true)).toBe("The LAN behind jeho (192.168.1.0/24) is open to main.")
    // it has no LAN, so it holds nothing up here
    expect(describeLans(s, did, true, [janick])).toBe("The LAN behind jeho (192.168.1.0/24) is open to main too.")
  })
  it("says which ones close", () => {
    const s = setup(nets, lan("jeho"), oneWay)
    expect(describeLans(s, changes(s, links))).toBe("The LAN behind jeho (192.168.1.0/24) would close too.")
  })
})

describe("withLinks", () => {
  it("has who reaches whom at once, not only the links", () => {
    const s = setup(nets, base(), { links: [], one_way: [] })
    const t = withLinks(s, setWay(s, "main", "atios", true))
    expect(reason(t, t.peers[0], t.peers[1]).text).toContain("mac can connect to jeho")
    // the old state stays as it was
    expect(reason(s, s.peers[0], s.peers[1]).way).toBe("none")
  })
})

describe("reason, with who is connected", () => {
  const peers = [
    peer("mac", "main", "10.8.0.2", { public_key: "k-mac", keepalive: 25 }),
    peer("jeho", "atios", "10.9.0.2", { public_key: "k-jeho", keepalive: 25 }),
    peer("nas", "atios", "10.9.0.4", { public_key: "k-nas", keepalive: 0 }),
  ]
  const s = setup(nets, peers, oneWay)
  const status = {
    now: 10_000,
    peers: { "k-mac": { handshake: 9990 }, "k-nas": { handshake: 2800 } },
  } as unknown as Status

  it("says that an allowed peer is not there", () => {
    const r = reason(s, peers[0], peers[1], [], status)
    expect(r).toMatchObject({ way: "forth", away: [{ id: "jeho" }] })
    expect(r.text).toBe("mac can connect to jeho, which can only reply. jeho has never connected.")
    // it may not have its config yet
    expect(r.fixes).toEqual([{ kind: "config", peer: peers[1] }])
  })
  it("does not call a peer disconnected that only sends no keepalive", () => {
    expect(reason(s, peers[0], peers[2], [], status).text).toContain("nas was last seen 2h ago.")
    const kept = { ...peers[2], keepalive: 25 }
    expect(reason(s, peers[0], kept, [], status).text).toContain("nas is not connected, last seen 2h ago.")
  })
  it("says it after what the links say, and nothing as long as nobody knows", () => {
    expect(reason(s, peers[1], peers[0], [], status).text).toMatch(/No link from atios to main\. jeho has never/)
    expect(reason(s, peers[0], peers[1])).toMatchObject({ away: [] })
  })
})

describe("reason", () => {
  const s = setup(nets, base(), oneWay)
  const [mac, jeho, janick, roin, pve] = s.peers

  it("tells both ways, one way and the way back apart", () => {
    expect(reason(s, jeho, janick)).toMatchObject({ way: "both", fixes: [] })
    expect(reason(s, mac, jeho)).toMatchObject({ way: "forth", fixes: [] })
    expect(reason(s, jeho, mac)).toMatchObject({ way: "back", stop: "vps" })
  })
  it("offers the link that is missing, in the right direction", () => {
    expect(reason(s, jeho, mac).fixes).toMatchObject([{ kind: "link", from: { id: "atios" }, to: { id: "main" } }])
    expect(reason(s, mac, roin).text).toContain("No link from main to knx.")
  })
  it("says which device needs its new config before a new link works", () => {
    const peers = base()
    peers[2] = { ...peers[2], ...custom("10.8.0.0/24") }
    const t = setup(nets, peers, oneWay)
    const [mac, jeho, janick] = t.peers
    const linked = ["atios|main"]
    expect(reason(t, mac, jeho).late).toEqual([])
    expect(reason(t, mac, jeho, linked).text).toContain("Both need their new config first.")
    expect(reason(t, mac, jeho, linked).fixes).toMatchObject([{ kind: "config" }, { kind: "config" }])
    // a list made by hand has the address already
    expect(reason(t, mac, janick, linked).text).toContain("mac needs its new config first.")
    // within one network nothing is new
    expect(reason(t, jeho, janick, linked).late).toEqual([])
  })
  it("does not offer a link for an isolated network", () => {
    expect(reason(s, roin, pve)).toMatchObject({
      way: "none",
      stop: "vps",
      fixes: [{ kind: "isolate", network: { id: "knx" } }],
    })
  })
  it("finds the list that leaves the other one out", () => {
    const peers = base()
    peers[0] = { ...peers[0], ...custom("10.9.0.2/32") }
    peers[2] = { ...peers[2], ...custom("10.9.0.0/24") }
    const t = setup(nets, peers, oneWay)
    expect(reason(t, t.peers[0], t.peers[1]).way).toBe("forth")
    const r = reason(t, t.peers[0], t.peers[2])
    expect(r).toMatchObject({ way: "none", stop: "start" })
    expect(r.fixes.map((f) => f.kind === "peer" && f.peer.id)).toEqual(["mac", "janick"])
    // one button alone would not do it
    expect(r.text).toContain("Needs both changes.")
    expect(reason(s, jeho, mac).text).not.toContain("Needs")
    // the one that starts lists it, and the other side drops it
    peers[0] = { ...peers[0], ...custom("10.9.0.0/24") }
    const u = setup(nets, peers, oneWay)
    expect(reason(u, u.peers[0], u.peers[2])).toMatchObject({
      stop: "end",
      fixes: [{ kind: "peer", peer: { id: "janick" } }],
    })
  })
})

describe("changes", () => {
  const s = setup(nets, base(), oneWay)
  it("shows what a tick would open, and what taking it back would close", () => {
    const open = changes(s, setWay(s, "atios", "main", true))
    expect([...open.gained]).toEqual(["jeho>mac", "janick>mac"])
    expect(open.lost.size).toBe(0)
    expect(describeChanges(s, open)).toBe("jeho and janick could then connect to mac.")
    expect(describeChanges(s, open, true)).toBe("jeho and janick can now connect to mac.")
    const closed = changes(s, setWay(s, "main", "atios", false))
    expect(describeChanges(s, closed)).toBe("mac could no longer connect to jeho and janick.")
  })
  it("tells what works at once, before devices have their new config", () => {
    const full = (id: string) =>
      base().map((p) => ({ ...p, effective_routing: p.id === id ? "split" : "full" }) as Peer)
    const t = setup(nets, full("jeho"), oneWay)
    const did = changes(t, setWay(t, "atios", "main", true))
    expect([...atOnce(did, lateFor(t.peers, "atios", "main")).gained]).toEqual(["janick>mac"])
    // jeho has its config already
    expect(atOnce(did, []).gained.size).toBe(2)
    const u = setup(nets, full("mac"), oneWay)
    expect(atOnce(changes(u, setWay(u, "atios", "main", true)), lateFor(u.peers, "atios", "main")).gained.size).toBe(0)
  })
  it("leaves out peers that would not notice", () => {
    const peers = base().map((p) =>
      p.id === "jeho" ? { ...p, enabled: false } : p.id === "janick" ? { ...p, ...custom("10.9.0.0/24") } : p,
    )
    const t = setup(nets, peers, oneWay)
    expect(describeChanges(t, changes(t, setWay(t, "atios", "main", true)))).toContain("No peer would notice")
  })
})
