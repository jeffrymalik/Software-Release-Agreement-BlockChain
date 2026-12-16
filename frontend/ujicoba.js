// Halaman /ujicoba: semua aksi (ajukan, setujui, tolak) tampil untuk vendor
// maupun klien. Transaksi tetap dikirim dari akun yang login (gateway server
// memastikannya), jadi aksi yang bukan haknya akan DITOLAK OLEH KONTRAK.
// Fungsi bersama ada di common.js.

// Penjelasan setiap error kontrak dalam bahasa sehari-hari
const ERROR_INFO = {
  NotClient: { kind: "Aktor", text: "Hanya klien yang boleh menyetujui atau menolak versi. Vendor tidak bisa memutuskan versinya sendiri." },
  NotVendor: { kind: "Aktor", text: "Hanya vendor yang boleh mengajukan versi baru." },
  VersionAlreadyRegistered: { kind: "Aturan", text: "ID versi ini sudah terdaftar. Hash tidak bisa diganti; revisi harus memakai ID baru." },
  HashAlreadyRegistered: { kind: "Aturan", text: "File (hash) ini sudah dipakai oleh versi lain. Satu file hanya untuk satu ID versi." },
  EmptyVersionId: { kind: "Aturan", text: "ID versi tidak boleh kosong." },
  ZeroHash: { kind: "Aturan", text: "Hash file tidak boleh nol." },
  VersionNotFound: { kind: "Aturan", text: "ID versi belum terdaftar di kontrak." },
  AlreadyApproved: { kind: "Aturan", text: "Versi ini sudah disetujui. Keputusan tidak bisa diubah." },
  AlreadyRejected: { kind: "Aturan", text: "Versi ini sudah ditolak. Keputusan tidak bisa diubah." },
  HashMismatch: { kind: "Aturan", text: "Hash file yang dikirim berbeda dari hash yang didaftarkan vendor (file diubah)." },
  EmptyReason: { kind: "Aturan", text: "Penolakan wajib disertai alasan." },
  ReasonTooLong: { kind: "Aturan", text: "Alasan penolakan maksimal 500 byte." },
};

let versions = []; // [{ id, hash, status, reason }]

// ------------------------------------------------------------ peran
// Tandai di setiap kartu apakah aksi itu hak akun yang login
function applyExpectations() {
  const map = { vendor: ["expReg"], client: ["expApp", "expRej"] };
  for (const [owner, ids] of Object.entries(map)) {
    const mine = owner === me.role;
    for (const id of ids) {
      const el = $(id);
      el.className = "expect " + (mine ? "yes" : "no");
      el.innerHTML = mine
        ? `<svg class="icon" aria-hidden="true"><use href="#i-check" /></svg><span>Hak Anda: aksi ini <b>diizinkan</b> (selama aturannya terpenuhi).</span>`
        : `<svg class="icon" aria-hidden="true"><use href="#i-x" /></svg><span>Bukan hak ${ROLE_NAME[me.role]}: kontrak akan <b>menolak</b> (${owner === "client" ? "NotClient" : "NotVendor"}).</span>`;
    }
  }
  $("modeHint").innerHTML =
    me.role === "vendor"
      ? "Anda login sebagai <b>Vendor</b>. Coba <b>Setujui</b> atau <b>Tolak</b> versi: kontrak akan menolak dengan <code>NotClient</code>. Ajukan versi juga bisa dicoba dengan aturan yang salah, misalnya ID yang sudah ada."
      : "Anda login sebagai <b>Klien</b>. Coba <b>Ajukan</b> versi: kontrak akan menolak dengan <code>NotVendor</code>. Coba juga setujui dua kali, tolak tanpa alasan, atau setujui dengan file lain.";
}

