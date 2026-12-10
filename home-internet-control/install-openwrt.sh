#!/bin/sh
set -eu
umask 077

source_dir="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
state=/etc/home-internet
app=/usr/lib/home-internet

[ "$(id -u)" = 0 ] && [ -f /etc/openwrt_release ] || {
	echo 'Run this script as root on an OpenWrt router.' >&2
	exit 1
}
for tool in python3 nft ubus ip openssl jsonfilter; do
	command -v "$tool" >/dev/null || {
		echo "Missing dependency: $tool" >&2
		exit 1
	}
done
python3 -c 'import ssl, secrets; from http.server import ThreadingHTTPServer'
lan_ip="$(ubus call network.interface.lan status | jsonfilter -e '@["ipv4-address"][0].address')"
[ -n "$lan_ip" ] || {
	echo 'The OpenWrt lan interface must have an IPv4 address.' >&2
	exit 1
}
flows="$(nft -j list table inet fw4)"
case "$flows" in
	*'"flowtable"'*) echo 'Disable software and hardware flow offloading in OpenWrt first.' >&2; exit 1 ;;
esac
nft -c -f - <<'EOF'
add table inet home_internet_probe
add chain inet home_internet_probe guard { type filter hook forward priority -10; policy accept; }
add rule inet home_internet_probe guard iifname "br-lan" oifname { "eth0" } ether saddr { 02:00:00:00:00:01 } counter drop
delete table inet home_internet_probe
EOF

mkdir -p "$state" "$app/web"
chmod 700 "$state" "$app"
cp "$source_dir/control.py" "$app/control.py"
[ ! -f "$source_dir/familynito_content.py" ] || cp "$source_dir/familynito_content.py" "$app/familynito_content.py"
for file in index.html app.js style.css; do
	cp "$source_dir/web/$file" "$app/web/$file"
done
cp "$source_dir/home-internet.init" /etc/init.d/home-internet
chmod 755 /etc/init.d/home-internet

if [ ! -s "$state/phone-ca.crt" ] || [ ! -s "$state/phone-ca.key" ]; then
	openssl req -x509 -newkey rsa:3072 -nodes -days 1825 \
		-subj '/CN=Home Internet Local CA' \
		-addext 'keyUsage=critical,keyCertSign,cRLSign' \
		-addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
		-keyout "$state/phone-ca.key" -out "$state/phone-ca.crt"
fi

work="$(mktemp -d "$state/tls.XXXXXX")"
trap 'rm -f "$work/csr" "$work/key" "$work/crt" "$work/ext"; rmdir "$work"' EXIT
cat > "$work/ext" <<EOF
subjectAltName=IP:$lan_ip
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
EOF
openssl req -new -newkey rsa:2048 -nodes -subj /CN=Home-Internet -keyout "$work/key" -out "$work/csr"
openssl x509 -req -in "$work/csr" -CA "$state/phone-ca.crt" -CAkey "$state/phone-ca.key" \
	-CAcreateserial -days 365 -extfile "$work/ext" -out "$work/crt"
mv -f "$work/key" "$state/server.key"
mv -f "$work/crt" "$state/server.crt"

if [ ! -f "$state/admin.json" ]; then
	python3 "$app/control.py" setup
fi
/etc/init.d/home-internet enable
/etc/init.d/home-internet restart
printf '\nOpen https://%s:8443/ after trusting the local CA on the owner phone.\n' "$lan_ip"
openssl x509 -in "$state/phone-ca.crt" -noout -fingerprint -sha256
