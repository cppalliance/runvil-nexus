#!/bin/sh
# Run as root on a dedicated Ubuntu server, in the directory with the transfer bundle.
set -eu
umask 077
cd "$(dirname "$0")"
domain=${1:?Pass the attached Lightsail IPv4 address or a configured hostname}
case "$domain" in ''|*[!a-z0-9.-]*|.*|*..*|*.) echo "Invalid domain" >&2; exit 1;; esac
[ "$(id -u)" = 0 ] || { echo "Run with sudo" >&2; exit 1; }
sha256sum -c nexus.tar.sha256
if ! docker compose version >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -q
    apt-get install -y docker.io docker-compose-v2 openssl
fi
systemctl enable --now docker
docker load --input nexus.tar
image=$(cat image.txt)
case "$image" in runvil-nexus:sha-*) ;; *) echo "Invalid image tag" >&2; exit 1;; esac
docker image inspect "$image" >/dev/null
install -d -m 700 /opt/runvil-nexus
install -m 600 compose.yaml /opt/runvil-nexus/
case "$domain" in
    *[!0-9.]*) proxy=Caddyfile ;;
    *) proxy=Caddyfile.ip ;;
esac
install -m 600 "$proxy" /opt/runvil-nexus/Caddyfile
cd /opt/runvil-nexus
if [ ! -e .env ]; then
    printf 'POSTGRES_PASSWORD=%s\nNEXUS_DOMAIN=%s\n' "$(openssl rand -hex 32)" "$domain" > .env
fi
grep -Fxq "NEXUS_DOMAIN=$domain" .env || { echo "This installation has another domain" >&2; exit 1; }
grep -v '^NEXUS_IMAGE=' .env > .env.next
printf 'NEXUS_IMAGE=%s\n' "$image" >> .env.next
mv .env.next .env
docker compose config --quiet
docker compose up -d --wait
docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile
for attempt in 1 2 3 4 5 6 7 8 9 10; do
    if docker compose exec -T caddy wget -qO- http://nexus:8080/health; then exit 0; fi
    sleep 2
done
echo "Nexus did not pass its health check." >&2
exit 1
