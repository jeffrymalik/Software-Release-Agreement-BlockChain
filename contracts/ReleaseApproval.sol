// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ReleaseApproval
/// @notice Studi kasus 4 - Persetujuan rilis software.
///         Vendor mendaftarkan ID versi + hash file (SHA-256) dan klien
///         menyetujui ATAU menolak versi tersebut (penolakan wajib disertai alasan).
///         Alur status: (belum ada) -> Diajukan -> Disetujui | Ditolak.
/// @dev    Aturan yang ditegakkan DI KONTRAK (bukan hanya di UI):
///         - hanya vendor yang boleh mendaftarkan versi;
///         - hanya klien yang boleh menyetujui atau menolak (vendor tidak bisa
///           memutuskan versinya sendiri);
///         - penolakan wajib menyertakan alasan (tidak kosong, maks. 500 byte);
///         - versi yang sudah diputuskan (disetujui/ditolak) tidak bisa diputuskan ulang;
///         - hash tidak bisa diganti pada ID yang sama (ID tidak bisa didaftarkan ulang);
///         - revisi (termasuk setelah ditolak) harus memakai ID baru dan file baru,
///           statusnya mulai dari Diajukan;
///         - satu hash file hanya boleh terikat ke satu ID versi (hasil evaluasi);
///         - klien harus menyebut hash yang ia periksa, dan hash itu harus sama
///           dengan hash yang terdaftar.
///         Persetujuan TIDAK membuktikan file bebas bug, hanya bahwa file dengan
///         hash itu adalah file yang disetujui klien.
contract ReleaseApproval {
    enum Status {
        None, // 0 - belum terdaftar
        Submitted, // 1 - diajukan vendor
        Approved, // 2 - disetujui klien
        Rejected // 3 - ditolak klien (dengan alasan)
    }

    struct Release {
        bytes32 fileHash;
        Status status;
        uint64 submittedAt;
        uint64 approvedAt;
        uint64 rejectedAt;
    }

    uint256 public constant MAX_REASON_LENGTH = 500;

    address public immutable vendor;
    address public immutable client;

    /// @dev key = keccak256(bytes(versionId))
    mapping(bytes32 => Release) private releases;
    /// @dev fileHash => versionId yang memakainya (string kosong jika belum dipakai)
    mapping(bytes32 => string) private versionOfHash;
    /// @dev key = keccak256(bytes(versionId)) => alasan penolakan dari klien
    mapping(bytes32 => string) private rejectionReasons;

    uint256 public releaseCount;

    // ----------------------------------------------------------------- events
    event ReleaseSubmitted(
        bytes32 indexed versionKey,
        string versionId,
        bytes32 indexed fileHash,
        address indexed vendor
    );
    event ReleaseApproved(
        bytes32 indexed versionKey,
        string versionId,
        bytes32 indexed fileHash,
        address indexed client
    );
    event ReleaseRejected(
        bytes32 indexed versionKey,
        string versionId,
        bytes32 indexed fileHash,
        address indexed client,
        string reason
    );

    // ----------------------------------------------------------------- errors
    error InvalidParties();
    error NotVendor(address caller);
    error NotClient(address caller);
    error EmptyVersionId();
    error ZeroHash();
    error VersionAlreadyRegistered(string versionId);
    error HashAlreadyRegistered(bytes32 fileHash, string existingVersionId);
    error VersionNotFound(string versionId);
    error AlreadyApproved(string versionId);
    error AlreadyRejected(string versionId);
    error EmptyReason();
    error ReasonTooLong(uint256 length, uint256 maxLength);
    error HashMismatch(bytes32 registeredHash, bytes32 providedHash);

    // -------------------------------------------------------------- modifiers
    modifier onlyVendor() {
        if (msg.sender != vendor) revert NotVendor(msg.sender);
        _;
    }

    modifier onlyClient() {
        if (msg.sender != client) revert NotClient(msg.sender);
        _;
    }

    constructor(address _vendor, address _client) {
        if (_vendor == address(0) || _client == address(0) || _vendor == _client) {
            revert InvalidParties();
        }
        vendor = _vendor;
        client = _client;
    }

    // ---------------------------------------------------------------- writes

    /// @notice Vendor mendaftarkan versi baru beserta hash file-nya.
    function registerRelease(string calldata versionId, bytes32 fileHash) external onlyVendor {
        if (bytes(versionId).length == 0) revert EmptyVersionId();
        if (fileHash == bytes32(0)) revert ZeroHash();

        bytes32 key = keccak256(bytes(versionId));
        Release storage r = releases[key];
        // Hash tidak bisa diganti pada ID yang sama -> ID tidak boleh didaftarkan ulang.
        if (r.status != Status.None) revert VersionAlreadyRegistered(versionId);
        // Satu file (hash) hanya boleh terikat ke satu ID versi.
        if (bytes(versionOfHash[fileHash]).length != 0) {
            revert HashAlreadyRegistered(fileHash, versionOfHash[fileHash]);
        }

        r.fileHash = fileHash;
        r.status = Status.Submitted;
        r.submittedAt = uint64(block.timestamp);
        versionOfHash[fileHash] = versionId;
        releaseCount += 1;

        emit ReleaseSubmitted(key, versionId, fileHash, msg.sender);
    }

    /// @notice Klien menyetujui versi. Klien wajib menyebut hash file yang ia
    ///         periksa supaya persetujuan terikat ke file tertentu.
    function approveRelease(string calldata versionId, bytes32 reviewedHash) external onlyClient {
        bytes32 key = keccak256(bytes(versionId));
        Release storage r = releases[key];

        if (r.status == Status.None) revert VersionNotFound(versionId);
        if (r.status == Status.Approved) revert AlreadyApproved(versionId);
        if (r.status == Status.Rejected) revert AlreadyRejected(versionId);
        if (r.fileHash != reviewedHash) revert HashMismatch(r.fileHash, reviewedHash);

        r.status = Status.Approved;
        r.approvedAt = uint64(block.timestamp);

        emit ReleaseApproved(key, versionId, r.fileHash, msg.sender);
    }

    /// @notice Klien menolak versi yang diajukan. Alasan wajib diisi supaya
    ///         vendor tahu apa yang harus diperbaiki. Hash tidak diminta: klien
    ///         justru bisa menolak karena file yang ia terima berbeda.
    function rejectRelease(string calldata versionId, string calldata reason) external onlyClient {
        uint256 len = bytes(reason).length;
        if (len == 0) revert EmptyReason();
        if (len > MAX_REASON_LENGTH) revert ReasonTooLong(len, MAX_REASON_LENGTH);

        bytes32 key = keccak256(bytes(versionId));
        Release storage r = releases[key];

        if (r.status == Status.None) revert VersionNotFound(versionId);
        if (r.status == Status.Approved) revert AlreadyApproved(versionId);
        if (r.status == Status.Rejected) revert AlreadyRejected(versionId);

        r.status = Status.Rejected;
        r.rejectedAt = uint64(block.timestamp);
        rejectionReasons[key] = reason;

        emit ReleaseRejected(key, versionId, r.fileHash, msg.sender, reason);
    }

    // ----------------------------------------------------------------- views

    function getRelease(string calldata versionId)
        external
        view
        returns (bytes32 fileHash, Status status, uint64 submittedAt, uint64 approvedAt)
    {
        Release storage r = releases[keccak256(bytes(versionId))];
        return (r.fileHash, r.status, r.submittedAt, r.approvedAt);
    }

    /// @notice Alasan & waktu penolakan (string kosong / 0 jika tidak ditolak).
    function getRejection(string calldata versionId) external view returns (string memory reason, uint64 rejectedAt) {
        bytes32 key = keccak256(bytes(versionId));
        return (rejectionReasons[key], releases[key].rejectedAt);
    }

    /// @notice Pemeriksaan file: hash dihitung DI LUAR kontrak (SHA-256), lalu
    ///         dicocokkan di sini dengan hash + status yang tercatat.
    /// @return registered  ID versi sudah terdaftar
    /// @return hashMatches hash file sama dengan hash terdaftar pada ID itu
    /// @return approved    hashMatches DAN versi sudah disetujui klien
    function verifyFile(string calldata versionId, bytes32 fileHash)
        external
        view
        returns (bool registered, bool hashMatches, bool approved)
    {
        Release storage r = releases[keccak256(bytes(versionId))];
        registered = r.status != Status.None;
        hashMatches = registered && r.fileHash == fileHash;
        approved = hashMatches && r.status == Status.Approved;
    }

    /// @notice Cari ID versi berdasarkan hash file (berguna untuk file pengganti
    ///         yang tidak diketahui ID-nya). Mengembalikan string kosong dan
    ///         Status.None jika hash belum pernah didaftarkan.
    function findByHash(bytes32 fileHash) external view returns (string memory versionId, Status status) {
        versionId = versionOfHash[fileHash];
        if (bytes(versionId).length == 0) return ("", Status.None);
        status = releases[keccak256(bytes(versionId))].status;
    }
}
