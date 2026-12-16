# Desain Satu Halaman — Persetujuan Rilis Software (Studi Kasus 4)

**Masalah.** Klien ingin memastikan file yang dirilis vendor adalah file yang sama dengan yang sudah ia periksa dan setujui. Tanpa catatan bersama, vendor bisa (sengaja atau tidak) mengirim file yang berbeda dari yang disetujui, dan klien hanya bisa mengandalkan klaim vendor.

**Aktor dan izin** (alamat tetap, ditentukan saat deploy, dicek di kontrak):

| Aktor | Boleh | Tidak boleh |
|---|---|---|
| Vendor | `registerRelease(versionId, fileHash)` (mengajukan) | menyetujui atau menolak versi apa pun |
| Klien | `approveRelease(versionId, reviewedHash)`, `rejectRelease(versionId, reason)` | mengajukan versi |
| Vendor & klien (baca) | `verifyFile`, `findByHash`, `getRelease`, `getRejection` | — |

Di UI, pengguna harus **login** (hanya ada akun vendor dan klien). Server UI menjadi gateway RPC yang hanya meneruskan transaksi dari alamat milik akun yang login; izin per fungsi tetap dicek kontrak.

**Alur status per ID versi**

```
(belum terdaftar) --registerRelease [vendor]--> DIAJUKAN --approveRelease [klien, hash cocok]--> DISETUJUI
                                                    \
                                                     --rejectRelease [klien, alasan wajib]----> DITOLAK
```

Aturan di kontrak: ID kosong dan hash nol ditolak; **ID yang sudah ada tidak bisa didaftarkan ulang**, jadi hash tidak bisa diganti; satu hash hanya untuk satu ID; klien harus menyebut hash yang ia periksa (`HashMismatch` jika berbeda); penolakan wajib beralasan (`EmptyReason`); versi yang sudah disetujui/ditolak tidak bisa diputuskan ulang. Revisi = ID baru + file baru dan mulai dari *Diajukan*.

**Data on-chain vs off-chain**

| On-chain (kontrak) | Off-chain |
|---|---|
| ID versi, hash SHA-256 file (32 byte), status, waktu diajukan/disetujui/ditolak, alasan penolakan, alamat vendor & klien, event `ReleaseSubmitted` / `ReleaseApproved` / `ReleaseRejected` | File rilis itu sendiri, catatan review/QA, tiket bug, kontrak kerja. Hash dihitung di luar kontrak (browser / `scripts/hash-file.js`). |

**Asumsi kepercayaan**
1. Kunci privat vendor dan klien tidak bocor. Siapa pun yang memegang kunci klien bisa menyetujui.
2. Klien benar-benar memeriksa file sebelum menyetujui. Kontrak hanya mencatat *bahwa* klien menyetujui hash itu, **bukan** bahwa file bebas bug atau aman.
3. Orang yang merilis/memasang software benar-benar mencocokkan hash sebelum memakai file; kontrak tidak bisa memaksa ini.
4. SHA-256 tahan tabrakan (dua file berbeda praktis tidak punya hash sama).
5. Pihak yang men-deploy memasukkan alamat vendor dan klien yang benar; alamat tidak bisa diubah setelah deploy.
6. Jaringan yang dipakai di demo adalah Hardhat lokal dengan satu node. Sifat “tidak bisa diubah” baru bermakna di jaringan dengan banyak validator independen.

**Perbandingan dengan database ber-audit log**

| Aspek | Smart contract | Database + audit log |
|---|---|---|
| Siapa yang bisa mengubah catatan | Tidak ada; aturan di kode kontrak | Admin database (biasanya pihak vendor atau pihak ketiga) |
| Kepercayaan yang dibutuhkan klien | Pada kode kontrak + jaringan | Pada operator database dan integritas log-nya |
| Biaya & kecepatan | Ada biaya gas per tulis (±98 rb gas daftar, ±33 rb gas setuju); latensi bergantung jaringan | Hampir gratis, milidetik |
| Privasi | Hash dan alamat publik | Bisa privat sepenuhnya |
| Koreksi kesalahan | Tidak bisa dihapus; harus ID baru | Mudah dikoreksi (dan mudah disalahgunakan) |

**Kesimpulan.** Untuk **dua pihak yang saling tidak sepenuhnya percaya dan tidak punya operator netral**, blockchain memberi nilai tambah: vendor tidak bisa mengganti hash yang sudah disetujui, dan klien tidak perlu memercayai database milik vendor. Jika ada pihak ketiga tepercaya (misalnya repositori internal klien atau layanan notaris), **database ber-audit log ditambah tanda tangan digital** pada hash sudah cukup dan lebih murah. Nilai sistem ini terbatas pada integritas *file*; kualitas *isi* software tetap harus dibuktikan lewat pengujian.
