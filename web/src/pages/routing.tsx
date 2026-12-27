import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { CheckIcon, RefreshCwIcon } from "lucide-react"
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
  describeStep,
  doneKey,
  type Links,
  noteLink,
  notesOn,
  setWay,
  stillLate,
  waiting,
} from "@/lib/links"
import { AccessMatrix, behindNames, type Reminders } from "@/components/access-matrix"
import { usePeerDialogs } from "@/components/peer-dialog"
import { Reminder } from "@/components/reminder"
import { type ExitSwitch, textLink, TrafficMap } from "@/components/traffic-map"
import { atOnce, changes, describeAway, describeChanges, describeLans, describeLate, withLinks } from "@/lib/access"
import { stepFrom, tabStop } from "@/lib/grid"
import { useSetInstalled } from "@/lib/installed"
import { useRestingMouse } from "@/lib/resting-mouse"
import { ruleNames } from "@/lib/rule-names"
import { cn } from "@/lib/utils"

/** The first column of the links: it stays in view when the table scrolls sideways. */
const names = cn("sticky left-0 z-10 max-sm:max-w-32", behindNames, "before:bg-tint-sky")

/** Commands or a config, with what they are and a button that copies them. */
function Code({
  text,
  name,
  label = name,
  none,
  about,
}: {
  text: string
  name: string
  label?: string
  none?: string
  /** What a line is about, shown beside it. It is not part of the text that is copied. */
  about?: (line: string) => string
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <div className="flex min-h-8 items-center justify-between gap-3 text-sm text-muted-foreground">
        <p className="min-w-0 wrap-anywhere">{label}</p>
        {text && (
          <CopyButton text={text} label={`Copy ${name}`} title={`Copy ${name}`} size="icon-sm" variant="ghost" />
        )}
      </div>
      <pre className="overflow-x-auto rounded-lg bg-sunk p-3 font-mono text-xs leading-relaxed whitespace-pre outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {text && about ? (
          <span className="grid w-max min-w-full grid-cols-[fit-content(14rem)_1fr] gap-x-4">
            {text.split("\n").map((line, i) => (
              <React.Fragment key={i}>
                <span className="font-sans wrap-anywhere whitespace-normal text-muted-foreground select-none">
                  {about(line)}
                </span>
                <span>{line || " "}</span>
              </React.Fragment>
            ))}
          </span>
        ) : (
          text || none
        )}
      </pre>
    </div>
  )
}

/**
 * Stays as tall as it got, for as long as it is as wide. At the end of the page, getting smaller would move
 * everything above it, and with it what someone points at.
 */
function Steady(props: React.ComponentProps<"div">) {
  const box = React.useRef<HTMLDivElement>(null)
  const tallest = React.useRef({ width: 0, height: 0 })
  React.useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    if (el.offsetWidth !== tallest.current.width) {
      el.style.minHeight = ""
      tallest.current = { width: el.offsetWidth, height: 0 }
    }
    if (el.offsetHeight <= tallest.current.height) return
    tallest.current.height = el.offsetHeight
    el.style.minHeight = `${el.offsetHeight}px`
  })
  return <div ref={box} {...props} />
}

