import { listText } from "@/lib/format"
import { awayText } from "@/components/peer-status"
import type { AppState, Network, Peer, Status } from "@/lib/api"
import { allows, lateFor, learnsRoutes, type Links, stillLate } from "@/lib/links"
import { isInside } from "@/lib/prefix"

// Which peer can open connections to which, and why not. The server works this out as well (mayOpen
// and Reaches in internal/render/render.go) and has the last word; this explains it, and tells what
// a change to the network links would do.

type State = Pick<AppState, "networks" | "peers">

/** How two peers get on, seen from the first one. */
export type Way = "both" | "forth" | "back" | "none"

export const wayOf = (forth: boolean, back: boolean): Way =>
  forth ? (back ? "both" : "forth") : back ? "back" : "none"

const networkOf = (state: State, p: Peer) => state.networks.find((n) => n.id === p.network_id)

/** Whether the firewall lets a start a connection to b. */
const mayOpen = (state: State, links: Links, a: Peer, b: Peer) =>
  a.network_id === b.network_id ? !networkOf(state, a)?.isolate : allows(links, a.network_id, b.network_id)

/** Whether a sends to b, and takes what comes from it. Only a list made by hand can leave it out. */
const lists = (a: Peer, b: Peer) => a.effective_routing !== "custom" || isInside(b.address, a.client_allowed_ips)

/** Whether a could start a connection to b with these links between the networks. */
export const reachesWith = (state: State, links: Links, a: Peer, b: Peer) =>
  a.id !== b.id && a.enabled && b.enabled && mayOpen(state, links, a, b) && lists(a, b) && lists(b, a)

export type Fix =
  /** Let one network connect to another. */
  | { kind: "link"; from: Network; to: Network }
  /** The device needs the config that this peer has now. */
  | { kind: "config"; peer: Peer }
  /** The peer's own list has to change. */
  | { kind: "peer"; peer: Peer }
  /** The network isolates its peers. */
  | { kind: "isolate"; network: Network }

export interface Reason {
  way: Way
  /** How far a connection from the first peer gets: it never leaves, stops at the VPS, or is dropped on arrival. */
  stop?: "start" | "vps" | "end"
  /** Peers that need their new config before the connection works. */
  late: Peer[]
  /** Peers that are not there to connect, or to answer. */
  away: Peer[]
  text: string
  fixes: Fix[]
}

/** The LANs behind b that a gets to as well. A list made by hand may leave them out. */
function describeBehind(a: Peer, b: Peer) {
  const lans = (b.routed_subnets ?? []).filter(
    (lan) => a.effective_routing !== "custom" || isInside(lan, a.client_allowed_ips),
  )
  return lans.length > 0 && `${a.name} also gets to the LAN behind ${b.name} (${lans.join(", ")}).`
}

/**
 * Why the first peer can or can't connect to the second, and what would change that. The new links
 * are those whose devices may still have the old config, as the notes on them say.
 */
export function reason(state: State & Links, a: Peer, b: Peer, newLinks: string[] = [], status?: Status): Reason {
  const way = wayOf(a.reaches.includes(b.id), b.reaches.includes(a.id))
  const away = [a, b].filter((p) => awayText(p, status))
  // what is allowed comes first: that is what the matrix shows, and what can be changed here
  const absent = away.map((p) => {
    const since = awayText(p, status)!
    if (since.startsWith("never")) return `${p.name} has never connected.`
    // one that sends no keepalive may only be quiet
    return p.keepalive ? `${p.name} is not connected, ${since}.` : `${p.name} was ${since}.`
  })
  if (way === "both" || way === "forth") {
    const late = stillLate([a, b], newLinks, a.network_id, b.network_id).filter(learnsRoutes)
    const text = [
      way === "both"
        ? `${a.name} and ${b.name} can connect to each other.`
        : `${a.name} can connect to ${b.name}, which can only reply.`,
      describeBehind(a, b),
      way === "both" && describeBehind(b, a),
      late.length === 1 && `${late[0].name} needs its new config first.`,
      late.length === 2 && "Both need their new config first.",
      ...absent,
    ]
    return {
      way,
      late,
      away,
      text: text.filter(Boolean).join(" "),
      // one that never connected may not have its config at all
      fixes: [a, b]
        .filter((p) => late.includes(p) || awayText(p, status)?.startsWith("never"))
        .map((peer) => ({ kind: "config", peer })),
    }
  }

  const from = networkOf(state, a)
  const to = networkOf(state, b)
  const because: string[] = []
  const fixes: Fix[] = []
  let stop: Reason["stop"]
  if (from && to && !mayOpen(state, state, a, b)) {
    stop = "vps"
    if (from.id === to.id) {
      because.push(`${from.name} isolates its peers.`)
      fixes.push({ kind: "isolate", network: from })
    } else {
      because.push(`No link from ${from.name} to ${to.name}.`)
      fixes.push({ kind: "link", from, to })
    }
  }
  for (const [p, other] of [
    [a, b],
    [b, a],
  ]) {
    if (lists(p, other)) continue
    because.push(`AllowedIPs of ${p.name} leave out ${other.name}.`)
    fixes.push({ kind: "peer", peer: p })
  }
  if (!lists(a, b)) stop = "start"
  else stop ??= "end"
  return {
    way,
    stop,
    late: [],
    away,
    text: [
      way === "back" ? `${a.name} can only reply to ${b.name}.` : `${a.name} and ${b.name} can't reach each other.`,
      ...because,
      fixes.length > 1 && `Needs ${fixes.length === 2 ? "both" : "all"} changes.`,
      ...absent,
    ]
      .filter(Boolean)
      .join(" "),
    fixes,
  }
}

