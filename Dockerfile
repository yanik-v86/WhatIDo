FROM node:22-alpine
ENV TZ=Europe/Moscow
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY . .
RUN mkdir -p uploads certs
ARG GIT_COMMIT=""
ARG GIT_COMMIT_DATE=""
RUN node -e "require('fs').writeFileSync('public/version.json', JSON.stringify({ full: process.env.GIT_COMMIT || '', short: (process.env.GIT_COMMIT || '').slice(0, 7), date: process.env.GIT_COMMIT_DATE || '' }, null, 2))"
RUN set -e; \
    V="v$(cut -d. -f1-2 /etc/alpine-release)"; \
    try_repo() { \
      printf "%s/%s/main\n%s/%s/community\n" "$1" "$V" "$1" "$V" > /etc/apk/repositories; \
      echo "Trying apk mirror: $1"; \
      timeout 45 apk add --no-cache --timeout 20 openssl; \
    }; \
    if ! try_repo "https://dl-cdn.alpinelinux.org/alpine" && \
       ! try_repo "https://mirrors.edge.kernel.org/alpine" && \
       ! try_repo "http://mirrors.edge.kernel.org/alpine"; then \
      echo "apk failed on all mirrors (HTTPS and HTTP). Diagnostics:"; \
      echo "-- date:"; date; \
      echo "-- resolv.conf:"; cat /etc/resolv.conf; \
      echo "-- proxy env:"; env | grep -i proxy || echo none; \
      wget -qO- --timeout=15 https://mirrors.edge.kernel.org/alpine/$V/main/x86_64/APKINDEX.tar.gz >/dev/null && echo "https probe: ok" || echo "https probe: fail"; \
      wget -qO- --timeout=15 http://mirrors.edge.kernel.org/alpine/$V/main/x86_64/APKINDEX.tar.gz >/dev/null && echo "http probe: ok" || echo "http probe: fail"; \
      exit 1; \
    fi && \
        openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
    -keyout certs/key.pem -out certs/cert.pem \
    -subj "/CN=whatido.local" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:192.168.88.100,IP:192.168.88.101,IP:192.168.88.102,IP:192.168.88.103,IP:192.168.88.104,IP:192.168.88.105,IP:192.168.88.106,IP:192.168.88.107,IP:192.168.88.108,IP:192.168.88.109,IP:192.168.88.110,IP:192.168.88.111,IP:192.168.88.112,IP:192.168.88.113,IP:192.168.88.114,IP:192.168.88.115,IP:192.168.88.116,IP:192.168.88.117,IP:192.168.88.118,IP:192.168.88.119,IP:192.168.88.120,IP:192.168.88.121,IP:192.168.88.122,IP:192.168.88.123,IP:192.168.88.124,IP:192.168.88.125,IP:192.168.88.126,IP:192.168.88.127,IP:192.168.88.128,IP:192.168.88.129,IP:192.168.88.130,IP:192.168.88.131,IP:192.168.88.132,IP:192.168.88.133,IP:192.168.88.134,IP:192.168.88.135,IP:192.168.88.136,IP:192.168.88.137,IP:192.168.88.138,IP:192.168.88.139,IP:192.168.88.140,IP:192.168.88.141,IP:192.168.88.142,IP:192.168.88.143,IP:192.168.88.144,IP:192.168.88.145,IP:192.168.88.146,IP:192.168.88.147,IP:192.168.88.148,IP:192.168.88.149,IP:192.168.88.150,IP:192.168.88.151,IP:192.168.88.152,IP:192.168.88.153,IP:192.168.88.154,IP:192.168.88.155,IP:192.168.88.156,IP:192.168.88.157,IP:192.168.88.158,IP:192.168.88.159,IP:192.168.88.160,IP:192.168.88.161,IP:192.168.88.162,IP:192.168.88.163,IP:192.168.88.164,IP:192.168.88.165,IP:192.168.88.166,IP:192.168.88.167,IP:192.168.88.168,IP:192.168.88.169,IP:192.168.88.170,IP:192.168.88.171,IP:192.168.88.172,IP:192.168.88.173,IP:192.168.88.174,IP:192.168.88.175,IP:192.168.88.176,IP:192.168.88.177,IP:192.168.88.178,IP:192.168.88.179,IP:192.168.88.180,IP:192.168.88.181,IP:192.168.88.182,IP:192.168.88.183,IP:192.168.88.184,IP:192.168.88.185,IP:192.168.88.186,IP:192.168.88.187,IP:192.168.88.188,IP:192.168.88.189,IP:192.168.88.190,IP:192.168.88.191,IP:192.168.88.192,IP:192.168.88.193,IP:192.168.88.194,IP:192.168.88.195,IP:192.168.88.196,IP:192.168.88.197,IP:192.168.88.198,IP:192.168.88.199,IP:192.168.88.200"
EXPOSE 3003 3443
CMD ["node", "server.js"]