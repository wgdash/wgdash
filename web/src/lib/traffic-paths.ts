import { awayText } from "@/components/peer-status"
import type { AppState, Network, Peer, Status } from "@/lib/api"
import { type Way, wayOf } from "@/lib/access"
import { listText } from "@/lib/format"
import { allows, type Links, stillLate } from "@/lib/links"

// Where the traffic of a whole network can go: the internet, its own peers, and the other networks with
// the LANs behind their peers. This is what the VPS does; a peer's own AllowedIPs can leave things out.

type State = Pick<AppState, "networks" | "peers"> & {
  settings: Pick<AppState["settings"], "wan_iface" | "wan_detected">
}

/** How a network gets on with another one, or with itself: its own peers can be kept apart. */
export type Standing = Way | "own" | "isolated"

/** Whether connections from the network get there. */
export const gets = (s: Standing) => s === "both" || s === "forth" || s === "own"

export function standing(links: Links, from: Network, to: Network): Standing {
  if (from.id === to.id) return from.isolate ? "isolated" : "own"
  return wayOf(allows(links, from.id, to.id), allows(links, to.id, from.id))
}

const enabledIn = (state: Pick<State, "peers">, n: Network) =>
  state.peers.filter((p) => p.enabled && p.network_id === n.id)

/** Nobody there to send anything, or to answer. A new network starts like this. */
export const isEmpty = (state: State, n: Network) => enabledIn(state, n).length === 0

/** Without an interface to the internet, the server sets up neither NAT nor forwarding. */
const hasWan = ({ settings }: State) => !!(settings.wan_iface || settings.wan_detected)

/** Peers with a LAN behind them. Who gets to the network gets to these as well. */
export const sitesIn = (state: State, n: Network) => enabledIn(state, n).filter((p) => p.routed_subnets.length > 0)

/** The addresses of a peer that the whole internet can reach. */
export const publicOf = (p: Peer) => [p.public_ipv4_resolved, ...p.public_prefixes].filter(Boolean)
export const publicIn = (state: State, n: Network) =>
  hasWan(state) ? enabledIn(state, n).filter((p) => publicOf(p).length > 0) : []

/**
 * Peers that don't use the network's internet: those with their own, by the server's word like in the access
 * matrix, and those that send it into the tunnel where it is switched off for them. A network that has none
 * to give needs no such list.
 */
export function withoutInternet(state: State, n: Network): { own: Peer[]; none: Peer[] } {
  const peers = n.egress === "none" ? [] : enabledIn(state, n)
  return {
    own: peers.filter((p) => p.internet === "local"),
    // not the exit peer: it uses its own connection, and is the internet of the others
    none: peers.filter((p) => p.no_internet && p.internet !== "local" && p.internet !== "exit-node"),
  }
}

export interface Internet {
  open: boolean
  text: string
  /** Meant to be open, but broken. With what to look at: a peer, or the settings of the server. */
  fault?: { peer?: Peer; settings?: boolean }
  /** The peer it leaves from, if that is not the VPS. */
  exit?: Peer
  /** Open, but the exit peer is not connected: since when. */
  away?: string
  /** Open, but no peer uses it. */
  unused?: boolean
}

/** Whether the internet is reached through the VPN, and how, or why not. */
export function internetOf(state: State, n: Network, status?: Status): Internet {
  if (n.egress === "none") return { open: false, text: "Not through this network" }
  const exit = n.egress === "peer" ? state.peers.find((p) => p.id === n.exit_peer_id) : undefined
  // the server drops this traffic; it does not fall back to the VPS
  if (n.egress === "peer" && !exit?.enabled)
    return {
      open: false,
      text: exit ? `Blocked: ${exit.name} is turned off` : "Blocked: no exit peer",
      fault: { peer: exit },
      exit,
    }
  if (n.egress === "nat" && !hasWan(state))
    return { open: false, text: "Blocked: the VPS has no internet interface", fault: { settings: true } }
  const users = enabledIn(state, n).filter((p) => p.id !== exit?.id)
  if (users.length > 0 && users.every((p) => p.no_internet))
    return { open: false, text: "Switched off for all its peers", exit }
  const away = exit && awayText(exit, status)
  return {
    open: true,
    text: `Through ${exit ? exit.name : "the VPS (NAT)"}${away ? `, ${away}` : ""}`,
    exit,
    away,
    unused: users.every((p) => p.internet === "local" || p.no_internet),
  }
}

/** What to do about an exit peer that is not connected. One that never was may not have its config yet. */
export function exitHelp({ exit, away }: Internet): { text: string; config: boolean } | undefined {
  if (!exit || !away) return
  const config = away.startsWith("never")
  return {
    text: config
      ? `Its network has internet once ${exit.name} connects. Install its config on that device.`
      : !exit.keepalive
        ? // nothing keeps the connection up while there is no traffic
          `${exit.name} sends no keepalive, so it may only be quiet. If its network has no internet, check that the device is on and online.`
        : `Its network has internet again once ${exit.name} connects. Check that the device is on and online.`,
    config,
  }
}

/**
 * What a link still waits for, if it is one of the new ones (as the notes on them say), whose devices may have
 * the old config. Devices that send everything into the tunnel know the way already: with one of them on each
 * side, some traffic gets through, and saying otherwise would hide access that is open.
 */
export function waitsFor(
  state: Pick<State, "peers">,
  newLinks: string[],
  a: Network,
  b: Network,
): { all: boolean; text: string } | undefined {
  const peers = stillLate(state.peers, newLinks, a.id, b.id)
  if (!peers.length) return
  const all = [a, b].some((n) => enabledIn(state, n).every((p) => peers.includes(p)))
  const late = peers.map((p) => p.name)
  const who = late.length > 2 ? `${late.length} devices` : listText(late)
  const many = late.length > 1
  return {
    all,
    text: all
      ? `once ${who} ${many ? "have their" : "has its"} new config`
      : `${who} still ${many ? "need their" : "needs its"} new config`,
  }
}

/** What the map shows for a network, in words. */
export function describePaths(state: State & Links, n: Network, newLinks: string[] = [], status?: Status): string {
  const others = (...ways: Standing[]) =>
    state.networks.filter((o) => o.id !== n.id && ways.includes(standing(state, n, o))).map((o) => o.name)
  const [both, forth, back] = [others("both"), others("forth"), others("back")]
  const lans = state.networks
    .filter((o) => gets(standing(state, n, o)))
    .flatMap((o) => sitesIn(state, o))
    .map((p) => p.name)
  const open = publicIn(state, n).map((p) => p.name)
  const internet = internetOf(state, n, status)
  // only the first letter: names keep theirs
  const how = internet.text.replace(/^./, (c) => c.toLowerCase())
  return [
    isEmpty(state, n) && "No active peers.",
    internet.fault ? `Internet ${how}.` : `Internet: ${how}.`,
    both.length > 0 && `Linked both ways with ${listText(both)}.`,
    forth.length > 0 && `Can connect to ${listText(forth)}, which can only reply.`,
    back.length > 0 && `Can only reply to ${listText(back)}.`,
    ...state.networks.map((o) => {
      const wait = o.id !== n.id && standing(state, n, o) !== "none" && waitsFor(state, newLinks, n, o)
      if (!wait) return
      return wait.all ? `The link with ${o.name} works ${wait.text}.` : `For the link with ${o.name}, ${wait.text}.`
    }),
    lans.length > 0 && `Reaches the LANs behind ${listText(lans)}.`,
    n.isolate && "Its peers can't reach each other.",
    open.length > 0 && `The internet can reach ${listText(open)}.`,
  ]
    .filter(Boolean)
    .join(" ")
}
