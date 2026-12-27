import type { AppState, Network, Peer } from "@/lib/api"
import { listText } from "@/lib/format"
import { isInside, overlap } from "@/lib/prefix"

export type Links = Pick<AppState, "links" | "one_way">

/** Whether peers in network a may open connections to peers in network b. */
export const allows = (l: Links, a: string, b: string) =>
  l.links.some((x) => x.includes(a) && x.includes(b)) || l.one_way.some(([from, to]) => from === a && to === b)

/** Opens or closes the way from a to b. The way back and all other links stay as they are. */
export function setWay(l: Links, a: string, b: string, open: boolean): Links {
  const back = allows(l, b, a)
  const other = (x: [string, string]) => !(x.includes(a) && x.includes(b))
  const links = l.links.filter(other)
  const one_way = l.one_way.filter(other)
  if (open && back) links.push([a, b])
  else if (open) one_way.push([a, b])
  else if (back) one_way.push([b, a])
  return { links, one_way }
}

type Net = Pick<Network, "id" | "name">

/** How two networks stand to each other, in words. */
export function describeLink(l: Links, a: Net, b: Net): { title: string; description: string } {
  const there = allows(l, a.id, b.id)
  const back = allows(l, b.id, a.id)
  if (there && back)
    return {
      title: `${a.name} and ${b.name} linked both ways`,
      description: "Peers in each network can connect to the other one.",
    }
  if (!there && !back)
    return { title: `${a.name} and ${b.name} unlinked`, description: "Neither can open connections to the other." }
  const [from, to] = there ? [a, b] : [b, a]
  return {
    title: `${from.name} can connect to ${to.name}`,
    description: `Peers in ${to.name} can reply, but not connect back.`,
  }
}

type Device = Pick<Peer, "name" | "network_id" | "enabled" | "effective_routing" | "routed_subnets" | "site_nat">

/** Two networks, whichever comes first. */
export const pairKey = (a: string, b: string) => [a, b].sort().join("|")

/** Whether the config of this device names the other networks, so that it needs a new one for a new link. */
export const learnsRoutes = (p: Pick<Device, "effective_routing" | "routed_subnets" | "site_nat">) =>
  // a gateway that masquerades lists the networks it translates in its config, even in full tunnel
  p.effective_routing === "split" || (p.effective_routing === "full" && p.site_nat && p.routed_subnets.length > 0)

/** What is left to do on devices that don't know the way to a new network yet. */
function reimportHint(peers: Device[], network: string): string {
  const shortList = (of: Device[]) => {
    const names = of.map((p) => p.name)
    return names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names
  }
  const split = shortList(peers.filter(learnsRoutes))
  const custom = shortList(peers.filter((p) => p.effective_routing === "custom"))
  const hints = []
  if (split.length) hints.push(`Re-import the config on ${listText(split)}.`)
  if (custom.length) hints.push(`Add ${network} to the custom routes of ${listText(custom)}.`)
  return hints.join(" ")
}

/** The devices that need a new config, or a longer list of their own, before a new link works for them. */
export const lateFor = <P extends Device>(peers: P[], a: string, b: string) =>
  peers.filter(
    (p) => p.enabled && [a, b].includes(p.network_id) && (learnsRoutes(p) || p.effective_routing === "custom"),
  )

/** How the notes on new links say that this device has its new config: next to the link, as pairKey writes it. */
export const doneKey = (link: string, peer: string) => `${link}|${peer}`

/** Those of them that still need it, if the link between a and b is one of the new ones in the notes. */
export function stillLate<P extends Device & Pick<Peer, "id">>(peers: P[], notes: string[], a: string, b: string): P[] {
  const key = pairKey(a, b)
  return notes.includes(key) ? lateFor(peers, a, b).filter((p) => !notes.includes(doneKey(key, p.id))) : []
}

/** The devices each new link still waits for, by link: what `stillLate` says, for all of them at once. */
export function waiting(peers: (Device & Pick<Peer, "id">)[], notes: string[]): Map<string, Set<string>> {
  const all = new Map<string, Set<string>>()
  for (const key of notes) {
    const [a, b, done] = key.split("|")
    if (done || !b) continue
    const late = stillLate(peers, notes, a, b)
    if (late.length) all.set(key, new Set(late.map((p) => p.id)))
  }
  return all
}

/** The notes once this device has its new config for these links, without the links no device waits for any more. */
export function markInstalled(peers: (Device & Pick<Peer, "id">)[], notes: string[], links: string[], peer: string) {
  const next = [...new Set([...notes, ...links.map((l) => doneKey(l, peer))])]
  const over = links.filter((l) => {
    const [a, b] = l.split("|")
    return !stillLate(peers, next, a, b).length
  })
  return { all: next, left: next.filter((k) => !over.some((l) => k === l || k.startsWith(`${l}|`))) }
}

/** Takes that back. A link that was dropped from the notes returns with the other devices that are done, from `all`. */
export function unmarkInstalled(notes: string[], all: string[], links: string[], peer: string) {
  const back = links.flatMap((l) => all.filter((k) => k === l || k.startsWith(`${l}|`)))
  const undone = links.map((l) => doneKey(l, peer))
  return [...new Set([...notes, ...back])].filter((k) => !undone.includes(k))
}

/** What is left to do on the other devices when a peer in this network gets these LANs behind it. */
export function newLanHint(
  state: Links & {
    networks: Pick<Network, "id" | "isolate">[]
    peers: (Device & Pick<Peer, "id" | "client_allowed_ips">)[]
  },
  networkId: string,
  selfId: string | undefined,
  lans: string[],
): string {
  if (!lans.length) return ""
  const isolated = state.networks.find((n) => n.id === networkId)?.isolate
  const others = state.peers.filter((p) => {
    if (!p.enabled || p.id === selfId) return false
    // a custom list may have it already
    if (p.effective_routing === "custom" && lans.every((lan) => isInside(lan, p.client_allowed_ips))) return false
    return p.network_id === networkId
      ? !isolated
      : allows(state, p.network_id, networkId) || allows(state, networkId, p.network_id)
  })
  return reimportHint(others, lans.length > 1 ? "these networks" : lans[0])
}

/** Who has these addresses already. Two LANs can't use the same ones: the VPS has one route for each. */
export function takenBy(
  state: {
    networks: Pick<Network, "name" | "cidr" | "cidr6">[]
    peers: Pick<Peer, "id" | "name" | "routed_subnets" | "public_prefixes">[]
  },
  lan: string,
  selfId?: string,
): string | undefined {
  const uses = (nets: string[]) => nets.some((net) => net && overlap(lan, net))
  return (
    state.networks.find((n) => uses([n.cidr, n.cidr6]))?.name ??
    state.peers.find((p) => p.id !== selfId && uses([...p.routed_subnets, ...p.public_prefixes]))?.name
  )
}
