# Naskah Demo 8 Menit

**Persiapan (sebelum demo):** `npm run node` (terminal 1), `npm run deploy` lalu `npm run ui` (terminal 2), buka http://localhost:5173. Siapkan juga terminal 3. Login demo: `vendor`/`vendor123` dan `klien`/`klien123` (pakai dua jendela browser, mis. satu jendela biasa dan satu jendela incognito).

## 1 menit — Masalah
- Klien perlu kepastian bahwa file yang dirilis adalah file yang **sama** dengan yang ia setujui.
- Aktor: vendor (mengajukan) dan klien (menyetujui atau menolak dengan alasan). Hanya dua akun ini yang bisa login.
- Batasan: persetujuan bukan bukti bahwa file bebas bug.

## 3 menit — Alur sukses (UI)
1. Login sebagai **vendor**. Tunjukkan bahwa hanya kartu *Ajukan versi* yang tampil. Isi ID `v1.0.0`, pilih `dummy-files/aplikasi-kasir-v1.0.0.txt`, lalu klik **Ajukan**. Tunjukkan di log: tx hash, receipt, gas, dan event `ReleaseSubmitted`. Di tabel, status menjadi *Diajukan*.
2. Di jendela lain, login sebagai **klien**. Klik **Tinjau** pada baris `v1.0.0` (atau pilih versinya). File dari vendor tampil otomatis beserta isinya dan tanda **Hash cocok**. Klik **Setujui**. Tunjukkan event `ReleaseApproved` dan status *Disetujui*.
3. Di kartu *Periksa file*, periksa file asli dengan `v1.0.0`. Hasilnya **LOLOS**.
4. Periksa `aplikasi-kasir-v1.0.0-DIUBAH.txt` dengan `v1.0.0`. Hasilnya **GAGAL** (hash tidak cocok).
5. Sebagai **vendor**, ajukan revisi `v1.0.1` dengan `aplikasi-kasir-v1.0.1.txt`. Periksa file itu: cocok, tetapi **belum disetujui**.
6. Sebagai **klien**, tolak `v1.0.1` dengan alasan, mis. "Total belanja salah saat diskon 10%". Tunjukkan event `ReleaseRejected`, status *Ditolak*, dan alasannya terlihat di tabel milik vendor.

## 2 menit — Dua penolakan
1. **Penolakan karena aktor:** buka **Uji coba** (`/ujicoba`). Sebagai **vendor**, pilih versi yang masih *Diajukan* lalu klik **Setujui** → `NotClient(...)`. Sebagai **klien**, coba **Ajukan** → `NotVendor(...)`. Tunjukkan kotak *Hasil percobaan terakhir*: ditolak sebelum broadcast, tanpa receipt, status tetap. (Cadangan di terminal 3: `npm run test:aktor` atau `npm run demo` bagian 2.)
2. **Penolakan karena aturan:** sebagai **vendor**, coba ajukan `v1.0.0` dengan file DIUBAH. Hasilnya `VersionAlreadyRegistered(v1.0.0)`, dan hash lama tetap.
   (Alternatif di terminal: klien menolak tanpa alasan → `EmptyReason`, atau menyetujui versi yang sudah ditolak → `AlreadyRejected`.)
3. Tekankan bahwa UI menyembunyikan aksi peran lain hanya demi kenyamanan. Yang menegakkan izin adalah **kontrak** (dan gateway memastikan tiap sesi hanya memakai alamatnya sendiri).
   Bisa juga tampilkan `npm test` (22 passing) di terminal.

## 2 menit — Pengukuran dan keputusan
- Tampilkan tabel ringkasan dari `docs/EVALUASI.md`, atau jalankan `npm run measure`: daftar ±98 rb gas, setuju ±33 rb gas, latensi lokal ±55–100 ms.
- Batas hasil: latensi lokal ≠ finality produksi, dan harga gas Hardhat bukan harga pasar.
- Temuan evaluasi: hash yang sama bisa didaftarkan di ID lain. Perbaikannya `HashAlreadyRegistered`, dan tes ulang 16/16 lulus (saat itu). Total tes sekarang 22, semuanya lulus.
- Keputusan: blockchain berguna jika tidak ada operator netral. Jika ada pihak tepercaya, database ber-audit log + tanda tangan digital sudah cukup.
