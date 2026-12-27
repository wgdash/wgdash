import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { RefreshCwIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { CopyButton } from "@/components/ui/copy-button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, type AppState, type MutationResult, type Peer, type Status, useApiMutation, usePlan } from "@/lib/api"
import {
  allows,
  describeLink,
  type Links,
  markInstalled,
  pairKey,
  setWay,
  stillLate,
  unmarkInstalled,
  waiting,
} from "@/lib/links"
import { AccessMatrix, behindNames } from "@/components/access-matrix"
import { usePeerDialogs } from "@/components/peer-dialog"
import { type ExitSwitch, textLink, TrafficMap } from "@/components/traffic-map"
import { atOnce, changes, describeChanges, describeLans, describeLate, withLinks } from "@/lib/access"
import { stepFrom, tabStop } from "@/lib/grid"
import { cn } from "@/lib/utils"

/** The first column of the links: it stays in view when the table scrolls sideways. */
const names = cn("sticky left-0 z-10 max-sm:max-w-32", behindNames, "before:bg-tint-sky")

/** Commands or a config, with what they are and a button that copies them. */
function Code({ text, name, label = name, none }: { text: string; name: string; label?: string; none?: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <div className="flex min-h-8 items-center justify-between gap-3 text-sm text-muted-foreground">
        <p className="min-w-0 wrap-anywhere">{label}</p>
        {text && (
          <CopyButton text={text} label={`Copy ${name}`} title={`Copy ${name}`} size="icon-sm" variant="ghost" />
        )}
      </div>
      <pre className="overflow-x-auto rounded-lg bg-sunk p-3 font-mono text-xs leading-relaxed whitespace-pre outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {text || none}
      </pre>
    </div>
  )
}

/** A device that needs its new config, or that was just marked as having it. */
function Reminder({
  peer,
  links,
  installed,
  onOpen,
  onInstalled,
  onUndo,
}: {
  peer: Peer
  links: string[]
  installed: boolean
  onOpen: () => void
  onInstalled: () => void
  onUndo: () => void
}) {
  const row = React.useRef<HTMLLIElement>(null)
  // each of the two buttons goes away when it is used, and the focus with it
  const used = React.useRef(false)
  React.useEffect(() => {
    if (used.current) row.current?.querySelector<HTMLElement>("[data-next]")?.focus({ preventScroll: true })
    used.current = false
  }, [installed])
  const use = (run: () => void) => () => {
    used.current = true
    run()
  }
  const custom = peer.effective_routing === "custom"
  return (
    <li ref={row} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-sm">
      <span className="min-w-0 flex-1 basis-48 wrap-anywhere">
        <span className="font-medium">{peer.name}</span>
        {installed && (
          <>
            <span className="text-muted-foreground"> marked as installed · </span>
            <button type="button" data-next className={textLink} onClick={use(onUndo)}>
              Undo<span className="sr-only">: {peer.name} is marked as installed</span>
            </button>
          </>
        )}
        <span className="block text-xs text-muted-foreground">
          {custom && "Add the other network to its AllowedIPs first. "}
          {links.join(", ")}
        </span>
      </span>
      {/* these keep their room, so that no other button comes under the pointer */}
      <span className={cn("flex gap-2", installed && "invisible")}>
        <Button variant="outline" size="sm" onClick={onOpen}>
          {custom ? "Edit peer" : "Show config"}
          <span className="sr-only">
            {custom ? "" : " of"} {peer.name}
          </span>
        </Button>
        <Button data-next={installed ? undefined : ""} variant="outline" size="sm" onClick={use(onInstalled)}>
          Mark installed<span className="sr-only">: {peer.name} has its new config</span>
        </Button>
      </span>
    </li>
  )
}

/**
 * Links ticked in this browser whose devices may still have the old config, as "a|b" network ids, and the
 * devices that are done, as "a|b|peer". The server cannot see which config a device runs, so the reminder
 * stays until it is dismissed.
 */
const NOTES_KEY = "wgdash-link-notes"
function loadNotes(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(NOTES_KEY) ?? "[]")
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []
  } catch {
    return []
  }
}

