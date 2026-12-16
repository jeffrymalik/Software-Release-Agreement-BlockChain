// Mengukur gas dan waktu submit-ke-receipt untuk DUA operasi tulis:
//   1. registerRelease (vendor)
//   2. approveRelease  (klien)
// Masing-masing minimal 5 ulangan dengan kondisi setara.
//
// Pemakaian (node lokal harus berjalan: `npx hardhat node`):
//   npm run measure                 # 5 ulangan
//   REPS=10 npm run measure         # 10 ulangan
//
// Kondisi setara:
//   - satu kontrak baru khusus pengukuran (state awal sama),
//   - ID versi panjangnya sama ("ukur-01" ... "ukur-NN"),
//   - setiap ulangan menulis ke slot storage baru (biaya SSTORE setara),
//   - jaringan Hardhat lokal dengan automine (1 tx = 1 blok), tanpa beban lain,
//   - 1 putaran pemanasan (warm-up) tidak ikut dihitung.
// Waktu diukur dari sebelum sendTransaction dipanggil sampai receipt diterima
// (termasuk estimateGas + broadcast + mining lokal). Ini BUKAN finality produksi.
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const RPC = process.env.RPC_URL || "http://127.0.0.1:8545";
const REPS = Math.max(5, Number(process.env.REPS || 5));
const artifact = require(path.join(__dirname, "..", "artifacts", "contracts", "ReleaseApproval.sol", "ReleaseApproval.json"));

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

async function main() {
  const provider = new ethers.JsonRpcProvider(RPC);
  const net = await provider.getNetwork();
  const [deployerAddr, vendorAddr, clientAddr] = (await provider.listAccounts()).map((a) => a.address);
  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, await provider.getSigner(deployerAddr));
  const c = await factory.deploy(vendorAddr, clientAddr);
  await c.waitForDeployment();
  const address = await c.getAddress();
  const asVendor = c.connect(await provider.getSigner(vendorAddr));
  const asClient = c.connect(await provider.getSigner(clientAddr));

  const id = (i) => `ukur-${String(i).padStart(2, "0")}`;
  const hashOf = (i) => ethers.sha256(ethers.toUtf8Bytes(`file-dummy-pengukuran-${String(i).padStart(2, "0")}`));

  const timed = async (sendFn) => {
    const t0 = performance.now();
    const tx = await sendFn();
    const r = await tx.wait();
    const ms = performance.now() - t0;
    return { tx, r, ms };
  };

  // Warm-up (tidak dihitung)
  await (await asVendor.registerRelease(id(0), hashOf(0))).wait();
  await (await asClient.approveRelease(id(0), hashOf(0))).wait();

  const rows = [];
  for (let i = 1; i <= REPS; i++) {
    for (const op of ["registerRelease", "approveRelease"]) {
      const send =
        op === "registerRelease"
          ? () => asVendor.registerRelease(id(i), hashOf(i))
          : () => asClient.approveRelease(id(i), hashOf(i));
      const { tx, r, ms } = await timed(send);
      const price = r.gasPrice ?? null; // effectiveGasPrice dari receipt
      rows.push({
        operasi: op,
        ulangan: i,
        versionId: id(i),
        txHash: tx.hash,
        block: r.blockNumber,
        status: r.status,
        gasUsed: Number(r.gasUsed),
        effectiveGasPriceWei: price === null ? "N/A" : price.toString(),
        biayaEksekusiWei: price === null ? "N/A" : (r.gasUsed * price).toString(),
        biayaEksekusiETH: price === null ? "N/A" : ethers.formatEther(r.gasUsed * price),
        latensiMs: Number(ms.toFixed(2)),
      });
    }
  }

  // Ringkasan per operasi
  const summary = {};
  for (const op of ["registerRelease", "approveRelease"]) {
    const rs = rows.filter((r) => r.operasi === op);
    const gas = rs.map((r) => r.gasUsed);
    const lat = rs.map((r) => r.latensiMs);
    const fee = rs.filter((r) => r.biayaEksekusiWei !== "N/A").map((r) => Number(r.biayaEksekusiWei));
    summary[op] = {
      n: rs.length,
      gasMedian: median(gas),
      gasMin: Math.min(...gas),
      gasMax: Math.max(...gas),
      latensiMedianMs: Number(median(lat).toFixed(2)),
      latensiMinMs: Math.min(...lat),
      latensiMaxMs: Math.max(...lat),
      biayaMedianETH: fee.length ? ethers.formatEther(BigInt(Math.round(median(fee)))) : "N/A",
    };
  }

  const meta = {
    waktu: new Date().toISOString(),
    rpc: RPC,
    chainId: Number(net.chainId),
    kontrakPengukuran: address,
    ulanganPerOperasi: REPS,
    node: process.version,
    catatan:
      "Jaringan Hardhat lokal (automine). Latensi lokal TIDAK sama dengan finality jaringan produksi. " +
      "Harga gas efektif adalah harga simulasi Hardhat, bukan harga pasar; biaya dalam ETH hanya ilustrasi.",
  };

  const outDir = path.join(__dirname, "..", "results");
  fs.mkdirSync(outDir, { recursive: true });
  const header = Object.keys(rows[0]);
  const csv = [header.join(","), ...rows.map((r) => header.map((h) => r[h]).join(","))].join("\n");
  fs.writeFileSync(path.join(outDir, "pengukuran-mentah.csv"), csv + "\n");
  fs.writeFileSync(path.join(outDir, "pengukuran-ringkasan.json"), JSON.stringify({ meta, summary }, null, 2));

  console.log(`Pengukuran di ${RPC} (chainId ${meta.chainId}), ${REPS} ulangan per operasi\n`);
  console.table(rows.map(({ txHash, effectiveGasPriceWei, biayaEksekusiWei, ...r }) => r));
  console.table(summary);
  console.log("Data disimpan di results/pengukuran-mentah.csv dan results/pengukuran-ringkasan.json");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
