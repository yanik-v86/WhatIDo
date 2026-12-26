'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..');

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function getDiskInfo() {
  const totalDisk = fs.statfsSync ? fs.statfsSync(ROOT_DIR) : null;
  if (totalDisk) {
    const blockSize = totalDisk.bsize || 4096;
    const total = totalDisk.blocks * blockSize;
    const free = totalDisk.bfree * blockSize;
    const used = total - free;
    return {
      total: formatBytes(total),
      total_bytes: total,
      used: formatBytes(used),
      used_bytes: used,
      free: formatBytes(free),
      free_bytes: free,
      used_pct: Math.min(100, Math.max(0, Math.round((used / total) * 100))),
    };
  }
  try {
    const { execSync } = require('child_process');
    const out = execSync('df -B1 .', { encoding: 'utf8' });
    const lines = out.trim().split('\n');
    if (lines.length > 1) {
      const parts = lines[1].split(/\s+/);
      const total = parseInt(parts[1], 10);
      const used = parseInt(parts[2], 10);
      const free = parseInt(parts[3], 10);
      return {
        total: formatBytes(total),
        total_bytes: total,
        used: formatBytes(used),
        used_bytes: used,
        free: formatBytes(free),
        free_bytes: free,
        used_pct: Math.min(100, Math.max(0, Math.round((used / total) * 100))),
      };
    }
  } catch {}
  return null;
}

let appMeta = null;
function getAppMeta() {
  if (appMeta) return appMeta;
  appMeta = { name: 'WhatIDo', version: '', commit: '', commit_date: '' };
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    if (pkg.name) appMeta.name = pkg.name;
    if (pkg.version) appMeta.version = pkg.version;
  } catch {}
  try {
    const v = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'public', 'version.json'), 'utf8'));
    appMeta.commit = v.short || v.full || '';
    appMeta.commit_date = v.date || '';
  } catch {}
  return appMeta;
}

function getDepVersion(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'node_modules', name, 'package.json'), 'utf8')).version || null;
  } catch {
    return null;
  }
}

const STACK_DEPS = ['express', 'pg', 'redis', 'sharp', 'multer', 'tar', 'helmet', 'bcrypt', '@aws-sdk/client-s3'];
let depVersions = null;
function getDepVersions() {
  if (!depVersions) {
    depVersions = {};
    for (const name of STACK_DEPS) depVersions[name] = getDepVersion(name);
  }
  return depVersions;
}

function hostOf(value) {
  if (!value) return null;
  try {
    const u = new URL(value);
    return u.port ? `${u.hostname}:${u.port}` : u.hostname;
  } catch {
    return null;
  }
}

function getRuntimeInfo() {
  const cpus = os.cpus() || [];
  const release = {};
  try {
    for (const line of fs.readFileSync('/etc/os-release', 'utf8').split('\n')) {
      const sep = line.indexOf('=');
      if (sep > 0) release[line.slice(0, sep)] = line.slice(sep + 1).replace(/^"|"$/g, '');
    }
  } catch {}
  let container = null;
  try {
    if (fs.existsSync('/.dockerenv')) container = 'Docker';
    else if (/docker|containerd|kubepods/.test(fs.readFileSync('/proc/1/cgroup', 'utf8'))) container = 'Docker';
    else if (process.env.KUBERNETES_SERVICE_HOST) container = 'Kubernetes';
  } catch {}
  return {
    container,
    os: release.PRETTY_NAME || [release.NAME, release.VERSION_ID].filter(Boolean).join(' ') || os.platform(),
    os_version: release.VERSION_ID || null,
    kernel: `${os.platform()} ${os.release()}`,
    arch: os.arch(),
    cpus: cpus.length,
    cpu_model: cpus[0] ? String(cpus[0].model || '').trim() || null : null,
    cpu_load: os.loadavg().map(v => Math.round(v * 100) / 100),
    mem_total: formatBytes(os.totalmem()),
    mem_free: formatBytes(os.freemem()),
    mem_total_bytes: os.totalmem(),
    mem_free_bytes: os.freemem(),
    uptime_s: Math.round(os.uptime()),
  };
}

