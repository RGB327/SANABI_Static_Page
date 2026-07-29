import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const root = path.dirname(fileURLToPath(import.meta.url));
const guestbookPath = path.join(root, "guestbook.json");
const visitsPath = path.join(root, "visits.json");
const adminConfigPath = path.join(root, "admin-config.json");
const shareMode = process.argv[2] === "share";
const host = shareMode ? "0.0.0.0" : "127.0.0.1";
const preferredPort = Number(process.env.SANABI_PORT || 8080);
const maximumPort = preferredPort + 20;
let port = preferredPort;
let guestbookQueue = Promise.resolve();
let visitQueue = Promise.resolve();
let adminConfigQueue = Promise.resolve();
const adminSessions = new Map();
const loginAttempts = new Map();
const adminSessionLifetime = 8 * 60 * 60 * 1000;
const defaultAdminConfig = createPasswordRecord("1234");
const koreanDateFormatter = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

const noCacheHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

const blockedStaticFiles = new Set([
  "guestbook.json",
  "guestbook.json.tmp",
  "visits.json",
  "visits.json.tmp",
  "admin-config.json",
  "admin-config.json.tmp",
  "server.mjs",
]);

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8", ...noCacheHeaders });
  response.end(JSON.stringify(payload));
}

function normalizeIp(value = "") {
  if (value === "::1") return "127.0.0.1";
  return value.replace(/^::ffff:/, "") || "알 수 없음";
}

function detectDevice(headers) {
  const mobileHint = headers["sec-ch-ua-mobile"];
  if (mobileHint === "?1") return "모바일";
  if (mobileHint === "?0") return "PC";
  const userAgent = String(headers["user-agent"] || "");
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(userAgent) ? "모바일" : "PC";
}

function getKoreanDateKey(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "invalid-date";
  const parts = Object.fromEntries(koreanDateFormatter.formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function normalizeVisitEntries(entries) {
  const grouped = new Map();
  for (const entry of entries) {
    if (!entry || typeof entry.ip !== "string" || typeof entry.time !== "string") continue;
    const dateKey = entry.dateKey || getKoreanDateKey(entry.time);
    const key = `${entry.ip}|${dateKey}`;
    const count = Number.isSafeInteger(entry.count) && entry.count > 0 ? entry.count : 1;
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, { ...entry, dateKey, count, firstTime: entry.firstTime || entry.time });
      continue;
    }
    existing.count += count;
    if (new Date(entry.time).getTime() > new Date(existing.time).getTime()) {
      existing.time = entry.time;
      existing.path = entry.path;
      existing.device = entry.device || existing.device;
    }
    if (new Date(entry.firstTime || entry.time).getTime() < new Date(existing.firstTime).getTime()) {
      existing.firstTime = entry.firstTime || entry.time;
    }
  }
  return [...grouped.values()].sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
}

function createPasswordRecord(password) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

