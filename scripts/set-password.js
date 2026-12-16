// Membuat / mengganti password akun UI.
// Pemakaian:
//   npm run set-password -- <username> <password-baru> [vendor|client] [nama tampilan]
// Contoh:
//   npm run set-password -- vendor RahasiaVendor!
//   npm run set-password -- klien  RahasiaKlien!
// Hanya boleh ada SATU akun per peran (vendor dan klien).
const { ROLES, USERS_FILE, hashPassword, loadUsers, saveUsers } = require("./auth");

const [username, password, roleArg, ...nameParts] = process.argv.slice(2);
if (!username || !password) {
  console.error("Pemakaian: npm run set-password -- <username> <password-baru> [vendor|client] [nama tampilan]");
  process.exit(1);
}
if (password.length < 8) {
  console.error("Password minimal 8 karakter.");
  process.exit(1);
}

const users = loadUsers();
const existing = users.find((u) => u.username === username);
const role = roleArg || existing?.role;
if (!ROLES.includes(role)) {
  console.error(`Peran harus salah satu dari: ${ROLES.join(", ")} (wajib untuk akun baru).`);
  process.exit(1);
}
const other = users.find((u) => u.role === role && u.username !== username);
if (other) {
  console.error(`Peran "${role}" sudah dipakai akun "${other.username}". Hanya boleh satu akun per peran.`);
  process.exit(1);
}

const { salt, hash } = hashPassword(password);
const entry = {
  username,
  displayName: nameParts.join(" ") || existing?.displayName || username,
  role,
  salt,
  hash,
};
saveUsers(existing ? users.map((u) => (u === existing ? entry : u)) : [...users, entry]);
console.log(`Password akun "${username}" (${role}) disimpan di ${USERS_FILE}`);