async function getStackInfo(cacheStats, deps) {
  const { pool, storage, uploadsDir, photoAiUrl, photoAiHealth, readTlsInfo } = deps;
  const app = getAppMeta();
  const mem = process.memoryUsage();
  let dbVersion = null;
  try {
    const r = await pool.query('SHOW server_version');
    dbVersion = r.rows[0] ? String(r.rows[0].server_version) : null;
  } catch {}
  const remote = storage.isRemote();
  const photoAi = await photoAiHealth(2000);
  return {
    app: {
      name: app.name,
      version: app.version,
      commit: app.commit,
      commit_date: app.commit_date,
      node: process.version,
      pid: process.pid,
      uptime_s: Math.round(process.uptime()),
      rss: formatBytes(mem.rss),
      heap_used: formatBytes(mem.heapUsed),
    },
    deps: getDepVersions(),
    runtime: getRuntimeInfo(),
    database: {
      engine: 'PostgreSQL',
      version: dbVersion,
      host: hostOf(process.env.DATABASE_URL),
      pool_total: pool.totalCount,
      pool_idle: pool.idleCount,
      pool_waiting: pool.waitingCount,
    },
    cache: {
      engine: 'Redis',
      driver: (cacheStats && cacheStats.driver) || null,
      version: (cacheStats && cacheStats.version) || null,
      ready: !!(cacheStats && cacheStats.ready),
      enabled: cacheStats ? !!cacheStats.enabled : null,
      host: hostOf(process.env.REDIS_URL),
      keys: cacheStats ? cacheStats.keys : null,
      used_memory: (cacheStats && cacheStats.used_memory_human) || null,
      uptime_s: cacheStats ? cacheStats.server_uptime_s : null,
      hits: cacheStats ? cacheStats.hits : null,
      misses: cacheStats ? cacheStats.misses : null,
      fallback_ops: cacheStats ? cacheStats.fallbackOps : null,
      errors: cacheStats ? cacheStats.errors : null,
    },
    storage: {
      engine: remote ? 'S3' : 'Файловая система',
      driver: remote ? 's3' : 'local',
      endpoint: hostOf(process.env.S3_ENDPOINT),
      bucket: remote ? (process.env.S3_BUCKET || null) : null,
      region: remote ? (process.env.S3_REGION || null) : null,
      dir: remote ? null : uploadsDir,
      local_fallback: process.env.STORAGE_LOCAL_FALLBACK === '1',
      keep_local: process.env.STORAGE_KEEP_LOCAL === '1',
    },
    photo_ai: {
      engine: 'Real-ESRGAN + GFPGAN',
      host: hostOf(photoAiUrl),
      configured: !!photoAi.configured,
      reachable: !!photoAi.reachable,
      latency_ms: photoAi.latency_ms || 0,
      error: photoAi.error || null,
      ready: photoAi.ready ?? null,
      device: photoAi.device || null,
      device_name: photoAi.device_name || null,
      half: photoAi.half ?? null,
      tile: photoAi.tile ?? null,
      driver: photoAi.driver || null,
      cuda: photoAi.cuda || null,
      vram_total_mb: photoAi.vram_total_mb ?? null,
      vram_free_mb: photoAi.vram_free_mb ?? null,
      models: Array.isArray(photoAi.models) ? photoAi.models : [],
      face_models: Array.isArray(photoAi.face_models) ? photoAi.face_models : [],
      loaded: Array.isArray(photoAi.loaded) ? photoAi.loaded : [],
    },
    tls: readTlsInfo(),
  };
}

module.exports = {
  STACK_DEPS,
  get appMeta() { return appMeta; },
  get depVersions() { return depVersions; },
  formatBytes,
  getDiskInfo,
  getAppMeta,
  getDepVersion,
  getDepVersions,
  hostOf,
  getRuntimeInfo,
  getStackInfo,
};
