// Menjalankan seluruh skenario demo terhadap node lokal (http://127.0.0.1:8545)
// memakai ethers lewat JSON-RPC, sama seperti UI.
// Pemakaian (setelah `npx hardhat node` dan deploy):  npm run demo
//
// Penolakan terjadi saat estimateGas, yaitu SEBELUM transaksi di-broadcast,
// sehingga tidak ada hash transaksi maupun receipt.
const { ethers } = require("ethers");
const path = require("path");
const { sha256File } = require("./hash-util");

const RPC = process.env.RPC_URL || "http://127.0.0.1:8545";
const artifact = require(path.join(__dirname, "..", "artifacts", "contracts", "ReleaseApproval.sol", "ReleaseApproval.json"));
const STATUS = ["Belum terdaftar", "Diajukan", "Disetujui", "Ditolak"];
const file = (n) => path.join(__dirname, "..", "dummy-files", n);

async function main() {
  const provider = new ethers.JsonRpcProvider(RPC);
  const iface = new ethers.Interface(artifact.abi);
  const [deployerAddr, vendorAddr, clientAddr] = (await provider.listAccounts()).map((a) => a.address);
  const roles = { vendor: vendorAddr, client: clientAddr };

  // Demo selalu memakai kontrak BARU agar bisa diulang dengan hash file asli
  // (aturan kontrak melarang hash yang sama didaftarkan dua kali).
  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, await provider.getSigner(deployerAddr));
  const deployed = await factory.deploy(vendorAddr, clientAddr);
  await deployed.waitForDeployment();
  const address = await deployed.getAddress();

  const as = async (role) => new ethers.Contract(address, artifact.abi, await provider.getSigner(roles[role]));
  const reader = new ethers.Contract(address, artifact.abi, provider);

  // Simulasi dulu (eth_call / staticCall). Jika revert, transaksi TIDAK dikirim:
  // ditolak sebelum broadcast -> tidak ada tx hash dan receipt.
  // (Hasil evaluasi: tanpa langkah ini, sebagian penolakan sempat ter-broadcast
  //  dan ditambang sebagai receipt status 0. Lihat docs/EVALUASI.md.)
  const kirim = async (role, fn, ...args) => {
    const c = await as(role);
    await c[fn].staticCall(...args);
    return c[fn](...args);
  };

  const V1 = "v1.0.0";
  const V101 = "v1.0.1";
  // Hash SHA-256 dihitung di luar kontrak dari file dummy
  const hashV1 = sha256File(file("aplikasi-kasir-v1.0.0.txt"));
  const hashV1Diubah = sha256File(file("aplikasi-kasir-v1.0.0-DIUBAH.txt"));
  const hashV101 = sha256File(file("aplikasi-kasir-v1.0.1.txt"));

  const ok = async (label, txPromise) => {
    const t0 = performance.now();
    const tx = await txPromise();
    const r = await tx.wait();
    const ms = (performance.now() - t0).toFixed(1);
    const events = r.logs.map((l) => iface.parseLog(l)).map((e) => `${e.name}(${e.args.versionId})`);
    console.log(`  ✔ ${label}`);
    console.log(`      hash ${tx.hash}`);
    console.log(`      receipt: status ${r.status}, block ${r.blockNumber}, gas ${r.gasUsed}, ${ms} ms, event ${events.join(", ")}`);
  };
  // Nomor blok dibaca langsung lewat RPC (eth_blockNumber). provider.getBlockNumber()
  // di ethers v6 memakai cache singkat, sehingga bisa memberi angka basi dan
  // memunculkan peringatan "ada blok baru" palsu.
  const blokSekarang = async () => Number(await provider.send("eth_blockNumber", []));
  const ditolak = async (label, fn) => {
    const blokSebelum = await blokSekarang();
    try {
      await fn();
      console.log(`  ✘ ${label}: TIDAK ditolak (seharusnya ditolak!)`);
    } catch (e) {
      if ((await blokSekarang()) !== blokSebelum) console.log("  ! ada blok baru: transaksi gagal sempat ditambang");
      let err = e.shortMessage || e.message;
      try {
        const p = e.revert || iface.parseError(e.data);
        err = `${p.name}(${[...p.args].join(", ")})`;
      } catch (_) {}
      console.log(`  ✔ ${label}: DITOLAK -> ${err} (sebelum broadcast, tanpa receipt)`);
    }
  };
  const status = async (id) => {
    const [fh, s] = await reader.getRelease(id);
    console.log(`      state ${id}: status=${STATUS[Number(s)]}, hash=${fh.slice(0, 18)}...`);
  };

  console.log(`Kontrak demo baru ${address} @ ${RPC}\n`);
  console.log("1) Alur sukses");
  await ok(`vendor mendaftarkan ${V1}`, () => kirim("vendor", "registerRelease", V1, hashV1));
  await status(V1);
  await ok(`klien menyetujui ${V1}`, () => kirim("client", "approveRelease", V1, hashV1));
  await status(V1);

  console.log("\n2) Penolakan karena aktor");
  await ok(`vendor mendaftarkan revisi ${V101}`, () => kirim("vendor", "registerRelease", V101, hashV101));
  await ditolak(`vendor menyetujui ${V101} sendiri`, () => kirim("vendor", "approveRelease", V101, hashV101));
  await ditolak(`vendor menolak ${V101} sendiri`, () => kirim("vendor", "rejectRelease", V101, "uji"));
  await ditolak(`klien mengajukan versi`, () => kirim("client", "registerRelease", "v9.9.9", hashV1Diubah));
  await status(V101);

  console.log("\n3) Penolakan karena aturan");
  await ditolak(`vendor mengganti hash ${V1}`, () => kirim("vendor", "registerRelease", V1, hashV1Diubah));
  await ditolak(`klien menyetujui ${V1} lagi`, () => kirim("client", "approveRelease", V1, hashV1));
  await ditolak(`klien menolak ${V101} tanpa alasan`, () => kirim("client", "rejectRelease", V101, ""));
  await status(V1);

  console.log("\n4) Klien menolak dengan alasan");
  const ALASAN = "Total belanja salah saat diskon 10% (temuan UAT)";
  await ok(`klien menolak ${V101}`, () => kirim("client", "rejectRelease", V101, ALASAN));
  await status(V101);
  const [alasan] = await reader.getRejection(V101);
  console.log(`      alasan: "${alasan}"`);
  await ditolak(`klien menyetujui ${V101} yang sudah ditolak`, () => kirim("client", "approveRelease", V101, hashV101));

  console.log("\n5) Pemeriksaan file (hash dihitung di luar kontrak)");
  const cek = async (label, id, hash) => {
    const [reg, cocok, setuju] = await reader.verifyFile(id, hash);
    console.log(`  ${setuju ? "LOLOS" : "GAGAL"}  ${label}: terdaftar=${reg}, hashCocok=${cocok}, disetujui=${setuju}`);
  };
  await cek(`file asli vs ${V1}`, V1, hashV1);
  await cek(`file DIUBAH vs ${V1}`, V1, hashV1Diubah);
  await cek(`file revisi (ditolak) vs ${V101}`, V101, hashV101);
  const [idDiubah] = await reader.findByHash(hashV1Diubah);
  console.log(`  findByHash(file DIUBAH) -> "${idDiubah}" (tidak dikenal)`);

  console.log("\nCatatan: persetujuan hanya membuktikan file ITU yang disetujui klien, bukan bahwa file bebas bug.");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
