<div align="center">

<img src="docs/logo.svg" width="96" height="96" alt="wgdash logo">

<h1>wgdash</h1>

<p>WireGuard server and router for a VPS: one Go binary with an embedded web dashboard.</p>

<p>
<a href="https://github.com/wgdash/wgdash/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/wgdash/wgdash?sort=semver&color=22c55e"></a>
<a href="https://github.com/wgdash/wgdash/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/wgdash/wgdash/actions/workflows/ci.yml/badge.svg?branch=main"></a>
<a href="go.mod"><img alt="Go version" src="https://img.shields.io/github/go-mod/go-version/wgdash/wgdash?color=7c5ce6"></a>
<a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/wgdash/wgdash?color=7c5ce6"></a>
</p>

<p><a href="#install">Install</a> · <a href="#concepts">Concepts</a> · <a href="#recipes">Recipes</a> · <a href="#dashboard-access">Access</a> · <a href="#operations">Operations</a> · <a href="#reference">Reference</a> · <a href="#troubleshooting">Troubleshooting</a> · <a href="#internals">Internals</a> · <a href="CONTRIBUTING.md">Contributing</a></p>

</div>

<img alt="Demo: a peer is added, its QR code is shown, the access matrix lists who reaches whom, and the peers table shows who is connected" src="docs/hero.webp" width="100%">

- **Networks:** any number, each with its own interface, IPv4 and optional IPv6 subnet, and UDP port.
- **Egress per network:** VPS NAT, an exit peer, or none.
- **Links between networks:** default deny, opened per direction.
- **Site-to-site:** LANs behind peers are routed and pushed to every peer that can reach them.
- **Public addresses:** 1:1 IPv4 passthrough and routed IPv6 prefixes without NAT.
- **Client setup:** QR code, `.conf`, a Linux script, or a RouterOS 7 script.
- **Host changes are visible:** the dashboard shows every command and nftables rule it generates.

It drives `ip`, `wg` and `nft` directly. No Docker, database or wg-quick on the server.

<details>
<summary>Screenshots</summary>

| | |
|---|---|
| ![Peers](docs/peers.png) | ![Peers, dark theme](docs/peers-dark.png) |
| ![Routing: access matrix, network links, traffic paths](docs/routing.png) | ![Peer form](docs/add-peer.png) |
| ![Peer roles](docs/roles.png) | ![Network scenarios](docs/scenarios.png) |
| ![MikroTik script](docs/mikrotik.png) | ![Activity](docs/activity.png) |
| ![Security](docs/security.png) | ![Host](docs/host.png) |

</details>

## Install

Requirements: root on a VPS with systemd, Linux 5.6 or newer, amd64 or arm64. The installer supports `apt` (Debian, Ubuntu) and `dnf` (Fedora, RHEL and derivatives).

```bash
curl -fsSL https://github.com/wgdash/wgdash/releases/latest/download/install.sh | sudo bash -s -- --endpoint vpn.example.com
```

`--endpoint` is the hostname or IP address clients connect to. The installer:

1. downloads the latest release and verifies it against `SHA256SUMS`;
2. installs `wireguard-tools`, `nftables` and `iproute2` if they are missing, and enables IP forwarding;
3. installs `/usr/local/bin/wgdash` and a sandboxed systemd unit, and starts it;
4. prints the generated admin password and the UDP port to open in the provider's firewall.

The first network uses `wg0`, UDP 51820 and `10.8.0.0/24`. If one of them is taken, the next free value is used and printed. Existing WireGuard interfaces are not touched.

The dashboard listens on `127.0.0.1:8080` on the VPS. Open it through an SSH tunnel:

```bash
ssh -L 8080:127.0.0.1:8080 root@your-vps
```

Go to `http://localhost:8080`, sign in, add a peer, then enable two-factor codes or a passkey under **Security**. The tunnel works whatever access settings you choose later.

<details>
<summary>Install from a tarball or from source</summary>

