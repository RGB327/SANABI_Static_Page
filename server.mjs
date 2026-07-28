import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const root = path.dirname(fileURLToPath(import.meta.url));
const shareMode = process.argv[2] === "share";
const host = shareMode ? "0.0.0.0" : "127.0.0.1";
const preferredPort = Number(process.env.SANABI_PORT || 8080);
const maximumPort = preferredPort + 20;
let port = preferredPort;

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

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || "/", "http://local");
    const pathname = decodeURIComponent(url.pathname);
    const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const filePath = path.resolve(root, requested);

    if (filePath !== root && !filePath.startsWith(root + path.sep)) {
      response.writeHead(403).end("Forbidden");
      return;
    }

    const info = await stat(filePath);
    const finalPath = info.isDirectory() ? path.join(filePath, "index.html") : filePath;
    const data = await readFile(finalPath);
    response.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(finalPath).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Pragma": "no-cache",
      "Expires": "0",
    });
    response.end(data);
  } catch {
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
