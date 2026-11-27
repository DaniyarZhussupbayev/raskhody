(() => {
  "use strict";

  const STORAGE_KEY = "family-budget.expenses.v1";
  const CATEGORIES = ["Кредиты", "Комуслуги", "Сбережения", "Досуг детей", "Авто", "Продукты", "Развлечения", "Другое"];
  const CATEGORY_MARKS = ["Кр", "Ку", "Сб", "Дд", "Ав", "Пр", "Ра", "Др"];
  const form = document.getElementById("expense-form");
  const amountInput = document.getElementById("amount");
  const categoryInput = document.getElementById("category");
  const dateInput = document.getElementById("date");
  const commentInput = document.getElementById("comment");
  const storageError = document.getElementById("storage-error");
  const status = document.getElementById("form-status");
  const list = document.getElementById("expense-list");
  const emptyState = document.getElementById("empty-state");
  const moneyFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });
  const monthFormatter = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" });
  let expenses = [];

  function localDate(date) {
    return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function isValidDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const monthDays = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= monthDays[month - 1];
  }

  function parseAmount(value) {
    const text = value.trim();
    // Пробелы допустимы только между полными группами из трёх цифр.
    if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)$/.test(text)) return null;
    const amount = Number(text.replace(/[ \u00a0\u202f]/g, ""));
    return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
  }

  function formatMoney(amount) {
    return `${moneyFormatter.format(amount).replace(/[\u00a0\u202f]/g, " ")} ₸`;
  }

  function totalOf(records) {
    let total = 0;
    for (const record of records) {
      if (record.amount > Number.MAX_SAFE_INTEGER - total) throw new Error("Сумма выходит за предел точности");
      total += record.amount;
    }
    return total;
  }

  function readExpenses() {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === null) return [];
    const records = JSON.parse(stored);
    if (!Array.isArray(records) || !records.every(record =>
      record !== null && typeof record === "object" &&
      Number.isSafeInteger(record.amount) && record.amount > 0 &&
      CATEGORIES.includes(record.category) && isValidDate(record.date) &&
      typeof record.comment === "string"
    )) throw new Error("Некорректные сохранённые данные");
    totalOf(records);
    return records;
  }

  function showStorageError(message) {
    storageError.textContent = message;
    storageError.hidden = false;
  }

  function clearStorageError() {
    storageError.textContent = "";
    storageError.hidden = true;
  }

  function setFieldError(input, message) {
    const error = document.getElementById(`${input.id}-error`);
    error.textContent = message;
    error.hidden = !message;
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }

  function renderSummary() {
    const now = new Date();
    const month = localDate(now).slice(0, 7);
    document.getElementById("month-label").textContent = monthFormatter.format(now);
    document.getElementById("month-total").textContent = formatMoney(totalOf(expenses.filter(record => record.date.slice(0, 7) === month)));
  }

  function renderExpenses() {
    const fragment = document.createDocumentFragment();
    for (const expense of expenses) {
      const item = document.createElement("li");
      item.className = "expense-item";

      const categoryIndex = CATEGORIES.indexOf(expense.category);
      const icon = document.createElement("span");
      icon.className = "expense-icon";
      icon.dataset.category = String(categoryIndex);
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = CATEGORY_MARKS[categoryIndex];

      const details = document.createElement("div");
      details.className = "expense-details";
      const category = document.createElement("p");
      category.className = "expense-category";
      category.textContent = expense.category;
      const date = document.createElement("time");
      date.className = "expense-date";
      date.dateTime = expense.date;
      date.textContent = expense.date.split("-").reverse().join(".");
      details.append(category, date);
      if (expense.comment) {
        const comment = document.createElement("p");
        comment.className = "expense-comment";
        comment.textContent = expense.comment;
        details.append(comment);
      }

      const amount = document.createElement("p");
      amount.className = "expense-amount money";
      amount.textContent = formatMoney(expense.amount);
      item.append(icon, details, amount);
      fragment.append(item);
    }
    list.replaceChildren(fragment);
    list.hidden = expenses.length === 0;
    emptyState.hidden = expenses.length !== 0;
    renderSummary();
  }

  function refreshExpenses() {
    try {
      expenses = readExpenses();
      clearStorageError();
      renderExpenses();
    } catch {
      showStorageError("Не удалось прочитать сохранённые траты. Проверьте, разрешено ли хранение данных в браузере, и обновите страницу. Сохранённые данные не изменены.");
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    status.textContent = "";
    const amount = parseAmount(amountInput.value);
    setFieldError(amountInput, amount === null ? "Введите целую сумму от 1 до 9 007 199 254 740 991 ₸. Например, 5 000." : "");
    setFieldError(categoryInput, CATEGORIES.includes(categoryInput.value) ? "" : "Выберите категорию из списка.");
    setFieldError(dateInput, isValidDate(dateInput.value) ? "" : "Укажите корректную дату.");
    const invalidInput = form.querySelector('[aria-invalid="true"]');
    if (invalidInput) {
      invalidInput.focus();
      return;
    }

    let savedExpenses;
    try {
      // Повторное чтение сохраняет записи, добавленные в другой вкладке.
      savedExpenses = readExpenses();
    } catch {
      showStorageError("Не удалось прочитать сохранённые траты. Проверьте настройки хранения данных и обновите страницу. Введённые данные остались в форме.");
      return;
    }
    if (amount > Number.MAX_SAFE_INTEGER - totalOf(savedExpenses)) {
      setFieldError(amountInput, "Общая сумма слишком велика для точного расчёта. Укажите меньшую сумму.");
      amountInput.focus();
      return;
    }

    const expense = { amount, category: categoryInput.value, date: dateInput.value, comment: commentInput.value.trim() };
    const updatedExpenses = [expense, ...savedExpenses];
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedExpenses));
    } catch {
      showStorageError("Не удалось сохранить трату. Разрешите хранение данных в браузере или освободите место и попробуйте ещё раз. Введённые данные остались в форме.");
      return;
    }

    expenses = updatedExpenses;
    clearStorageError();
    renderExpenses();
    amountInput.value = "";
    commentInput.value = "";
    status.textContent = "Трата добавлена";
    amountInput.focus();
  });

  for (const input of [amountInput, categoryInput, dateInput]) {
    input.addEventListener("input", () => {
      setFieldError(input, "");
      status.textContent = "";
    });
  }
  commentInput.addEventListener("input", () => { status.textContent = ""; });
  window.addEventListener("storage", event => {
    if (event.key === STORAGE_KEY || event.key === null) refreshExpenses();
  });
  // Таймер и возврат во вкладку учитывают смену месяца без перезагрузки.
  window.setInterval(renderSummary, 30000);
  window.addEventListener("focus", renderSummary);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) renderSummary();
  });

  dateInput.value = localDate(new Date());
  renderSummary();
  refreshExpenses();
})();