export function RoutingPage({ state, status }: { state: AppState; status?: Status }) {
  const nets = state.networks
  const qc = useQueryClient()
  const [notes, setNotes] = React.useState(loadNotes)
  const saveNotes = (next: string[]) => {
    setNotes(next)
    try {
      localStorage.setItem(NOTES_KEY, JSON.stringify(next))
    } catch {
      // private mode: the reminder lasts until the page is reloaded
    }
  }
  const dialogs = usePeerDialogs()
  // device by device, as one new config is enough for all its links: only for links that still exist
  // Devices marked as installed keep their row until a link changes: the next row would otherwise move under
  // the pointer, where a double-click marks it too. Until then `notes` also keeps the links that are over.
  const [marked, setMarked] = React.useState<{ peer: string; links: string[] }[]>([])
  const late = waiting(state.peers, notes)
  const reminders = new Map<Peer, { key: string; title: string; installed: boolean }[]>()
  for (const key of notes) {
    const [a, b, done] = key.split("|")
    const [from, to] = [a, b].map((id) => nets.find((n) => n.id === id))
    if (done || !from || !to || !(allows(state, a, b) || allows(state, b, a))) continue
    const { title } = describeLink(state, from, to)
    for (const p of state.peers) {
      const installed = marked.some((m) => m.peer === p.id && m.links.includes(key))
      if (installed || late.get(key)?.has(p.id))
        reminders.set(p, [...(reminders.get(p) ?? []), { key, title, installed }])
    }
  }
  const allInstalled = [...reminders.values()].flat().every((l) => l.installed)
  const linksBox = React.useRef<HTMLDivElement>(null)
  const remember = (all: string[], left: string[]) => {
    saveNotes(left)
    setNotes(all)
  }
  const markDone = (p: Peer) => {
    const links = reminders.get(p)!.map((l) => l.key)
    // what is stored may have changed in another tab, what is shown also has the links that are over
    remember(
      markInstalled(state.peers, notes, links, p.id).all,
      markInstalled(state.peers, loadNotes(), links, p.id).left,
    )
    setMarked([...marked.filter((m) => m.peer !== p.id), { peer: p.id, links }])
  }
  const unmark = (p: Peer) => {
    const links = marked.find((m) => m.peer === p.id)!.links
    remember(unmarkInstalled(notes, notes, links, p.id), unmarkInstalled(loadNotes(), notes, links, p.id))
    setMarked(marked.filter((m) => m.peer !== p.id))
  }
  const setLinks = useApiMutation(async ({ next, onSaved }: { next: Links; onSaved: () => void }) => {
    const res = await api<MutationResult>("PUT", "/api/links", next)
    // show it right away: the next click builds on these links, so it must not see the old ones. All of it at
    // once: a link without who reaches whom, or without its notes, would say the wrong thing for a moment
    onSaved()
    qc.setQueryData<AppState>(["state"], (s) => s && withLinks(s, next))
    return res
  })
  // A link changes who can reach whom, so say what just changed and keep it one click from undone. It is
  // said below the boxes, and in the answer of the matrix: a message on top would hide some of them.
  const [done, setDone] = React.useState<{
    a: string
    b: string
    open: boolean
    undone: boolean
    text: string
    matrix: boolean
  }>()
  // Undo comes where the button was that it takes back, and the other way round: the second click of a
  // double-click must not land on it
  const changedAt = React.useRef(-Infinity)
  const isDoubleClick = () => performance.now() - changedAt.current < 500
  const toggle = (a: string, b: string, open: boolean, { undoing = false, matrix = false } = {}) => {
    const from = nets.find((n) => n.id === a)
    const to = nets.find((n) => n.id === b)
    if (!from || !to || setLinks.isPending) return
    // not the state from when it was offered: undoing one box must keep what changed since
    const now = qc.getQueryData<AppState>(["state"]) ?? state
    const next = setWay(now, a, b, open)
    const { title, description } = describeLink(next, from, to)
    const isNew = open && !allows(now, b, a)
    // with names: on a phone, the matrix that shows it may be out of view
    const did = changes(now, next)
    const who = did.gained.size || did.lost.size ? describeChanges(now, did, true) : description
    const onSaved = () => {
      changedAt.current = performance.now()
      setMarked([])
      setFollowed(a)
      const key = pairKey(a, b)
      const had = loadNotes()
      const others = had.filter((k) => k !== key && !k.startsWith(`${key}|`))
      // only the first way between two networks changes their devices' configs; the reminder goes
      // when that link is taken back or removed
      const linked = allows(next, a, b) || allows(next, b, a)
      const notes = isNew && !undoing ? [...others, key] : linked ? had : others
      saveNotes(notes)
      // the list below names the devices that have to wait, so this is for the others
      const waiting = open ? stillLate(now.peers, notes, a, b) : []
      const waits = waiting.length > 0
      const soon = atOnce(now, did, a, b)
      const already = waits ? (soon.gained.size > 0 ? describeChanges(now, soon, true) : "") : who
      const lans = describeLans(now, did, true, waiting)
      // nothing said it before on a touch screen, where no one can point at a box
      const lansFirst = open && !matrix && matchMedia("(pointer: coarse)").matches
      const text = (lansFirst ? [lans, `${title}.`, already] : [`${title}.`, already, lans]).filter(Boolean).join(" ")
      setDone({ a, b, open, undone: undoing, text, matrix })
    }
    setLinks.mutate({ next, onSaved }, { onError: (e) => toast.error(e.message) })
  }
  // only as long as it is still so
  const canUndo = done && !done.undone && allows(state, done.a, done.b) === done.open ? done : undefined
  const undo = canUndo && ((matrix: boolean) => toggle(canUndo.a, canUndo.b, !canUndo.open, { undoing: true, matrix }))

  const setPeer = useApiMutation((v: { peer: Peer; enabled: boolean }) =>
    api("PATCH", `/api/peers/${v.peer.id}`, { enabled: v.enabled }),
  )
  const [justOn, setJustOn] = React.useState<string>()
  const [exitNews, setExitNews] = React.useState("")
  const exits: ExitSwitch = {
    justOn,
    pending: setPeer.isPending,
    set: (peer, enabled) => {
      if (isDoubleClick()) return
      setPeer.mutate(
        { peer, enabled },
        {
          onError: (e) => toast.error(e.message),
          onSuccess: () => {
            changedAt.current = performance.now()
            // stays when it is turned off again: the button must not be gone until the page knows that
            if (enabled) setJustOn(peer.id)
            setExitNews(
              enabled
                ? `${peer.name} turned on. Its network has internet once it connects.`
                : `${peer.name} turned off again.`,
            )
          },
        },
      )
    },
  }
  const plan = usePlan()
  // a shorter tab must not pull the page, and the tabs with it, away from the mouse
  const panels = React.useRef<HTMLDivElement>(null)
  const keepPlace = () => {
    const box = panels.current?.getBoundingClientRect()
    if (box) panels.current!.style.minHeight = `${Math.max(0, Math.min(box.height, innerHeight - box.top))}px`
  }
  // the commands know interfaces, the rest of the page knows networks
  const netOf = (iface: string) => nets.find((n) => n.iface === iface)?.name
  const ifaces = nets.map((n) => `${n.iface} is ${n.name}`).join(", ")
  // The network the map follows. A link that changes puts its network there, so the new line is seen.
  const [followed, setFollowed] = React.useState<string | null>(null)

  const mapCard = React.useRef<HTMLDivElement>(null)
  const showOnMap = (network: string) => {
    setFollowed(network)
    // the list of networks or the select, whichever is there at this width
    const picker = [...(mapCard.current?.querySelectorAll<HTMLElement>("[data-from] input, button[data-from]") ?? [])]
      .filter((el) => el.closest("[data-from]")!.getBoundingClientRect().width > 0)
      .find((el) => el.tagName === "BUTTON" || el.closest<HTMLElement>("[data-from]")!.dataset.from === network)
    picker?.focus({ preventScroll: true })
    mapCard.current?.scrollIntoView({ block: "start" })
  }

  // The box under the pointer or the keyboard focus, as [from, to]. The matrix and the map show what it would do.
  const [pointed, setPointed] = React.useState<[string, string] | null>(null)
  const next = pointed && setWay(state, pointed[0], pointed[1], !allows(state, pointed[0], pointed[1]))
  const preview = next ? changes(state, next) : undefined
  // Tab stops at one box, and the arrow keys go on from there, as in the matrix
  const [cursor, setCursor] = React.useState<readonly [number, number]>([0, 1])
  const stop = tabStop(cursor, nets.length)
  const moveTo = (e: React.KeyboardEvent, i: number, j: number) => {
    const to = stepFrom(e.key, i, j)
    if (!to) return
    e.preventDefault()
    const [a, b] = to.map((x) => nets[x]?.id)
    const next = linksBox.current?.querySelector<HTMLElement>(`[data-link="${a}>${b}"]`)
    next?.focus({ preventScroll: true })
    next?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }
  const nameOf = (id: string) => nets.find((n) => n.id === id)?.name ?? id

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <AccessMatrix
        state={state}
        preview={preview}
        status={status}
        exits={exits}
        newLinks={notes}
        undo={canUndo?.open ? { from: canUndo.a, to: canUndo.b, run: () => isDoubleClick() || undo!(true) } : undefined}
        onFollow={showOnMap}
        onAllow={(a, b) => {
          if (isDoubleClick()) return
          setPointed(null)
          toggle(a.id, b.id, true, { matrix: true })
        }}
        onPoint={setPointed}
        pending={setLinks.isPending}
      />

      {/* the page shows it where it was turned on; this says it */}
      <p role="status" className="sr-only">
        {exitNews}
      </p>

      {/* Side by side where the table and the map both fit, so that a box and the line it would change are in
          one view. Only the table says how wide the first one is: text next to it wraps. */}
      <div className="flex flex-wrap gap-6">
        <Card tone="sky" className="max-w-full min-w-0 flex-auto">
          <CardHeader>
            <CardTitle>Network links</CardTitle>
            <CardDescription>
              Tick a box to let peers in one network (row) open connections to peers in another (column). Replies always
              get back. Tick both directions to let either side connect; anything not ticked is dropped.
            </CardDescription>
          </CardHeader>
          <CardContent ref={linksBox}>
            {nets.length < 2 ? (
              <p className="text-sm text-muted-foreground">Add a second network to link networks together.</p>
            ) : (
              <div>
                {/* above the boxes, as the matrix may be out of view; keeps its line, so they don't move */}
                <div className="@container">
                  <p className="mb-2 min-h-[3lh] text-sm text-muted-foreground @min-[40rem]:min-h-[2lh] pointer-coarse:hidden">
                    {!preview && "Point at a box to see what it would change."}
                    {/* only what a box would do is news, not the hint that comes back after it */}
                    <span role="status">
                      {pointed &&
                        preview &&
                        [
                          `From ${nameOf(pointed[0])} to ${nameOf(pointed[1])}:`,
                          describeChanges(state, preview),
                          describeLans(state, preview),
                          describeLate(state, preview, pointed[0], pointed[1], notes),
                        ].join(" ")}
                    </span>
                  </p>
                </div>
                <div className="relative [&>[data-slot=table-container]]:scroll-pl-36">
                  <Table more aria-label="Network links" className="[&_td:first-child]:pl-0 [&_th:first-child]:pl-0">
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead scope="col" className={names}>
                          From ↓ / to →
                        </TableHead>
                        {nets.map((n) => (
                          <TableHead key={n.id} scope="col" className="text-center">
                            {n.name}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {nets.map((a, i) => (
                        <TableRow key={a.id} className="hover:bg-transparent">
                          <th scope="row" className={cn(names, "p-2 text-left align-middle wrap-anywhere")}>
                            <div className="font-medium">{a.name}</div>
                            <div className="font-mono text-xs font-normal text-muted-foreground">{a.cidr}</div>
                          </th>
                          {nets.map((b, j) => (
                            <TableCell
                              key={b.id}
                              className="text-center [&:has([role=checkbox])]:pr-2"
                              onPointerEnter={(e) =>
                                e.pointerType === "mouse" && a.id !== b.id && setPointed([a.id, b.id])
                              }
                              onPointerLeave={() => setPointed(null)}
                            >
                              {a.id === b.id ? (
                                // the same dot as in the matrix, where a dash means no access
                                <span className="text-muted-foreground">·</span>
                              ) : (
                                <Checkbox
                                  data-link={`${a.id}>${b.id}`}
                                  className="relative after:absolute after:-inset-3 after:content-['']"
                                  aria-label={`${a.name} can connect to ${b.name}`}
                                  checked={allows(state, a.id, b.id)}
                                  // not disabled, which would take the focus away from the box just ticked
                                  aria-disabled={setLinks.isPending}
                                  tabIndex={stop[0] === i && stop[1] === j ? 0 : -1}
                                  onKeyDown={(e) => moveTo(e, i, j)}
                                  onFocus={(e) => {
                                    setCursor([i, j])
                                    if (e.target.matches(":focus-visible")) setPointed([a.id, b.id])
                                  }}
                                  onBlur={() => setPointed(null)}
                                  onCheckedChange={(v) => {
                                    if (setLinks.isPending) return
                                    // not every browser focuses a box that is clicked
                                    setCursor([i, j])
                                    // done: showing how to undo it right away would only confuse
                                    setPointed(null)
                                    toggle(a.id, b.id, v === true)
                                  }}
                                />
                              )}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
            {/* below the boxes, so that they stay where they are; there from the start, for screen readers */}
            <div className="@container">
              <p role="status" className="text-sm wrap-anywhere">
                {done && !done.matrix && <span className="mt-3 block">{done.text}</span>}
              </p>
              {/* the answer of the matrix has said it */}
              {done?.matrix && <p className="mt-3 text-sm wrap-anywhere">{done.text}</p>}
              {undo && (
                <button
                  type="button"
                  className={cn(textLink, "text-sm")}
                  aria-disabled={setLinks.isPending}
                  onClick={() => {
                    if (isDoubleClick()) return
                    // back to the box, as this button goes away
                    linksBox.current?.querySelector<HTMLElement>(`[data-link="${done!.a}>${done!.b}"]`)?.focus()
                    setPointed(null)
                    undo(false)
                  }}
                >
                  Undo
                </button>
              )}
            </div>
            {reminders.size > 0 && (
              <div className="@container mt-4 border-t pt-4">
                <p role="status" className="text-sm font-medium">
                  {allInstalled ? "Every device has its new config." : "Devices that still need their new config"}
                </p>
                <p className="text-sm text-muted-foreground">
                  The server applies a link at once, but a device only learns the other network's addresses from its
                  config. Without the new one, it can't use the link. Devices not listed here need nothing new.
                </p>
                <ul className="mt-2 grid gap-3">
                  {[...reminders].map(([p, links]) => (
                    <Reminder
                      key={p.id}
                      peer={p}
                      links={links.map((l) => l.title)}
                      installed={links.every((l) => l.installed)}
                      onOpen={() =>
                        p.effective_routing === "custom" ? dialogs.open({ peer: p }) : dialogs.showConfig(p.id)
                      }
                      onInstalled={() => markDone(p)}
                      onUndo={() => unmark(p)}
                    />
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>

        <Card ref={mapCard} tone="mint" className="min-w-0 flex-[8_1_41rem]">
          <CardHeader>
            <CardTitle>Traffic paths</CardTitle>
            <CardDescription>
              Where the VPS lets traffic from each network go. A device's own AllowedIPs can leave some of it out.
              {nets.length > 1 && " Select a network to follow it."}
            </CardDescription>
          </CardHeader>
          <CardContent className="@container">
            <TrafficMap
              state={state}
              shown={followed}
              onShow={setFollowed}
              newLinks={notes}
              exits={exits}
              status={status}
              preview={
                pointed && next && preview
                  ? {
                      from: pointed[0],
                      to: pointed[1],
                      links: next,
                      noticed: preview.gained.size + preview.lost.size > 0,
                    }
                  : undefined
              }
            />
          </CardContent>
        </Card>
      </div>

      <Card tone="stone">
        <CardHeader>
          <CardTitle>Applied plan</CardTitle>
          <CardDescription>
            {/* worked out from the saved settings, not read from the host */}
            {state.dry_run
              ? "What wgdash would run on the host without dry-run mode"
              : state.last_apply.errors.length > 0
                ? "What wgdash runs on the host. The last apply had errors, so the host may differ"
                : "What wgdash runs on the host"}{" "}
            (keys redacted). WAN interface:{" "}
            <span className="font-mono text-foreground">
              {plan.data ? plan.data.wan || "(none)" : plan.isError ? "unknown" : "…"}
            </span>
          </CardDescription>
          <CardAction>
            <Button
              variant="outline"
              size="sm" // not disabled, which would take the focus away
              aria-disabled={plan.isFetching}
              onClick={() => plan.isFetching || plan.refetch()}
            >
              <RefreshCwIcon className={plan.isFetching ? "animate-spin" : ""} /> Refresh
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {plan.isError && (
            <p role="alert" className="mb-4 text-sm text-destructive-text">
              {plan.data ? "Couldn't refresh the plan, so this is an older one" : "Couldn't load the plan"}:{" "}
              {plan.error.message}. Try Refresh.
            </p>
          )}
          {plan.isPending && <p className="text-sm text-muted-foreground">Loading the plan…</p>}
          {plan.data && (
            <Tabs defaultValue="interfaces" onValueChange={keepPlace}>
              <TabsList>
                <TabsTrigger value="interfaces">Interfaces</TabsTrigger>
                <TabsTrigger value="routes">Routes &amp; rules</TabsTrigger>
                <TabsTrigger value="nft">nftables</TabsTrigger>
              </TabsList>
              <div ref={panels} className="pt-2">
                <TabsContent value="interfaces" className="grid gap-1">
                  {plan.data.interfaces.map((i) => (
                    <details key={i.iface} className="text-sm">
                      <summary className="cursor-pointer rounded-sm py-1.5 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-3">
                        {netOf(i.iface) ? `${netOf(i.iface)} · ` : ""}
                        <span className="font-mono">{i.iface}</span>
                      </summary>
                      <div className="grid gap-2 pt-1 pb-4">
                        <Code text={i.commands.join("\n")} name="commands" label="Commands" />
                        <Code text={i.conf} name="WireGuard config" />
                      </div>
                    </details>
                  ))}
                </TabsContent>
                <TabsContent value="routes">
                  <Code
                    text={plan.data.routes.join("\n")}
                    name="routes and rules"
                    label={ifaces}
                    none="# none – no site subnets or exit peers"
                  />
                </TabsContent>
                <TabsContent value="nft">
                  <Code text={plan.data.nft} name="nftables rules" label={ifaces} />
                </TabsContent>
              </div>
            </Tabs>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
