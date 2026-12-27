import * as React from "react"
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ClockIcon,
  GlobeIcon,
  MinusIcon,
  MonitorSmartphoneIcon,
  PencilIcon,
  RefreshCwIcon,
  RouterIcon,
  ServerIcon,
  TriangleAlertIcon,
  UnplugIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"

import { InternetBadge } from "@/components/peer-badges"
import { usePeerDialogs } from "@/components/peer-dialog"
import { awayText } from "@/components/peer-status"
import { Reminder } from "@/components/reminder"
import { ExitButton, ExitHelp, type ExitSwitch, textLink } from "@/components/traffic-map"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { reveal, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  changes,
  describeChanges,
  describeLans,
  describeLate,
  type Fix,
  reason,
  type Reason,
  type Way,
  wayOf,
} from "@/lib/access"
import type { AppState, Network, Peer, Status } from "@/lib/api"
import { listText } from "@/lib/format"
import { stepFrom, tabStop } from "@/lib/grid"
import { learnsRoutes, pairKey, setWay, waiting } from "@/lib/links"
import { internetOf, isEmpty, publicIn } from "@/lib/traffic-paths"
import { cn } from "@/lib/utils"

const MARKS: Record<Way, { icon: LucideIcon; tone: string; legend: string; label: (a: string, b: string) => string }> =
  {
    both: {
      icon: CheckIcon,
      tone: "text-success-text",
      legend: "both ways",
      label: (a, b) => `${a} and ${b} can connect to each other`,
    },
    forth: {
      icon: ArrowRightIcon,
      tone: "text-success-text",
      legend: "only row to column",
      label: (a, b) => `${a} can connect to ${b}, which can only reply`,
    },
    back: {
      icon: ArrowLeftIcon,
      tone: "text-muted-foreground",
      legend: "can only reply",
      label: (a, b) => `${a} can only reply to ${b}`,
    },
    none: {
      icon: MinusIcon,
      tone: "text-muted-foreground",
      legend: "no access",
      label: (a, b) => `${a} and ${b} can't reach each other`,
    },
  }

/** Connections that began to work, or stopped, while the page was open. Each one is new for a moment. */
function useNews(peers: Peer[]): Map<string, "gained" | "lost"> {
  const [news, setNews] = React.useState<ReturnType<typeof useNews>>(new Map())
  const before = React.useRef<Set<string> | null>(null)
  const now = peers.flatMap((a) => a.reaches.map((b) => `${a.id}>${b}`)).join()
  React.useEffect(() => {
    const next = new Set(now.split(",").filter(Boolean))
    const old = before.current
    before.current = next
    if (!old) return
    const fresh: ReturnType<typeof useNews> = new Map()
    for (const k of next) if (!old.has(k)) fresh.set(k, "gained")
    for (const k of old) if (!next.has(k)) fresh.set(k, "lost")
    if (!fresh.size) return
    setNews(fresh)
    const t = setTimeout(() => setNews(new Map()), 2500)
    return () => clearTimeout(t)
  }, [now])
  return news
}

/**
 * The background of names that stay in view. It leaves out the edges, where the lines between the rows are.
 */
export const behindNames = "before:absolute before:inset-x-0 before:inset-y-px before:-z-10"

/** The devices that need a new config, or just got it, and the links they need it for. */
export type Reminders = Map<Peer, { key: string; title: string; installed: boolean }[]>

/**
 * Lights up the column under the mouse; the row does it with :hover. It goes past React, as the
 * mouse crosses many marks a second and each one would render the whole table again.
 */
function lightColumn(e: React.PointerEvent<HTMLTableElement>) {
  if (e.pointerType !== "mouse") return
  const cell = (e.target as Element).closest<HTMLTableCellElement>("td, th")
  // the name of a network lies across all columns: on the way over it, the column stays lit
  if (!cell || cell.scope === "rowgroup" || cell.hasAttribute("data-lit")) return
  clearColumn(e.currentTarget)
  const col = cell.dataset.col
  if (col) e.currentTarget.querySelectorAll(`[data-col="${col}"]`).forEach((c) => c.setAttribute("data-lit", ""))
}
const clearColumn = (table: HTMLTableElement) =>
  table.querySelectorAll("[data-lit]").forEach((c) => c.removeAttribute("data-lit"))

