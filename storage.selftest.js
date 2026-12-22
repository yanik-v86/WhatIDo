const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createStorage } = require('./storage');

let failed = 0;
function ok(label, cond, extra) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra !== undefined && !cond ? ' -> ' + JSON.stringify(extra) : ''}`);
  if (!cond) failed++;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whatido-storage-'));
const NAME = 'photo.jpg';
const BODY = 'hello-storage';
const FILE = path.join(tmp, NAME);
const KEY = NAME;

let headStatus = 404;
let headSize = BODY.length;
const calls = [];
function resetCalls() { calls.length = 0; }
function count(method) { return calls.filter(c => c.startsWith(method)).length; }

function writeLocal() {
  fs.writeFileSync(FILE, BODY);
  return fs.statSync(FILE).size;
}

const server = http.createServer((req, res) => {
  calls.push(`${req.method} ${req.url}`);
  if (req.method === 'HEAD') {
    if (headStatus === 404) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/xml');
      res.end();
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Length', String(headSize));
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('ETag', '"deadbeef"');
    res.end();
    return;
  }
  if (req.method === 'PUT') {
    req.resume();
    req.on('end', () => {
      res.statusCode = 200;
      res.setHeader('ETag', '"deadbeef"');
      res.end();
    });
    return;
  }
  if (req.method === 'GET') {
    res.statusCode = 200;
    res.setHeader('Content-Length', String(BODY.length));
    res.setHeader('Content-Type', 'image/jpeg');
    res.end(BODY);
    return;
  }
  res.statusCode = 400;
  res.end();
});

function makeStorage(extra) {
  return createStorage({
    driver: 's3',
    dir: tmp,
    prefix: '',
    region: 'us-east-1',
    forcePathStyle: true,
    bucket: 'test-bucket',
    accessKey: 'test',
    secretKey: 'test',
    endpoint: `http://127.0.0.1:${server.address().port}`,
    ...extra,
  });
}

async function run() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  const fallback = makeStorage({ localFallback: true, keepLocal: false });
  const fallbackKeep = makeStorage({ localFallback: true, keepLocal: true });
  const noFallback = makeStorage({ localFallback: false, keepLocal: false });
  const local = createStorage({ driver: 'local', dir: tmp });

  writeLocal();

  headStatus = 404;
  resetCalls();
  const info = await fallback.head(KEY);
  ok('head при localFallback отдаёт локальный файл', info && info.size === BODY.length, info);
  ok('head при localFallback не ходит в S3', count('HEAD') === 0, calls);

  resetCalls();
  const remote = await fallback.headRemote(KEY);
  ok('headRemote игнорирует локальный файл (объекта нет -> null)', remote === null, remote);
  ok('headRemote спрашивает S3', count('HEAD') === 1, calls);

  resetCalls();
  const stream = await fallback.getStream(KEY);
  ok('getStream согласован с head: читает локальный файл', stream && stream.contentLength === BODY.length, stream && stream.contentLength);
  ok('getStream не ходит в S3', count('GET') === 0, calls);
  ok('sizeOf по локальному файлу', (await fallback.sizeOf(KEY)) === BODY.length);
  ok('exists по локальному файлу', (await fallback.exists(KEY)) === true);

  writeLocal();
  headStatus = 404;
  resetCalls();
  const persisted = await fallbackKeep.persist(KEY, FILE);
  ok('persist возвращает true', persisted === true);
  ok('persist загружает объект, а не удаляет файл по локальной пробе', count('PUT') === 1, calls);
  ok('persist с keepLocal оставляет локальный файл', fs.existsSync(FILE));

  writeLocal();
  headStatus = 404;
  resetCalls();
  await fallback.persist(KEY, FILE);
  ok('persist с keepLocal=false удаляет локальный файл только после загрузки', count('PUT') === 1 && !fs.existsSync(FILE), calls);

  writeLocal();
  headStatus = 200;
  headSize = BODY.length;
  resetCalls();
  await fallback.persist(KEY, FILE);
  ok('persist не грузит повторно, если объект в S3 совпадает по размеру', count('PUT') === 0, calls);
  ok('persist после дубликата удаляет локальный файл', !fs.existsSync(FILE));

  writeLocal();
  headStatus = 200;
  headSize = BODY.length + 5;
  resetCalls();
  await fallback.persist(KEY, FILE);
  ok('persist грузит заново, если размер в S3 не совпал', count('PUT') === 1, calls);

  writeLocal();
  headStatus = 200;
  headSize = BODY.length + 5;
  resetCalls();
  const targetHead = await noFallback.head(KEY);
  ok('storage с localFallback:false не отвечает по локальному файлу',
    targetHead && targetHead.size === headSize && targetHead.etag === 'deadbeef', targetHead);
  ok('storage с localFallback:false ходит в S3 (как target в migrate-to-s3)', count('HEAD') === 1, calls);

  writeLocal();
  resetCalls();
  const localHead = await local.head(KEY);
  ok('локальный драйвер: head отдаёт файл', localHead && localHead.size === BODY.length, localHead);
  ok('локальный драйвер: headRemote отдаёт файл', (await local.headRemote(KEY)).size === BODY.length);
  const localPersist = await local.persist(KEY, FILE);
  ok('локальный драйвер: persist не трогает файл', localPersist === true && fs.existsSync(FILE));
  ok('локальный драйвер: в S3 не ходит', count('HEAD') === 0 && count('PUT') === 0, calls);

  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failed ? `\n${failed} проверок провалено` : '\nSTORAGE SELFTEST OK');
  process.exit(failed ? 1 : 0);
}

run().catch(err => {
  console.error(err);
  try { server.close(); } catch {}
  process.exit(1);
});
