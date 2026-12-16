// Server UI + autentikasi (tanpa dependency tambahan).
// Pemakaian: npm run ui  -> buka http://localhost:5173
//
// Alur keamanan:
//   1. Pengguna login (POST /api/login). Hanya akun vendor dan klien yang ada.
//   2. Server memberi cookie sesi HttpOnly. Peran (vendor/klien) diambil dari
//      config/users.json, alamat akun diambil dari deployment.json.
//   3. Browser TIDAK bicara langsung ke node. Semua JSON-RPC lewat POST /rpc,
//      dan server hanya meneruskan permintaan yang:
//        - memakai alamat akun milik sesi yang login (field "from"), dan
//        - transaksinya ditujukan ke kontrak ReleaseApproval.
//      Jadi vendor tidak bisa mengirim transaksi atas nama klien, dan sebaliknya.
//   4. Hak akses per fungsi (vendor mengajukan, klien menyetujui/menolak)
//      tetap DITEGAKKAN OLEH KONTRAK berdasarkan alamat pengirim.
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const auth = require("./auth");

const PORT = Number(process.env.PORT || 5173);
const NODE_RPC = process.env.RPC_URL || "http://127.0.0.1:8545";
const ROOT = path.join(__dirname, "..", "frontend");
const DEPLOYMENT = path.join(ROOT, "deployment.json");
const ETHERS = path.join(__dirname, "..", "node_modules", "ethers", "dist", "ethers.umd.min.js");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};
const COOKIE = "sid";
// File rilis disimpan OFF-CHAIN di server (kontrak hanya menyimpan hash-nya).
// Nama file di disk = hash SHA-256 isinya, jadi file tidak bisa diganti diam-diam:
// klien menghitung ulang hash saat meninjau dan kontrak mencocokkannya.
const UPLOADS = path.join(__dirname, "..", "uploads");
const MAX_UPLOAD = 20 * 1024 * 1024; // 20 MB
const HASH_RE = /^0x[0-9a-f]{64}$/;

// File yang boleh dibuka tanpa login
const PUBLIC = new Set(["/login.html", "/login.js", "/style.css", "/vendor/ethers.umd.min.js"]);

// Metode JSON-RPC yang hanya membaca
const READ_METHODS = new Set([
  "eth_chainId",
  "net_version",
  "eth_blockNumber",
  "eth_getCode",
  "eth_getLogs",
  "eth_getBalance",
  "eth_getTransactionCount",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
  "eth_getBlockByNumber",
  "eth_getBlockByHash",
  "eth_gasPrice",
  "eth_feeHistory",
  "eth_maxPriorityFeePerGas",
]);
// Metode yang membawa field "from" -> harus alamat milik sesi
const FROM_METHODS = new Set(["eth_call", "eth_estimateGas", "eth_sendTransaction"]);

function readDeployment() {
  try {
    return JSON.parse(fs.readFileSync(DEPLOYMENT, "utf8"));
  } catch (_) {
    return null;
  }
}

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sessionOf(req) {
  const token = cookies(req)[COOKIE];
  const s = auth.getSession(token);
  return s ? { token, ...s } : null;
}

function json(res, code, body, headers = {}) {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

function readBody(req, limit = 64 * 1024, raw = false) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("Body terlalu besar"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      const buf = Buffer.concat(chunks);
      resolve(raw ? buf : buf.toString("utf8"));
    });
    req.on("error", reject);
  });
}

async function readJson(req) {
  // Wajib application/json: form HTML lintas situs tidak bisa mengirim tipe ini (lapisan anti-CSRF)
  if (!(req.headers["content-type"] || "").startsWith("application/json")) throw new Error("Content-Type harus application/json");
  return JSON.parse(await readBody(req));
}

function addressOf(role) {
  const d = readDeployment();
  return d?.roles?.[role] || null;
}

function publicUser(s) {
  return { username: s.username, displayName: s.displayName, role: s.role, address: addressOf(s.role) };
}

// ------------------------------------------------------------------ API
async function handleLogin(req, res) {
  const ip = req.socket.remoteAddress;
  const wait = auth.isLocked(ip);
  if (wait) return json(res, 429, { error: `Terlalu banyak percobaan gagal. Coba lagi dalam ${wait} detik.` });

  let body;
  try {
    body = await readJson(req);
  } catch (e) {
    return json(res, 400, { error: e.message });
  }
  const user = auth.verifyCredentials(String(body.username || "").trim(), String(body.password || ""));
  if (!user) {
    auth.recordFail(ip);
    return json(res, 401, { error: "Username atau password salah." });
  }
  auth.clearFails(ip);
  const token = auth.createSession(user);
  const maxAge = Math.floor(auth.SESSION_TTL_MS / 1000);
  json(res, 200, publicUser(user), {
    "Set-Cookie": `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`,
  });
}

