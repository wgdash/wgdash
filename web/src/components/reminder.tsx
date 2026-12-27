import * as React from "react"

import { textLink } from "@/components/traffic-map"
import { Button } from "@/components/ui/button"
import type { Peer } from "@/lib/api"
import { cn } from "@/lib/utils"

/** A device that needs its new config, or that was just marked as having it. */
export function Reminder({
  peer,
  links,
  installed,
  onOpen,
  onInstalled,
  onUndo,
}: {
  peer: Peer
  /** What it needs the config for, where the place does not say it. */
  links?: string[]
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
          {links?.join(", ")}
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
