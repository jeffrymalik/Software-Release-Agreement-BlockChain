// Pemakaian: node scripts/hash-file.js <path-file> [path-file ...]
const { sha256File } = require("./hash-util");

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Pemakaian: node scripts/hash-file.js <path-file> [...]");
  process.exit(1);
}
for (const f of files) console.log(`${sha256File(f)}  ${f}`);
