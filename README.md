# Capstone Blockchain — Studi Kasus 4: Persetujuan Rilis Software

Vendor **mengajukan** **ID versi + hash SHA-256 file rilis**, lalu klien **menyetujui** atau **menolak** versi itu (penolakan wajib disertai alasan). Siapa pun bisa memeriksa apakah sebuah file adalah file yang disetujui. Semua aturan izin dan status ditegakkan di smart contract (`contracts/ReleaseApproval.sol`), bukan hanya di UI.

Persetujuan hanya membuktikan bahwa file dengan hash tersebut disetujui klien

Semua akun dan data adalah **sintetis** (akun bawaan Hardhat dan file teks dummy). Tidak ada dana sungguhan.

## Isi repo

| Path | Isi |
|---|---|
| `contracts/ReleaseApproval.sol` | Smart contract utama |
| `test/ReleaseApproval.test.js` | 22 tes otomatis (3 kategori wajib + penolakan + revisi + evaluasi) |
| `scripts/deploy.js` | Skrip deploy → `deployments/localhost.json` & `frontend/deployment.json` |
| `scripts/demo.js` | Skenario demo lengkap di terminal |
| `scripts/measure.js` | Pengukuran gas & latensi submit→receipt |
| `scripts/hash-file.js` | Hitung SHA-256 file (di luar kontrak) |
| `scripts/serve-ui.js` | Server UI: login, sesi, gateway RPC, unggah/unduh file |
| `frontend/index.html`, `frontend/app.js` | Dashboard (`/`): aksi sesuai peran |
| `frontend/ujicoba.html`, `frontend/ujicoba.js` | Halaman uji coba (`/ujicoba`): semua aksi untuk semua peran |
| `frontend/common.js`, `frontend/style.css` | Fungsi & tampilan bersama |
| `frontend/login.html`, `frontend/login.js`, `frontend/img/` | Halaman login (foto di `img/login.jpg`) |
| `scripts/auth.js`, `scripts/set-password.js`, `config/users.json` | Autentikasi: akun vendor & klien (password di-hash scrypt) |
| `dummy-files/` | File rilis dummy: v1.0.0, v1.0.0 yang DIUBAH, v1.0.1 |
| `docs/DESAIN.md` | Desain satu halaman |
| `docs/EVALUASI.md` | Evaluasi risiko + pengukuran |
| `docs/DEMO.md` | Naskah demo 8 menit |
| `results/` | Data mentah pengukuran & log tes sebelum/sesudah perbaikan |

## Prasyarat

- Node.js 18 atau lebih baru (diuji dengan Node 22)
- Tidak perlu internet saat kompilasi. Compiler Solidity 0.8.24 diambil dari paket npm `solc` yang versinya terkunci di `package-lock.json`.

## Menjalankan dari repo baru

```bash
npm ci                 # pasang dependency persis sesuai package-lock.json
npm run compile
npm test               # 22 tes harus lulus
```

Untuk demo, buka **3 terminal**:

```bash
# Terminal 1 — jaringan lokal (biarkan menyala)
npm run node

# Terminal 2 — deploy, lalu jalankan UI
npm run deploy
npm run ui             # buka http://localhost:5173 lalu login

# Terminal 3 — opsional
npm run demo           # skenario lengkap di terminal (deploy kontrak demo sendiri)
npm run measure        # pengukuran gas & latensi → results/
npm run hash -- dummy-files/aplikasi-kasir-v1.0.0.txt
```

Jika `npm run node` di-restart, semua state hilang. Jalankan `npm run deploy` lagi lalu muat ulang UI.
Jika server UI di-restart, semua sesi hilang dan pengguna harus login ulang.

## Akun & hak akses

Aplikasi hanya punya **dua akun**: vendor dan klien (akun bawaan Hardhat, data sintetis).

