// Hash file dihitung DI LUAR kontrak memakai SHA-256 (32 byte -> bytes32).
// Browser (UI) memakai crypto.subtle SHA-256 sehingga hasilnya sama.
const fs = require("fs");
const crypto = require("crypto");

function sha256File(path) {
  return "0x" + crypto.createHash("sha256").update(fs.readFileSync(path)).digest("hex");
}

module.exports = { sha256File };
