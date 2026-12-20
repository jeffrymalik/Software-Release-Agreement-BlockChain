# Evaluasi

## A. Risiko/kekurangan pengujian yang ditelaah, perbaikan, dan uji ulang

### Temuan 1 (utama): hash file yang sudah disetujui bisa didaftarkan ulang dengan ID lain

**Risiko.** Versi awal kontrak hanya melarang ID yang sama didaftarkan dua kali. Kontrak tidak mengecek apakah **hash** yang sama sudah dipakai ID lain. Akibatnya vendor bisa mendaftarkan file yang sudah disetujui sebagai `v1.0.0` dengan ID baru, misalnya `v1.0.0-hotfix`. Hasilnya:
- satu file punya dua catatan dengan status berbeda (Disetujui dan Diajukan), sehingga pemeriksaan berdasarkan hash (`findByHash`) menjadi ambigu;
- vendor bisa memberi label “hotfix” pada file yang sebenarnya tidak berubah.

Pengujian awal tidak menangkap ini, karena semua tes aturan hanya memakai **ID** yang sama, tidak pernah **hash** yang sama.

**Uji yang ditambahkan.** `test/ReleaseApproval.test.js`, blok `[EVALUASI] Hash yang sama tidak boleh dipakai di ID versi lain`.

**Hasil sebelum perbaikan** (`results/evaluasi-sebelum-perbaikan.txt`):
```
15 passing
1 failing
  [EVALUASI] ... menolak pendaftaran file v1.0.0 (sudah disetujui) dengan ID baru:
  AssertionError: Expected transaction to be reverted with custom error 'HashAlreadyRegistered', but it didn't revert
```

**Perbaikan** (`contracts/ReleaseApproval.sol`): tambah mapping `versionOfHash` dan pengecekan ini:
```solidity
if (bytes(versionOfHash[fileHash]).length != 0) {
    revert HashAlreadyRegistered(fileHash, versionOfHash[fileHash]);
}
```

**Hasil uji ulang** (`results/evaluasi-sesudah-perbaikan.txt`): **16 passing, 0 failing.** Angka 16 adalah jumlah tes saat evaluasi ini dilakukan. Setelah itu ditambah tes penolakan oleh klien, sehingga total sekarang **22 tes** dan semuanya lulus (`npm test`).

**Dampak samping.** Dengan aturan ini, file yang sama tidak bisa didaftarkan ulang di kontrak yang sama. Karena itu `scripts/demo.js` selalu men-deploy kontrak baru supaya demo bisa diulang.

### Temuan 2: penolakan tidak selalu terjadi sebelum broadcast

**Risiko.** Panduan meminta kami membedakan penolakan *sebelum broadcast* (tanpa receipt) dari transaksi yang ditambang lalu gagal. Saat demo dijalankan ke `hardhat node`, kasus “klien menyetujui versi yang sama dua kali” ternyata **ter-broadcast dan ditambang dengan receipt status 0**. Bukti di log node:
```
eth_sendTransaction  ReleaseApproval#approveRelease
Gas used: 25384 of 33333   Block #10
Error: ... reverted with custom error AlreadyApproved
```
Kasus lain (vendor menyetujui, mengganti hash) ditolak saat `eth_estimateGas`. Jadi perilakunya tidak konsisten: estimasi gas tidak selalu menangkap revert. Akibatnya pengguna membayar gas untuk transaksi yang pasti gagal, dan klaim “tanpa receipt” di laporan bisa salah.

Hal serupa terjadi di tes: signer Hardhat in-process langsung mengirim transaksi tanpa estimasi, sehingga transaksi yang revert tetap ditambang dengan receipt status 0.

**Perbaikan.**
- `scripts/demo.js` dan `frontend/app.js` sekarang menjalankan **simulasi `staticCall` (eth_call)** sebelum mengirim. Jika simulasi revert, transaksi tidak dikirim sama sekali.
- UI juga menangani kasus yang tetap lolos ke jaringan: menampilkan tx hash, receipt status 0, dan alasan revert.
- Tes penolakan aktor sekarang memeriksa bahwa jika ada blok baru, receipt-nya berstatus 0 dan tidak berisi event.

**Uji ulang.** Pada `npm run demo`, semua penolakan ditolak sebelum broadcast, dan tidak ada blok baru yang muncul untuk penolakan (dicek juga di log node: tidak ada `eth_sendTransaction` yang gagal).

**Catatan perbaikan pada alat ukur demo.** Saat uji ulang dari salinan repo yang bersih, `npm run demo` sempat menampilkan peringatan palsu "ada blok baru". Log node menunjukkan tidak ada transaksi gagal yang ditambang. Penyebabnya, `provider.getBlockNumber()` di ethers v6 memakai cache singkat sehingga nomor blok "sebelum" bisa basi. `scripts/demo.js` sekarang membaca nomor blok langsung lewat `eth_blockNumber`, dan peringatan palsu itu tidak muncul lagi.

