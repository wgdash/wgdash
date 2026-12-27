import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { api, type AppState, useApiMutation } from "@/lib/api"
import { noteInstalled } from "@/lib/links"

/** Notes on the server that a device has its new config for these links ("a|b"), or takes that back. */
export function useSetInstalled() {
  const qc = useQueryClient()
  const { mutate, isPending } = useApiMutation(async (v: { peer: string; links: string[]; installed: boolean }) => {
    const links = v.links.map((l) => l.split("|"))
    const res = await api<{ ok: boolean }>("PUT", `/api/peers/${v.peer}/installed`, { links, installed: v.installed })
    qc.setQueryData<AppState>(
      ["state"],
      (s) => s && { ...s, link_notes: noteInstalled(s.link_notes, v.links, v.peer, v.installed) },
    )
    return res
  })
  return {
    isPending,
    set: (peer: string, links: string[], installed: boolean) => {
      if (!isPending) mutate({ peer, links, installed }, { onError: (e) => toast.error(e.message) })
    },
  }
}