function handleLogout(req, res) {
  const s = sessionOf(req);
  if (s) auth.destroySession(s.token);
  json(res, 200, { ok: true }, { "Set-Cookie": `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
}

// --------------------------------------------------------- file rilis
function cleanName(name) {
  const n = String(name || "file").replace(/[\x00-\x1f\x7f"\\/]/g, "_").trim();
  return (n || "file").slice(0, 200);
}

async function handleUpload(req, res, session) {
  if (session.role !== "vendor") return json(res, 403, { error: "Hanya vendor yang boleh mengunggah file rilis." });
  // Tipe ini tidak bisa dikirim form lintas situs tanpa preflight (lapisan anti-CSRF)
  if (req.headers["content-type"] !== "application/octet-stream") {
    return json(res, 400, { error: "Content-Type harus application/octet-stream" });
  }
  if (Number(req.headers["content-length"] || 0) > MAX_UPLOAD) {
    return json(res, 413, { error: `File terlalu besar (maks. ${MAX_UPLOAD / 1024 / 1024} MB).` });
  }
  let data;
  try {
    data = await readBody(req, MAX_UPLOAD, true);
  } catch (e) {
    return json(res, 413, { error: `File terlalu besar (maks. ${MAX_UPLOAD / 1024 / 1024} MB).` });
  }
  if (data.length === 0) return json(res, 400, { error: "File kosong." });

  const hash = "0x" + crypto.createHash("sha256").update(data).digest("hex");
  let name;
  try {
    name = cleanName(decodeURIComponent(req.headers["x-file-name"] || ""));
  } catch (_) {
    name = "file";
  }
  const meta = { hash, name, size: data.length, uploadedBy: session.username, uploadedAt: new Date().toISOString() };
  fs.mkdirSync(UPLOADS, { recursive: true });
  fs.writeFileSync(path.join(UPLOADS, `${hash}.bin`), data);
  fs.writeFileSync(path.join(UPLOADS, `${hash}.json`), JSON.stringify(meta, null, 2));
  json(res, 200, meta);
}

// mode: "download" (lampiran untuk tombol Unduh), "meta" (JSON metadata), atau
// "content" (JSON + isi base64, dipakai halaman tinjauan klien). Mode "content"
// ada karena download manager seperti IDM mencegat respons lampiran (.pdf, .zip,
// ...) sehingga fetch() di halaman hanya menerima body kosong; JSON tidak dicegat.
function handleFile(res, hash, mode) {
  if (!HASH_RE.test(hash)) return json(res, 400, { error: "Hash tidak valid." });
  const metaFile = path.join(UPLOADS, `${hash}.json`);
  const binFile = path.join(UPLOADS, `${hash}.bin`);
  if (!fs.existsSync(metaFile) || !fs.existsSync(binFile)) {
    return json(res, 404, { error: "File tidak tersedia di server." });
  }
  const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
  if (mode === "meta") return json(res, 200, meta);
  if (mode === "content") return json(res, 200, { ...meta, data: fs.readFileSync(binFile).toString("base64") });
  res.writeHead(200, {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": `attachment; filename="${meta.name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  });
  fs.createReadStream(binFile).pipe(res);
}

// ------------------------------------------------------------ gateway RPC
function rpcError(id, message, code = -32001) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

/** Mengembalikan pesan penolakan, atau null jika permintaan boleh diteruskan. */
function checkRpc(msg, session, deployment) {
  const myAddr = (addressOf(session.role) || "").toLowerCase();
  if (!myAddr) return "Alamat akun belum ada. Jalankan `npm run deploy`.";
  const { method, params = [] } = msg;

  if (READ_METHODS.has(method) || method === "eth_accounts") return null;
  if (!FROM_METHODS.has(method)) return `Metode ${method} tidak diizinkan lewat UI.`;

  const tx = params[0] || {};
  if (tx.from && tx.from.toLowerCase() !== myAddr) {
    return `Ditolak gateway: sesi ${session.username} hanya boleh memakai alamat ${addressOf(session.role)}.`;
  }
  if (method === "eth_sendTransaction") {
    if (!tx.from) return "Transaksi wajib menyebut alamat pengirim.";
    if (!tx.to || tx.to.toLowerCase() !== deployment.address.toLowerCase()) {
      return "Transaksi hanya boleh ditujukan ke kontrak ReleaseApproval.";
    }
    if (tx.value && BigInt(tx.value) !== 0n) return "Transaksi tidak boleh mengirim ETH.";
  }
  return null;
}

async function handleRpc(req, res, session) {
  const deployment = readDeployment();
  if (!deployment) return json(res, 503, rpcError(null, "deployment.json belum ada. Jalankan `npm run deploy`."));

  let msg;
  try {
    msg = await readJson(req);
  } catch (e) {
    return json(res, 400, rpcError(null, e.message, -32700));
  }
  if (Array.isArray(msg)) return json(res, 400, rpcError(null, "Batch JSON-RPC tidak didukung.", -32600));

  // eth_accounts hanya mengembalikan akun milik sesi ini
  if (msg.method === "eth_accounts") {
    return json(res, 200, { jsonrpc: "2.0", id: msg.id, result: [addressOf(session.role)] });
  }
  const denied = checkRpc(msg, session, deployment);
  if (denied) return json(res, 200, rpcError(msg.id, denied));

  try {
    const upstream = await fetch(NODE_RPC, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(msg),
    });
    json(res, upstream.status, await upstream.json());
  } catch (e) {
    json(res, 502, rpcError(msg.id, `Node Hardhat tidak bisa dihubungi (${NODE_RPC}). Jalankan \`npm run node\`.`));
  }
}

// ---------------------------------------------------------------- statis
function serveFile(res, file, url) {
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" }).end(
        url === "/deployment.json" ? "Belum deploy. Jalankan: npm run deploy" : "Tidak ditemukan"
      );
      return;
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(data);
  });
}

