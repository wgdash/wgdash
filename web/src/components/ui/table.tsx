import * as React from "react"

import { cn } from "@/lib/utils"

/** Shades the right edge as long as more columns follow. The cut can fall between two of them, where nothing shows it. */
function MoreColumns({ of }: { of: React.RefObject<HTMLDivElement | null> }) {
  const [more, setMore] = React.useState(false)
  React.useEffect(() => {
    const box = of.current
    if (!box) return
    const look = () => setMore(box.scrollWidth - box.clientWidth - box.scrollLeft > 1)
    const ro = new ResizeObserver(look)
    ro.observe(box)
    if (box.firstElementChild) ro.observe(box.firstElementChild)
    box.addEventListener("scroll", look, { passive: true })
    return () => {
      ro.disconnect()
      box.removeEventListener("scroll", look)
    }
  }, [of])
  return (
    <div
      aria-hidden
      data-more={more || undefined}
      className="pointer-events-none absolute inset-y-0 right-0 z-20 w-6 bg-linear-to-l from-foreground/15 to-transparent opacity-0 transition-opacity data-more:opacity-100"
    />
  )
}

/** With `more`, inside something positioned, the table shows when it goes on to the right. */
function Table({ className, more, ...props }: React.ComponentProps<"table"> & { more?: boolean }) {
  const box = React.useRef<HTMLDivElement>(null)
  return (
    <>
      <div ref={box} data-slot="table-container" className="relative w-full overflow-x-auto">
        <table data-slot="table" className={cn("w-full caption-bottom text-sm", className)} {...props} />
      </div>
      {more && <MoreColumns of={box} />}
    </>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b [&_tr]:border-foreground/[0.07]", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" className={cn("[&_tr:last-child]:border-0", className)} {...props} />
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b border-foreground/[0.07] transition-colors hover:bg-background/60 data-[state=selected]:bg-background/80",
        className,
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-muted-foreground [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn("p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0", className)}
      {...props}
    />
  )
}

export { Table, TableHeader, TableBody, TableHead, TableRow, TableCell }
