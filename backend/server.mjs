import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CHAINS } from "./chains.mjs";
import {
  RelayHistoryStore,
  buildBatchPayoutTx,
  buildCctpTx,
  buildPermitTypedData,
  quoteCctpTransfer,
} from "./cctp.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..", "frontend");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let totalSize = 0;
  for await (const chunk of req) {
    totalSize += chunk.length;
    if (totalSize > 1_048_576) {
      throw Object.assign(new Error("Request payload too large"), { statusCode: 413 });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf-8").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error("Invalid JSON request body"), { statusCode: 400 });
  }
}

async function serveStatic(reqPath, res) {
  const normalized = reqPath === "/" ? "/index.html" : reqPath;
  const resolvedPath = path.resolve(FRONTEND_DIR, `.${normalized}`);
  if (!resolvedPath.startsWith(FRONTEND_DIR)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  try {
    const stat = await fs.stat(resolvedPath);
    if (!stat.isFile()) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    const ext = path.extname(resolvedPath).toLowerCase();
    const content = await fs.readFile(resolvedPath);
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(content);
  } catch (err) {
    if (err.code === "ENOENT") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    sendJson(res, 500, { error: "Failed to read static asset" });
  }
}

export function createArcFlowServer({ historyStore = new RelayHistoryStore() } = {}) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;
    const method = (req.method || "GET").toUpperCase();

    if (method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      res.end();
      return;
    }

    try {
      if (pathname === "/api/health" && method === "GET") {
        sendJson(res, 200, {
          status: "ok",
          service: "ArcFlow Gasless USDC & CCTP V2 Router API",
          version: "1.0.0",
          node: process.version,
          timestamp: new Date().toISOString(),
          supportedChains: CHAINS.length,
        });
        return;
      }

      if (pathname === "/api/chains" && method === "GET") {
        sendJson(res, 200, {
          protocol: "Circle CCTP V2",
          chains: CHAINS,
        });
        return;
      }

      if (pathname === "/api/quote-cctp" && (method === "POST" || method === "GET")) {
        const params =
          method === "GET"
            ? {
                sourceChain: url.searchParams.get("sourceChain") || "base",
                destChain: url.searchParams.get("destChain") || "arbitrum",
                amountUsdc: url.searchParams.get("amountUsdc") || "100",
                finalityMode: url.searchParams.get("finalityMode") || "fast",
                gasless: url.searchParams.get("gasless") !== "false",
              }
            : await readJsonBody(req);

        const quote = quoteCctpTransfer(params);
        sendJson(res, 200, quote);
        return;
      }

      if (pathname === "/api/build-permit-typed-data" && method === "POST") {
        const body = await readJsonBody(req);
        const typedData = buildPermitTypedData(body);
        sendJson(res, 200, typedData);
        return;
      }

      if (pathname === "/api/build-cctp-tx" && method === "POST") {
        const body = await readJsonBody(req);
        const result = buildCctpTx(body);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/api/build-batch-tx" && method === "POST") {
        const body = await readJsonBody(req);
        const result = buildBatchPayoutTx(body);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/api/simulate-gasless-relay" && method === "POST") {
        const body = await readJsonBody(req);
        const result = historyStore.simulateRelay(body);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/api/history" && method === "GET") {
        sendJson(res, 200, {
          count: historyStore.list().length,
          receipts: historyStore.list(),
        });
        return;
      }

      if (pathname.startsWith("/api/")) {
        sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
        return;
      }

      if (method !== "GET" && method !== "HEAD") {
        sendJson(res, 405, { error: "Method not allowed" });
        return;
      }

      await serveStatic(pathname, res);
    } catch (err) {
      const status = err.statusCode || 400;
      sendJson(res, status, {
        error: err.message || "Bad request",
      });
    }
  });

  return { server, historyStore };
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const port = Number(process.env.PORT || 3400);
  const host = process.env.HOST || "127.0.0.1";
  const { server } = createArcFlowServer();
  server.listen(port, host, () => {
    console.log(`ArcFlow server running at http://${host}:${port}`);
  });
}
