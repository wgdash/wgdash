import { describe, expect, it } from "vitest"

import { ruleNames } from "@/lib/rule-names"

describe("ruleNames", () => {
  const nets = [
    { iface: "wg0", name: "default" },
    { iface: "wg1", name: "office" },
  ]
  const say = (rule: string) => ruleNames(rule, nets, "eth0")

  it("names both sides of a firewall rule", () => {
    expect(say('    iifname "wg0" oifname "wg1" accept')).toBe("default → office")
    expect(say('    iifname "wg1" oifname "eth0" accept')).toBe("office → internet")
    expect(say('    iifname "eth0" oifname "wg0" ip6 daddr { 2001:db8::/56 } accept')).toBe("internet → default")
  })
  it("sums up sets of interfaces", () => {
    expect(say('    iifname "eth0" oifname { "wg0", "wg1" } drop')).toBe("internet → any network")
    expect(say('    iifname "wg1" oifname != { "wg0", "wg1" } drop')).toBe("office → outside")
    expect(say('    iifname { "eth0", "wg0", "wg1" } ip daddr 203.0.113.10 dnat ip to 10.8.0.3')).toBe(
      "any network, internet →",
    )
  })
  it("names one side if the rule has only one", () => {
    expect(say('    oifname "eth0" ip saddr { 10.8.0.0/24 } masquerade')).toBe("→ internet")
    expect(say("ip -4 route replace 192.168.20.0/24 dev wg1 proto 177")).toBe("office")
  })
  it("leaves out lines that are about no interface, and keeps unknown ones as they are", () => {
    expect(say("    ct state invalid drop")).toBe("")
    expect(say("ip -4 rule add from 10.42.0.2/32 lookup main priority 20020")).toBe("")
    expect(say('    iifname "wg9" oifname "wg0" drop')).toBe("wg9 → default")
  })
})
