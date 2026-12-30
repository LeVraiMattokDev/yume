const el = (id) => document.getElementById(id);
async function update(action, data = {}) {
  el("status").textContent = "Vérification…";
  for (const button of document.querySelectorAll("button")) button.disabled = true;
  try {
    const response = await fetch("/" + action, {
      method: "POST", redirect: "error", credentials: "omit",
      headers: { Authorization: "Bearer " + el("auth").value.trim(), "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!response.ok) throw new Error();
    const grants = await response.json();
    el("items").replaceChildren();
    for (const g of grants) {
      const row = document.createElement("article");
      const usd = (n) => (n / 10000000).toFixed(6);
      row.textContent = g.task + " · " + g.id.slice(0, 8) + " · Fin " + new Date(g.expires).toLocaleTimeString() +
        " · Reste " + usd(g.remaining) + " / " + usd(g.budget) + " USD";
      const button = document.createElement("button");
      button.textContent = "Révoquer";
      button.onclick = () => update("revoke", { id: g.id });
      row.append(document.createElement("br"), button);
      el("items").append(row);
    }
    el("status").textContent = "Autorisations actives · " + grants.length;
    if (action === "grant") el("code").value = "";
  } catch {
    el("status").textContent = "Opération refusée. Vérifiez les accès, le code, sa durée et le plafond.";
  } finally {
    for (const button of document.querySelectorAll("button")) button.disabled = false;
  }
}
el("list").onclick = () => update("list");
el("grant").onclick = () => {
  const key = el("key").value.trim();
  el("key").value = "";
  update("grant", { code: el("code").value.trim(), key, cents: el("cents").valueAsNumber });
};
