import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { api, type AppState, useApiMutation } from "@/lib/api"
import { noteInstalled } from "@/lib/links"

/** Notes on the server that a device has its new config for these links ("a|b"), or takes that back. */
export function useSetInstalled() {
  const qc = useQueryClient()
  // several devices can be on their way to the server at once, each one only once
  const saving = React.useRef(new Set<string>())
  const { mutateAsync, isPending } = useApiMutation(
    async (v: { peer: string; links: string[]; installed: boolean }) => {
      const links = v.links.map((l) => l.split("|"))
      const res = await api<{ ok: boolean }>("PUT", `/api/peers/${v.peer}/installed`, { links, installed: v.installed })
      qc.setQueryData<AppState>(
        ["state"],
        (s) => s && { ...s, link_notes: noteInstalled(s.link_notes, v.links, v.peer, v.installed) },
      )
      return res
    },
  )
  return {
    isPending,
    set: (peer: string, links: string[], installed: boolean) => {
      if (saving.current.has(peer)) return
      saving.current.add(peer)
      // not with the callbacks of mutate: those are only called for the last one
      mutateAsync({ peer, links, installed })
        .catch((e: Error) => toast.error(e.message))
        .finally(() => saving.current.delete(peer))
    },
  }
}
