import type { Peer } from "@/lib/api"
import { describe, expect, it } from "vitest"
import {
  allows,
  configStands,
  describeLink,
  describeStep,
  type Links,
  doneKey,
  needsConfig,
  newLanHint,
  noteInstalled,
  noteLink,
  notesOn,
  setWay,
  stillLate,
  takenBy,
  waiting,
} from "@/lib/links"

const none: Links = { links: [], one_way: [] }
/** [a to b, b to a] */
const ways = (l: Links) => [allows(l, "a", "b"), allows(l, "b", "a")]

describe("setWay", () => {
  it("opens one direction at a time", () => {
    const one = setWay(none, "a", "b", true)
    expect(ways(one)).toEqual([true, false])
    const both = setWay(one, "b", "a", true)
    expect(ways(both)).toEqual([true, true])
    expect(both.links).toHaveLength(1)
    expect(both.one_way).toEqual([])
  })

  it("closes one direction and keeps the other", () => {
    const both: Links = { links: [["b", "a"]], one_way: [] }
    const back = setWay(both, "a", "b", false)
    expect(ways(back)).toEqual([false, true])
    expect(setWay(back, "b", "a", false)).toEqual(none)
  })

  it("undoes one change without touching a later one", () => {
    const first = setWay(none, "a", "b", true)
    const second = setWay(first, "b", "a", true)
    expect(ways(setWay(second, "a", "b", false))).toEqual([false, true])
  })

  it("leaves other links and its input alone", () => {
    const before: Links = { links: [["a", "c"]], one_way: [["c", "b"]] }
    expect(setWay(before, "a", "b", true)).toEqual({
      links: [["a", "c"]],
      one_way: [
        ["c", "b"],
        ["a", "b"],
      ],
    })
    expect(before).toEqual({ links: [["a", "c"]], one_way: [["c", "b"]] })
  })
})

describe("describeLink", () => {
  const home = { id: "a", name: "home" }
  const guests = { id: "b", name: "guests" }
  const title = (l: Links) => describeLink(l, home, guests).title

  it("says who can connect, whichever box was ticked", () => {
    expect(title(none)).toBe("home and guests unlinked")
    expect(title(setWay(none, "a", "b", true))).toBe("home can connect to guests")
    expect(title(setWay(none, "b", "a", true))).toBe("guests can connect to home")
    expect(title({ links: [["b", "a"]], one_way: [] })).toBe("home and guests linked both ways")
  })
  it("starts with what changed when one of two ways is closed", () => {
    const left: Links = { links: [], one_way: [["b", "a"]] }
    expect(describeStep(left, home, guests)).toBe(
      "home can no longer connect to guests. guests can still connect to home",
    )
    expect(describeStep(left, guests, home)).toBe("guests can connect to home")
    expect(describeStep(none, home, guests)).toBe("home and guests unlinked")
  })
})

describe("stillLate", () => {
  const peer = (name: string, effective_routing: string, over = {}) =>
    ({
      id: name,
      name,
      network_id: "a",
      enabled: true,
      routed_subnets: [],
      site_nat: true,
      effective_routing,
      ...over,
    }) as unknown as Peer
  const late = (peers: Peer[], notes = ["a|b"]) => stillLate(peers, notes, "b", "a").map((p) => p.name)

  it("is nobody when every peer already sends everything through the tunnel", () => {
    expect(late([peer("phone", "full")])).toEqual([])
  })
  it("has a full-tunnel gateway, whose config lists the networks it masquerades", () => {
    const lan = { routed_subnets: ["192.168.50.0/24"] }
    expect(late([peer("proxmox", "full", lan), peer("router", "full", { ...lan, site_nat: false })])).toEqual([
      "proxmox",
    ])
  })
  it("has the peers of both networks that need a new route", () => {
    const peers = [
      peer("laptop", "split"),
      peer("camera", "split", { network_id: "b" }),
      peer("nas", "custom"),
      peer("off", "split", { enabled: false }),
      peer("elsewhere", "split", { network_id: "c" }),
    ]
    expect(late(peers)).toEqual(["laptop", "camera", "nas"])
    // each one can be ticked off by itself
    expect(late(peers, ["a|b", doneKey("a|b", "laptop")])).toEqual(["camera", "nas"])
    // not a new link
    expect(late(peers, ["a|c"])).toEqual([])
  })
})

describe("newLanHint", () => {
  const peer = (
    id: string,
    network_id: string,
    effective_routing: "full" | "split" | "custom",
    ips: string[] = [],
  ) => ({
    id,
    name: id,
    network_id,
    enabled: true,
    effective_routing,
    client_allowed_ips: ips,
    routed_subnets: [] as string[],
    site_nat: true,
  })
  const state = (isolate = false, one_way: [string, string][] = [["main", "sites"]]) => ({
    links: [],
    one_way,
    networks: [
      { id: "main", isolate: false },
      { id: "sites", isolate },
    ],
    peers: [
      peer("pve", "sites", "split"),
      peer("office", "sites", "split"),
      peer("laptop", "main", "split"),
      peer("phone", "main", "full"),
      peer("nas", "main", "custom", ["10.8.0.0/24"]),
      peer("tv", "main", "custom", ["192.168.0.0/16"]),
    ],
  })
  const lan = ["192.168.21.0/24"]

  it("names the devices that don't know the way yet", () => {
    expect(newLanHint(state(), "sites", "pve", lan)).toBe(
      "Re-import the config on office and laptop. Add 192.168.21.0/24 to the custom routes of nas.",
    )
  })
  it("leaves out isolated neighbours and networks without a link", () => {
    expect(newLanHint(state(true), "sites", "pve", lan)).not.toContain("office")
    expect(newLanHint(state(true, []), "sites", "pve", lan)).toBe("")
  })
  it("says nothing when no network was added", () => {
    expect(newLanHint(state(), "sites", "pve", [])).toBe("")
  })
})

