const byId = (id) => document.getElementById(id);
const inventoryRows = byId("inventory-rows");
const search = byId("search");
const statusFilter = byId("status-filter");
const notice = byId("notice");
const empty = byId("empty");
const actionDialog = byId("action-dialog");
const actionForm = byId("action-form");
const formError = byId("form-error");
const historyDialog = byId("history-dialog");
const historyEntries = byId("history-entries");
const historyStatus = byId("history-status");
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

let equipment = [];
let loading = false;
let loadFailed = false;
let saving = false;
let actionItem = null;
let historyRequest = 0;

async function request(path, options) {
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error("暂时无法连接本地服务，请重试。");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof data?.detail === "string" ? data.detail : "操作未完成，请检查输入后重试。";
    throw new Error(message);
  }
  if (data === null) throw new Error("暂时无法读取服务返回的数据。");
  return data;
}

function showNotice(message = "", isError = false) {
  notice.textContent = message;
  notice.hidden = !message;
  notice.classList.toggle("error", isError);
}

function renderEquipment() {
  const borrowed = equipment.filter((item) => item.active_loan_id !== null).length;
  byId("total-count").textContent = equipment.length;
  byId("available-count").textContent = equipment.length - borrowed;
  byId("borrowed-count").textContent = borrowed;
  byId("reload").disabled = loading || saving;
  byId("register").disabled = loading || saving;
  byId("submit-action").disabled = loading || saving;

  const keyword = search.value.trim().toLowerCase();
  const visible = equipment.filter((item) => {
    const state = item.active_loan_id === null ? "available" : "borrowed";
    const matchesStatus = statusFilter.value === "all" || statusFilter.value === state;
    const matchesKeyword = [item.asset_code, item.name, item.category].some(
      (field) => field.toLowerCase().includes(keyword),
    );
    return matchesStatus && matchesKeyword;
  });
  inventoryRows.replaceChildren(...visible.map(buildRow));
  empty.hidden = visible.length > 0;
  if (!empty.hidden) {
    if (loading) empty.textContent = "正在读取器材列表…";
    else if (loadFailed) empty.textContent = "暂时无法读取列表，请点击刷新。";
    else if (equipment.length) empty.textContent = "没有找到符合条件的器材。";
    else empty.textContent = "还没有器材，点击「登记器材」添加第一件。";
  }
}

function buildRow(item) {
  const row = byId("equipment-row").content.firstElementChild.cloneNode(true);
  const onLoan = item.active_loan_id !== null;
  row.querySelector(".item-name").textContent = item.name;
  row.querySelector(".item-category").textContent = item.category;
  row.querySelector(".asset-code").textContent = item.asset_code+".ID"+item.id;
  row.querySelector(".badge").classList.add(onLoan ? "borrowed" : "available");
  row.querySelector(".status-text").textContent = onLoan ? "借出中" : "可借";

  const loanAction = row.querySelector(".loan-action");
  loanAction.textContent = onLoan ? "归还" : "借出";
  loanAction.disabled = loading || saving;
  loanAction.setAttribute("aria-label", `${loanAction.textContent} ${item.name}`);
  loanAction.addEventListener("click", () => {
    if (onLoan) saveChange(`/loans/${item.active_loan_id}/return`, null, `${item.asset_code} 已归还。`);
    else openAction(item);
  });

  const historyAction = row.querySelector(".history-action");
  historyAction.setAttribute("aria-label", `${item.name}的借还记录`);
  historyAction.addEventListener("click", () => openHistory(item));
  return row;
}

async function loadEquipment() {
  loading = true;
  renderEquipment();
  try {
    equipment = await request("/equipment/overview", { cache: "no-store" });
    loadFailed = false;
  } catch (error) {
    loadFailed = true;
    showNotice(error.message, true);
  } finally {
    loading = false;
    renderEquipment();
  }
}

function openAction(item = null) {
  actionItem = item;
  actionForm.reset();
  formError.hidden = true;
  const borrowing = item !== null;
  const title = borrowing ? "借出器材" : "登记器材";
  byId("action-title").textContent = title;
  byId("submit-action").textContent = borrowing ? "确认借出" : "保存器材";
  const context = byId("action-context");
  context.hidden = !borrowing;
  context.textContent = borrowing ? `${item.name} · ${item.asset_code}` : "";
  for (const [id, visible] of [["registration-fields", !borrowing], ["borrow-fields", borrowing]]) {
    const fields = byId(id);
    fields.hidden = !visible;
    for (const input of fields.querySelectorAll("input")) input.disabled = !visible;
  }
  actionDialog.showModal();
  actionForm.querySelector("input:not([disabled])").focus();
}

async function saveChange(path, data, success, dialog = null) {
  if (saving || loading) return;
  saving = true;
  showNotice();
  formError.hidden = true;
  renderEquipment();
  try {
    const options = { method: "POST" };
    if (data) {
      options.headers = { "Content-Type": "application/json" };
      options.body = JSON.stringify(data);
    }
    await request(path, options);
    if (dialog?.open) dialog.close();
    showNotice(success);
  } catch (error) {
    if (dialog?.open) {
      formError.textContent = error.message;
      formError.hidden = false;
    } else {
      showNotice(error.message, true);
    }
  } finally {
    await loadEquipment();
    saving = false;
    renderEquipment();
  }
}

function buildHistoryEntry(loan) {
  const entry = document.createElement("li");
  const borrower = document.createElement("strong");
  borrower.textContent = loan.borrower;
  const borrowedAt = document.createElement("p");
  borrowedAt.textContent = `借出 ${dateFormat.format(new Date(loan.borrowed_at))}`;
  const returnedAt = document.createElement("p");
  returnedAt.textContent = loan.returned_at
    ? `归还 ${dateFormat.format(new Date(loan.returned_at))}`
    : "借出中";
  entry.append(borrower, borrowedAt, returnedAt);
  return entry;
}

async function openHistory(item) {
  const currentRequest = ++historyRequest;
  byId("history-context").textContent = `${item.name} · ${item.asset_code}`;
  historyEntries.replaceChildren();
  historyStatus.hidden = false;
  historyStatus.textContent = "正在读取借还记录…";
  historyDialog.showModal();
  try {
    const loans = await request(`/equipment/${item.id}/loans`, { cache: "no-store" });
    if (!historyDialog.open || currentRequest !== historyRequest) return;
    historyStatus.hidden = loans.length > 0;
    historyStatus.textContent = "这件器材还没有借还记录。";
    historyEntries.replaceChildren(...loans.map(buildHistoryEntry));
  } catch (error) {
    if (historyDialog.open && currentRequest === historyRequest) historyStatus.textContent = error.message;
  }
}

byId("register").addEventListener("click", () => openAction());
byId("reload").addEventListener("click", () => {
  showNotice();
  loadEquipment();
});
search.addEventListener("input", renderEquipment);
statusFilter.addEventListener("change", renderEquipment);
for (const button of document.querySelectorAll("[data-dismiss]")) {
  button.addEventListener("click", () => byId(button.dataset.dismiss).close());
}

actionForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(actionForm));
  if (actionItem) {
    saveChange(`/equipment/${actionItem.id}/borrow`, data, `${actionItem.asset_code} 已借出。`, actionDialog);
  } else {
    saveChange("/equipment", data, `${data.asset_code.trim()} 已登记。`, actionDialog);
  }
});

loadEquipment();