http
  .createServer(async (req, res) => {
    try {
      const url = decodeURIComponent(req.url.split("?")[0]);
      const session = sessionOf(req);

      if (req.method === "POST" && url === "/api/login") return handleLogin(req, res);
      if (req.method === "POST" && url === "/api/logout") return handleLogout(req, res);
      if (req.method === "GET" && url === "/api/me") {
        return session ? json(res, 200, publicUser(session)) : json(res, 401, { error: "Belum login." });
      }
      if (req.method === "POST" && url === "/rpc") {
        return session ? handleRpc(req, res, session) : json(res, 401, rpcError(null, "Sesi berakhir. Silakan login ulang."));
      }
      if (url === "/api/files" && req.method === "POST") {
        return session ? handleUpload(req, res, session) : json(res, 401, { error: "Belum login." });
      }
      const fileMatch = url.match(/^\/api\/files\/([^/]+)(?:\/(meta|content))?$/);
      if (fileMatch && req.method === "GET") {
        return session
          ? handleFile(res, fileMatch[1], fileMatch[2] || "download")
          : json(res, 401, { error: "Belum login." });
      }
      if (req.method !== "GET") return res.writeHead(405).end();

      if (url === "/login.html" && session) return res.writeHead(302, { Location: "/" }).end();
      // Gambar di frontend/img/ boleh dibuka tanpa login (dipakai halaman login)
      const isPublic = PUBLIC.has(url) || url.startsWith("/img/");
      if (!isPublic && !session) {
        // Halaman -> arahkan ke login; file lain -> 401
        if (url === "/" || url === "/ujicoba" || url.endsWith(".html")) {
          return res.writeHead(302, { Location: "/login.html" }).end();
        }
        return json(res, 401, { error: "Belum login." });
      }

      if (url === "/vendor/ethers.umd.min.js") return serveFile(res, ETHERS, url);
      const page = { "/": "index.html", "/ujicoba": "ujicoba.html" }[url];
      const file = path.join(ROOT, page || url);
      if (!file.startsWith(ROOT + path.sep)) return res.writeHead(403).end();
      serveFile(res, file, url);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) json(res, 500, { error: "Kesalahan server." });
    }
  })
  .listen(PORT, "127.0.0.1", () => {
    console.log(`UI berjalan di http://localhost:${PORT}  (Ctrl+C untuk berhenti)`);
    const users = auth.loadUsers();
    if (users.length === 0) console.log("PERINGATAN: belum ada akun. Jalankan `npm run set-password -- ...`.");
    else console.log("Akun:", users.map((u) => `${u.username} (${u.role})`).join(", "));
  });