From a [release tarball](https://github.com/wgdash/wgdash/releases/latest):

```bash
tar xzf wgdash-linux-amd64.tar.gz && cd wgdash-amd64
sudo ./install.sh --endpoint vpn.example.com
```

From source (Go 1.26+, Node 22+), then install the tarball as above:

```bash
git clone https://github.com/wgdash/wgdash.git && cd wgdash
make dist    # dist/wgdash-linux-{amd64,arm64}.tar.gz, SHA256SUMS, install.sh
scp dist/wgdash-linux-amd64.tar.gz root@your-vps:
```

</details>

## Concepts

### Network

One WireGuard interface with a subnet, a UDP port and an egress:

| Egress | Internet traffic of its peers |
|---|---|
| **VPS NAT** | Leaves through the VPS, masqueraded. |
| **Exit peer** | Leaves through a peer of that network. Dropped while that peer is down. |
| **None** | Dropped. |

**Isolate peers** blocks traffic between the peers of a network, and to the LANs behind them.

### Link

Networks can't reach each other until you link them under **Routing → Network links**. A link has a direction: *A → B* lets A open connections to B, and B can only reply. A link covers the LANs behind the peers of the target network.

A new link changes the AllowedIPs of split-tunnel peers, and of masquerading gateways, in both networks. The Routing page lists the devices that need their new config until you mark them as installed. wgdash can't see which config a device runs.

**Routing → Access matrix** shows the result per peer: who can open connections to whom, how each peer reaches the internet, and what the internet can reach.

### Peer

| Setting | Effect |
|---|---|
| **Full tunnel** | AllowedIPs `0.0.0.0/0, ::/0`. |
| **Split tunnel** | AllowedIPs computed from what the peer can reach, plus any you add. |
| **Custom** | AllowedIPs as entered. |
| **Allow internet via VPN** off | nftables drops the peer's internet traffic. VPN destinations stay reachable, and full tunnel becomes split tunnel. |
| **LAN behind this peer** | Subnets routed to the peer. **Masquerade (NAT)**, the default, works for any device in that LAN. **Routed** keeps the real source addresses and needs the peer to be the LAN's gateway, or a route back to the VPN subnets on that gateway. |
| **Forward the VPS public IPv4** | DNAT and SNAT 1:1 between a public address of the VPS and the peer. Ports the VPS listens on stay on the VPS; add more under **Settings → Public addresses**. |
| **Routed public prefixes** | Prefixes routed to the VPS go to the peer without NAT, with inbound traffic allowed. An on-link prefix would need an NDP proxy, which wgdash doesn't provide; it warns about that case. |

Public addresses need VPS NAT egress and full tunnel, so that replies go back through the VPS.

Inbound traffic from the internet reaches only peers with a public address.

## Recipes

The **Networks** page has shortcuts for a home router with the VPS's static IP, for bridged LANs without internet, and for both together.

| Goal | Setup |
|---|---|
| VPN with internet through the VPS | Egress **VPS NAT**, peers on **Full tunnel**. |
| Private resources only | Peers on **Split tunnel**. |
| Internet through your home line | New network, home box as a peer, egress **Exit peer** → that peer. Run its config with `wg-quick`; it contains the forwarding and NAT rules. Other peers use **Full tunnel**. |
| Reach an office or home LAN | Add its router as a peer and list the subnets under **LAN behind this peer**. |
| Static IP for a home router | Peer in a VPS NAT network with the forwarded IPv4 and the routed prefixes. Delegate the prefixes on the router. |
| Bridge LANs without internet | Network with egress **None**, one peer per site with its LAN subnets. |
| Static IP and bridged sites in one network | VPS NAT network, **Allow internet via VPN** off for the site peers. |
| Servers without internet, reachable by clients | Network *servers* with egress **None**, link *clients → servers*. |
| Guests that can't see each other | **Isolate peers** on their network. |
| Devices you can reach, but not the other way round | **Isolate peers** on their network, your device in another one, link *yours → theirs* only. |
| One router in two networks | One peer per network, each with its own interface name and listen port. |

### MikroTik

The **MikroTik** tab of the config dialog generates a script for RouterOS 7.1 or newer, and an undo script.

| Mode | Internet of the LAN | Use |
|---|---|---|
| **Test** | IPv4 stays on the ISP. Replies to connections from the VPS go back through it. | First step for a peer with a public address. |
| **Full** | Goes through the VPS for the subnets you list; the others keep the ISP. | Static IP for the LAN, or for a single VLAN. |
| **Site** | Unchanged. Only VPN networks use the tunnel. | Bridging LANs. Doesn't set up public addresses. |
| **Regular WAN** | Goes through the tunnel, which joins your WAN interface list. Your own firewall, NAT and port-forward rules apply. | Tunnel as the uplink, with failover between ISPs. |

- Objects are tagged `comment="wgdash <iface>"`. The script removes its own objects first, so it can be run again.
- **Test** and **Full** add their own routing table and rules after yours and leave existing objects alone. Private ranges stay on the `main` table.
- **Test** and **Full** drop new connections from the VPS, except port forwards (`dst-nat … in-interface=<iface>`), an optional DMZ host and VPN peers. Inbound IPv6 to the LAN is opt-in.
- In **Regular WAN**, use the address list `wgdash-<iface>-public` as `dst-address-list` in your dst-nat rules instead of the ISP's address. An option keeps connections that arrive on the ISP's address working.
- **Subnets that use the VPS for internet** moves a subnet's internet traffic. **LAN behind this peer** controls what VPN peers can reach. They are independent.

Run `/export file=before-wgdash` on the router first, and start with **Test**.

## Dashboard access

`WGDASH_BIND` is always served, over plain HTTP if it is a loopback address. **Security**, or `wgdash access`, adds listeners without a restart:

| Access | Additional listeners |
|---|---|
| `local` (default) | None. |
| `vpn` | The server address of each network, for example `10.8.0.1:8080`, reachable only through the tunnels. |
| `public` | Port 443 on all addresses. Needs built-in HTTPS. |

### Built-in HTTPS

| Mode | Certificate |
|---|---|
| `self` | Self-signed, on every address except loopback. Compare the SHA-256 fingerprint with the one under **Security** or from `wgdash https`. Replaced before it expires and when a network is added. |
| `auto` | Let's Encrypt for the endpoint hostname, on port 443, so it needs access `public`. The hostname must resolve to the VPS. Failed requests are repeated every 15 minutes, and **Security** shows the error. Selecting it accepts the [Subscriber Agreement](https://letsencrypt.org/repository/). |
| `off` | None. Fine for the SSH tunnel and VPN peers, whose traffic is already encrypted. |

- With `auto`, port 443 serves the self-signed certificate for requests by IP address and until the first certificate is issued. VPN addresses stay on plain HTTP.
- HTTPS listeners redirect plain HTTP on the same port.
- Enabling HTTPS ends all sessions. Only the page that enabled it stays signed in, and only on localhost.
- Disabling HTTPS, or switching from `self` to `auto`, asks for the password.
- `auto` sends HSTS with `max-age=86400`. After you disable it, browsers that used the hostname refuse plain HTTP on it for up to a day. The IP address and the SSH tunnel keep working.
- A change that fails is rolled back, including the listeners.

Behind your own TLS proxy, set `WGDASH_SECURE_COOKIE=1` and `WGDASH_TRUSTED_PROXIES=127.0.0.1`. Without the second one, allowed networks reject every request from the proxy.

### Sign-in

- **Two-factor codes:** TOTP with eight one-time recovery codes.
- **Passkeys:** need HTTPS or `http://localhost`, and are bound to the hostname they were created on. With one registered, password sign-in can be disabled.
- **Allowed networks:** requests from other addresses get a 403 before the sign-in page. Loopback is always allowed, and a list that excludes your current address is rejected.
- **Rate limit:** 10 attempts in 5 minutes per IPv4 address or IPv6 /64, and 100 from all internet addresses together. The shared limit skips passkeys, private addresses (loopback, VPN peers), and addresses that signed in before.

## Host protection

The **Host** tab is optional, and every change asks for the password.

- **Host firewall:** an nftables `input` chain with `policy drop`. It accepts SSH (the ports in the `sshd` configuration), WireGuard, the dashboard's listeners, ping and the ports you list. Forwarded traffic is not affected. It runs next to ufw, firewalld or Docker, so a port must be open in both.
- **SSH rate limit:** 10 new connections a minute per address, not counting the tunnels. Needs the host firewall.
- **VPN peers may reach every service:** the host firewall accepts everything from the tunnels.
- **Kernel hardening:** ignores ICMP redirects and source routing, sends no redirects, enables SYN cookies.
- **Audit:** checks SSH sign-in, brute-force protection, security updates, a pending restart, the service sandbox and the dashboard's sign-in. It prints commands and changes nothing.

Rules that would cut off your current connection to the dashboard are rejected. From the console, `sudo wgdash firewall off` removes them.

## Operations

### Update

```bash
sudo wgdash update     # download, verify, replace the binary, restart
wgdash update -check   # report only; exit code 10 if there is an update
```

Tunnels stay up during an update. The dashboard checks GitHub every 12 hours and shows the release notes; it never installs anything. `WGDASH_UPDATE_CHECK=0` disables the check.

Run the installer again when the [release notes](CHANGELOG.md) mention the systemd unit or sysctl settings, which `wgdash update` doesn't change.

### Backup

```bash
sudo wgdash backup > wgdash-backup.json     # WGDASH_BACKUP_PASSPHRASE encrypts it
sudo wgdash restore wgdash-backup.json && sudo systemctl reload wgdash
```

Also available under **Settings → Backup and restore**. A backup holds networks, peers, links, keys, the endpoint, WAN interface, default DNS and the ports kept on the VPS. It doesn't hold sign-in, access, HTTPS or **Host** settings; a restore leaves those as they are and replaces everything else. Without a passphrase, the private keys are in plain text.

### Uninstall

```bash
curl -fsSL https://github.com/wgdash/wgdash/releases/latest/download/install.sh | sudo bash -s -- --uninstall
```

Removes the service, binary, interfaces, routes, rules and nftables table. `--purge` also deletes `/var/lib/wgdash` and `/etc/default/wgdash`. IP forwarding stays on until the next reboot, and the installed packages stay.

## Reference

### Installer options

| Option | Meaning |
|---|---|
| `--endpoint HOST` | Hostname or IP address clients connect to. |
| `--bind ADDR` | Dashboard listen address, first install only. Default `127.0.0.1:8080`. |
| `--https auto\|self` | [Built-in HTTPS](#built-in-https). |
| `--version vX.Y.Z` | Install this release instead of the latest. |
| `--download` | Download the release even if a binary is next to the script. |
| `--uninstall` | Remove wgdash. With `--purge`, also its state, keys and settings. |

### Commands

| Command | Effect |
|---|---|
| `wgdash serve [-bind ADDR]` | Apply the state and run the dashboard. `SIGHUP` applies again. |
| `wgdash init` | Create the state; print interface, UDP port and subnet. |
| `wgdash apply` | Apply the state to the host. |
| `wgdash down` | Remove every interface, route, rule and table wgdash created. |
| `wgdash peer-conf NAME` | Print a peer's client config, by name or ID. |
| `wgdash set-endpoint HOST` | Set the endpoint. |
| `wgdash set-password [-stdin]` | Set the admin password. |
| `wgdash reset-login` | Remove two-factor codes, passkeys and allowed networks, enable password sign-in, end all sessions. |
| `wgdash https [off\|self\|auto]` | Set or show built-in HTTPS and the certificate. |
| `wgdash access [local\|vpn\|public]` | Set or show where the dashboard listens. |
| `wgdash tls-fingerprint` | Print the SHA-256 fingerprint of the self-signed certificate. |
| `wgdash firewall on\|off\|status` | Host firewall. |
| `wgdash update [-check] [-force]` | Install the latest release. `-force` also reinstalls the current one. |
| `wgdash backup`, `wgdash restore FILE` | See [Backup](#backup). |
| `wgdash version` | Print the version. |

Changes made by a command take effect on the running service without a restart. After `wgdash restore`, reload it.

### Environment

Set in `/etc/default/wgdash`, then run `sudo systemctl restart wgdash`.

| Variable | Default | Meaning |
|---|---|---|
| `WGDASH_BIND` | `127.0.0.1:8080` | Address that is always served. |
| `WGDASH_TLS` | off | `self` or `auto`. Used until HTTPS is set in the dashboard or with `wgdash https`. |
| `WGDASH_TRUSTED_PROXIES` | none | Proxies whose `X-Forwarded-For` is trusted. |
| `WGDASH_SECURE_COOKIE` | off | `1` if a proxy serves the dashboard over HTTPS. |
| `WGDASH_UPDATE_CHECK` | on | `0` disables the release check. |
| `WGDASH_STATE` | `/var/lib/wgdash/state.json` | State file. |
| `WGDASH_RUN_DIR` | `/run/wgdash` | Generated WireGuard configs. |
| `WGDASH_DRY_RUN` | off | `1` never touches the host. |

`WGDASH_BACKUP_PASSPHRASE` is read by `wgdash backup` and `wgdash restore` from their own environment.

### Files

| Path | Content |
|---|---|
| `/var/lib/wgdash/state.json` | Configuration, private keys and sign-in settings. Mode 0600. |
| `/var/lib/wgdash/connections.json` | Connection log. |
| `/var/lib/wgdash/signins.json` | Sign-in log. |
| `/var/lib/wgdash/tls-cert.pem`, `tls-key.pem` | Self-signed certificate. |
| `/var/lib/wgdash/acme/` | Let's Encrypt account and certificates. |
| `/run/wgdash/*.conf` | Generated server configs. |
| `/etc/default/wgdash` | Environment of the service. |

## Troubleshooting

Start with `journalctl -u wgdash -n 50` and **Routing → Applied plan**.

**A peer never connects.** Check that the network's UDP port is open in the provider's firewall and that the endpoint resolves to the VPS. Then enable **Activity → Log settings → Log refused handshakes** and try again:

| Refusal | Cause |
|---|---|
| Unknown key | The client's key is not a peer here. Import its config again, or check whether the peer was deleted and created again. |
| Wrong server key | The client config has another server's public key. |
| From an address it may not use | A subnet is missing under **LAN behind this peer**. |
| `fe80::` source | The device's own IPv6 housekeeping. Harmless. |

Refusals come from WireGuard's kernel debug messages, so the kernel needs `CONFIG_DYNAMIC_DEBUG`. Debian and Ubuntu kernels have it.

**Peers connect, but nothing is forwarded.** Another firewall (ufw, firewalld, Docker) drops forwarded packets. An accept in wgdash's chain can't override a drop in another one. For ufw:

```bash
sudo ufw route allow in on wg0
sudo ufw allow 51820/udp
```

**`wg0: cannot create the interface … not managed by wgdash`.** Another tool owns that interface. Stop it (`sudo systemctl disable --now wg-quick@wg0`) and apply again, or change the interface name, port and subnet under **Networks**.

**The Linux script doesn't connect.** Check `sudo wg show` and `sudo journalctl -u 'wg-quick@*' -n 30`. A tunnel without a handshake means that the endpoint is unreachable over UDP or the clock is wrong. For *Already set up in …*, enter that interface name in the **Linux** tab. For `resolvconf` errors, turn off **Use the VPN's DNS**.

**Locked out.** `sudo wgdash set-password` sets a new password. `sudo wgdash reset-login` removes two-factor codes, passkeys and allowed networks. `sudo wgdash firewall off` removes the host firewall.

## Internals

**State.** Every change is validated against the whole state, written atomically, then applied. The service applies the state on start.

**Interfaces.** Created with `ip link add … type wireguard` and the alias `wgdash-managed`. Interfaces without that alias are never modified. `wg syncconf` updates peers without dropping sessions.

**Routes.** Site subnets go into `main` with `proto 177`; only routes with that tag are flushed.

**Exit peers.** The network with index N gets table `51800+N` with a default route through its interface, and three `ip rule`s from priority `20000+10N`:

1. traffic from the exit peer itself uses `main`;
2. `main` with `suppress_prefixlength 0`, so that more specific routes win;
3. everything else from the subnet uses the network's table.

If the exit peer is down, the traffic is dropped. It never falls back to the VPS.

**nftables.** One table, `inet wgdash`, replaced atomically on each apply: forwarding policy, DNAT and SNAT for public IPv4, masquerading, MSS clamping and the host firewall. Ports kept on the VPS are `return` rules before the DNAT. Public prefixes are never masqueraded.

**Connection log.** Compares `wg show` every 10 seconds. Keeps 1,000 events by default, configurable from 100 to 10,000. Logging refused handshakes switches on WireGuard's dynamic debug messages and reads them from the kernel journal; it is switched off again with the option and when the service stops.

**Sessions.** HMAC-signed cookies (`HttpOnly`, `SameSite=Strict`), valid for 12 hours. Requests that change something need a custom header against CSRF. A password change ends all sessions.

**Secrets.** Two-factor secrets, recovery-code hashes and passkey public keys stay in the state file and are never sent to the browser. Generated client keys are stored, so that configs can be shown again. To keep a private key off the VPS, enter the device's own **public key** when you create the peer. WebAuthn verification is implemented in [internal/auth/webauthn.go](internal/auth/webauthn.go).

**Sandbox.** The unit runs with a reduced capability set and a read-only file system, so the dashboard can't update itself.

## Development

```bash
make web/node_modules
WGDASH_DRY_RUN=1 WGDASH_STATE=./dev-state.json go run ./cmd/wgdash set-password
make dev    # API in dry-run mode on :8080, Vite on http://localhost:5173
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the layout, checks, conventions and release process.

## License

[MIT](LICENSE)
