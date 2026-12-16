// Autentikasi sederhana untuk UI (tanpa dependency tambahan).
// - Hanya ada dua akun: vendor dan klien (config/users.json).
// - Password disimpan sebagai hash scrypt + salt, tidak pernah dalam teks biasa.
// - Sesi disimpan di memori server (hilang jika server di-restart) dan
//   dikirim ke browser sebagai cookie HttpOnly + SameSite=Strict.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const USERS_FILE = process.env.USERS_FILE || path.join(__dirname, "..", "config", "users.json");
const ROLES = ["vendor", "client"];
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 jam
const MAX_FAILS = 5; // percobaan login gagal per IP ...
const LOCK_MS = 60 * 1000; // ... sebelum dikunci 1 menit
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return { salt, hash: hash.toString("hex") };
}

function loadUsers() {
  if (!fs.existsSync(USERS_FILE)) return [];
  return JSON.parse(fs.readFileSync(USERS_FILE, "utf8")).users || [];
}

function saveUsers(users) {
  fs.mkdirSync(path.dirname(USERS_FILE), { recursive: true });
  fs.writeFileSync(USERS_FILE, JSON.stringify({ users }, null, 2) + "\n");
}

// Hash pembanding untuk username yang tidak ada, agar waktu respons sama
// dan penyerang tidak bisa menebak username yang valid dari lamanya respons.
const DUMMY = hashPassword("dummy-password-tidak-dipakai");

function verifyCredentials(username, password) {
  const user = loadUsers().find((u) => u.username === username);
  const ref = user || DUMMY;
  const { hash } = hashPassword(String(password), ref.salt);
  const ok = crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(ref.hash, "hex"));
  if (!user || !ok || !ROLES.includes(user.role)) return null;
  return { username: user.username, displayName: user.displayName || user.username, role: user.role };
}

// ------------------------------------------------------------------ sesi
const sessions = new Map(); // token -> { username, displayName, role, expires }

function createSession(user) {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, { ...user, expires: Date.now() + SESSION_TTL_MS });
  return token;
}

function getSession(token) {
  const s = token && sessions.get(token);
  if (!s) return null;
  if (s.expires < Date.now()) {
    sessions.delete(token);
    return null;
  }
  return s;
}

function destroySession(token) {
  sessions.delete(token);
}

// --------------------------------------------- pembatas percobaan login
const fails = new Map(); // ip -> { count, lockedUntil }

function isLocked(ip) {
  const f = fails.get(ip);
  return f && f.lockedUntil > Date.now() ? Math.ceil((f.lockedUntil - Date.now()) / 1000) : 0;
}

function recordFail(ip) {
  const f = fails.get(ip) || { count: 0, lockedUntil: 0 };
  f.count += 1;
  if (f.count >= MAX_FAILS) {
    f.count = 0;
    f.lockedUntil = Date.now() + LOCK_MS;
  }
  fails.set(ip, f);
}

function clearFails(ip) {
  fails.delete(ip);
}

module.exports = {
  ROLES,
  SESSION_TTL_MS,
  USERS_FILE,
  hashPassword,
  loadUsers,
  saveUsers,
  verifyCredentials,
  createSession,
  getSession,
  destroySession,
  isLocked,
  recordFail,
  clearFails,
};