| Login (demo) | Peran | Alamat | Hak akses |
|---|---|---|---|
| `vendor` / `vendor123` | **Vendor** | `0x7099…79C8` (akun #1) | Mengajukan versi (`registerRelease`) |
| `klien` / `klien123` | **Klien** | `0x3C44…93BC` (akun #2) | Menyetujui (`approveRelease`) atau menolak dengan alasan (`rejectRelease`) |

Akun #0 hanya dipakai untuk deploy. Ganti password demo sebelum dipakai di luar laptop sendiri:

```bash
npm run set-password -- vendor PasswordBaruVendor
npm run set-password -- klien  PasswordBaruKlien
```

**Cara kerja autentikasi (3 lapis):**

1. **Login.** `POST /api/login` memeriksa password (hash scrypt + salt, perbandingan waktu-konstan). Login yang gagal 5 kali dari IP yang sama dikunci 1 menit. Sesi disimpan sebagai cookie `HttpOnly; SameSite=Strict` dan berlaku 8 jam.
2. **Gateway RPC.** Browser tidak bicara langsung ke node. Semua JSON-RPC lewat `POST /rpc` di server UI, yang hanya meneruskan transaksi dari **alamat milik akun yang login** dan hanya ke kontrak `ReleaseApproval`. Metode berbahaya (`hardhat_*`, `evm_*`, `eth_sign`, dan sejenisnya) diblokir.
3. **Kontrak.** Hak akses per fungsi tetap ditegakkan on-chain (`NotVendor`, `NotClient`). Dashboard hanya menampilkan aksi sesuai peran; untuk membuktikan bahwa kontrak yang menolak, pakai halaman **`/ujicoba`** (lihat bagian Pengujian), `npm run test:aktor`, atau `npm run demo`.

**File rilis (off-chain).** Saat mengajukan, file vendor diunggah ke server UI (`uploads/`, nama file = hash SHA-256 isinya; hanya vendor yang boleh mengunggah, maks. 20 MB). Klien tidak perlu memilih file: ia memilih versi, lalu UI mengunduh file vendor, menampilkan pratinjau (untuk file teks), dan **menghitung ulang hash-nya di browser**. Hash hasil hitungan itulah yang dikirim ke `approveRelease`, jadi jika file di server diganti, kontrak menolak dengan `HashMismatch`. Folder `uploads/` tidak ikut di-commit.

> Batasan: node Hardhat di `127.0.0.1:8545` tetap terbuka untuk proses lain di laptop yang sama. Gateway melindungi jalur lewat UI, bukan node itu sendiri. Di jaringan sungguhan, setiap pihak memegang kunci privatnya sendiri (mis. lewat dompet).

## Aturan kontrak

| Aturan | Error jika dilanggar |
|---|---|
| Hanya vendor yang bisa mendaftarkan | `NotVendor` |
| Hanya klien yang bisa menyetujui atau menolak (vendor tidak bisa memutuskan versinya sendiri) | `NotClient` |
| Penolakan wajib menyertakan alasan (maks. 500 byte) | `EmptyReason`, `ReasonTooLong` |
| ID versi tidak boleh kosong, hash tidak boleh nol | `EmptyVersionId`, `ZeroHash` |
| Hash tidak bisa diganti pada ID yang sama (ID tidak bisa didaftarkan ulang) | `VersionAlreadyRegistered` |
| Satu hash hanya untuk satu ID versi (hasil evaluasi) | `HashAlreadyRegistered` |
| Hanya versi terdaftar yang bisa disetujui | `VersionNotFound` |
| Klien harus menyebut hash yang ia periksa, dan hash itu harus cocok | `HashMismatch` |
| Versi yang sudah diputuskan tidak bisa diputuskan ulang | `AlreadyApproved`, `AlreadyRejected` |

Alur: `belum terdaftar → Diajukan → Disetujui | Ditolak`. Alasan penolakan tersimpan di kontrak (`getRejection`) dan di event `ReleaseRejected`. Revisi (termasuk setelah ditolak) memakai ID baru dan file baru, lalu mulai dari *Diajukan*.

## Pengujian

Ada dua cara menguji aturan kontrak: **tes otomatis** di terminal dan **uji coba manual** di browser.

### 1. Tes otomatis (terminal)

Tidak perlu node yang menyala; Hardhat membuat jaringan sendiri untuk setiap tes.

```bash
npm test               # semua tes (22 tes)
npm run test:sukses    # [WAJIB 1] alur sukses
npm run test:aktor     # [WAJIB 2] penolakan karena aktor (4 tes)
npm run test:aturan    # [WAJIB 3] penolakan karena aturan
npm run test:tolak     # klien menolak dengan alasan
npx hardhat test --grep "kata kunci"   # hanya tes yang judulnya mengandung kata kunci
npm run test:gas       # laporan gas per fungsi
```

| Kategori | Tes |
|---|---|
| Sukses | `[WAJIB 1]` klien menyetujui v1.0.0. Tes memeriksa tx hash, receipt, event `ReleaseApproved`, dan state akhir *Disetujui*. |
| Penolakan karena aktor | `[WAJIB 2]` vendor/akun luar menyetujui, vendor/akun luar menolak, klien/akun luar mengajukan. Prasyarat bisnis valid, alasan penolakan dicek, state tetap. |
| Penolakan karena aturan | `[WAJIB 3]` ganti hash pada ID yang sama, setujui dua kali, hash tidak cocok, ID belum terdaftar, input kosong. Semuanya memakai aktor berwenang, alasan penolakan dicek, state tetap. |
| Penolakan oleh klien | Tolak dengan alasan (event `ReleaseRejected`), alasan kosong/terlalu panjang, keputusan tidak bisa diulang, revisi setelah ditolak. |

### 2. Uji coba manual di browser (`/ujicoba`)

Butuh `npm run node`, `npm run deploy`, dan `npm run ui`. Login, lalu klik **Uji coba** di dashboard (atau buka `http://localhost:5173/ujicoba`).

Halaman ini menampilkan **semua** aksi (Ajukan, Setujui, Tolak) untuk vendor maupun klien. Transaksi selalu dikirim dari akun yang login, jadi yang menolak aksi di luar hak akun itu adalah **kontrak**. Setiap percobaan menampilkan keputusan kontrak, nama error, penjelasannya, dan status versi setelahnya.

| Login sebagai | Coba | Hasil yang diharapkan |
|---|---|---|
| Vendor | Setujui versi | Ditolak · `NotClient` |
| Vendor | Tolak versi | Ditolak · `NotClient` |
| Vendor | Ajukan dengan ID yang sudah ada | Ditolak · `VersionAlreadyRegistered` |
| Klien | Ajukan versi | Ditolak · `NotVendor` |
| Klien | Tolak dengan alasan kosong | Ditolak · `EmptyReason` |
| Klien | Setujui versi yang sudah disetujui | Ditolak · `AlreadyApproved` |
| Klien | Setujui dengan pilihan **File lain** | Ditolak · `HashMismatch` |
| Klien | Setujui/tolak `v9.9.9 (tidak terdaftar)` | Ditolak · `VersionNotFound` |

Aksi yang ditolak hanya disimulasikan (`eth_call`): tidak ada transaksi yang dikirim dan data tidak berubah. Aksi yang **sah** (misalnya klien menyetujui versi yang masih *Diajukan*) memunculkan konfirmasi dulu, lalu benar-benar dicatat di kontrak utama. Pilih **Batal** jika hanya ingin mencoba.

## Kontribusi anggota

| Nama | NIM | Kontribusi |
|---|---|---|
| Jeffry Malik | 2413000001 | Ketua kelompok; smart contract `ReleaseApproval.sol` (alur ajukan, setujui, tolak dengan alasan) dan integrasi akhir |
| Annisa Nurahma | 2413000008 | Tes otomatis `test/ReleaseApproval.test.js` (3 kategori wajib + penolakan oleh klien) dan perintah `test:*` |
| Putri Victoria Vivena Danamik | 2413000007 | Tampilan: halaman login, dashboard per peran, halaman `/ujicoba`, dan `style.css` |
| Jasson Alessandro Halim | 2413000014 | Server UI & autentikasi (`serve-ui.js`, `auth.js`, `set-password.js`), unggah file rilis, skrip deploy |
| Dinda Maharani | 2413000016 | Dokumen `docs/DESAIN.md` & `docs/EVALUASI.md`, pengukuran gas/latensi (`measure.js`), naskah dan skenario demo |

**Commit final:** `_isi hash commit final_`

## Catatan penggunaan AI

Proyek ini dikembangkan dengan bantuan **Claude (Anthropic)** melalui **Claude Code** sebagai asisten pemrograman. AI dipakai untuk menulis draf kode dan dokumen; **keputusan desain, pengujian, dan tanggung jawab atas isi proyek ada pada kelompok**.

### Bagian yang dibantu AI

| Bagian | Bantuan AI |
|---|---|
| Smart contract | Kerangka awal `ReleaseApproval.sol`, lalu fitur penolakan dengan alasan (`rejectRelease`, status *Ditolak*, `EmptyReason`, `ReasonTooLong`, `AlreadyRejected`) |
| Tes | Draf 22 tes otomatis, termasuk tes penolakan oleh klien, dan perintah `test:aktor` / `test:aturan` / dll. |
| Autentikasi & server | Login vendor/klien (hash scrypt, sesi cookie, batas percobaan), gateway RPC yang mengunci alamat per sesi, unggah/unduh file rilis |
| Tampilan | Halaman login, dashboard per peran, halaman `/ujicoba`, dan desain ulang tampilan |
| Skrip & dokumen | Skrip deploy/demo/pengukuran, draf `README.md`, `docs/DESAIN.md`, `docs/EVALUASI.md`, `docs/DEMO.md` |

### Keputusan dari kelompok

AI tidak menentukan kebutuhan; kebutuhan berikut ditetapkan oleh kelompok dan AI diminta menerapkannya:

- Aplikasi hanya punya **dua akun**: vendor (mengajukan) dan klien (menyetujui atau menolak).
- Penolakan **wajib disertai alasan**.
- Klien **tidak memilih file sendiri**, tetapi melihat file yang diajukan vendor.
- Dashboard hanya menampilkan aksi sesuai peran; pembuktian bahwa kontrak yang menolak dipindah ke halaman **`/ujicoba`** yang bisa dicoba manual, **tanpa akun luar**.
- Tampilan dibuat lebih menarik, dan halaman login memakai foto kelompok.

### Masalah yang ditemukan selama pengembangan

- **File PDF terbaca 0 byte di halaman klien.** Penyebabnya Internet Download Manager (IDM) mencegat unduhan. Perbaikannya: isi file untuk tinjauan dikirim sebagai JSON, dan ditambah pengecekan ukuran file.
- **Gagal login vendor** karena password sempat diganti dengan `npm run set-password`. Password lama tidak bisa dipulihkan (hanya hash yang disimpan), jadi diatur ulang.
- Beberapa masalah tampilan (label terpotong, tabel terlalu tinggi di ponsel) ditemukan dari screenshot lalu diperbaiki.

### Verifikasi oleh kelompok

Centang hanya setelah benar-benar dilakukan:

- [ ] Setiap anggota membaca dan bisa menjelaskan bagian yang menjadi tanggung jawabnya (lihat tabel Kontribusi)
- [ ] `npm ci`, `npm run compile`, dan `npm test` dijalankan di laptop kelompok: 22 tes lulus
- [ ] Alur di browser dicoba: vendor mengajukan, klien menyetujui, klien menolak dengan alasan
- [ ] Semua percobaan di tabel `/ujicoba` dicoba dan hasilnya sesuai
- [ ] `npm run measure` dijalankan ulang di laptop kelompok, dan angka di `docs/EVALUASI.md` diperbarui dari hasil itu (termasuk gas `rejectRelease`)
- [ ] Bagian yang diubah sendiri oleh kelompok setelah draf AI: _[sebutkan, mis. menambah tes X, mengubah teks Y]_

### Batasan

- AI bisa salah. Kode dan angka di proyek ini dianggap benar hanya setelah diperiksa dan dijalankan ulang oleh kelompok.
- Hasil pengukuran gas dan latensi harus berasal dari laptop kelompok, bukan disalin dari draf.
- Semua akun, file, dan data di proyek ini sintetis; tidak ada data atau dana sungguhan.
