#!/usr/bin/env bash
# Makes this Linux PC reachable as "lan" / "lan.local" from Windows PCs on the network, and lets the app
# (a normal user, no root) serve the scoreboard + panel on port 80. Run once, as root:
#   sudo bash scripts/linux/setup-lan-name.sh            # name = this PC's hostname
#   sudo bash scripts/linux/setup-lan-name.sh lan        # also renames this PC to "lan"
#
# How Windows finds the name (none of this needs the router):
#   lan.local -> mDNS (avahi-daemon answers it)
#   lan       -> LLMNR (systemd-resolved) and NetBIOS (nmbd, from samba; smbd/file sharing stays off)
# Then friends open http://lan/ in the browser and type "connect lan" in the CS2 console (port 27015).
set -euo pipefail

if [[ $EUID -ne 0 ]]; then echo "Run as root: sudo bash $0 [name]" >&2; exit 1; fi

NAME="${1:-$(hostname)}"
NAME="$(echo "$NAME" | tr '[:upper:]' '[:lower:]')"
if [[ ! "$NAME" =~ ^[a-z0-9][a-z0-9-]{0,14}$ ]]; then echo "Invalid name '$NAME' (letters, digits, '-', max 15)." >&2; exit 1; fi

step() { printf '\n==> %s\n' "$*"; }

if [[ "$(hostname)" != "$NAME" ]]; then
  step "Hostname -> $NAME"
  hostnamectl set-hostname "$NAME"
  grep -q "127.0.1.1" /etc/hosts && sed -i "s/^127\.0\.1\.1.*/127.0.1.1\t$NAME/" /etc/hosts || echo -e "127.0.1.1\t$NAME" >> /etc/hosts
fi

step "Port 80 without root (the app listens on 80 as a normal user)"
echo 'net.ipv4.ip_unprivileged_port_start=80' > /etc/sysctl.d/60-cs2-lan-host.conf
sysctl -q -p /etc/sysctl.d/60-cs2-lan-host.conf
echo "ip_unprivileged_port_start = $(cat /proc/sys/net/ipv4/ip_unprivileged_port_start)"

step "mDNS (lan.local): avahi-daemon"
command -v avahi-daemon >/dev/null || { apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq avahi-daemon; }
systemctl enable --now avahi-daemon >/dev/null
systemctl restart avahi-daemon

step "LLMNR (lan): systemd-resolved"
mkdir -p /etc/systemd/resolved.conf.d
# avahi already answers mDNS; resolved answering it too would fight over port 5353.
printf '[Resolve]\nLLMNR=yes\nMulticastDNS=no\n' > /etc/systemd/resolved.conf.d/60-cs2-lan-host.conf
systemctl restart systemd-resolved
if command -v nmcli >/dev/null; then
  # NetworkManager can turn LLMNR off per connection: allow it on the active wired/wifi connections.
  while IFS=: read -r conn type; do
    [[ "$type" == *ethernet* || "$type" == *wireless* ]] || continue
    nmcli connection modify "$conn" connection.llmnr yes && nmcli connection up "$conn" >/dev/null 2>&1 || true
  done < <(nmcli -t -f NAME,TYPE connection show --active)
fi
resolvectl status | grep -E '^Link|Protocols' || true

step "NetBIOS (lan): nmbd"
if ! command -v nmbd >/dev/null; then
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq samba
fi
# Name only: no shares. smbd (file/printer sharing) is turned off.
systemctl disable --now smbd >/dev/null 2>&1 || true
systemctl disable --now samba-ad-dc >/dev/null 2>&1 || true
if grep -qiE '^\s*netbios name' /etc/samba/smb.conf; then
  sed -i -E "s/^\s*netbios name.*/   netbios name = ${NAME^^}/I" /etc/samba/smb.conf
else
  sed -i -E "0,/^\[global\]/s//[global]\n   netbios name = ${NAME^^}/" /etc/samba/smb.conf
fi
systemctl enable --now nmbd >/dev/null
systemctl restart nmbd

if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then
  step "Firewall (ufw): web page, CS2 and name lookups"
  ufw allow 80/tcp comment 'PixelLan Host page' >/dev/null
  ufw allow 27015 comment 'CS2 server' >/dev/null
  ufw allow 27020/udp comment 'CS2 SourceTV' >/dev/null
  ufw allow 5353/udp comment 'mDNS lan.local' >/dev/null
  ufw allow 5355 comment 'LLMNR lan' >/dev/null
  ufw allow 137:138/udp comment 'NetBIOS lan' >/dev/null
  ufw status | sed -n '1,40p'
fi

IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<NF;i++) if($i=="src") print $(i+1)}')"
step "Done. This PC: $NAME ($IP)"
cat <<EOF
Restart the app (systemctl --user restart cs2-lan-host) so it takes port 80.
On a friend's Windows PC:
  browser:      $NAME/        (the trailing "/" keeps Chrome/Edge from searching the word)
                or http://$NAME.local/
  CS2 console:  connect $NAME
Check from Windows (cmd):  ping $NAME   and   ping $NAME.local
EOF