async function readAdminConfig() {
  try {
    const content = await readFile(adminConfigPath, "utf8");
    if (!content.trim()) return defaultAdminConfig;
    const parsed = JSON.parse(content);
    if (typeof parsed.salt === "string" && typeof parsed.hash === "string") return parsed;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return defaultAdminConfig;
}

async function saveAdminConfig(config) {
  const temporaryPath = `${adminConfigPath}.tmp`;
  adminConfigQueue = adminConfigQueue.catch(() => undefined).then(async () => {
    await writeFile(temporaryPath, JSON.stringify(config, null, 2), "utf8");
    await rename(temporaryPath, adminConfigPath);
  });
  await adminConfigQueue;
}

async function verifyAdminPassword(password) {
  const config = await readAdminConfig();
  const expected = Buffer.from(config.hash, "hex");
  const actual = scryptSync(password, config.salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function parseCookies(request) {
  const result = {};
  for (const part of (request.headers.cookie || "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    result[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return result;
}

function getAdminSession(request) {
  const token = parseCookies(request).sanabi_admin;
  if (!token) return null;
  const expiresAt = adminSessions.get(token);
  if (!expiresAt || expiresAt <= Date.now()) {
    adminSessions.delete(token);
    return null;
  }
  return token;
}

function setAdminCookie(response, token, maxAge = Math.floor(adminSessionLifetime / 1000)) {
  response.setHeader("Set-Cookie", `sanabi_admin=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`);
}

function hashVisitorToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function getVisitorOwnerHash(request) {
  const token = parseCookies(request).sanabi_visitor;
  return /^[a-f0-9]{64}$/i.test(token || "") ? hashVisitorToken(token) : "";
}

function getOrCreateVisitorOwnerHash(request, response) {
  const existingToken = parseCookies(request).sanabi_visitor;
  const token = /^[a-f0-9]{64}$/i.test(existingToken || "") ? existingToken : randomBytes(32).toString("hex");
  if (token !== existingToken) {
    response.setHeader("Set-Cookie", `sanabi_visitor=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  }
  return hashVisitorToken(token);
}

function ownersMatch(storedHash, requestHash) {
  if (!/^[a-f0-9]{64}$/i.test(storedHash || "") || !/^[a-f0-9]{64}$/i.test(requestHash || "")) return false;
  return timingSafeEqual(Buffer.from(storedHash, "hex"), Buffer.from(requestHash, "hex"));
}

function toPublicGuestbookEntry(entry, requestOwnerHash) {
  const { ip, ownerHash, ...publicEntry } = entry;
  return { ...publicEntry, canEdit: ownersMatch(ownerHash, requestOwnerHash) };
}

function getLoginAttempt(ip) {
  const current = loginAttempts.get(ip);
  if (!current || current.resetAt <= Date.now()) {
    const fresh = { count: 0, resetAt: Date.now() + 10 * 60 * 1000 };
    loginAttempts.set(ip, fresh);
    return fresh;
  }
  return current;
}

async function readGuestbook() {
  try {
    const content = await readFile(guestbookPath, "utf8");
    if (!content.trim()) return [];
    const parsed = JSON.parse(content);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function saveGuestbook(entries) {
  const temporaryPath = `${guestbookPath}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(entries, null, 2), "utf8");
  await rename(temporaryPath, guestbookPath);
}

async function readVisits() {
  try {
    const content = await readFile(visitsPath, "utf8");
    if (!content.trim()) return [];
    const parsed = JSON.parse(content);
    return Array.isArray(parsed) ? normalizeVisitEntries(parsed) : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function saveVisits(entries) {
  const temporaryPath = `${visitsPath}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(entries, null, 2), "utf8");
  await rename(temporaryPath, visitsPath);
}

async function addVisit(entry) {
  visitQueue = visitQueue.catch(() => undefined).then(async () => {
    const entries = await readVisits();
    const dateKey = getKoreanDateKey(entry.time);
    const existing = entries.find((item) => item.ip === entry.ip && item.dateKey === dateKey);
    if (existing) {
      existing.count = (Number.isSafeInteger(existing.count) ? existing.count : 1) + 1;
      existing.time = entry.time;
      existing.path = entry.path;
      existing.device = entry.device;
    } else {
      entries.unshift({ ...entry, dateKey, count: 1, firstTime: entry.time });
    }
    entries.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
    await saveVisits(entries.slice(0, 500));
  });
  await visitQueue;
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) {
      const error = new Error("요청 내용이 너무 큽니다.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    const error = new Error("올바른 JSON 요청이 아닙니다.");
    error.statusCode = 400;
    throw error;
  }
}

async function addGuestbookEntry(entry) {
  let savedEntry;
  guestbookQueue = guestbookQueue.catch(() => undefined).then(async () => {
    const entries = await readGuestbook();
    entries.unshift(entry);
    await saveGuestbook(entries.slice(0, 200));
    savedEntry = entry;
  });
  await guestbookQueue;
  return savedEntry;
}

async function changeGuestbookEntry(id, requestOwnerHash, changes) {
  let result = { status: "not_found" };
  guestbookQueue = guestbookQueue.catch(() => undefined).then(async () => {
    const entries = await readGuestbook();
    const index = entries.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    if (!ownersMatch(entries[index].ownerHash, requestOwnerHash)) {
      result = { status: "forbidden" };
      return;
    }
    if (changes === null) {
      entries.splice(index, 1);
      result = { status: "deleted" };
    } else {
      entries[index] = { ...entries[index], ...changes, editedAt: new Date().toISOString() };
      result = { status: "updated", entry: entries[index] };
    }
    await saveGuestbook(entries);
  });
  await guestbookQueue;
  return result;
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || "/", "http://local");
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === "/api/admin/login" && request.method === "POST") {
      const ip = normalizeIp(request.socket.remoteAddress);
      const attempt = getLoginAttempt(ip);
      if (attempt.count >= 5) {
        sendJson(response, 429, { error: "로그인 시도가 너무 많습니다. 10분 뒤 다시 시도해주세요." });
        return;
      }
      const body = await readJsonBody(request);
      const password = typeof body.password === "string" ? body.password : "";
      if (!await verifyAdminPassword(password)) {
        attempt.count += 1;
        sendJson(response, 401, { error: "관리자 비밀번호가 올바르지 않습니다." });
        return;
      }
      loginAttempts.delete(ip);
      const token = randomBytes(32).toString("hex");
      adminSessions.set(token, Date.now() + adminSessionLifetime);
      setAdminCookie(response, token);
      sendJson(response, 200, { authenticated: true });
      return;
    }

    if (pathname === "/api/admin/session" && request.method === "GET") {
      const authenticated = Boolean(getAdminSession(request));
      sendJson(response, authenticated ? 200 : 401, { authenticated });
      return;
    }

    if (pathname === "/api/admin/logout" && request.method === "POST") {
      const token = getAdminSession(request);
      if (token) adminSessions.delete(token);
      setAdminCookie(response, "", 0);
      sendJson(response, 200, { authenticated: false });
      return;
    }

    if (pathname === "/api/admin/guestbook" && request.method === "GET") {
      if (!getAdminSession(request)) {
        sendJson(response, 401, { error: "관리자 로그인이 필요합니다." });
        return;
      }
      const adminEntries = (await readGuestbook()).map(({ ownerHash, ...entry }) => entry);
      sendJson(response, 200, adminEntries);
      return;
    }

    if (pathname === "/api/admin/visits" && request.method === "GET") {
      if (!getAdminSession(request)) {
        sendJson(response, 401, { error: "관리자 로그인이 필요합니다." });
        return;
      }
      sendJson(response, 200, await readVisits());
      return;
    }

    if (pathname === "/api/admin/password" && request.method === "POST") {
      if (!getAdminSession(request)) {
        sendJson(response, 401, { error: "관리자 로그인이 필요합니다." });
        return;
      }
      const body = await readJsonBody(request);
      const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
      const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
      if (!await verifyAdminPassword(currentPassword)) {
        sendJson(response, 401, { error: "현재 비밀번호가 올바르지 않습니다." });
        return;
      }
      if (newPassword.length < 4 || newPassword.length > 72) {
        sendJson(response, 400, { error: "새 비밀번호는 4자 이상 72자 이하로 입력해주세요." });
        return;
      }
      await saveAdminConfig(createPasswordRecord(newPassword));
      adminSessions.clear();
      setAdminCookie(response, "", 0);
      sendJson(response, 200, { changed: true });
      return;
    }

    const guestbookItemMatch = pathname.match(/^\/api\/guestbook\/([0-9a-f-]{36})$/i);
    if (guestbookItemMatch && (request.method === "PATCH" || request.method === "DELETE")) {
      const requestOwnerHash = getVisitorOwnerHash(request);
      if (!requestOwnerHash) {
        sendJson(response, 403, { error: "이 글을 작성한 브라우저에서만 수정하거나 삭제할 수 있습니다." });
        return;
      }

      let changes = null;
      if (request.method === "PATCH") {
        const body = await readJsonBody(request);
        const name = typeof body.name === "string" ? body.name.trim() : "";
        const message = typeof body.message === "string" ? body.message.trim() : "";
        if (!name || !message || name.length > 20 || message.length > 300) {
          sendJson(response, 400, { error: "이름은 1~20자, 메시지는 1~300자로 입력해주세요." });
          return;
        }
        changes = { name, message };
      }

      const result = await changeGuestbookEntry(guestbookItemMatch[1], requestOwnerHash, changes);
      if (result.status === "not_found") {
        sendJson(response, 404, { error: "해당 방명록 글을 찾을 수 없습니다." });
        return;
      }
      if (result.status === "forbidden") {
        sendJson(response, 403, { error: "본인이 작성한 글만 수정하거나 삭제할 수 있습니다." });
        return;
      }
      if (result.status === "deleted") {
        sendJson(response, 200, { deleted: true });
        return;
      }
      sendJson(response, 200, toPublicGuestbookEntry(result.entry, requestOwnerHash));
      return;
    }

    if (pathname === "/api/guestbook") {
      if (request.method === "GET") {
        const requestOwnerHash = getVisitorOwnerHash(request);
        const publicEntries = (await readGuestbook()).map((entry) => toPublicGuestbookEntry(entry, requestOwnerHash));
        sendJson(response, 200, publicEntries);
        return;
      }

      if (request.method === "POST") {
        const body = await readJsonBody(request);
        const name = typeof body.name === "string" ? body.name.trim() : "";
        const message = typeof body.message === "string" ? body.message.trim() : "";
        if (!name || !message) {
          sendJson(response, 400, { error: "이름과 메시지를 모두 입력해주세요." });
          return;
        }
        if (name.length > 20 || message.length > 300) {
          sendJson(response, 400, { error: "이름은 20자, 메시지는 300자까지 입력할 수 있습니다." });
          return;
        }

        const ownerHash = getOrCreateVisitorOwnerHash(request, response);
        const entry = await addGuestbookEntry({
          id: randomUUID(),
          name,
          ip: normalizeIp(request.socket.remoteAddress),
          ownerHash,
          message,
          time: new Date().toISOString(),
        });
        sendJson(response, 201, toPublicGuestbookEntry(entry, ownerHash));
        return;
      }

      response.setHeader("Allow", "GET, POST");
      sendJson(response, 405, { error: "지원하지 않는 요청 방식입니다." });
      return;
    }

    const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    if (blockedStaticFiles.has(requested.toLowerCase())) {
      response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", ...noCacheHeaders });
      response.end("접근할 수 없는 파일입니다.");
      return;
    }
    const filePath = path.resolve(root, requested);

    if (filePath !== root && !filePath.startsWith(root + path.sep)) {
      response.writeHead(403).end("Forbidden");
      return;
    }

    const info = await stat(filePath);
    const finalPath = info.isDirectory() ? path.join(filePath, "index.html") : filePath;
    if (request.method === "GET" && path.extname(finalPath).toLowerCase() === ".html") {
      await addVisit({
        id: randomUUID(),
        ip: normalizeIp(request.socket.remoteAddress),
        device: detectDevice(request.headers),
        path: pathname === "/" ? "/index.html" : pathname,
        time: new Date().toISOString(),
      });
    }
    const data = await readFile(finalPath);
    response.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(finalPath).toLowerCase()] || "application/octet-stream",
      ...noCacheHeaders,
    });
    response.end(data);
  } catch (error) {
    if (error.statusCode) {
      sendJson(response, error.statusCode, { error: error.message });
      return;
    }
    if ((request.url || "").startsWith("/api/")) {
      sendJson(response, 500, { error: "서버에서 요청을 처리하지 못했습니다." });
      return;
    }
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("페이지를 찾을 수 없습니다.");
  }
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE" && port < maximumPort) {
    const busyPort = port;
    port += 1;
    console.log(`Port ${busyPort} is already in use. Trying ${port}...`);
    setTimeout(() => server.listen(port, host), 50);
    return;
  }

  console.error("The SANABI site could not start. Close old server windows and try again.");
  process.exitCode = 1;
});

server.on("listening", () => {
  const localUrl = `http://127.0.0.1:${port}`;
  console.log("\nSANABI promotional site is running.");
  console.log(`Local: ${localUrl}`);

  if (shareMode) {
    const addresses = Object.values(networkInterfaces()).flat().filter((item) => item && item.family === "IPv4" && !item.internal);
    const preferred = addresses.find((item) => item.address.startsWith("192.168."))
      || addresses.find((item) => item.address.startsWith("10."))
      || addresses[0];
    if (preferred) console.log(`Recommended Wi-Fi share: http://${preferred.address}:${port}`);
    for (const address of addresses.filter((item) => item !== preferred)) console.log(`Alternate address: http://${address.address}:${port}`);
    console.log("\nShare the recommended Wi-Fi URL with devices on the same network.");
  }

  console.log("Press Ctrl+C to stop.\n");
  if (process.platform === "win32" && process.env.SANABI_NO_OPEN !== "1") {
    const child = spawn("cmd.exe", ["/c", "start", "", localUrl], { detached: true, stdio: "ignore", windowsHide: true });
    child.unref();
  }
});

server.listen(port, host);