/** The connections that would start or stop working with other links, as "from>to" peer ids. */
export function changes(state: State & Links, next: Links): { gained: Set<string>; lost: Set<string> } {
  const gained = new Set<string>()
  const lost = new Set<string>()
  for (const a of state.peers)
    for (const b of state.peers) {
      const now = reachesWith(state, state, a, b)
      if (now === reachesWith(state, next, a, b)) continue
      ;(now ? lost : gained).add(`${a.id}>${b.id}`)
    }
  return { gained, lost }
}

/**
 * The LANs that open or close along with these connections, in a sentence, or nothing. The server lets a link
 * into everything behind the peers of a network, so this counts also while a device waits for its new config.
 * Once it is done, it says so of the ones that are `late`.
 */
export function describeLans(
  state: State,
  { gained, lost }: ReturnType<typeof changes>,
  done = false,
  late: Peer[] = [],
  /** Nothing was said before it. */
  first = false,
): string {
  const too = first ? "" : " too"
  const ids = new Set([...(gained.size ? gained : lost)].map((k) => k.split(">")[1]))
  const sites = state.peers.filter((p) => ids.has(p.id) && p.routed_subnets?.length)
  if (!sites.length) return ""
  const names = sites.map((p) => `${p.name} (${p.routed_subnets.join(", ")})`)
  const list = listText(names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names)
  const many = sites.length > 1
  // by name, as this can be the first thing that is said
  const from = new Set([...(gained.size ? gained : lost)].map((k) => k.split(">")[0]))
  const them = listText(
    state.networks.filter((n) => state.peers.some((p) => p.network_id === n.id && from.has(p.id))).map((n) => n.name),
  )
  const wait = sites.filter((p) => late.includes(p)).map((p) => p.name)
  const but = `, but ${listText(wait)} ${wait.length > 1 ? "need their new configs" : "needs its new config"} first`
  const what = gained.size
    ? done
      ? `${many ? "are" : "is"} open to ${them}${too}${wait.length ? but : ""}`
      : "would open too"
    : done
      ? `${many ? "are" : "is"} closed to ${them} too`
      : "would close too"
  return `The LAN${many ? "s" : ""} behind ${list} ${what}.`
}

/** The devices that would need a new config before they can use the link from a to b, in a sentence, or nothing. */
export function describeLate(
  state: State & Links,
  { gained }: ReturnType<typeof changes>,
  a: string,
  b: string,
  notes: string[],
): string {
  if (!gained.size) return ""
  // the way back came with the same addresses
  const known = allows(state, a, b) || allows(state, b, a)
  const late = (known ? stillLate(state.peers, notes, a, b) : lateFor(state.peers, a, b)).filter(learnsRoutes)
  if (!late.length) return ""
  const names = late.map((p) => p.name)
  const list = listText(names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names)
  return `${list} would need ${names.length > 1 ? "new configs" : "a new config"} first.`
}

/** What changed links do right away, before the server says so: who reaches whom, as it will work it out. */
export const withLinks = <S extends State>(state: S, next: Links) => ({
  ...state,
  ...next,
  peers: state.peers.map((a) => ({
    ...a,
    reaches: state.peers.filter((b) => reachesWith(state, next, a, b)).map((b) => b.id),
  })),
})

/** Who of those that these connections are about is not there to use them, in a sentence, or nothing. */
export function describeAway(state: State, { gained }: ReturnType<typeof changes>, status?: Status): string {
  const ids = new Set([...gained].flatMap((k) => k.split(">")))
  const away = state.peers.flatMap((p) => {
    const since = ids.has(p.id) && awayText(p, status)
    return since ? [{ name: p.name, never: since.startsWith("never") }] : []
  })
  const who = (never: boolean) => {
    const names = away.filter((p) => p.never === never).map((p) => p.name)
    if (!names.length) return
    const many = names.length > 1
    const list = listText(names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names)
    return never
      ? `${list} ${many ? "have" : "has"} never connected.`
      : `${list} ${many ? "are" : "is"} not connected lately.`
  }
  return [who(true), who(false)].filter(Boolean).join(" ")
}

/** Only what works at once: without the devices that still need a new config. */
export function atOnce({ gained, lost }: ReturnType<typeof changes>, waiting: Peer[]) {
  const late = waiting.map((p) => p.id)
  return { gained: new Set([...gained].filter((k) => !k.split(">").some((id) => late.includes(id)))), lost }
}

/** The same in a sentence: who could then connect to whom, or who can, once it is done. */
export function describeChanges(state: State, { gained, lost }: ReturnType<typeof changes>, done = false): string {
  const all = gained.size ? gained : lost
  if (!all.size) return "No peer would notice, as nobody is there yet or their own AllowedIPs leave each other out."
  const names = (side: 0 | 1) => {
    const ids = [...new Set([...all].map((k) => k.split(">")[side]))]
    const list = ids.map((id) => state.peers.find((p) => p.id === id)?.name ?? id)
    if (list.length === 1) return list[0]
    return list.length > 3
      ? `${list.slice(0, 2).join(", ")} and ${list.length - 2} more`
      : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`
  }
  const [then, noLonger] = done ? ["can now", "can no longer"] : ["could then", "could no longer"]
  return `${names(0)} ${gained.size ? then : noLonger} connect to ${names(1)}.`
}