export function RoutingPage({ state, status }: { state: AppState; status?: Status }) {
  const nets = state.networks
  const qc = useQueryClient()
  // The server can't see which config a device runs, so what it notes on a new link stays until someone here
  // says that the device has its new one.
  const notes = React.useMemo(() => notesOn(state, state.link_notes), [state])
  const dialogs = usePeerDialogs()
  // device by device, as one new config is enough for all its links: only for links that still exist
  // Devices marked as installed keep their row until a link changes: the next row would otherwise move under
  // the pointer, where a double-click marks it too.
  const late = [...waiting(state.peers, notes)].flatMap(([key, ids]) => [...ids].map((id) => doneKey(key, id)))
  const [kept, setKept] = React.useState<string[]>([])
  if (late.some((k) => !kept.includes(k))) setKept([...new Set([...kept, ...late])])
  const reminders: Reminders = new Map()
  for (const key of notes) {
    const [a, b, done] = key.split("|")
    const [from, to] = [a, b].map((id) => nets.find((n) => n.id === id))
    if (done || !from || !to) continue
    const { title } = describeLink(state, from, to)
    for (const p of state.peers) {
      const mine = doneKey(key, p.id)
      const installed = notes.includes(mine) && kept.includes(mine)
      if (installed || late.includes(mine)) reminders.set(p, [...(reminders.get(p) ?? []), { key, title, installed }])
    }
  }
  const allInstalled = [...reminders.values()].flat().every((l) => l.installed)
  const linksBox = React.useRef<HTMLDivElement>(null)
  // Undo comes where the button was that it takes back, and the other way round: the second click of a
  // double-click must not land on it
  const changedAt = React.useRef(-Infinity)
  const isDoubleClick = () => performance.now() - changedAt.current < 500
  const installs = useSetInstalled()
  /** One new config is enough for all the links of a device. */
  const markInstalled = (p: Peer, installed: boolean) =>
    installs.set(p.id, reminders.get(p)?.map((l) => l.key) ?? [], installed)
  const setLinks = useApiMutation(
    async (v: { next: Links; isNew: string[]; undoing: boolean; onSaved: () => void }) => {
      const { next, isNew, undoing, onSaved } = v
      const res = await api<MutationResult>("PUT", "/api/links", { ...next, undo: undoing })
      // show it right away: the next click builds on these links, so it must not see the old ones. All of it at
      // once: a link without who reaches whom, or without its notes, would say the wrong thing for a moment
      onSaved()
      qc.setQueryData<AppState>(
        ["state"],
        (s) =>
          s && {
            ...withLinks(s, next),
            link_notes: isNew.length ? noteLink(s.link_notes, isNew[0], isNew[1]) : s.link_notes,
          },
      )
      return res
    },
  )
  // A link changes who can reach whom, so say what just changed and keep it one click from undone. It is
  // said below the boxes, and in the answer of the matrix: a message on top would hide some of them.
  const [done, setDone] = React.useState<{
    a: string
    b: string
    open: boolean
    undone: boolean
    matrix: boolean
    /** Who can connect, as if every device had its config. */
    who: string
    title: string
    did: ReturnType<typeof changes>
    /** From before the change, for the names of those it is about. */
    before: AppState
    /** Who was there then. Later news of that would be read out again and again. */
    status?: Status
    notes: string[]
  }>()
  const toggle = (a: string, b: string, open: boolean, { undoing = false, matrix = false } = {}) => {
    const from = nets.find((n) => n.id === a)
    const to = nets.find((n) => n.id === b)
    if (!from || !to || setLinks.isPending) return
    // not the state from when it was offered: undoing one box must keep what changed since
    const now = qc.getQueryData<AppState>(["state"]) ?? state
    const next = setWay(now, a, b, open)
    const { description } = describeLink(next, from, to)
    const title = describeStep(next, from, to)
    // only the first way between two networks changes the configs of their devices
    const isNew = open && !undoing && !allows(now, b, a) ? [a, b] : []
    const notes = notesOn(next, isNew.length ? noteLink(now.link_notes, a, b) : now.link_notes)
    // with names: on a phone, the matrix that shows it may be out of view
    const did = changes(now, next)
    const who = did.gained.size || did.lost.size ? describeChanges(now, did, true) : description
    const onSaved = () => {
      changedAt.current = performance.now()
      setKept([])
      setFollowed(a)
      setDone({ a, b, open, undone: undoing, matrix, who, title, did, before: now, status, notes })
    }
    setLinks.mutate({ next, isNew, undoing, onSaved }, { onError: (e) => toast.error(e.message) })
  }
  // worked out anew each time: it must not name a device that has got its config since
  const describeDone = (d: NonNullable<typeof done>) => {
    const { a, b, open, matrix, who, title, did, before, notes: noted } = d
    // the page learns of the change a moment after it is done
    const waiting = open ? stillLate(before.peers, allows(state, a, b) ? notes : noted, a, b) : []
    const soon = atOnce(did, waiting)
    // the list below names the devices that have to wait, so this is for the others
    const already = waiting.length > 0 ? (soon.gained.size > 0 ? describeChanges(before, soon, true) : "") : who
    // nothing said it before on a touch screen, where no one can point at a box
    const lansFirst = open && !matrix && matchMedia("(pointer: coarse)").matches
    const lans = describeLans(before, did, true, waiting, lansFirst)
    // the link is there, but that is not all it takes
    const away = open && already && describeAway(before, soon, d.status)
    return (lansFirst ? [lans, `${title}.`, already, away] : [`${title}.`, already, away, lans])
      .filter(Boolean)
      .join(" ")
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
  // says so for a moment, as the plan is often the same as before
  const [refreshed, setRefreshed] = React.useState(false)
  React.useEffect(() => {
    if (!refreshed) return
    const t = setTimeout(() => setRefreshed(false), 2500)
    return () => clearTimeout(t)
  }, [refreshed])
  const refresh = async () => {
    if (plan.isFetching) return
    setRefreshed(false)
    setRefreshed((await plan.refetch()).isSuccess)
  }
  // a shorter tab must not pull the page, and the tabs with it, away from the mouse
  const panels = React.useRef<HTMLDivElement>(null)
  const keepPlace = () => {
    const box = panels.current?.getBoundingClientRect()
    if (box) panels.current!.style.minHeight = `${Math.max(0, Math.min(box.height, innerHeight - box.top))}px`
  }
  // the commands know interfaces, the rest of the page knows networks
  const netOf = (iface: string) => nets.find((n) => n.iface === iface)?.name
  const about = (line: string) => ruleNames(line, nets, plan.data?.wan ?? "")
  const ifaces = nets.map((n) => `${n.iface} is ${n.name}`).join(", ")
  // The network the map follows. A link that changes puts its network there, so the new line is seen.
  const [followed, setFollowed] = React.useState<string | null>(null)

  const mapCard = React.useRef<HTMLDivElement>(null)
  const mouse = useRestingMouse()
  const showOnMap = (network: string) => {
    setFollowed(network)
    // a box or another network that comes to lie under the mouse must not take the map over
    mouse.rest()
    setPointed(null)
    // the list of networks or the select, whichever is there at this width
    const picker = [...(mapCard.current?.querySelectorAll<HTMLElement>("[data-from] input, button[data-from]") ?? [])]
      .filter((el) => el.closest("[data-from]")!.getBoundingClientRect().width > 0)
      .find((el) => el.tagName === "BUTTON" || el.closest<HTMLElement>("[data-from]")!.dataset.from === network)
    picker?.focus({ preventScroll: true })
    mapCard.current?.scrollIntoView({ block: "start" })
  }

  // The box under the pointer or the keyboard focus, as [from, to]. The matrix and the map show what it would do.
  const [pointed, setPointed] = React.useState<[string, string] | null>(null)
  // Tab moves on from what a resting mouse shows: a control that is only there for that must not get the focus
  React.useEffect(() => {
    if (!pointed) return
    const onKey = (e: KeyboardEvent) => e.key === "Tab" && setPointed(null)
    addEventListener("keydown", onKey, true)
    return () => removeEventListener("keydown", onKey, true)
  }, [pointed])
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
        reminders={reminders}
        onInstalled={markInstalled}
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
                <div className="relative [&>[data-slot=table-container]]:scroll-pr-6 [&>[data-slot=table-container]]:scroll-pl-36">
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
                              onPointerEnter={(e) => a.id !== b.id && mouse.points(e) && setPointed([a.id, b.id])}
                              onPointerMove={(e) => a.id !== b.id && mouse.wakes(e) && setPointed([a.id, b.id])}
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
                {done && !done.matrix && <span className="mt-3 block">{describeDone(done)}</span>}
              </p>
              {/* the answer of the matrix has said it */}
              {done?.matrix && <p className="mt-3 text-sm wrap-anywhere">{describeDone(done)}</p>}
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
            {/* Below the boxes and Undo: however long it gets, it must not push away what someone points at. */}
            {nets.length > 1 && (
              <Steady className="@container mt-3 text-sm text-muted-foreground pointer-coarse:hidden">
                <p className="wrap-anywhere">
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
              </Steady>
            )}
            {reminders.size > 0 && (
              <div className="@container mt-4 border-t pt-4">
                <p role="status" className="text-sm font-medium">
                  {allInstalled
                    ? "All these devices are marked as installed."
                    : "Devices that still need their new config"}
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
                      onInstalled={() => markInstalled(p, true)}
                      onUndo={() => markInstalled(p, false)}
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
              mouse={mouse}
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
              onClick={() => void refresh()}
            >
              {refreshed ? (
                <CheckIcon className="text-success-text" />
              ) : (
                <RefreshCwIcon className={plan.isFetching ? "animate-spin" : ""} />
              )}
              {/* both in one place, so that the button keeps its width */}
              <span className="grid text-left">
                <span className={cn("col-start-1 row-start-1", refreshed && "invisible")}>Refresh</span>
                <span className={cn("col-start-1 row-start-1", !refreshed && "invisible")}>Up to date</span>
              </span>
            </Button>
            <span role="status" className="sr-only">
              {refreshed && "The plan is up to date."}
            </span>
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
                    about={about}
                    none="# none – no site subnets or exit peers"
                  />
                </TabsContent>
                <TabsContent value="nft">
                  <Code text={plan.data.nft} name="nftables rules" label={ifaces} about={about} />
                </TabsContent>
              </div>
            </Tabs>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
