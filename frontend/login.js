const form = document.getElementById("loginForm");
const errBox = document.getElementById("loginError");
const btn = document.getElementById("loginBtn");
const pw = document.getElementById("password");
const pwToggle = document.getElementById("pwToggle");

pwToggle.addEventListener("click", () => {
  const show = pw.type === "password";
  pw.type = show ? "text" : "password";
  pwToggle.textContent = show ? "Sembunyikan" : "Lihat";
  pwToggle.setAttribute("aria-pressed", String(show));
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errBox.textContent = "";
  errBox.classList.remove("bad");
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  try {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: document.getElementById("username").value,
        password: pw.value,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Gagal masuk (HTTP ${res.status})`);
    location.replace("/");
  } catch (err) {
    errBox.classList.add("bad");
    errBox.textContent = err.message;
    pw.value = "";
    pw.focus();
  } finally {
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
  }
});
