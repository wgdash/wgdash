import type { AppState, LinkNote, Network, Peer } from "@/lib/api"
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

/** What was just done to the way from a to b, in words. First what changed, then what stayed as it was. */
export const describeStep = (now: Links, a: Net, b: Net): string =>
  !allows(now, a.id, b.id) && allows(now, b.id, a.id)
    ? `${a.name} can no longer connect to ${b.name}. ${b.name} can still connect to ${a.name}`
    : describeLink(now, a, b).title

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

/** The notes on the links there are, as the functions here read them. The server also keeps those of removed links. */
export const notesOn = (state: Links, notes: LinkNote[]): string[] =>
  notes
    .filter(({ a, b }) => allows(state, a, b) || allows(state, b, a))
    .flatMap(({ a, b, done }) => [pairKey(a, b), ...done.map((p) => doneKey(pairKey(a, b), p))])

/** The links this device still needs its new config for, and the networks it would reach, or be reached from. */
export function needsConfig(
  state: Links & { networks: Net[]; peers: (Device & Pick<Peer, "id">)[]; link_notes: LinkNote[] },
  peer: Device & Pick<Peer, "id">,
): { links: string[]; networks: string[] } {
  const links = learnsRoutes(peer)
    ? [...waiting(state.peers, notesOn(state, state.link_notes))].flatMap(([key, ids]) =>
        ids.has(peer.id) ? [key] : [],
      )
    : []
  const others = links.map((key) => key.split("|").find((id) => id !== peer.network_id))
  return { links, networks: state.networks.filter((n) => others.includes(n.id)).map((n) => n.name) }
}

/**
 * How it stands with a config that this device needed for these links. Nothing, if they are not about it any
 * more: the device moved to another network or needs no routes now, or the links are gone.
 */
export function configStands(
  state: Parameters<typeof needsConfig>[0],
  peer: Parameters<typeof needsConfig>[1],
  links: string[],
): "needed" | "installed" | undefined {
  const { links: open } = needsConfig(state, peer)
  if (links.some((l) => open.includes(l))) return "needed"
  const notes = notesOn(state, state.link_notes)
  const still = links.filter((l) => notes.includes(l) && l.split("|").includes(peer.network_id))
  return still.length > 0 && still.every((l) => notes.includes(doneKey(l, peer.id))) ? "installed" : undefined
}

/** What the server notes when these two networks are linked: nobody has the new config yet. */
export const noteLink = (notes: LinkNote[], from: string, to: string): LinkNote[] => {
  const [a, b] = [from, to].sort()
  return [...notes.filter((n) => n.a !== a || n.b !== b), { a, b, done: [] }]
}

/** What it notes when a device has its new config for these links, or not after all. */
export const noteInstalled = (notes: LinkNote[], links: string[], peer: string, installed: boolean): LinkNote[] =>
  notes.map((n) => {
    if (!links.includes(pairKey(n.a, n.b))) return n
    const others = n.done.filter((id) => id !== peer)
    return { ...n, done: installed ? [...others, peer] : others }
  })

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
