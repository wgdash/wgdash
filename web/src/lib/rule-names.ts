/** The names after iifname, oifname or dev in a rule: one, or a set in braces. */
function matched(rule: string, key: string): { not: boolean; ifaces: string[] } | undefined {
  const m = rule.match(new RegExp(`(?:^|\\s)${key} (!= )?(?:\\{([^}]*)\\}|"?([\\w.-]+)"?)`))
  if (!m) return
  const ifaces = (m[2] ?? m[3]).split(",").map((s) => s.trim().replaceAll('"', ""))
  return { not: !!m[1], ifaces }
}

/**
 * What a line of the plan is about, in the names the rest of the page uses: "office → lab" for an nftables
 * rule, "office" for a route. Nothing for lines without an interface.
 */
export function ruleNames(rule: string, nets: { iface: string; name: string }[], wan: string): string {
  const say = (m: ReturnType<typeof matched>) => {
    if (!m) return ""
    const every = nets.length > 1 && nets.every((n) => m.ifaces.includes(n.iface))
    if (m.not) return every ? "outside" : "elsewhere"
    const others = m.ifaces.filter((i) => !every || !nets.some((n) => n.iface === i))
    return [
      ...(every ? ["any network"] : []),
      ...others.map((i) => (i === wan ? "internet" : (nets.find((n) => n.iface === i)?.name ?? i))),
    ].join(", ")
  }
  const [from, to] = [say(matched(rule, "iifname")), say(matched(rule, "oifname"))]
  if (from || to) return [from, "→", to].filter(Boolean).join(" ")
  return say(matched(rule, "dev"))
}
