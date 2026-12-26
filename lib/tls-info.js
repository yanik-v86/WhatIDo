'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CERT_DIR = path.join(__dirname, '..', 'certs');
const CERT_FILE = path.join(CERT_DIR, 'cert.pem');
const KEY_FILE = path.join(CERT_DIR, 'key.pem');
const ROOT_CA_FILE = path.join(CERT_DIR, 'root-ca.pem');
const DEFAULT_HTTP_PORT = 3003;
const DEFAULT_HTTPS_PORT = 3443;

function certPaths(certDir = CERT_DIR) {
  return {
    dir: certDir,
    cert: path.join(certDir, 'cert.pem'),
    key: path.join(certDir, 'key.pem'),
    rootCa: path.join(certDir, 'root-ca.pem'),
  };
}

function parseCertSan(raw) {
  return String(raw || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .map(s => {
      const m = /^(DNS|IP Address|IP|email|URI)\s*:\s*(.+)$/i.exec(s);
      if (!m) return null;
      return { type: /^ip/i.test(m[1]) ? 'IP' : m[1].toUpperCase(), value: m[2].trim() };
    })
    .filter(Boolean);
}

function readTlsInfo(options = {}) {
  const {
    certDir = CERT_DIR,
    httpPort = process.env.PORT || DEFAULT_HTTP_PORT,
    httpsPort = process.env.HTTPS_PORT || DEFAULT_HTTPS_PORT,
  } = options;
  const files = certPaths(certDir);
  const certFile = files.cert;
  const rootFile = files.rootCa;
  const base = {
    enabled: false,
    https_port: httpsPort,
    http_port: httpPort,
    cert_path: 'certs/cert.pem',
    cert_url: '/certs/cert.pem',
    root_ca_url: '/certs/root-ca.pem',
    package_url: '/api/setup/tls-package',
    cert_found: fs.existsSync(certFile),
    key_found: fs.existsSync(files.key),
    root_ca_found: fs.existsSync(rootFile),
    root_ca: null,
    subject: null,
    issuer: null,
    self_signed: null,
    is_ca: null,
    valid_from: null,
    valid_to: null,
    valid_from_iso: null,
    valid_to_iso: null,
    days_left: null,
    fingerprint_sha256: null,
    san: [],
    san_count: 0,
    reason: null,
  };
  if (base.root_ca_found) {
    try {
      const rc = new crypto.X509Certificate(fs.readFileSync(rootFile));
      base.root_ca = {
        subject: rc.subject,
        issuer: rc.issuer,
        is_ca: !!rc.ca,
        valid_from: rc.validFrom,
        valid_to: rc.validTo,
        valid_from_iso: rc.validFromDate ? rc.validFromDate.toISOString() : null,
        valid_to_iso: rc.validToDate ? rc.validToDate.toISOString() : null,
        days_left: rc.validToDate ? Math.round((rc.validToDate.getTime() - Date.now()) / 86400000) : null,
        fingerprint_sha256: rc.fingerprint256,
      };
    } catch (err) {
      base.root_ca = { error: err.message };
    }
  }
  if (!base.cert_found) {
    base.reason = 'Файл certs/cert.pem не найден — HTTPS отключён, приложение отвечает только по HTTP';
    return base;
  }
  try {
    const cert = new crypto.X509Certificate(fs.readFileSync(certFile));
    const san = parseCertSan(cert.subjectAltName);
    return {
      ...base,
      enabled: true,
      subject: cert.subject,
      issuer: cert.issuer,
      self_signed: cert.issuer === cert.subject,
      is_ca: !!cert.ca,
      valid_from: cert.validFrom,
      valid_to: cert.validTo,
      valid_from_iso: cert.validFromDate ? cert.validFromDate.toISOString() : null,
      valid_to_iso: cert.validToDate ? cert.validToDate.toISOString() : null,
      days_left: cert.validToDate ? Math.round((cert.validToDate.getTime() - Date.now()) / 86400000) : null,
      fingerprint_sha256: cert.fingerprint256,
      san,
      san_count: san.length,
    };
  } catch (err) {
    base.reason = 'Не удалось разобрать сертификат: ' + err.message;
    return base;
  }
}

function tlsPackageReadme(tls, root) {
  const oneLine = v => String(v || '—').replace(/\s*\n\s*/g, ', ');
  const sanAll = tls.san.map(s => `${s.type}:${s.value}`);
  const san = sanAll.slice(0, 24).join(', ') || '—';
  const sanTail = sanAll.length > 24 ? ` … и ещё ${sanAll.length - 24} (полный список — в серверном сертификате)` : '';
  const hasRoot = !!(root && root.fingerprint_sha256);
  const lines = [
    'WhatIDo — сертификаты для HTTPS',
    '',
    'Приложение работает по HTTPS. Чтобы браузер не показывал предупреждение, корневой',
    'сертификат WhatIDo добавляется в «Доверенные корневые центры сертификации» на',
    'клиентских машинах — вручную или через групповые политики. Серверный сертификат',
    'подписан этим корневым, поэтому в доверенные его добавлять не нужно.',
    '',
    'Файлы в архиве',
  ];
  if (hasRoot) {
    lines.push(
      '  whatido-root-ca.cer           КОРНЕВОЙ сертификат (DER) — его добавляют в доверенные / GPO',
      '  whatido-root-ca.pem           тот же корневой сертификат (PEM)',
      '  whatido-server.pem            серверный сертификат — для диагностики, устанавливать не нужно',
    );
  } else {
    lines.push(
      '  whatido-cert.cer              сертификат (DER) — для установки',
      '  whatido-cert.pem              тот же сертификат (PEM)',
    );
  }
  lines.push(
    '  install-cert.cmd              установка корневого сертификата в один клик на этом ПК',
    '  install-whatido-cert.ps1      установка скриптом PowerShell, с параметрами',
    '  README.txt                    этот файл',
    '',
    'Групповые политики (домен) — один раз для всех машин',
    '  1. Разверните whatido-root-ca.cer через GPO:',
    '     Computer Configuration → Policies → Windows Settings → Security Settings →',
    '     Public Key Policies → Trusted Root Certification Authorities → Import.',
    '  2. На клиентах выполните gpupdate /force (или перезагрузите их).',
    '  3. Полностью закройте и снова откройте браузер.',
    '  4. Если в политике раньше был старый самоподписанный сертификат WhatIDo,',
    '     удалите его из политики: он больше не используется.',
    '',
    'Установка на одном компьютере',
    '  1. Распакуйте архив в обычную папку (не запускайте из ZIP).',
    '  2. Дважды кликните install-cert.cmd — Windows запросит права администратора.',
    '  3. Дождитесь сообщения «Проверка цепочки: сертификат доверенный».',
    '  4. Полностью закройте браузер и откройте https://<адрес>:3443.',
    '',
    'Важно',
    '  • Открывайте HTTPS-порт 3443. На HTTP-порту 3003 предупреждение «Не защищено»',
    '    останется всегда: там нет шифрования.',
    '  • Серверный сертификат действует на адреса ниже. Если открыть приложение по',
    '    другому имени/IP, добавьте его в CERT_HOSTNAMES в .env и пересоздайте серверный',
    '    сертификат. Корневой сертификат при этом менять и заново раздавать не нужно.',
  );
  if (!hasRoot) {
    lines.push('  • В этом архиве нет отдельного корневого CA: используется старый самоподписанный сертификат.');
  }
  lines.push(
    '',
    `Серверный сертификат: ${oneLine(tls.subject)}`,
    `Издатель:             ${oneLine(tls.issuer)}`,
    `Действует до:         ${tls.valid_to || '—'}`,
    `Адреса (${tls.san_count}): ${san}${sanTail}`,
    `Отпечаток SHA-256:    ${tls.fingerprint_sha256 || '—'}`,
  );
  if (hasRoot) {
    lines.push(
      `Корневой CA:          ${oneLine(root.subject)}`,
      `Корневой действует до: ${root.valid_to || '—'}`,
      `Отпечаток корневого SHA-256: ${root.fingerprint_sha256 || '—'}`,
    );
  }
  lines.push(
    '',
    'Удаление корневого сертификата на этом ПК: install-cert.cmd -Uninstall',
    '',
  );
  return lines.join('\n');
}

function sendCertFile(res, file, downloadName, missingMessage) {
  if (fs.existsSync(file)) {
    res.download(file, downloadName);
  } else {
    res.status(404).send(missingMessage);
  }
}

function registerTlsRoutes(app, options = {}) {
  const files = certPaths(options.certDir);
  app.get('/certs/cert.pem', (req, res) => {
    sendCertFile(res, files.cert, 'cert.pem', 'Certificate not found');
  });
  app.get('/certs/root-ca.pem', (req, res) => {
    sendCertFile(res, files.rootCa, 'whatido-root-ca.pem', 'Root CA not found');
  });
}

module.exports = {
  CERT_DIR,
  CERT_FILE,
  KEY_FILE,
  ROOT_CA_FILE,
  certPaths,
  parseCertSan,
  readTlsInfo,
  tlsPackageReadme,
  registerTlsRoutes,
};