/** Who can open connections to whom, where each peer's internet goes, and what is public. */
export function AccessMatrix({
  state,
  preview,
  newLinks,
  onAllow,
  reminders,
  onInstalled,
  onPoint,
  pending,
  status,
  exits,
  undo,
  onFollow,
}: {
  state: AppState
  /** Who is connected. Without it, the answers say nothing about that. */
  status?: Status
  exits: ExitSwitch
  /** The link that was just opened, and how to close it again. */
  undo?: { from: string; to: string; run: () => void }
  /** Shows this network on the map. */
  onFollow: (network: string) => void
  /** What the network link someone is pointing at would change. */
  preview?: ReturnType<typeof changes>
  /** The notes on links whose devices may still have the old config. */
  newLinks: string[]
  onAllow: (from: Network, to: Network) => void
  reminders: Reminders
  /** This device has its new config now, or not after all. */
  onInstalled: (peer: Peer, installed: boolean) => void
  /** Someone points at a button that would open this link, or no longer does. */
  onPoint: (link: [from: string, to: string] | null) => void
  pending: boolean
}) {
  // network by network, in the order of the Networks page, so each one is a single block
  const peers = state.networks.flatMap((n) => state.peers.filter((p) => p.enabled && p.network_id === n.id))
  const startsNet = (i: number) => i > 0 && peers[i - 1].network_id !== peers[i].network_id
  // Names and headings stay in view while the table scrolls: a mark means nothing without them. They
  // are opaque for that, so the highlight goes on top. It never fades: a trail behind the mouse looks slow.
  const onTop = "after:pointer-events-none after:absolute after:inset-0"
  const names = cn(
    "sticky left-0 z-10",
    behindNames,
    "before:bg-tint-stone max-sm:min-w-28 max-sm:whitespace-normal max-sm:wrap-anywhere",
  )
  const headings = "relative bg-tint-stone py-2 align-bottom shadow-[inset_0_-1px_0] shadow-foreground/10"
  const netLine = "border-l border-l-foreground/[0.12]"
  // one network needs no name: it is all there is
  const groups = state.networks
    .map((n) => ({ net: n, size: peers.filter((p) => p.network_id === n.id).length }))
    .filter((g) => g.size > 0)
  const named = groups.length > 1
  /** What is wrong with the internet of a peer, and which peer has to be turned on for it. */
  const troubleWith = (p: Peer) => {
    const net = state.networks.find((n) => n.id === p.network_id)
    if (!net || p.no_internet || !["exit", "blocked"].includes(p.internet)) return
    const internet = internetOf(state, net, status)
    const { fault, away, text, exit } = internet
    // like the badge it stands for: "via" fits where "blocked" does not
    return fault || away
      ? { text: text.replace(/^Through/, "via").replace(/^Blocked/, "blocked"), exit, internet }
      : undefined
  }
  const troubled = state.networks.filter((n) => peers.some((p) => p.network_id === n.id && troubleWith(p)))
  const exposed = state.networks.flatMap((n) => publicIn(state, n)).map((p) => p.name)
  const off = state.peers.filter((p) => !p.enabled).map((p) => p.name)
  const missing = [
    off.length > 0 && `${listText(off.length > 5 ? [...off.slice(0, 4), `${off.length - 4} more`] : off)} (turned off)`,
    ...state.networks.filter((n) => isEmpty(state, n)).map((n) => `${n.name} (no active peers)`),
  ].filter(Boolean)
  // what is allowed but can't work now: the mark says it is allowed, a small sign that it has to wait
  const gone = new Map(peers.map((p) => [p.id, awayText(p, status)]))
  const waits = waiting(peers.filter(learnsRoutes), newLinks)
  const isLate = (from: Peer, to: Peer) => {
    const late = waits.size > 0 && waits.get(pairKey(from.network_id, to.network_id))
    return late && (late.has(from.id) || late.has(to.id))
  }
  const signs = [
    [...gone.values()].some(Boolean) && { icon: UnplugIcon, legend: "not connected lately" },
    waits.size > 0 && { icon: ClockIcon, legend: "waits for a new config" },
  ].filter((s) => !!s)
  const news = useNews(peers)
  const grid = React.useRef<HTMLTableElement>(null)
  // by id, so the answer follows its peers when the list changes
  const [asked, setAsked] = React.useState<[string, string] | null>(null)
  const [cursor, setCursor] = React.useState<[number, number]>([0, 1])
  if (!peers.length) return null

  const a = asked && peers.find((p) => p.id === asked[0])
  const b = asked && peers.find((p) => p.id === asked[1])
  const why = a && b ? reason(state, a, b, newLinks, status) : undefined
  // the one mark that Tab stops at; from there, the arrow keys go on
  const at = tabStop(cursor, peers.length)

  const move = (e: React.KeyboardEvent, i: number, j: number) => {
    if (e.key === "Escape" && asked) return setAsked(null)
    const to = stepFrom(e.key, i, j)
    if (!to) return
    e.preventDefault()
    const [r, c] = to
    const next = grid.current?.querySelector<HTMLElement>(`[data-cell="${r}-${c}"]`)
    next?.focus({ preventScroll: true })
    reveal(next)
    // nothing to focus after the last mark, but there is more to read
    if (!next && c >= peers.length) {
      const box = grid.current?.parentElement
      box?.scrollTo({ left: box.scrollWidth })
    }
  }
  /** Back to the mark the answer belongs to. */
  const focusAsked = () => grid.current?.querySelector<HTMLElement>('[data-cell][aria-pressed="true"]')?.focus()

  return (
    <Card>
      <CardHeader>
        <CardTitle>Access matrix</CardTitle>
        <CardDescription>
          Which peer (row) can open connections to which peer (column), how each one reaches the internet, and what the
          internet can reach.{peers.length > 1 && " Select a mark to see why."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {(troubled.length > 0 || exposed.length > 0) && (
          // the columns that say it are the last ones: with many peers they are out of view on any screen
          <div className="grid gap-1 text-sm wrap-anywhere">
            {troubled.length > 0 && (
              <p className="text-warning-text">
                <TriangleAlertIcon className="mr-1.5 inline size-4 align-[-0.2em]" aria-hidden />
                Internet trouble in{" "}
                {troubled.map((n, i) => (
                  <React.Fragment key={n.id}>
                    {i > 0 && (i === troubled.length - 1 ? " and " : ", ")}
                    <button type="button" className={textLink} title="Show on the map" onClick={() => onFollow(n.id)}>
                      {n.name}
                    </button>
                  </React.Fragment>
                ))}
              </p>
            )}
            {exposed.length > 0 && (
              <p className="text-public-text">
                <GlobeIcon className="mr-1.5 inline size-4 align-[-0.2em]" aria-hidden />
                Open from the internet: {listText(exposed)}
              </p>
            )}
          </div>
        )}
        <div
          className={cn(
            "@container relative min-w-0 [&>[data-slot=table-container]]:scroll-pr-3",
            // The headings stay in view. Where all columns fit, they stop below the header of the page. Where the
            // table scrolls sideways they can't leave its box, so one taller than the screen scrolls in place.
            "[&>[data-fits]]:overflow-visible [&>[data-fits]]:[--top:var(--app-header,0px)]",
            "[&>[data-slot=table-container]:not([data-fits])]:max-h-[max(20rem,calc(100svh-var(--app-header,0px)-4rem))]",
            // what gets the focus comes to lie beside the pinned names and headings, not behind them
            "[--heads:7rem] [&_tbody]:[--beside:var(--names,8rem)] [&_td_button]:scroll-mt-(--heads) [&_td_button]:scroll-ml-(--beside)",
            // the room for a finger around a button in the last row must not make it scroll
            "[&>[data-slot=table-container]]:pb-1.5",
          )}
        >
          <Table
            ref={grid}
            aria-label="Access matrix"
            more
            className="[&_td:first-child]:pl-0 [&_th:first-child]:pl-0"
            onPointerOver={lightColumn}
            onPointerLeave={(e) => clearColumn(e.currentTarget)}
          >
            <TableHeader className="sticky top-(--top,0px) z-20">
              {/* no line below it: that is see-through, and rows that scroll by would show in it */}
              {named && (
                <TableRow className="border-0! hover:bg-transparent">
                  <td className={cn(names, "bg-tint-stone")} />
                  {groups.map((g, k) => (
                    <TableHead
                      key={g.net.id}
                      scope="colgroup"
                      colSpan={g.size}
                      className={cn("h-7 bg-tint-stone px-2 pt-1 pb-0", k > 0 && netLine)}
                    >
                      {/* stays in view next to the pinned names for as long as its peers do */}
                      <span
                        title={g.net.name}
                        className="sticky left-[calc(var(--names,8rem)+0.5rem)] inline-block truncate align-middle text-xs font-semibold text-foreground"
                        style={{ maxWidth: `${g.size * 5}rem` }}
                      >
                        {g.net.name}
                      </span>
                    </TableHead>
                  ))}
                  <td colSpan={2} className={cn("bg-tint-stone", netLine)} />
                </TableRow>
              )}
              <TableRow className="hover:bg-transparent">
                <TableHead scope="col" className={cn(headings, names)}>
                  From ↓ / to →
                </TableHead>
                {peers.map((p, j) => (
                  <TableHead
                    key={p.id}
                    scope="col"
                    data-col={j}
                    className={cn(
                      headings,
                      onTop,
                      "w-10 px-1 text-center data-lit:text-foreground data-lit:after:bg-chip",
                      startsNet(j) && netLine,
                    )}
                  >
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="mx-auto block w-max max-w-20 cursor-default text-xs whitespace-normal">
                          {/* keeps its room, so that nothing moves when a peer comes or goes */}
                          {status && (
                            <span className="mb-0.5 flex h-3 justify-center text-muted-foreground" aria-hidden>
                              {gone.get(p.id) && <UnplugIcon className="size-3" />}
                            </span>
                          )}
                          <span className="line-clamp-2">{p.name}</span>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>
                        {p.name} · {p.address}
                        {gone.get(p.id) && ` · ${gone.get(p.id)}`}
                      </TooltipContent>
                    </Tooltip>
                  </TableHead>
                ))}
                <TableHead scope="col" className={cn(headings, "border-l border-foreground/[0.07] pl-4")}>
                  Internet
                </TableHead>
                <TableHead scope="col" className={headings}>
                  Reachable from internet
                </TableHead>
              </TableRow>
            </TableHeader>
            {groups.map((g) => (
              <TableBody key={g.net.id}>
                {named && (
                  <TableRow className="hover:bg-transparent">
                    <th scope="rowgroup" colSpan={peers.length + 3} className="bg-chip p-0 text-left">
                      <div className="sticky left-0 w-max max-w-[100cqw] truncate px-2 py-1.5 text-sm font-semibold">
                        {g.net.name}
                      </div>
                    </th>
                  </TableRow>
                )}
                {peers.map(
                  (row, i) =>
                    row.network_id === g.net.id && (
                      <React.Fragment key={row.id}>
                        <TableRow className="group/row transition-none hover:bg-chip">
                          <th
                            scope="row"
                            className={cn(
                              names,
                              onTop,
                              "p-2 pl-0 text-left align-middle group-hover/row:after:bg-chip",
                            )}
                          >
                            <div className={cn("flex items-center gap-1.5 font-medium", named && "pl-2")}>
                              <span className="min-w-0 flex-1">{row.name}</span>
                              {status && (
                                <span className="size-3.5 shrink-0 text-muted-foreground" title={gone.get(row.id)}>
                                  {gone.get(row.id) && (
                                    <UnplugIcon className="size-3.5" role="img" aria-label="not connected lately" />
                                  )}
                                </span>
                              )}
                            </div>
                          </th>
                          {peers.map((col, j) => {
                            if (i === j)
                              return (
                                <TableCell
                                  key={col.id}
                                  data-col={j}
                                  className={cn("px-1 text-center data-lit:bg-chip", startsNet(j) && netLine)}
                                >
                                  <span className="text-muted-foreground">·</span>
                                </TableCell>
                              )
                            const key = `${row.id}>${col.id}`
                            const back = `${col.id}>${row.id}`
                            const will = (k: string, now: boolean) =>
                              now ? !preview?.lost.has(k) : !!preview?.gained.has(k)
                            const way = wayOf(
                              will(key, row.reaches.includes(col.id)),
                              will(back, col.reaches.includes(row.id)),
                            )
                            const { icon: Icon, tone, label } = MARKS[way]
                            const gains = preview?.gained.has(key)
                            const loses = preview?.lost.has(key)
                            const selected = asked?.[0] === row.id && asked[1] === col.id
                            const late = way !== "none" && isLate(row, col)
                            const absent = [row, col].filter((p) => gone.get(p.id)).map((p) => p.name)
                            return (
                              <TableCell
                                key={col.id}
                                data-col={j}
                                className={cn("px-1 text-center data-lit:bg-chip", startsNet(j) && netLine)}
                              >
                                <button
                                  type="button"
                                  data-cell={`${i}-${j}`}
                                  tabIndex={at[0] === i && at[1] === j ? 0 : -1}
                                  aria-pressed={selected}
                                  aria-label={[
                                    label(row.name, col.name),
                                    late && "waits for a new config",
                                    way !== "none" && absent.length > 0 && `${listText(absent)} not connected lately`,
                                  ]
                                    .filter(Boolean)
                                    .join(", ")}
                                  onFocus={(e) => {
                                    setCursor([i, j])
                                    // browsers count one behind the pinned names as visible; not for the mouse,
                                    // which would find something else under it
                                    if (e.target.matches(":focus-visible")) reveal(e.target)
                                  }}
                                  onKeyDown={(e) => move(e, i, j)}
                                  onClick={() => {
                                    // not every browser focuses a button that is clicked
                                    setCursor([i, j])
                                    setAsked(selected ? null : [row.id, col.id])
                                  }}
                                  className={cn(
                                    "relative inline-flex size-8 items-center justify-center rounded-lg align-middle outline-none hover:bg-raised focus-visible:ring-2 focus-visible:ring-ring",
                                    tone,
                                    selected && "bg-raised ring-2 ring-nav",
                                    gains && "bg-success/20 ring-2 ring-success-text",
                                    loses && "bg-warning/25 text-warning-text ring-2 ring-warning-text",
                                  )}
                                >
                                  <Icon className="size-4" />
                                  {late && (
                                    <ClockIcon
                                      aria-hidden
                                      className="absolute right-0 bottom-0 size-3 rounded-full bg-tint-stone text-foreground"
                                    />
                                  )}
                                  {news.has(key) && (
                                    <span
                                      aria-hidden
                                      className={cn(
                                        "absolute inset-0 animate-arrive rounded-lg ring-2 [animation-delay:0ms]",
                                        news.get(key) === "lost" ? "ring-warning-text" : "ring-success",
                                      )}
                                    />
                                  )}
                                </button>
                              </TableCell>
                            )
                          })}
                          <TableCell className={cn("pl-4", netLine)}>
                            {(() => {
                              const trouble = troubleWith(row)
                              // once for the network, not for each of its peers
                              const first = trouble && peers.find((p) => p.network_id === g.net.id && troubleWith(p))
                              return (
                                <span className="grid w-max justify-items-start gap-0.5 text-xs">
                                  <InternetBadge peer={row} state={state} trouble={trouble?.text} />
                                  {trouble && first === row && (
                                    <span className="flex max-w-72 scroll-mt-(--heads) scroll-mb-4 scroll-ml-(--beside) flex-wrap items-center gap-x-3">
                                      <ExitButton exit={trouble.exit} exits={exits} />
                                      {/* in full only as the answer to the button; the map always says it */}
                                      <ExitHelp internet={trouble.internet} short={exits.justOn !== trouble.exit?.id} />
                                    </span>
                                  )}
                                </span>
                              )
                            })()}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              {row.public_ipv4_resolved && (
                                <Badge variant="public" className="font-mono">
                                  <GlobeIcon /> {row.public_ipv4_resolved}
                                </Badge>
                              )}
                              {row.public_prefixes.map((pp) => (
                                <Badge key={pp} variant="public" className="font-mono">
                                  <GlobeIcon /> {pp}
                                </Badge>
                              ))}
                              {!row.public_ipv4_resolved && !row.public_prefixes.length && (
                                <span className="text-xs text-muted-foreground">—</span>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                        {a && b && a.id === row.id && (
                          <TableRow className="hover:bg-transparent">
                            <TableCell colSpan={peers.length + 3} className="px-0 py-2 whitespace-normal">
                              {/* as wide as what is visible, wherever the table is scrolled to */}
                              <div className="sticky left-0 w-[var(--visible,100cqw)] [--beside:0px]">
                                <Answer
                                  key={`${a.id}>${b.id}`}
                                  a={a}
                                  b={b}
                                  why={why!}
                                  state={state}
                                  newLinks={newLinks}
                                  onAllow={(from, to) => {
                                    // the button is about to go, and the focus with it
                                    focusAsked()
                                    onAllow(from, to)
                                  }}
                                  reminders={reminders}
                                  onInstalled={onInstalled}
                                  onPoint={onPoint}
                                  pending={pending}
                                  onUndo={
                                    undo?.from === a.network_id && undo.to === b.network_id
                                      ? () => {
                                          focusAsked()
                                          undo.run()
                                        }
                                      : undefined
                                  }
                                  onClose={() => {
                                    focusAsked()
                                    setAsked(null)
                                  }}
                                />
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </React.Fragment>
                    ),
                )}
              </TableBody>
            ))}
          </Table>
        </div>

        {peers.length > 1 && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Marks">
            {Object.values(MARKS).map(({ icon: Icon, tone, legend }) => (
              <li key={legend} className="flex items-center gap-1">
                <Icon className={cn("size-3.5", tone)} aria-hidden /> {legend}
              </li>
            ))}
            {signs.map(({ icon: Icon, legend }) => (
              <li key={legend} className="flex items-center gap-1">
                <Icon className="size-3.5" aria-hidden /> {legend}
              </li>
            ))}
          </ul>
        )}

        {missing.length > 0 && (
          <p className="text-xs wrap-anywhere text-muted-foreground">
            Not shown: {missing.join(", ")}.{" "}
            {off.length > 0 && (
              <button type="button" className={textLink} onClick={() => (location.hash = "peers")}>
                Go to Peers
              </button>
            )}
          </p>
        )}

        {/* there from the start, so that screen readers notice when it is filled */}
        <p aria-live="polite" className="sr-only">
          {why?.text}
        </p>
      </CardContent>
    </Card>
  )
}

// ----------------------------------------------------------------------------- the answer

/** Tile width, and the wire between two tiles. */
const TILE = 36
const WIRE = 84
const STOPS = { start: 0, vps: TILE + WIRE, end: 2 * (TILE + WIRE) }

/** The way from one peer to the other, as far as a connection gets. */
function Way({ a, b, stop, late, away }: { a: Peer; b: Peer } & Pick<Reason, "stop" | "late" | "away">) {
  // allowed, but nothing gets through now
  const waits = !stop && late.length + away.length > 0
  const far = stop ? STOPS[stop] : STOPS.end
  const path = `M${TILE / 2} ${TILE / 2}H${far + TILE / 2}`
  const icon = (p: Peer) => (p.routed_subnets.length ? RouterIcon : MonitorSmartphoneIcon)
  const tiles = [
    { key: "start" as const, icon: icon(a), label: a.name, late: late.includes(a), away: away.includes(a) },
    { key: "vps" as const, icon: ServerIcon, label: "VPS", late: false, away: false },
    { key: "end" as const, icon: icon(b), label: b.name, late: late.includes(b), away: away.includes(b) },
  ]
  return (
    <div aria-hidden className="relative h-14 shrink-0" style={{ width: STOPS.end + TILE }}>
      <svg className="absolute inset-x-0 top-0 w-full fill-none" height={TILE}>
        <path
          d={`M${TILE / 2} ${TILE / 2}H${STOPS.end + TILE / 2}`}
          strokeWidth={1.5}
          strokeDasharray="4 4"
          className="stroke-foreground/60"
        />
        {far > 0 && (
          <path
            d={path}
            // open, but nothing gets through before the devices are there, with their new config
            {...(waits ? { strokeDasharray: "4 4" } : { pathLength: 1, strokeDasharray: "1 1" })}
            strokeWidth={2.5}
            className={cn(
              !waits && "animate-travel-line",
              stop || away.length ? "stroke-warning-text" : "stroke-success-text",
            )}
          />
        )}
      </svg>
      {far > 0 && !waits && (
        <span
          className={cn(
            "absolute top-0 left-0 size-2.5 animate-deliver rounded-full",
            stop ? "bg-warning-text" : "bg-success-text",
          )}
          style={{ offsetPath: `path("${path}")` }}
        />
      )}
      {tiles.map(({ key, icon: Icon, label, late: old, away: gone }) => (
        <span key={key} className="absolute top-0 text-xs" style={{ left: STOPS[key] }}>
          <span className="relative flex size-9 items-center justify-center rounded-lg bg-background">
            <Icon className="size-4.5" />
            {!stop && !waits && key === "end" && (
              <span className="absolute inset-0 animate-arrive rounded-lg ring-2 ring-success-text" />
            )}
            {gone && stop !== key && (
              <span className="absolute -top-1.5 -right-1.5 flex size-4.5 animate-arrive items-center justify-center rounded-full bg-warning-text text-background">
                <UnplugIcon className="size-3" strokeWidth={2.5} />
              </span>
            )}
            {old && !gone && (
              <span className="absolute -top-1.5 -right-1.5 flex size-4.5 animate-arrive items-center justify-center rounded-full bg-foreground text-background">
                <RefreshCwIcon className="size-3" strokeWidth={2.5} />
              </span>
            )}
            {stop === key && (
              <span className="absolute -top-1.5 -right-1.5 flex size-4.5 animate-arrive items-center justify-center rounded-full bg-warning-text text-background">
                <XIcon className="size-3" strokeWidth={3} />
              </span>
            )}
          </span>
          <span
            className={cn(
              "absolute top-10 w-28 truncate",
              // the outer names keep to the edges of the picture instead of sticking out of it
              key === "start"
                ? "left-0"
                : key === "end"
                  ? "right-0 text-right"
                  : "left-1/2 -translate-x-1/2 text-center",
            )}
          >
            {label}
          </span>
        </span>
      ))}
    </div>
  )
}

function Answer({
  a,
  b,
  why,
  state,
  newLinks,
  onAllow,
  reminders,
  onInstalled,
  onPoint,
  pending,
  onUndo,
  onClose,
}: {
  a: Peer
  b: Peer
  why: Reason
  state: AppState
  newLinks: string[]
  onAllow: (from: Network, to: Network) => void
  reminders: Reminders
  onInstalled: (peer: Peer, installed: boolean) => void
  onPoint: (link: [from: string, to: string] | null) => void
  pending: boolean
  /** Closes the link again that was just opened here. */
  onUndo?: () => void
  onClose: () => void
}) {
  const dialogs = usePeerDialogs()
  // under one of the last rows, it may open below the edge of the window
  const box = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    // in braces: some browsers return a promise here, which React would take for a clean-up function
    reveal(box.current)
  }, [])
  // a button that goes away while someone points at it does not say so
  React.useEffect(() => () => onPoint(null), [onPoint])
  const link = why.fixes.find((f) => f.kind === "link")
  // the question was about two peers, the button is about two networks
  const would = link && changes(state, setWay(state, link.from.id, link.to.id, true))
  const scope = React.useId()
  // both the devices that wait and those just marked, which keep their row like in the list below the links
  const pair = pairKey(a.network_id, b.network_id)
  const devices =
    why.way === "none" || why.way === "back"
      ? []
      : [a, b].flatMap((peer) => {
          const link = learnsRoutes(peer) && reminders.get(peer)?.find((l) => l.key === pair)
          return link ? [{ peer, installed: link.installed }] : []
        })
  const fixes = why.fixes.filter((f) => f.kind !== "config" || !devices.some((d) => d.peer === f.peer))
  const button = (fix: Fix): { key: string; label: React.ReactNode; title?: string; onClick: () => void } => {
    switch (fix.kind) {
      case "link":
        return {
          key: "link",
          // short, with the arrow of the matrix; the full sentence is in the tooltip
          label: (
            <>
              Allow {fix.from.name} <ArrowRightIcon aria-hidden />
              <span className="sr-only">to</span> {fix.to.name}
            </>
          ),
          title: `Lets every peer in “${fix.from.name}” connect to “${fix.to.name}”`,
          onClick: () => onAllow(fix.from, fix.to),
        }
      case "config":
        return {
          key: fix.peer.id,
          label: `Show config of ${fix.peer.name}`,
          onClick: () => dialogs.showConfig(fix.peer.id),
        }
      case "peer":
        return {
          key: fix.peer.id,
          // the name stays: an answer can offer two peers
          label: (
            <>
              <PencilIcon aria-hidden />
              <span className="sr-only">Edit</span> {fix.peer.name}
            </>
          ),
          title: `Edit ${fix.peer.name}`,
          onClick: () => dialogs.open({ peer: fix.peer }),
        }
      case "isolate":
        return {
          key: "isolate",
          label: (
            <>
              <span className="sr-only">Go to</span> Networks <ArrowRightIcon aria-hidden />
            </>
          ),
          title: "Go to Networks",
          onClick: () => (location.hash = "networks"),
        }
    }
  }
  return (
    <div
      ref={box}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      className="flex scroll-mt-(--heads) flex-wrap items-center gap-x-6 gap-y-3 rounded-xl bg-sunk p-4"
    >
      {/* a new answer, or the same question with a new one, plays its way again */}
      <Way key={`${a.id}>${b.id}${why.way}${why.stop}${why.late.length}${why.away.length}`} a={a} b={b} {...why} />
      <div className="grid min-w-0 flex-1 basis-64 gap-2">
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 py-1.5 text-sm wrap-anywhere">{why.text}</p>
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
            <XIcon />
          </Button>
        </div>
        {devices.length > 0 && (
          <ul className="grid max-w-xl gap-2">
            {devices.map(({ peer, installed }) => (
              <Reminder
                key={peer.id}
                peer={peer}
                installed={installed}
                onOpen={() => dialogs.showConfig(peer.id)}
                onInstalled={() => onInstalled(peer, true)}
                onUndo={() => onInstalled(peer, false)}
              />
            ))}
          </ul>
        )}
        {fixes.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {fixes.map((fix) => {
              const { key, label, title, onClick } = button(fix)
              const points: React.ComponentProps<"button"> =
                fix.kind === "link"
                  ? {
                      "aria-describedby": scope,
                      onPointerEnter: (e) => e.pointerType === "mouse" && onPoint([fix.from.id, fix.to.id]),
                      onPointerLeave: () => onPoint(null),
                      onFocus: (e) => e.target.matches(":focus-visible") && onPoint([fix.from.id, fix.to.id]),
                      onBlur: () => onPoint(null),
                    }
                  : {}
              return (
                <Button
                  key={key}
                  title={title}
                  size="sm"
                  variant="outline"
                  className="h-auto min-h-8 max-w-full wrap-anywhere whitespace-normal"
                  disabled={fix.kind === "link" && pending}
                  onClick={onClick}
                  {...points}
                >
                  {label}
                </Button>
              )
            })}
          </div>
        )}
        {onUndo && (
          // not one more button: next to the devices, it must not look like a way to take back their marks
          <button
            type="button"
            className={cn(textLink, "justify-self-start text-sm")}
            aria-disabled={pending}
            onClick={() => pending || onUndo()}
          >
            Undo the new link
          </button>
        )}
        {would && (
          <p id={scope} className="text-sm wrap-anywhere text-muted-foreground">
            {would.gained.size
              ? [
                  describeChanges(state, would),
                  describeLans(state, would),
                  describeLate(state, would, link.from.id, link.to.id, newLinks),
                ].join(" ")
              : "Allow opens nothing on its own."}
          </p>
        )}
      </div>
    </div>
  )
}
