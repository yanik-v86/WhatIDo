#!/bin/sh
set -e

CERT_DIR=/app/certs

# Имя или IP из CERT_HOSTNAMES попадает в SAN как DNS: или IP: соответственно.
# Числовой адрес распознаётся по четырём точкам, поэтому 10.0.0.5 станет IP:, а
# whatido.local — DNS:. Первое значение становится CN.
cert_san_type() {
    case "$1" in
        *.*.*.*) printf 'IP:%s' "$1" ;;
        *) printf 'DNS:%s' "$1" ;;
    esac
}

if [ ! -f "$CERT_DIR/cert.pem" ] || [ ! -f "$CERT_DIR/key.pem" ]; then
    mkdir -p "$CERT_DIR"

    CERT_CN="whatido.local"
    SAN="DNS:localhost,IP:127.0.0.1"

    i=100
    while [ "$i" -le 200 ]; do
        SAN="$SAN,IP:192.168.88.$i"
        i=$((i + 1))
    done

    FIRST_HOST=1
    OLD_IFS=$IFS
    IFS=','
    for host in ${CERT_HOSTNAMES:-}; do
        host=$(printf '%s' "$host" | tr -d '[:space:]')
        [ -n "$host" ] || continue
        if [ "$FIRST_HOST" = "1" ]; then
            CERT_CN="$host"
            FIRST_HOST=0
        fi
        SAN="$SAN,$(cert_san_type "$host")"
    done
    IFS=$OLD_IFS

    # basicConstraints CA:TRUE обязателен, чтобы Windows и Chrome приняли сертификат
    # в хранилище корневых: без него корневой сертификат считается недействительным.
    openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
        -keyout "$CERT_DIR/key.pem" -out "$CERT_DIR/cert.pem" \
        -subj "/O=WhatIDo/CN=$CERT_CN" \
        -addext "subjectAltName=$SAN" \
        -addext "basicConstraints=critical,CA:TRUE" \
        -addext "keyUsage=critical,digitalSignature,keyEncipherment,keyCertSign"

    echo "TLS: сертификат создан — CN=$CERT_CN, SAN=$SAN"
else
    echo "TLS: сертификат уже существует, генерация пропущена (CERT_HOSTNAMES применится только после удаления certs/cert.pem)"
fi

exec "$@"
