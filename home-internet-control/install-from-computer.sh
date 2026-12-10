#!/bin/sh
set -eu
cd "$(dirname "$0")"

if [ ! -f /etc/openwrt_release ] || ! command -v fw4 >/dev/null; then
	printf '%s\n' HOME_UNSUPPORTED
	exit 1
fi

if ! command -v openssl >/dev/null || ! python3 -c 'import ssl; from http.server import ThreadingHTTPServer' >/dev/null 2>&1; then
	printf '%s\n' HOME_DEPENDENCIES
	if command -v apk >/dev/null; then
		apk update && apk add python3 openssl-util
	elif command -v opkg >/dev/null; then
		opkg update && opkg install python3 openssl-util
	else
		exit 1
	fi
fi

flows="$(nft -j list table inet fw4)"
case "$flows" in
	*'"flowtable"'*) printf '%s\n' HOME_OFFLOADING; exit 1 ;;
esac

sh install-openwrt.sh

lan_ip="$(ubus call network.interface.lan status | jsonfilter -e '@["ipv4-address"][0].address')"
attempt=0
until nft list table inet home_internet_control >/dev/null 2>&1 &&
	ubus call service list '{"name":"home-internet"}' | grep -q '"running": true'; do
	attempt=$((attempt + 1))
	if [ "$attempt" -ge 10 ]; then
		logread -e home-internet
		exit 1
	fi
	sleep 1
done
printf 'HOME_ADDRESS=%s\n' "$lan_ip"
printf 'HOME_CA='
openssl x509 -in /etc/home-internet/phone-ca.crt -outform DER | openssl base64 -A
printf '\n'
