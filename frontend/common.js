/* global ethers */
// Fungsi bersama untuk dashboard (app.js) dan halaman uji coba (ujicoba.js).
//
// Browser tidak bicara langsung ke node: semua JSON-RPC lewat gateway /rpc di
// server UI, yang hanya mengizinkan alamat milik akun yang login. Jadi semua
// transaksi SELALU dikirim dari akun yang sedang login; yang menolak aksi di
// luar hak akun itu adalah KONTRAK.
const STATUS = ["Belum terdaftar", "Diajukan", "Disetujui", "Ditolak"];
const ROLE_NAME = { vendor: "Vendor", client: "Klien" };
const ROLE_HINT = {
  vendor: "Anda dapat mengajukan versi baru. Keputusan setuju/tolak ada di tangan klien.",
  client: "Anda dapat menyetujui atau menolak versi yang diajukan vendor. Penolakan wajib disertai alasan.",
};

let me, provider, deployment, iface, reader;
const hashes = {}; // hash SHA-256 file yang dipilih, per input
const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ sesi
async function fetchMe() {
  const res = await fetch("/api/me", { cache: "no-store" });
  if (res.status === 401) {
    location.replace("/login.html");
    return null;
  }
  return res.json();
}

async function logout() {
  await fetch("/api/logout", { method: "POST" });
  location.replace("/login.html");
}

// Isi header (nama, peran, alamat, avatar) dari data sesi
function fillUserHeader() {
  $("userName").textContent = me.displayName;
  $("userRole").textContent = ROLE_NAME[me.role];
  $("activeAddr").textContent = me.address || "alamat belum ada (jalankan npm run deploy)";
  $("avatar").textContent = (me.displayName || me.username).trim().charAt(0).toUpperCase();
  $("avatar").classList.toggle("client", me.role === "client");
}

// Sambung ke kontrak utama lewat gateway; mengembalikan true jika berhasil
async function connect() {
  try {
    const res = await fetch("deployment.json", { cache: "no-store" });
    if (!res.ok) throw new Error("deployment.json belum ada. Jalankan `npm run deploy` dulu.");
    deployment = await res.json();
    provider = new ethers.JsonRpcProvider(location.origin + "/rpc", undefined, { batchMaxCount: 1 });
    const net = await provider.getNetwork();
    const code = await provider.getCode(deployment.address);
    if (code === "0x") throw new Error("Kontrak tidak ditemukan di node. Node di-restart? Jalankan ulang `npm run deploy`.");
    iface = new ethers.Interface(deployment.abi);
    reader = new ethers.Contract(deployment.address, deployment.abi, provider);
    setConn("ok", `chainId ${net.chainId} · kontrak ${deployment.address.slice(0, 10)}…`);
    return true;
  } catch (e) {
    setConn("err", "Tidak terhubung");
    log("bad", "Gagal terhubung", [e.message, "Pastikan `npm run node` dan `npm run deploy` sudah dijalankan."]);
    return false;
  }
}

// --------------------------------------------------------------- helpers
async function myContract() {
  const signer = await provider.getSigner(me.address);
  return new ethers.Contract(deployment.address, deployment.abi, signer);
}

async function sha256Of(buf) {
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return ethers.hexlify(new Uint8Array(digest));
}

// Hitung hash file setiap kali input berubah; after() dipanggil setelah hash siap
function bindFile(inputId, key, outId, after) {
  const input = $(inputId);
  if (!input) return;
  input.addEventListener("change", async (e) => {
    const f = e.target.files[0];
    hashes[key] = f ? await sha256Of(await f.arrayBuffer()) : null;
    if (outId) $(outId).textContent = "hash SHA-256: " + (hashes[key] || "-");
    if (after) after();
  });
}

function on(id, event, fn) {
  const el = $(id);
  if (el) el.addEventListener(event, fn);
}

function log(kind, title, lines) {
  $("log").querySelector(".empty")?.remove();
  const div = document.createElement("div");
  div.className = "entry " + kind;
  const time = new Date().toLocaleTimeString("id-ID");
  div.innerHTML = `<div class="t"></div><pre></pre>`;
  div.querySelector(".t").textContent = `${time} · ${title}`;
  div.querySelector("pre").textContent = lines.join("\n");
  $("log").prepend(div);
  toast(kind, title);
}

// Notifikasi singkat di pojok kanan bawah (tidak mencuri fokus, hilang sendiri)
function toast(kind, text) {
  const el = document.createElement("div");
  el.className = "toast " + kind;
  el.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-${kind === "ok" ? "check" : "x"}" /></svg><span></span>`;
  el.querySelector("span").textContent = text;
  $("toasts").append(el);
  setTimeout(() => {
    el.classList.add("leave");
    setTimeout(() => el.remove(), 250);
  }, 4500);
}

// Tombol sedang diproses: nonaktif + spinner
function busy(btn, on) {
  btn.disabled = on;
  if (on) btn.setAttribute("aria-busy", "true");
  else btn.removeAttribute("aria-busy");
}

function setConn(kind, text) {
  $("conn").className = "conn " + kind;
  $("connText").textContent = text;
}

// Custom error dari kontrak -> { name, text }; null jika bukan revert kontrak
function decodeRevert(e) {
  if (e.revert) return { name: e.revert.name, text: `${e.revert.name}(${e.revert.args.map(String).join(", ")})` };
  const data = e.data || e.info?.error?.data?.data || e.info?.error?.data;
  if (typeof data === "string" && data.startsWith("0x")) {
    try {
      const p = iface.parseError(data);
      return { name: p.name, text: `${p.name}(${p.args.map(String).join(", ")})` };
    } catch (_) {}
  }
  return null;
}

