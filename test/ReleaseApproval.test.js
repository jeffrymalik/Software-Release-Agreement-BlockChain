const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { sha256File } = require("../scripts/hash-util");

// Status di kontrak: 0 = None, 1 = Submitted (Diajukan), 2 = Approved (Disetujui), 3 = Rejected (Ditolak)
const Status = { None: 0n, Submitted: 1n, Approved: 2n, Rejected: 3n };

const FILE_V1 = "dummy-files/aplikasi-kasir-v1.0.0.txt";
const FILE_V1_DIUBAH = "dummy-files/aplikasi-kasir-v1.0.0-DIUBAH.txt";
const FILE_V101 = "dummy-files/aplikasi-kasir-v1.0.1.txt";

describe("ReleaseApproval - Studi Kasus 4: Persetujuan rilis software", function () {
  // Fixture: kontrak baru + vendor sudah mendaftarkan v1.0.0 (status Diajukan)
  async function deployFixture() {
    const [deployer, vendor, client, outsider] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("ReleaseApproval");
    const contract = await Factory.deploy(vendor.address, client.address);
    await contract.waitForDeployment();

    const hashV1 = sha256File(FILE_V1);
    const hashV1Diubah = sha256File(FILE_V1_DIUBAH);
    const hashV101 = sha256File(FILE_V101);

    await (await contract.connect(vendor).registerRelease("v1.0.0", hashV1)).wait();

    return { contract, deployer, vendor, client, outsider, hashV1, hashV1Diubah, hashV101 };
  }

  // Menyimpan snapshot state agar bisa dibuktikan "state tetap" setelah penolakan
  async function snapshot(contract, versionId) {
    const [fileHash, status, submittedAt, approvedAt] = await contract.getRelease(versionId);
    return { fileHash, status, submittedAt, approvedAt, count: await contract.releaseCount() };
  }

  describe("Deploy", function () {
    it("menyimpan alamat vendor dan klien yang tetap", async function () {
      const { contract, vendor, client } = await loadFixture(deployFixture);
      expect(await contract.vendor()).to.equal(vendor.address);
      expect(await contract.client()).to.equal(client.address);
    });

    it("menolak vendor dan klien dengan alamat yang sama", async function () {
      const [, vendor] = await ethers.getSigners();
      const Factory = await ethers.getContractFactory("ReleaseApproval");
      await expect(Factory.deploy(vendor.address, vendor.address)).to.be.revertedWithCustomError(
        Factory,
        "InvalidParties"
      );
    });
  });

  // =====================================================================
  // UJI WAJIB 1 - SUKSES
  // =====================================================================
  describe("[WAJIB 1] Sukses: klien menyetujui versi pertama", function () {
    it("menghasilkan tx hash, receipt, event ReleaseApproved, dan state akhir Disetujui", async function () {
      const { contract, client, hashV1 } = await loadFixture(deployFixture);

      // Prasyarat: v1.0.0 berstatus Diajukan
      expect((await snapshot(contract, "v1.0.0")).status).to.equal(Status.Submitted);

      const tx = await contract.connect(client).approveRelease("v1.0.0", hashV1);
      const receipt = await tx.wait();

      // Hash transaksi & receipt
      expect(tx.hash).to.match(/^0x[0-9a-f]{64}$/);
      expect(receipt.status).to.equal(1);
      expect(receipt.hash).to.equal(tx.hash);
      expect(receipt.gasUsed).to.be.greaterThan(0n);

      // Event
      await expect(tx)
        .to.emit(contract, "ReleaseApproved")
        .withArgs(ethers.keccak256(ethers.toUtf8Bytes("v1.0.0")), "v1.0.0", hashV1, client.address);

      // State akhir
      const after = await snapshot(contract, "v1.0.0");
      expect(after.status).to.equal(Status.Approved);
      expect(after.fileHash).to.equal(hashV1);
      expect(after.approvedAt).to.be.greaterThan(0n);

      // Pemeriksaan file asli: terdaftar, cocok, disetujui
      expect(await contract.verifyFile("v1.0.0", hashV1)).to.deep.equal([true, true, true]);

      console.log("      tx hash   :", tx.hash);
      console.log("      block     :", receipt.blockNumber, "| gasUsed:", receipt.gasUsed.toString());
      console.log("      event     :", receipt.logs.map((l) => contract.interface.parseLog(l).name).join(", "));
    });

    it("pendaftaran oleh vendor mengeluarkan event ReleaseSubmitted dan status Diajukan", async function () {
      const { contract, vendor, hashV101 } = await loadFixture(deployFixture);
      const tx = await contract.connect(vendor).registerRelease("v1.0.1", hashV101);
      await expect(tx)
        .to.emit(contract, "ReleaseSubmitted")
        .withArgs(ethers.keccak256(ethers.toUtf8Bytes("v1.0.1")), "v1.0.1", hashV101, vendor.address);
      expect((await snapshot(contract, "v1.0.1")).status).to.equal(Status.Submitted);
      expect(await contract.releaseCount()).to.equal(2n);
    });
  });

  // =====================================================================
  // UJI WAJIB 2 - PENOLAKAN KARENA AKTOR
  // (prasyarat bisnis valid: versi terdaftar, status Diajukan, hash benar)
  // =====================================================================
  describe("[WAJIB 2] Penolakan karena aktor", function () {
    it("vendor tidak bisa menyetujui versinya sendiri", async function () {
      const { contract, vendor, hashV1 } = await loadFixture(deployFixture);
      const before = await snapshot(contract, "v1.0.0");
      const blockBefore = await ethers.provider.getBlockNumber();

      await expect(contract.connect(vendor).approveRelease("v1.0.0", hashV1))
        .to.be.revertedWithCustomError(contract, "NotClient")
        .withArgs(vendor.address);

      // State tetap
      expect(await snapshot(contract, "v1.0.0")).to.deep.equal(before);

      // Catatan: di Hardhat Network in-process, signer pengujian langsung
      // mengirim transaksi tanpa estimateGas, sehingga transaksi yang revert
      // TETAP ditambang dengan receipt status 0 (gagal). Berbeda dengan UI /
      // scripts/demo.js (ethers via JSON-RPC) yang menolak saat estimateGas,
      // yaitu SEBELUM broadcast, sehingga tidak ada hash maupun receipt.
      const blockAfter = await ethers.provider.getBlockNumber();
      if (blockAfter > blockBefore) {
        const block = await ethers.provider.getBlock(blockAfter);
        const failedReceipt = await ethers.provider.getTransactionReceipt(block.transactions[0]);
        expect(failedReceipt.status).to.equal(0);
        expect(failedReceipt.logs).to.have.length(0); // tidak ada event
      }
    });

    it("akun luar tidak bisa menyetujui", async function () {
      const { contract, outsider, hashV1 } = await loadFixture(deployFixture);
      const before = await snapshot(contract, "v1.0.0");
      await expect(contract.connect(outsider).approveRelease("v1.0.0", hashV1))
        .to.be.revertedWithCustomError(contract, "NotClient")
        .withArgs(outsider.address);
      expect(await snapshot(contract, "v1.0.0")).to.deep.equal(before);
    });

    it("klien atau akun luar tidak bisa mendaftarkan versi", async function () {
      const { contract, client, outsider, hashV101 } = await loadFixture(deployFixture);
      for (const signer of [client, outsider]) {
        await expect(contract.connect(signer).registerRelease("v1.0.1", hashV101))
          .to.be.revertedWithCustomError(contract, "NotVendor")
          .withArgs(signer.address);
      }
      expect((await snapshot(contract, "v1.0.1")).status).to.equal(Status.None);
      expect(await contract.releaseCount()).to.equal(1n);
    });
    it("vendor dan akun luar tidak bisa menolak", async function () {
      const { contract, vendor, outsider } = await loadFixture(deployFixture);
      for (const signer of [vendor, outsider]) {
        await expect(contract.connect(signer).rejectRelease("v1.0.0", "Fitur cetak struk gagal saat UAT"))
          .to.be.revertedWithCustomError(contract, "NotClient")
          .withArgs(signer.address);
      }
      expect((await snapshot(contract, "v1.0.0")).status).to.equal(Status.Submitted);
    });
  });

  // =====================================================================
  // UJI WAJIB 3 - PENOLAKAN KARENA ATURAN
  // (selalu memakai aktor yang berwenang)
  // =====================================================================
  describe("[WAJIB 3] Penolakan karena aturan", function () {
    it("vendor tidak bisa mengganti hash pada ID versi yang sudah terdaftar", async function () {
      const { contract, vendor, hashV1Diubah, hashV1 } = await loadFixture(deployFixture);
      const before = await snapshot(contract, "v1.0.0");

      await expect(contract.connect(vendor).registerRelease("v1.0.0", hashV1Diubah))
        .to.be.revertedWithCustomError(contract, "VersionAlreadyRegistered")
        .withArgs("v1.0.0");

      const after = await snapshot(contract, "v1.0.0");
      expect(after).to.deep.equal(before);
      expect(after.fileHash).to.equal(hashV1); // hash lama tetap
    });

    it("hash tetap tidak bisa diganti meski versi sudah disetujui", async function () {
      const { contract, vendor, client, hashV1, hashV1Diubah } = await loadFixture(deployFixture);
      await (await contract.connect(client).approveRelease("v1.0.0", hashV1)).wait();
      const before = await snapshot(contract, "v1.0.0");
      await expect(
        contract.connect(vendor).registerRelease("v1.0.0", hashV1Diubah)
      ).to.be.revertedWithCustomError(contract, "VersionAlreadyRegistered");
      expect(await snapshot(contract, "v1.0.0")).to.deep.equal(before);
    });

    it("klien tidak bisa menyetujui versi yang sama dua kali", async function () {
      const { contract, client, hashV1 } = await loadFixture(deployFixture);
      await (await contract.connect(client).approveRelease("v1.0.0", hashV1)).wait();
      const before = await snapshot(contract, "v1.0.0");
      await expect(contract.connect(client).approveRelease("v1.0.0", hashV1))
        .to.be.revertedWithCustomError(contract, "AlreadyApproved")
        .withArgs("v1.0.0");
      expect(await snapshot(contract, "v1.0.0")).to.deep.equal(before);
    });

    it("klien tidak bisa menyetujui jika hash yang ia periksa berbeda dari yang terdaftar", async function () {
      const { contract, client, hashV1, hashV1Diubah } = await loadFixture(deployFixture);
      const before = await snapshot(contract, "v1.0.0");
      await expect(contract.connect(client).approveRelease("v1.0.0", hashV1Diubah))
        .to.be.revertedWithCustomError(contract, "HashMismatch")
        .withArgs(hashV1, hashV1Diubah);
      expect(await snapshot(contract, "v1.0.0")).to.deep.equal(before);
    });

    it("klien tidak bisa menyetujui ID versi yang belum terdaftar", async function () {
      const { contract, client, hashV101 } = await loadFixture(deployFixture);
      await expect(contract.connect(client).approveRelease("v9.9.9", hashV101))
        .to.be.revertedWithCustomError(contract, "VersionNotFound")
        .withArgs("v9.9.9");
    });

    it("menolak ID versi kosong dan hash nol", async function () {
      const { contract, vendor, hashV101 } = await loadFixture(deployFixture);
      await expect(contract.connect(vendor).registerRelease("", hashV101)).to.be.revertedWithCustomError(
        contract,
        "EmptyVersionId"
      );
      await expect(contract.connect(vendor).registerRelease("v1.0.1", ethers.ZeroHash)).to.be.revertedWithCustomError(
        contract,
        "ZeroHash"
      );
      expect(await contract.releaseCount()).to.equal(1n);
    });
  });

  // =====================================================================
  // Penolakan oleh klien (wajib dengan alasan)
  // =====================================================================
  describe("Klien menolak versi dengan alasan", function () {
    const ALASAN = "Fitur cetak struk gagal saat UAT";

    it("klien menolak: event ReleaseRejected, status Ditolak, alasan tersimpan", async function () {
      const { contract, client, hashV1 } = await loadFixture(deployFixture);
      const tx = await contract.connect(client).rejectRelease("v1.0.0", ALASAN);
      await expect(tx)
        .to.emit(contract, "ReleaseRejected")
        .withArgs(ethers.keccak256(ethers.toUtf8Bytes("v1.0.0")), "v1.0.0", hashV1, client.address, ALASAN);

      const after = await snapshot(contract, "v1.0.0");
      expect(after.status).to.equal(Status.Rejected);
      expect(after.approvedAt).to.equal(0n);
      const [reason, rejectedAt] = await contract.getRejection("v1.0.0");
      expect(reason).to.equal(ALASAN);
      expect(rejectedAt).to.be.greaterThan(0n);
      // File versi yang ditolak tidak lolos pemeriksaan
      expect(await contract.verifyFile("v1.0.0", hashV1)).to.deep.equal([true, true, false]);
    });

    it("penolakan tanpa alasan atau alasan terlalu panjang ditolak", async function () {
      const { contract, client } = await loadFixture(deployFixture);
      const before = await snapshot(contract, "v1.0.0");
      await expect(contract.connect(client).rejectRelease("v1.0.0", "")).to.be.revertedWithCustomError(
        contract,
        "EmptyReason"
      );
      await expect(contract.connect(client).rejectRelease("v1.0.0", "x".repeat(501)))
        .to.be.revertedWithCustomError(contract, "ReasonTooLong")
        .withArgs(501, 500);
      expect(await snapshot(contract, "v1.0.0")).to.deep.equal(before);
    });

    it("versi yang sudah diputuskan tidak bisa diputuskan ulang", async function () {
      const { contract, vendor, client, hashV1, hashV101 } = await loadFixture(deployFixture);
      // v1.0.0 ditolak -> tidak bisa disetujui / ditolak lagi
      await (await contract.connect(client).rejectRelease("v1.0.0", ALASAN)).wait();
      await expect(contract.connect(client).approveRelease("v1.0.0", hashV1))
        .to.be.revertedWithCustomError(contract, "AlreadyRejected")
        .withArgs("v1.0.0");
      await expect(contract.connect(client).rejectRelease("v1.0.0", ALASAN))
        .to.be.revertedWithCustomError(contract, "AlreadyRejected")
        .withArgs("v1.0.0");
      // v1.0.1 disetujui -> tidak bisa ditolak
      await (await contract.connect(vendor).registerRelease("v1.0.1", hashV101)).wait();
      await (await contract.connect(client).approveRelease("v1.0.1", hashV101)).wait();
      await expect(contract.connect(client).rejectRelease("v1.0.1", ALASAN))
        .to.be.revertedWithCustomError(contract, "AlreadyApproved")
        .withArgs("v1.0.1");
    });

    it("tidak bisa menolak ID versi yang belum terdaftar", async function () {
      const { contract, client } = await loadFixture(deployFixture);
      await expect(contract.connect(client).rejectRelease("v9.9.9", ALASAN))
        .to.be.revertedWithCustomError(contract, "VersionNotFound")
        .withArgs("v9.9.9");
    });

    it("setelah ditolak, vendor mengajukan revisi dengan ID dan file baru", async function () {
      const { contract, vendor, client, hashV1, hashV101 } = await loadFixture(deployFixture);
      await (await contract.connect(client).rejectRelease("v1.0.0", ALASAN)).wait();
      // file yang sama tidak boleh diajukan ulang dengan ID lain
      await expect(contract.connect(vendor).registerRelease("v1.0.0-r2", hashV1)).to.be.revertedWithCustomError(
        contract,
        "HashAlreadyRegistered"
      );
      await (await contract.connect(vendor).registerRelease("v1.0.1", hashV101)).wait();
      await (await contract.connect(client).approveRelease("v1.0.1", hashV101)).wait();
      expect((await snapshot(contract, "v1.0.1")).status).to.equal(Status.Approved);
      expect((await snapshot(contract, "v1.0.0")).status).to.equal(Status.Rejected);
    });
  });

  // =====================================================================
  // Pemeriksaan file pengganti & revisi
  // =====================================================================
  describe("Pemeriksaan file pengganti dan revisi", function () {
    it("file yang diubah gagal diverifikasi terhadap versi yang disetujui", async function () {
      const { contract, client, hashV1, hashV1Diubah } = await loadFixture(deployFixture);
      await (await contract.connect(client).approveRelease("v1.0.0", hashV1)).wait();

      expect(await contract.verifyFile("v1.0.0", hashV1)).to.deep.equal([true, true, true]);
      expect(await contract.verifyFile("v1.0.0", hashV1Diubah)).to.deep.equal([true, false, false]);

      const [versionId, status] = await contract.findByHash(hashV1Diubah);
      expect(versionId).to.equal("");
      expect(status).to.equal(Status.None);
    });

    it("revisi mendapat ID baru dan belum disetujui meski versi lama sudah disetujui", async function () {
      const { contract, vendor, client, hashV1, hashV101 } = await loadFixture(deployFixture);
      await (await contract.connect(client).approveRelease("v1.0.0", hashV1)).wait();
      await (await contract.connect(vendor).registerRelease("v1.0.1", hashV101)).wait();

      expect(await contract.verifyFile("v1.0.1", hashV101)).to.deep.equal([true, true, false]);
      const [versionId, status] = await contract.findByHash(hashV101);
      expect(versionId).to.equal("v1.0.1");
      expect(status).to.equal(Status.Submitted);
      // Versi lama tetap disetujui
      expect((await snapshot(contract, "v1.0.0")).status).to.equal(Status.Approved);
    });
  });

  // =====================================================================
  // Hasil EVALUASI (lihat docs/EVALUASI.md): satu hash hanya untuk satu ID
  // =====================================================================
  describe("[EVALUASI] Hash yang sama tidak boleh dipakai di ID versi lain", function () {
    it("menolak pendaftaran file v1.0.0 (sudah disetujui) dengan ID baru", async function () {
      const { contract, vendor, client, hashV1 } = await loadFixture(deployFixture);
      await (await contract.connect(client).approveRelease("v1.0.0", hashV1)).wait();

      await expect(contract.connect(vendor).registerRelease("v1.0.0-hotfix", hashV1))
        .to.be.revertedWithCustomError(contract, "HashAlreadyRegistered")
        .withArgs(hashV1, "v1.0.0");

      expect((await snapshot(contract, "v1.0.0-hotfix")).status).to.equal(Status.None);
      const [versionId, status] = await contract.findByHash(hashV1);
      expect(versionId).to.equal("v1.0.0");
      expect(status).to.equal(Status.Approved);
    });
  });
});
