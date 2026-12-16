/* global ethers */
// Dashboard (/). Fungsi bersama (koneksi, sendTx, log, toast, ...) ada di common.js.
//
// File rilis disimpan off-chain di server UI (/api/files/<hash>). Kontrak hanya
// menyimpan hash. Saat klien meninjau, browser mengunduh file dari server dan
// MENGHITUNG ULANG hash-nya; hash hasil hitungan itulah yang dikirim ke
// approveRelease, sehingga file yang diganti di server akan ditolak kontrak.
const PREVIEW_MAX = 100 * 1024; // pratinjau teks maks. 100 KB

const releaseHash = new Map(); // versionId -> hash terdaftar di kontrak
let review = { id: null, hash: null }; // hash file yang dihitung ulang klien
let previewUrl = null; // blob URL pratinjau PDF

// Kartu milik peran lain dibuang dari halaman
function applyRoleView() {
  document.querySelectorAll("[data-role]").forEach((el) => {
    if (el.dataset.role !== me.role) el.remove();
  });
}

// Angka ringkasan; beranimasi kecil saat nilainya berubah
function setStat(id, value) {
  const el = $(id);
  if (el.textContent === String(value)) return;
  el.textContent = value;
  el.classList.remove("bump");
  void el.offsetWidth; // mulai ulang animasi
  el.classList.add("bump");
}

// ---------------------------------------------------------- daftar versi
async function loadReleases() {
  const subs = await reader.queryFilter(reader.filters.ReleaseSubmitted(), deployment.deployBlock);
  releaseHash.clear();
  if (subs.length === 0) {
    const msg = me.role === "vendor" ? "Belum ada versi. Ajukan versi pertama Anda di atas." : "Belum ada versi yang diajukan vendor.";
    $("releases").innerHTML = `<tr><td colspan="8" class="empty">${msg}</td></tr>`;
    ["statTotal", "statPending", "statApproved", "statRejected"].forEach((s) => setStat(s, 0));
    fillPendingSelect([]);
    return;
  }
  const count = [0, 0, 0, 0];
  const fmt = (t) => (Number(t) ? new Date(Number(t) * 1000).toLocaleString("id-ID") : "-");
  const rows = [];
  const pending = [];
  for (const ev of subs) {
    const id = ev.args.versionId;
    const [fh, st, sAt, aAt] = await reader.getRelease(id);
    const s = Number(st);
    count[s] += 1;
    releaseHash.set(id, fh);
    let decided = "-";
    let reason = "";
    if (s === 2) decided = fmt(aAt);
    if (s === 3) {
      const [r, rAt] = await reader.getRejection(id);
      decided = fmt(rAt);
      reason = r;
    }
    if (s === 1) pending.push(id);
    const meta = await fileMeta(fh);
    const fileCell = meta
      ? `<a href="/api/files/${fh}" download="${escapeHtml(meta.name)}">${escapeHtml(meta.name)}</a><div class="muted">${fmtSize(meta.size)}</div>`
      : '<span class="muted">tidak tersedia</span>';
    const action =
      s === 1 && me.role === "client"
        ? `<button class="primary small review" data-id="${escapeHtml(id)}"><svg class="icon" aria-hidden="true"><use href="#i-clipboard" /></svg>Tinjau</button>`
        : "";
    rows.push(
      `<tr><td><b>${escapeHtml(id)}</b></td><td>${fileCell}</td>` +
        `<td class="mono"><span title="${fh}">${fh.slice(0, 10)}…${fh.slice(-8)}</span></td>` +
        `<td><span class="badge b${s}">${STATUS[s]}</span></td><td>${fmt(sAt)}</td><td>${decided}</td>` +
        `<td class="reason${reason ? " has" : ""}">${reason ? escapeHtml(reason) : "-"}</td><td>${action}</td></tr>`
    );
  }
  // Versi terbaru di atas
  $("releases").innerHTML = rows.reverse().join("");
  setStat("statTotal", subs.length);
  setStat("statPending", count[1]);
  setStat("statApproved", count[2]);
  setStat("statRejected", count[3]);
  fillPendingSelect(pending);
  document.querySelectorAll("button.review").forEach((b) => {
    b.onclick = () => {
      $("appId").value = b.dataset.id;
      showReview();
      $("appId").scrollIntoView({ behavior: "smooth", block: "center" });
    };
  });
}