describe("waiting", () => {
  const device = (id: string, network_id: string) => ({
    id,
    name: id,
    network_id,
    enabled: true,
    effective_routing: "split" as const,
    routed_subnets: [],
    site_nat: false,
  })
  const peers = [device("hq", "a"), device("exit", "b"), device("till", "c")]
  const notes = ["a|b", "a|c"]

  it("knows who each link waits for", () => {
    expect(waiting(peers, [...notes, "a|b|hq"])).toEqual(
      new Map([
        ["a|b", new Set(["exit"])],
        ["a|c", new Set(["hq", "till"])],
      ]),
    )
  })
})

describe("needsConfig", () => {
  const device = (id: string, network_id: string, effective_routing: Peer["effective_routing"] = "split") => ({
    id,
    name: id,
    network_id,
    enabled: true,
    effective_routing,
    routed_subnets: [],
    site_nat: false,
  })
  const [hq, nas, phone] = [device("hq", "a"), device("nas", "a", "custom"), device("phone", "a", "full")]
  const state = {
    links: [["a", "b"]] as [string, string][],
    one_way: [["c", "a"]] as [string, string][],
    networks: ["a", "b", "c", "d"].map((id) => ({ id, name: id.toUpperCase() })),
    peers: [hq, nas, phone],
    link_notes: [
      { a: "a", b: "b", done: [] },
      { a: "a", b: "c", done: [] },
      { a: "a", b: "d", done: [] },
    ],
  }

  it("names the networks a device waits for, by its links", () => {
    expect(needsConfig(state, hq)).toEqual({ links: ["a|b", "a|c"], networks: ["B", "C"] })
    const done = noteInstalled(state.link_notes, ["a|b"], "hq", true)
    expect(needsConfig({ ...state, link_notes: done }, hq)).toEqual({ links: ["a|c"], networks: ["C"] })
  })
  it("leaves out devices that no config helps, or that know the way", () => {
    expect(needsConfig(state, nas).links).toEqual([])
    expect(needsConfig(state, phone).links).toEqual([])
  })
  it("calls a config installed only when someone said so", () => {
    const links = ["a|b", "a|c"]
    expect(configStands(state, hq, links)).toBe("needed")
    const half = { ...state, link_notes: noteInstalled(state.link_notes, ["a|b"], "hq", true) }
    expect(configStands(half, hq, links)).toBe("needed")
    const done = { ...state, link_notes: noteInstalled(state.link_notes, links, "hq", true) }
    expect(configStands(done, hq, links)).toBe("installed")
    // moved to another network, switched to full tunnel, or the links are gone: nobody marked anything
    const moved = { ...hq, network_id: "d" }
    expect(configStands({ ...state, peers: [moved] }, moved, links)).toBeUndefined()
    const full = { ...hq, effective_routing: "full" as const }
    expect(configStands({ ...state, peers: [full] }, full, links)).toBeUndefined()
    expect(configStands({ ...state, links: [], one_way: [] }, hq, links)).toBeUndefined()
  })
})

describe("the notes of the server", () => {
  const linked: Links = { links: [["a", "b"]], one_way: [["c", "a"]] }
  const all = [
    { a: "a", b: "b", done: ["hq"] },
    { a: "a", b: "c", done: [] },
    { a: "b", b: "c", done: ["exit"] },
  ]

  it("count only while the networks are linked, whichever way", () => {
    expect(notesOn(linked, all)).toEqual(["a|b", "a|b|hq", "a|c"])
  })
  it("start again with a new link", () => {
    expect(noteLink(all, "b", "a").find((n) => n.a === "a" && n.b === "b")).toEqual({ a: "a", b: "b", done: [] })
    expect(noteLink([], "c", "a")).toEqual([{ a: "a", b: "c", done: [] }])
  })
  it("say who has the new config, once, and take it back", () => {
    const done = noteInstalled(noteInstalled(all, ["a|b", "a|c"], "till", true), ["a|b"], "till", true)
    expect(done.map((n) => n.done)).toEqual([["hq", "till"], ["till"], ["exit"]])
    expect(noteInstalled(done, ["a|b", "a|c"], "till", false)).toEqual(all)
  })
})

describe("takenBy", () => {
  const state = {
    networks: [{ name: "main", cidr: "10.8.0.0/24", cidr6: "" }],
    peers: [{ id: "lab", name: "lab", routed_subnets: ["192.168.1.0/24"], public_prefixes: [] }],
  }
  it("finds an overlap in either direction, but not with itself", () => {
    expect(takenBy(state, "192.168.1.128/25")).toBe("lab")
    expect(takenBy(state, "192.168.0.0/16")).toBe("lab")
    expect(takenBy(state, "10.0.0.0/8")).toBe("main")
    expect(takenBy(state, "192.168.1.0/24", "lab")).toBeUndefined()
    expect(takenBy(state, "192.168.2.0/24")).toBeUndefined()
  })
})