function explainError(e) {
  return decodeRevert(e)?.text || e.error?.message || e.info?.error?.message || e.shortMessage || e.message;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmtSize(n) {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`;
}

async function fileMeta(hash) {
  const res = await fetch(`/api/files/${hash}/meta`, { cache: "no-store" });
  return res.ok ? res.json() : null;
}

// -------------------------------------------------------------- transaksi
// fn(contract, simulate) memanggil fungsi kontrak. Alurnya:
//   1) simulasi (eth_call): revert di sini = ditolak SEBELUM broadcast;
//   2) opsional confirmFn(): pengguna bisa membatalkan sebelum transaksi dikirim;
//   3) kirim transaksi sungguhan dan tunggu receipt.
// Hasil: { ok, stage: "simulasi" | "batal" | "broadcast" | "sukses", error, errorText, txHash, ... }
// Setelah transaksi, loadReleases() milik halaman dipanggil untuk menyegarkan data.
async function sendTx(label, fn, confirmFn) {
  const who = `${me.displayName} (${ROLE_NAME[me.role]})`;
  try {
    const c = await myContract();
    try {
      await fn(c, true);
    } catch (e) {
      if (!(await fetchMe())) return { ok: false, stage: "sesi" }; // sesi habis -> diarahkan ke login
      const rev = decodeRevert(e);
      log("bad", `${label} oleh ${who} — DITOLAK`, [
        `alasan  : ${explainError(e)}`,
        "ditolak sebelum broadcast: tidak ada tx hash dan receipt; state tidak berubah",
      ]);
      return { ok: false, stage: "simulasi", error: rev?.name || null, errorText: explainError(e) };
    }
    if (confirmFn && !confirmFn()) {
      log("bad", `${label} oleh ${who} — DIBATALKAN`, ["dibatalkan oleh pengguna sebelum transaksi dikirim"]);
      return { ok: false, stage: "batal" };
    }
    const t0 = performance.now();
    const tx = await fn(c, false);
    let receipt;
    try {
      receipt = await tx.wait();
    } catch (e) {
      const rc = e.receipt;
      log("bad", `${label} oleh ${who} — GAGAL SETELAH BROADCAST`, [
        `tx hash : ${tx.hash}`,
        `receipt : status ${rc?.status ?? 0}, block ${rc?.blockNumber ?? "-"}, gasUsed ${rc?.gasUsed ?? "-"}`,
        `alasan  : ${explainError(e)}`,
        "state tidak berubah, tidak ada event; tetapi biaya gas tetap terpakai",
      ]);
      await loadReleases();
      return { ok: false, stage: "broadcast", error: decodeRevert(e)?.name || null, errorText: explainError(e), txHash: tx.hash };
    }
    const ms = (performance.now() - t0).toFixed(1);
    const events = receipt.logs
      .map((l) => {
        try { return iface.parseLog(l); } catch (_) { return null; }
      })
      .filter(Boolean)
      .map((ev) => {
        const extra = ev.name === "ReleaseRejected" ? `, reason="${ev.args.reason}"` : "";
        return `${ev.name}(versionId=${ev.args.versionId}, fileHash=${ev.args.fileHash}${extra})`;
      });
    log("ok", `${label} oleh ${who} — BERHASIL`, [
      `tx hash : ${tx.hash}`,
      `receipt : status ${receipt.status}, block ${receipt.blockNumber}, gasUsed ${receipt.gasUsed}`,
      `harga   : ${receipt.gasPrice ?? "N/A"} wei/gas · submit→receipt ${ms} ms`,
      `event   : ${events.join("; ") || "-"}`,
    ]);
    await loadReleases();
    return { ok: true, stage: "sukses", txHash: tx.hash, block: receipt.blockNumber, gasUsed: String(receipt.gasUsed), events };
  } catch (e) {
    if (!(await fetchMe())) return { ok: false, stage: "sesi" };
    log("bad", `${label} oleh ${who} — GAGAL`, [`alasan  : ${explainError(e)}`]);
    return { ok: false, stage: "simulasi", error: decodeRevert(e)?.name || null, errorText: explainError(e) };
  }
}

// Ajukan versi: simulasi dulu (supaya file tidak diunggah untuk pengajuan yang
// pasti ditolak kontrak), unggah file ke server, lalu kirim transaksi.
async function submitRelease(id, file, hash) {
  const who = `${me.displayName} (${ROLE_NAME[me.role]})`;
  const c = await myContract();
  try {
    await c.registerRelease.staticCall(id, hash);
  } catch (err) {
    log("bad", `Ajukan ${id || "(kosong)"} oleh ${who} — DITOLAK`, [
      `alasan  : ${explainError(err)}`,
      "ditolak sebelum broadcast: file tidak diunggah, tidak ada transaksi",
    ]);
    return { ok: false, stage: "simulasi", error: decodeRevert(err)?.name || null, errorText: explainError(err) };
  }
  const up = await fetch("/api/files", {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
    body: file,
  });
  const meta = await up.json().catch(() => ({}));
  if (!up.ok) {
    log("bad", "Unggah file", [meta.error || `HTTP ${up.status}`]);
    return { ok: false, stage: "unggah", errorText: meta.error || `HTTP ${up.status}` };
  }
  if (meta.hash !== hash) {
    log("bad", "Unggah file", ["Hash file di server berbeda dari hash di browser. Coba pilih ulang file."]);
    return { ok: false, stage: "unggah", errorText: "Hash file di server berbeda" };
  }
  return sendTx(`Ajukan ${id}`, (c2, sim) => (sim ? c2.registerRelease.staticCall(id, hash) : c2.registerRelease(id, hash)));
}