// ---------------------------------------------------- tinjauan (klien)
function fillPendingSelect(pending) {
  const sel = $("appId");
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = pending.length
    ? '<option value="">— pilih versi —</option>' +
      pending.map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`).join("")
    : '<option value="">— belum ada versi yang diajukan —</option>';
  sel.value = pending.includes(current) ? current : "";
  if (sel.value !== review.id) showReview();
}

async function showReview() {
  const id = $("appId").value;
  const box = $("reviewFile");
  review = { id: id || null, hash: null };
  $("appBtn").disabled = true;
  $("rejBtn").disabled = !id;
  if (!id) {
    box.className = "file-box muted";
    box.textContent = "Pilih versi untuk melihat file yang diajukan vendor.";
    return;
  }
  const registered = releaseHash.get(id);
  box.className = "file-box";
  box.textContent = "Memuat file…";

  // Isi file diambil sebagai JSON (base64), bukan lampiran: download manager
  // seperti IDM mencegat respons lampiran sehingga fetch() menerima body kosong.
  const res = await fetch(`/api/files/${registered}/content`, { cache: "no-store" });
  if ($("appId").value !== id) return; // pilihan sudah berganti
  if (!res.ok) {
    box.className = "file-box warn";
    box.innerHTML =
      `<b>File untuk ${escapeHtml(id)} tidak tersedia di server.</b><br>` +
      `Hash terdaftar: <code>${registered}</code><br>Versi ini tidak bisa disetujui dari UI; Anda tetap bisa menolaknya.`;
    return;
  }
  const meta = await res.json();
  if ($("appId").value !== id) return;
  const buf = Uint8Array.from(atob(meta.data), (ch) => ch.charCodeAt(0)).buffer;
  if (buf.byteLength !== meta.size) {
    box.className = "file-box warn";
    box.innerHTML =
      `<b>File ${escapeHtml(meta.name)} tidak terunduh utuh</b> (diterima ${fmtSize(buf.byteLength)} dari ${fmtSize(meta.size)}).<br>` +
      "Kemungkinan dicegat download manager atau ekstensi browser. Muat ulang halaman lalu coba lagi.";
    return;
  }
  const computed = await sha256Of(buf);
  const match = computed === registered;

  let preview = '<p class="muted">Pratinjau tidak tersedia untuk jenis file ini. Unduh untuk memeriksa.</p>';
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  if (/\.pdf$/i.test(meta.name)) {
    // PDF ditampilkan dari data yang sudah diterima (blob), bukan unduhan baru
    previewUrl = URL.createObjectURL(new Blob([buf], { type: "application/pdf" }));
    preview = `<iframe class="preview" src="${previewUrl}" title="Pratinjau ${escapeHtml(meta.name)}"></iframe>`;
  } else if (buf.byteLength <= PREVIEW_MAX) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
      if (!text.includes("\0")) preview = `<pre class="preview"></pre>`;
      box.dataset.text = text;
    } catch (_) {}
  }
  box.className = "file-box " + (match ? "" : "bad");
  box.innerHTML =
    `<div class="file-head"><b>${escapeHtml(meta?.name || "file")}</b> · ${fmtSize(buf.byteLength)}` +
    ` · diunggah ${escapeHtml(meta?.uploadedBy || "-")}` +
    ` <a href="/api/files/${registered}" download="${escapeHtml(meta?.name || "file")}">Unduh</a></div>` +
    `<div class="hash">hash terdaftar di kontrak: ${registered}</div>` +
    `<div class="hash">hash file yang Anda terima: ${computed}</div>` +
    `<div class="badge ${match ? "b2" : "b3"}">${match ? "Hash cocok" : "Hash TIDAK cocok — file berbeda dari yang diajukan"}</div>` +
    preview;
  const pre = box.querySelector("pre.preview");
  if (pre) pre.textContent = box.dataset.text;
  delete box.dataset.text;

  review.hash = computed;
  $("appBtn").disabled = !match;
}

// ------------------------------------------------------- pemeriksaan file
async function verify() {
  const out = $("verResult");
  if (!hashes.ver) {
    out.className = "result warn";
    out.textContent = "Pilih file dulu.";
    return;
  }
  const id = $("verId").value.trim();
  const [foundId, foundStatus] = await reader.findByHash(hashes.ver);
  let msg, cls;
  if (id) {
    const [registered, matches, approved] = await reader.verifyFile(id, hashes.ver);
    const [, st] = await reader.getRelease(id);
    if (approved) {
      cls = "ok"; msg = `LOLOS: file cocok dengan ${id} dan versi itu sudah DISETUJUI klien.`;
    } else if (matches && Number(st) === 3) {
      cls = "bad"; msg = `GAGAL: file cocok dengan ${id}, tetapi versi itu DITOLAK klien.`;
    } else if (matches) {
      cls = "warn"; msg = `GAGAL: file cocok dengan ${id}, tetapi versi itu BELUM disetujui.`;
    } else if (registered) {
      cls = "bad"; msg = `GAGAL: hash file TIDAK cocok dengan hash terdaftar untuk ${id} (file diubah/berbeda).`;
    } else {
      cls = "bad"; msg = `GAGAL: ID versi ${id} belum terdaftar.`;
    }
  } else {
    const fs = Number(foundStatus);
    cls = fs === 2 ? "ok" : fs === 1 ? "warn" : "bad";
    msg = "";
  }
  msg += foundId
    ? ` Hash ini terdaftar sebagai ${foundId} (status: ${STATUS[Number(foundStatus)]}).`
    : " Hash ini tidak dikenal kontrak.";
  out.className = "result " + cls;
  out.textContent = msg.trim();
}

// ------------------------------------------------------------------- init
async function init() {
  me = await fetchMe();
  if (!me) return;
  fillUserHeader();
  $("roleHint").textContent = ROLE_HINT[me.role];
  applyRoleView();
  bindEvents();
  if (await connect()) await loadReleases();
}

function bindEvents() {
  bindFile("regFile", "reg", "regHash");
  bindFile("verFile", "ver", "verHash");

  $("logoutBtn").onclick = logout;
  $("verBtn").onclick = verify;
  $("refreshBtn").onclick = async (e) => {
    const btn = e.currentTarget;
    busy(btn, true);
    try {
      await loadReleases();
    } finally {
      busy(btn, false);
    }
  };
  $("clearLog").onclick = () => ($("log").innerHTML = '<p class="empty">Belum ada aktivitas.</p>');

  // ---- vendor: unggah file ke server, lalu ajukan hash-nya ke kontrak
  on("regBtn", "click", async (e) => {
    const id = $("regId").value.trim();
    const file = $("regFile").files[0];
    if (!file || !hashes.reg) return log("bad", "Ajukan versi", ["Pilih file rilis dulu."]);
    const btn = e.currentTarget;
    busy(btn, true);
    try {
      const { ok } = await submitRelease(id, file, hashes.reg);
      if (ok) {
        $("regId").value = "";
        $("regFile").value = "";
        hashes.reg = null;
        $("regHash").textContent = "hash SHA-256: -";
      }
    } finally {
      busy(btn, false);
    }
  });

  // ---- klien: pilih versi -> file vendor tampil otomatis
  on("appId", "change", showReview);

  on("appBtn", "click", async (e) => {
    const id = review.id;
    if (!id || !review.hash) return;
    const btn = e.currentTarget;
    busy(btn, true);
    const hash = review.hash;
    await sendTx(`Setujui ${id}`, (c, sim) =>
      sim ? c.approveRelease.staticCall(id, hash) : c.approveRelease(id, hash)
    );
    // Jika gagal dan versi yang sama masih dipilih, tombol aktif lagi
    busy(btn, false);
    btn.disabled = !(review.id === id && review.hash === hash);
  });

  on("rejReason", "input", () => {
    $("rejCount").textContent = `${new TextEncoder().encode($("rejReason").value).length} / 500 byte`;
  });

  on("rejBtn", "click", async (e) => {
    const id = review.id;
    const reason = $("rejReason").value.trim();
    if (!id) return;
    if (!reason) return log("bad", `Tolak ${id}`, ["Alasan penolakan wajib diisi."]);
    if (!confirm(`Tolak versi ${id}?\n\nAlasan: ${reason}\n\nKeputusan ini tidak bisa diubah.`)) return;
    const btn = e.currentTarget;
    busy(btn, true);
    const { ok } = await sendTx(`Tolak ${id}`, (c, sim) =>
      sim ? c.rejectRelease.staticCall(id, reason) : c.rejectRelease(id, reason)
    );
    if (ok) {
      $("rejReason").value = "";
      $("rejCount").textContent = "0 / 500 byte";
    }
    busy(btn, false);
    btn.disabled = !review.id;
  });
}

init();