// ---------------------------------------------------------- daftar versi
async function loadReleases() {
  const subs = await reader.queryFilter(reader.filters.ReleaseSubmitted(), deployment.deployBlock);
  versions = [];
  for (const ev of subs) {
    const id = ev.args.versionId;
    const [hash, st] = await reader.getRelease(id);
    const status = Number(st);
    const reason = status === 3 ? (await reader.getRejection(id))[0] : "";
    versions.push({ id, hash, status, reason, meta: await fileMeta(hash) });
  }
  versions.reverse(); // terbaru di atas

  for (const selId of ["appId", "rejId"]) {
    const sel = $(selId);
    const current = sel.value;
    sel.innerHTML = versions.length
      ? '<option value="">— pilih versi —</option>' +
        versions.map((v) => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.id)} · ${STATUS[v.status]}</option>`).join("") +
        '<option value="v9.9.9">v9.9.9 · (tidak terdaftar)</option>'
      : '<option value="">— belum ada versi —</option><option value="v9.9.9">v9.9.9 · (tidak terdaftar)</option>';
    sel.value = [...sel.options].some((o) => o.value === current) ? current : "";
  }
  updateAppHash();

  $("releases").innerHTML = versions.length
    ? versions
        .map((v) => {
          const file = v.meta
            ? `<a href="/api/files/${v.hash}" download="${escapeHtml(v.meta.name)}">${escapeHtml(v.meta.name)}</a>`
            : '<span class="muted">tidak tersedia</span>';
          return (
            `<tr><td><b>${escapeHtml(v.id)}</b></td><td>${file}</td>` +
            `<td class="mono"><span title="${v.hash}">${v.hash.slice(0, 10)}…${v.hash.slice(-8)}</span></td>` +
            `<td><span class="badge b${v.status}">${STATUS[v.status]}</span></td>` +
            `<td class="reason${v.reason ? " has" : ""}">${v.reason ? escapeHtml(v.reason) : "-"}</td></tr>`
          );
        })
        .join("")
    : '<tr><td colspan="5" class="empty">Belum ada versi. Login sebagai vendor dan ajukan versi dulu.</td></tr>';
}

// Hash yang akan dikirim saat "Setujui"
function approveHash() {
  const src = document.querySelector('input[name="appSrc"]:checked').value;
  if (src === "file") return hashes.appOther || null;
  const v = versions.find((x) => x.id === $("appId").value);
  return v ? v.hash : ethers.ZeroHash; // versi tidak terdaftar: kirim hash nol
}

function updateAppHash() {
  const src = document.querySelector('input[name="appSrc"]:checked').value;
  $("appFile").hidden = src !== "file";
  const h = $("appId").value ? approveHash() : null;
  $("appHash").textContent = "hash yang dikirim: " + (h || "-");
}

// ------------------------------------------------------- hasil percobaan
async function showResult(action, versionId, res) {
  const box = $("lastResult");
  const who = `${ROLE_NAME[me.role]} (${me.displayName})`;
  if (res.stage === "batal" || res.stage === "sesi") {
    box.className = "outcome idle";
    box.textContent = `${action}: dibatalkan sebelum transaksi dikirim. Tidak ada yang berubah.`;
    return;
  }
  let statusNow = "";
  if (versionId) {
    const [, st] = await reader.getRelease(versionId);
    statusNow = STATUS[Number(st)];
  }
  if (res.ok) {
    box.className = "outcome ok";
    box.innerHTML = `
      <div class="outcome-head"><span class="outcome-icon"><svg class="icon"><use href="#i-check" /></svg></span>
        <div><div class="outcome-title">DIIZINKAN KONTRAK</div><div class="outcome-sub"></div></div></div>
      <dl class="step-detail">
        <dt>Tx hash</dt><dd><code>${escapeHtml(res.txHash)}</code></dd>
        <dt>Receipt</dt><dd>block ${escapeHtml(res.block)} · gas ${escapeHtml(res.gasUsed)}</dd>
        <dt>Event</dt><dd><code>${escapeHtml((res.events || []).join("; ") || "-")}</code></dd>
        ${statusNow ? `<dt>Status ${escapeHtml(versionId)}</dt><dd>${escapeHtml(statusNow)}</dd>` : ""}
      </dl>`;
    box.querySelector(".outcome-sub").textContent = `${action} oleh ${who} berhasil dan tercatat di kontrak.`;
    return;
  }
  const info = ERROR_INFO[res.error];
  box.className = "outcome bad";
  box.innerHTML = `
    <div class="outcome-head"><span class="outcome-icon"><svg class="icon"><use href="#i-x" /></svg></span>
      <div><div class="outcome-title">DITOLAK KONTRAK${info ? ` · karena ${info.kind.toLowerCase()}` : ""}</div><div class="outcome-sub"></div></div></div>
    <div class="outcome-error"><code></code></div>
    <dl class="step-detail">
      <dt>Penjelasan</dt><dd class="why"></dd>
      <dt>Transaksi</dt><dd>${res.stage === "broadcast" ? `ter-broadcast lalu gagal (<code>${escapeHtml(res.txHash)}</code>)` : "tidak dikirim (ditolak saat simulasi, tanpa tx hash dan receipt)"}</dd>
      ${statusNow ? `<dt>Status ${escapeHtml(versionId)}</dt><dd>${escapeHtml(statusNow)} (tidak berubah)</dd>` : ""}
    </dl>`;
  box.querySelector(".outcome-sub").textContent = `${action} oleh ${who}`;
  box.querySelector(".outcome-error code").textContent = res.errorText || res.error || "-";
  box.querySelector(".why").textContent = info ? info.text : res.errorText || "-";
}

// Aksi yang lolos simulasi = sah dan AKAN benar-benar dicatat di kontrak utama
const confirmReal = (what) => () =>
  confirm(`Simulasi berhasil: ${what} SAH untuk akun Anda dan akan benar-benar dicatat di kontrak (tidak bisa dibatalkan).\n\nLanjutkan?`);

// ------------------------------------------------------------------- init
async function init() {
  me = await fetchMe();
  if (!me) return;
  fillUserHeader();
  applyExpectations();
  bindEvents();
  if (await connect()) await loadReleases();
}

function bindEvents() {
  bindFile("regFile", "reg", "regHash");
  bindFile("appFile", "appOther", null, updateAppHash);
  $("appId").addEventListener("change", updateAppHash);
  document.querySelectorAll('input[name="appSrc"]').forEach((r) => r.addEventListener("change", updateAppHash));

  $("logoutBtn").onclick = logout;
  $("clearLog").onclick = () => ($("log").innerHTML = '<p class="empty">Belum ada aktivitas.</p>');
  $("refreshBtn").onclick = async (e) => {
    const btn = e.currentTarget;
    busy(btn, true);
    try {
      await loadReleases();
    } finally {
      busy(btn, false);
    }
  };
  $("rejReason").addEventListener("input", () => {
    $("rejCount").textContent = `${new TextEncoder().encode($("rejReason").value).length} / 500 byte`;
  });

  // ---- ajukan (hak vendor)
  $("regBtn").addEventListener("click", async (e) => {
    const id = $("regId").value.trim();
    const file = $("regFile").files[0];
    if (!file || !hashes.reg) return log("bad", "Ajukan versi", ["Pilih file rilis dulu."]);
    const btn = e.currentTarget;
    busy(btn, true);
    try {
      const res = await submitRelease(id, file, hashes.reg);
      await showResult(`Ajukan ${id || "(ID kosong)"}`, id || null, res);
    } finally {
      busy(btn, false);
    }
  });

  // ---- setujui (hak klien)
  $("appBtn").addEventListener("click", async (e) => {
    const id = $("appId").value;
    if (!id) return log("bad", "Setujui versi", ["Pilih versi dulu."]);
    const hash = approveHash();
    if (!hash) return log("bad", "Setujui versi", ["Pilih file lain dulu, atau pakai hash terdaftar."]);
    const btn = e.currentTarget;
    busy(btn, true);
    try {
      const res = await sendTx(
        `Setujui ${id}`,
        (c, sim) => (sim ? c.approveRelease.staticCall(id, hash) : c.approveRelease(id, hash)),
        confirmReal(`menyetujui ${id}`)
      );
      await showResult(`Setujui ${id}`, id, res);
    } finally {
      busy(btn, false);
    }
  });

  // ---- tolak (hak klien). Alasan kosong sengaja TIDAK dicegah di sini:
  // biar kontrak yang menolak (EmptyReason).
  $("rejBtn").addEventListener("click", async (e) => {
    const id = $("rejId").value;
    if (!id) return log("bad", "Tolak versi", ["Pilih versi dulu."]);
    const reason = $("rejReason").value.trim();
    const btn = e.currentTarget;
    busy(btn, true);
    try {
      const res = await sendTx(
        `Tolak ${id}`,
        (c, sim) => (sim ? c.rejectRelease.staticCall(id, reason) : c.rejectRelease(id, reason)),
        confirmReal(`menolak ${id}`)
      );
      await showResult(`Tolak ${id}`, id, res);
    } finally {
      busy(btn, false);
    }
  });
}

init();