## B. Pengukuran gas dan waktu submit-ke-receipt

**Cara.** `npm run measure` (`scripts/measure.js`) terhadap `npx hardhat node`.
- Operasi: `registerRelease` (vendor) dan `approveRelease` (klien), 5 ulangan per operasi.
- Kondisi setara: kontrak baru khusus pengukuran; ID dengan panjang sama (`ukur-01`…`ukur-05`); setiap ulangan menulis slot storage baru; ada 1 putaran pemanasan yang tidak dihitung; operasi diselang-seling (daftar, setuju, daftar, …).
- Waktu diukur dari sebelum `sendTransaction` dipanggil sampai receipt diterima. Ini sudah termasuk estimasi gas, broadcast, dan mining lokal.
- Lingkungan: Node v24, Hardhat 2 dengan automine, satu laptop. Pengukuran terakhir dijalankan 21 Desember 2026 pada kontrak versi akhir (sudah termasuk fitur penolakan dengan alasan), dari salinan repo yang bersih.

**Data mentah**: `results/pengukuran-mentah.csv` (lengkap dengan tx hash dan block).

| Operasi | Ulangan | gasUsed | effectiveGasPrice (wei) | Biaya eksekusi (ETH) | Latensi (ms) |
|---|---|---|---|---|---|
| registerRelease | 1 | 98 153 | 1 071 179 001 | 0.0001051394 | 92.10 |
| registerRelease | 2 | 98 153 | 1 054 530 614 | 0.0001035053 | 73.38 |
| registerRelease | 3 | 98 153 | 1 041 776 195 | 0.0001022535 | 100.82 |
| registerRelease | 4 | 98 153 | 1 032 004 967 | 0.0001012944 | 60.89 |
| registerRelease | 5 | 98 153 | 1 024 519 177 | 0.0001005596 | 75.29 |
| approveRelease | 1 | 33 581 | 1 062 310 737 | 0.0000356735 | 64.27 |
| approveRelease | 2 | 33 581 | 1 047 736 589 | 0.0000351840 | 64.13 |
| approveRelease | 3 | 33 581 | 1 036 571 256 | 0.0000348091 | 87.97 |
| approveRelease | 4 | 33 581 | 1 028 017 436 | 0.0000345219 | 68.97 |
| approveRelease | 5 | 33 581 | 1 021 464 308 | 0.0000343018 | 55.09 |

**Ringkasan**

| Operasi | n | Gas median | Gas rentang | Latensi median | Latensi rentang | Biaya median |
|---|---|---|---|---|---|---|
| registerRelease | 5 | 98 153 | 98 153–98 153 | 75.29 ms | 60.89–100.82 ms | 0.000102 ETH |
| approveRelease | 5 | 33 581 | 33 581–33 581 | 64.27 ms | 55.09–87.97 ms | 0.000035 ETH |

Biaya eksekusi = gas terpakai × harga efektif (`effectiveGasPrice` dari receipt).

**Batas hasil**
1. **Latensi lokal ≠ finality produksi.** Angka ±55–100 ms hanyalah waktu RPC + mining instan Hardhat di satu mesin. Di Ethereum mainnet, satu blok sekitar 12 detik dan finality ekonomis sekitar 13 menit. Di L2, waktunya berbeda lagi.
2. **Harga gas adalah simulasi Hardhat.** Harga turun di setiap blok karena base fee EIP-1559 menyesuaikan diri pada blok yang hampir kosong. Harga ini bukan harga pasar, jadi biaya dalam ETH hanyalah ilustrasi. Di jaringan nyata, kalikan gasUsed dengan harga gas saat itu.
3. **Gas bergantung pada data.** Panjang `versionId` memengaruhi gas. Misalnya `v1.0.0` pada tes menghasilkan 33 569 gas, sedangkan `ukur-01` 33 581. Pendaftaran **pertama** di kontrak baru lebih mahal (±115 rb gas) karena menulis `releaseCount` dari nol; itu sebabnya ada pemanasan.
4. **Sampel kecil** (n = 5). Rentang latensi cukup lebar (55–101 ms) dan nilai tertinggi adalah pencilan akibat jitter OS/JIT, bukan sifat kontrak. Gas tetap sama di setiap ulangan karena kondisinya setara.
5. Satu node tanpa beban lain, sehingga tidak ada antrean mempool atau kompetisi fee.

## C. Keputusan

Kontrak layak untuk kebutuhan “klien bisa membuktikan file yang dirilis = file yang ia setujui” ketika tidak ada operator netral. Biayanya dua transaksi per versi (±132 rb gas total). Jika organisasi sudah punya pihak tepercaya, **database ber-audit log + tanda tangan digital** lebih murah dan cukup. Lihat `docs/DESAIN.md`.
