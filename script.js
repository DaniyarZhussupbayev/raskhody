(() => {
  "use strict";

  // Старое хранилище family-budget.expenses.v1 не читается и не изменяется.
  const STORAGE_PREFIX = "family-budget.monthly.v1:";
  const CATEGORIES = ["Несиелер", "Коммуналдық қызметтер", "Жинақтар", "Балалардың төлемдері", "Көлік шығыны", "Азық-түлік", "Ойын-сауық", "Басқа шығындар"];
  const incomeInputs = {
    income: document.getElementById("income"),
    additionalIncome: document.getElementById("additional-income")
  };
  const rowsBody = document.getElementById("expense-rows");
  const storageError = document.getElementById("storage-error");
  const monthNotice = document.getElementById("month-notice");
  const saveStatus = document.getElementById("save-status");
  const monthSelect = document.getElementById("month-label");
  const monthlyReportText = document.getElementById("monthly-report-text");
  const copyReportButton = document.getElementById("copy-monthly-report");
  const copyReportStatus = document.getElementById("report-copy-status");
  const pdfButton = document.getElementById("save-pdf");
  const pdfError = document.getElementById("pdf-error");
  const feedbackForm = document.getElementById("feedback-form");
  const feedbackStatus = document.getElementById("feedback-status");
  const numberFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });
  const percentFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
  const monthFormatter = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" });
  const comparisonCards = {
    current: {
      root: document.getElementById("comparison-current-card"),
      title: document.getElementById("comparison-current-title"),
      income: document.getElementById("comparison-current-income"),
      incomeBar: document.getElementById("comparison-current-income-bar"),
      expenses: document.getElementById("comparison-current-expenses"),
      expensesBar: document.getElementById("comparison-current-expenses-bar"),
      result: document.getElementById("comparison-current-result"),
      status: document.getElementById("comparison-current-status")
    },
    previous: {
      root: document.getElementById("comparison-previous-card"),
      title: document.getElementById("comparison-previous-title"),
      income: document.getElementById("comparison-previous-income"),
      incomeBar: document.getElementById("comparison-previous-income-bar"),
      expenses: document.getElementById("comparison-previous-expenses"),
      expensesBar: document.getElementById("comparison-previous-expenses-bar"),
      result: document.getElementById("comparison-previous-result"),
      status: document.getElementById("comparison-previous-status")
    }
  };
  const dirtyFields = new Set();
  const rowFields = [];
  let visibleMonth = currentMonth();
  let budget = emptyBudget();
  let loaded = false;
  let currentRecordExists = false;
  let currentReadFailed = false;
  let followsCurrentMonth = true;
  let optionsYear = "";
  let printing = false;
  let copyingReport = false;

  function currentMonth() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  }

  function monthName(month) {
    const [year, number] = month.split("-").map(Number);
    const date = new Date(0);
    date.setFullYear(year, number - 1, 15);
    return monthFormatter.format(date);
  }

  function previousCalendarMonth(month) {
    const [year, number] = month.split("-").map(Number);
    const previousYear = number === 1 ? year - 1 : year;
    const previousNumber = number === 1 ? 12 : number - 1;
    return `${String(previousYear).padStart(4, "0")}-${String(previousNumber).padStart(2, "0")}`;
  }

  function refreshMonthOptions() {
    const year = currentMonth().slice(0, 4);
    const months = new Set([visibleMonth]);
    for (let number = 1; number <= 12; number++) months.add(`${year}-${String(number).padStart(2, "0")}`);
    try {
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (key && key.startsWith(STORAGE_PREFIX)) {
          const month = key.slice(STORAGE_PREFIX.length);
          if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) months.add(month);
        }
      }
    } catch {
      showStorageError("Не удалось прочитать список сохранённых месяцев. Проверьте настройки хранения данных в браузере. Месяцы текущего года доступны.");
    }
    const options = [...months].sort().map(month => {
      const option = document.createElement("option");
      option.value = month;
      option.textContent = monthName(month);
      return option;
    });
    monthSelect.replaceChildren(...options);
    monthSelect.value = visibleMonth;
    optionsYear = year;
  }

  function emptyBudget() {
    return { income: null, additionalIncome: null, rows: CATEGORIES.map(() => ({ limit: null, amount: null, comment: "" })) };
  }

  function isAmount(value) {
    return Number.isSafeInteger(value) && value >= 0;
  }

  // Преобразует корректную запись суммы в целое число тенге.
  function parseAmount(value) {
    const text = value.trim();
    if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)$/.test(text)) return null;
    const amount = Number(text.replace(/[ \u00a0\u202f]/g, ""));
    return !Number.isNaN(amount) && isAmount(amount) ? amount : null;
  }

  // Проверяет запись и допустимый диапазон изменённой суммы расхода.
  function getExpenseAmountError(value) {
    const text = value.trim();
    if (text === "") {
      return "Введите сумму";
    } else if (/[,.]/.test(text)) {
      return "Введите сумму в целых тенге, например 5 000";
    } else if (!/^-?(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)$/.test(text)) {
      return "Введите сумму числом, например 5 000";
    }

    const amount = Number(text.replace(/[ \u00a0\u202f]/g, ""));
    if (Number.isNaN(amount)) {
      return "Введите сумму числом, например 5 000";
    } else if (text.startsWith("-")) {
      return "Введите сумму не меньше 0";
    } else if (amount > 10_000_000) {
      return "Сумма не должна превышать 10 000 000 ₸";
    } else if (!Number.isSafeInteger(amount)) {
      return "Введите сумму числом, например 5 000";
    } else {
      return "";
    }
  }

  function formatNumber(value) {
    return numberFormatter.format(value).replace(/[\u00a0\u202f]/g, " ");
  }

  function totalExpenses(data) {
    let total = 0;
    for (const row of data.rows) {
      const amount = row.amount === null ? 0 : row.amount;
      if (amount > Number.MAX_SAFE_INTEGER - total) throw new Error("Сумма выходит за предел точности");
      total += amount;
    }
    return total;
  }

  function totalLimits(data) {
    let total = 0;
    for (const row of data.rows) {
      const limit = row.limit === null ? 0 : row.limit;
      if (limit > Number.MAX_SAFE_INTEGER - total) throw new Error("Сумма лимитов выходит за предел точности");
      total += limit;
    }
    return total;
  }

  function totalIncome(data) {
    const income = data.income === null ? 0 : data.income;
    const additionalIncome = data.additionalIncome === null ? 0 : data.additionalIncome;
    if (additionalIncome > Number.MAX_SAFE_INTEGER - income) throw new Error("Общий доход выходит за предел точности");
    return income + additionalIncome;
  }

  function readBudget(month, withPresence = false) {
    const stored = localStorage.getItem(STORAGE_PREFIX + month);
    if (stored === null) {
      const empty = emptyBudget();
      return withPresence ? { data: empty, exists: false } : empty;
    }
    const data = JSON.parse(stored);
    if (data === null || typeof data !== "object" || Array.isArray(data) ||
      !(data.income === null || isAmount(data.income)) ||
      !(data.additionalIncome === undefined || data.additionalIncome === null || isAmount(data.additionalIncome)) ||
      !Array.isArray(data.rows) || data.rows.length !== CATEGORIES.length ||
      !data.rows.every(row => row !== null && typeof row === "object" &&
        (row.limit === undefined || row.limit === null || isAmount(row.limit)) &&
        (row.amount === null || isAmount(row.amount)) && typeof row.comment === "string" &&
        (row.amount !== null || row.comment === ""))) {
      throw new Error("Некорректные сохранённые данные");
    }
    if (data.additionalIncome === undefined) data.additionalIncome = null;
    for (const row of data.rows) {
      if (row.limit === undefined) row.limit = null;
    }
    totalIncome(data);
    totalExpenses(data);
    totalLimits(data);
    return withPresence ? { data, exists: true } : data;
  }

  function setFieldError(field, message) {
    const error = document.getElementById(`${field.id}-error`);
    error.textContent = message;
    error.hidden = !message;
    if (message) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
  }

  function updateSaveStatus(saved = false) {
    if (!storageError.hidden) {
      saveStatus.dataset.state = "error";
      saveStatus.textContent = "Изменения не сохранены";
    } else if (dirtyFields.size) {
      saveStatus.dataset.state = "pending";
      saveStatus.textContent = "Есть несохранённые изменения";
    } else {
      saveStatus.dataset.state = saved ? "saved" : "idle";
      saveStatus.textContent = saved ? "Изменения сохранены" : "Сохранение при переходе к другому полю";
    }
  }

  function showStorageError(message) {
    storageError.textContent = message;
    storageError.hidden = false;
    updateSaveStatus();
  }

  function clearStorageError() {
    storageError.textContent = "";
    storageError.hidden = true;
  }

  function resizeComment(field) {
    field.style.height = "auto";
    field.style.height = `${Math.max(48, field.scrollHeight + 2)}px`;
  }

  function renderMonthBudget(spent) {
    const planned = loaded ? totalLimits(budget) : 0;
    const limitCount = loaded ? budget.rows.filter(row => row.limit !== null).length : 0;
    const hasLimits = loaded && limitCount > 0;
    const remaining = planned - spent;
    const overrun = hasLimits && remaining < 0;
    document.getElementById("monthly-budget").dataset.state = !loaded ? "unavailable" : !hasLimits ? "unplanned" : overrun ? "overrun" : "within";
    document.getElementById("budget-limit").textContent = hasLimits ? `${formatNumber(planned)} ₸` : "—";
    document.getElementById("budget-spent").textContent = loaded ? `${formatNumber(spent)} ₸` : "—";
    document.getElementById("budget-remaining").textContent = hasLimits ? `${overrun ? "−" : ""}${formatNumber(Math.abs(remaining))} ₸` : "—";
    document.getElementById("budget-coverage").textContent = loaded ? `Лимиты: ${limitCount} из ${CATEGORIES.length}` : "Лимиты: —";
    const hint = document.getElementById("budget-hint");
    hint.textContent = !loaded ? "" : !hasLimits ? "Задайте лимиты категорий" : limitCount < CATEGORIES.length ? "Бюджет учитывает только заданные лимиты; расходы — по всем категориям" : "";
    hint.hidden = !hint.textContent;
    const warning = document.getElementById("budget-warning");
    warning.textContent = overrun ? `Перерасход бюджета ${formatNumber(Math.abs(remaining))} ₸` : "";
    warning.hidden = !overrun;
  }

  function renderTotals() {
    const total = loaded ? totalExpenses(budget) : 0;
    document.getElementById("month-total").textContent = loaded ? `${formatNumber(total)} ₸` : "—";
    rowFields.forEach((fields, index) => {
      const row = budget.rows[index];
      const amount = row.amount === null ? 0 : row.amount;
      const hasLimit = loaded && row.limit !== null;
      const remaining = hasLimit ? row.limit - amount : 0;
      const overrun = hasLimit && remaining < 0;
      fields.limit.placeholder = loaded ? "Не задан" : "—";
      fields.limitHint.textContent = loaded && !hasLimit ? "Лимит не задан" : "";
      fields.limitHint.hidden = !loaded || hasLimit;
      fields.remaining.textContent = hasLimit ? `${overrun ? "−" : ""}${formatNumber(Math.abs(remaining))} ₸` : "—";
      fields.remaining.dataset.state = !loaded ? "unavailable" : !hasLimit ? "unset" : overrun ? "overrun" : "within";
      fields.remainingWarning.textContent = overrun ? `Перерасход ${formatNumber(Math.abs(remaining))} ₸` : "";
      fields.remainingWarning.hidden = !overrun;
      fields.share.textContent = loaded ? `${percentFormatter.format(total === 0 ? 0 : amount / total * 100)} %` : "—";
    });
    renderMonthBudget(total);
    const income = loaded ? totalIncome(budget) : 0;
    const balance = income - total;
    const maximum = Math.max(income, total);
    document.getElementById("total-income").textContent = loaded ? `${formatNumber(income)} ₸` : "—";
    document.getElementById("total-expenses").textContent = loaded ? `${formatNumber(total)} ₸` : "—";
    document.getElementById("income-bar").style.width = `${maximum === 0 ? 0 : income / maximum * 100}%`;
    document.getElementById("expenses-bar").style.width = `${maximum === 0 ? 0 : total / maximum * 100}%`;
    document.getElementById("balance-label").textContent = !loaded || balance === 0 ? "Баланс" : balance > 0 ? "Остаток" : "Не хватает";
    document.getElementById("balance-amount").textContent = loaded ? `${formatNumber(Math.abs(balance))} ₸` : "—";
    document.getElementById("balance").dataset.state = !loaded ? "unavailable" : balance === 0 ? "balanced" : balance > 0 ? "surplus" : "deficit";
    renderMonthlyReport(income, total, balance);
  }

  function buildComparisonValues(data, exists) {
    if (!exists) return { exists: false, income: null, expenses: null, balance: null };
    const income = totalIncome(data);
    const hasExpenses = data.rows.some(row => row.amount !== null);
    const expenses = hasExpenses ? totalExpenses(data) : null;
    return { exists: true, income, expenses, balance: expenses === null ? null : income - expenses };
  }

  function renderComparisonCard(card, month, values, maximum) {
    card.title.textContent = monthName(month);
    const failed = values.error === true;
    const exists = !failed && values.exists;
    const income = exists ? values.income : null;
    const expenses = exists ? values.expenses : null;
    const balance = exists ? values.balance : null;
    const barWidth = value => value === null || maximum === 0 ? "0%" : `${value / maximum * 100}%`;

    card.root.dataset.state = failed ? "error" : exists ? expenses === null ? "partial" : "available" : "unavailable";
    card.income.textContent = income === null ? "—" : `${formatNumber(income)} ₸`;
    card.expenses.textContent = expenses === null ? "—" : `${formatNumber(expenses)} ₸`;
    card.incomeBar.style.width = barWidth(income);
    card.expensesBar.style.width = barWidth(expenses);

    if (balance === null) {
      card.result.textContent = "Результат: —";
      card.result.dataset.state = "unavailable";
    } else if (balance > 0) {
      card.result.textContent = `Остаток: ${formatNumber(balance)} ₸`;
      card.result.dataset.state = "surplus";
    } else if (balance < 0) {
      card.result.textContent = `Не хватает: ${formatNumber(Math.abs(balance))} ₸`;
      card.result.dataset.state = "deficit";
    } else {
      card.result.textContent = "Баланс: 0 ₸";
      card.result.dataset.state = "balanced";
    }

    card.status.textContent = failed
      ? `Не удалось прочитать данные за ${monthName(month)}.`
      : !exists
        ? `Нет сохранённых данных за ${monthName(month)}.`
        : expenses === null
          ? "Расходы ещё не заполнены."
          : "";
  }

  function renderMonthlyComparison(currentValues, previousValues, currentMonth, previousMonth) {
    const amounts = [currentValues, previousValues]
      .filter(values => values && !values.error && values.exists)
      .flatMap(values => [values.income, values.expenses])
      .filter(Number.isSafeInteger);
    const maximum = amounts.length ? Math.max(...amounts) : 0;
    renderComparisonCard(comparisonCards.current, currentMonth, currentValues, maximum);
    renderComparisonCard(comparisonCards.previous, previousMonth, previousValues, maximum);
  }

  function renderMonthlyReport(income, expenses, balance) {
    const lines = [`Отчёт за месяц: ${monthName(visibleMonth)}`];
    const previousMonth = previousCalendarMonth(visibleMonth);
    let previousValues;
    try {
      const previous = readBudget(previousMonth, true);
      previousValues = buildComparisonValues(previous.data, previous.exists);
    } catch {
      previousValues = { error: true, exists: false, income: null, expenses: null, balance: null };
    }
    let currentValues;
    try {
      currentValues = loaded && !currentReadFailed
        ? buildComparisonValues(budget, currentRecordExists)
        : { error: true, exists: false, income: null, expenses: null, balance: null };
    } catch {
      currentValues = { error: true, exists: false, income: null, expenses: null, balance: null };
    }
    renderMonthlyComparison(currentValues, previousValues, visibleMonth, previousMonth);

    if (!loaded) {
      lines.push(`Не удалось прочитать данные за ${monthName(visibleMonth)}.`);
      lines.push("Доходы: —", "Расходы: —", "Баланс: —");
    } else {
      lines.push(`Доходы: ${formatNumber(income)} ₸`);
      lines.push(`Расходы: ${formatNumber(expenses)} ₸`);
      const resultLabel = balance > 0 ? "Остаток" : balance < 0 ? "Не хватает" : "Баланс";
      lines.push(`${resultLabel}: ${formatNumber(Math.abs(balance))} ₸`);
      if (budget.rows.every(row => row.amount === null)) lines.push("Расходы ещё не заполнены");
    }
    lines.push("", "Самые затратные категории:");
    if (!loaded) {
      lines.push("Не удалось прочитать данные о расходах.");
    } else {
      const rankedCategories = budget.rows
        .map((row, index) => ({ name: CATEGORIES[index], amount: row.amount, index }))
        .filter(category => category.amount !== null && category.amount > 0)
        .sort((first, second) => second.amount - first.amount || first.index - second.index)
        .slice(0, 3);
      if (rankedCategories.length === 0) {
        lines.push("Нет расходов");
      } else {
        rankedCategories.forEach((category, index) => {
          lines.push(`${index + 1}. ${category.name} — ${formatNumber(category.amount)} ₸`);
        });
      }
    }
    lines.push("");
    if (!loaded) {
      lines.push(`Не удалось прочитать данные за ${monthName(visibleMonth)}.`);
    } else if (budget.rows.every(row => row.amount === null)) {
      lines.push("Добавьте расходы за выбранный месяц для сравнения");
    } else {
      lines.push(`Прошлый месяц: ${monthName(previousMonth)}`);
      if (previousValues.error) {
        lines.push(`Не удалось прочитать данные за ${monthName(previousMonth)}.`);
      } else if (!previousValues.exists || previousValues.expenses === null) {
        lines.push(`Нет данных о расходах за ${monthName(previousMonth)}.`);
      } else {
        lines.push(`Расходы прошлого месяца: ${formatNumber(previousValues.expenses)} ₸`);
        const difference = expenses - previousValues.expenses;
        if (difference > 0) lines.push(`Расходы выросли на ${formatNumber(difference)} ₸`);
        else if (difference < 0) lines.push(`Расходы снизились на ${formatNumber(Math.abs(difference))} ₸`);
        else lines.push("Расходы не изменились");
      }
    }
    monthlyReportText.textContent = lines.join("\n");
  }

  function paintFields() {
    for (const [kind, field] of Object.entries(incomeInputs)) {
      field.value = budget[kind] === null ? "" : formatNumber(budget[kind]);
      setFieldError(field, "");
    }
    rowFields.forEach((fields, index) => {
      const row = budget.rows[index];
      fields.limit.value = row.limit === null ? "" : formatNumber(row.limit);
      fields.amount.value = row.amount === null ? "" : formatNumber(row.amount);
      fields.comment.value = row.comment;
      setFieldError(fields.limit, "");
      setFieldError(fields.amount, "");
      setFieldError(fields.comment, "");
      resizeComment(fields.comment);
    });
    monthSelect.value = visibleMonth;
    monthSelect.dataset.month = visibleMonth;
    renderTotals();
  }

  function refreshSavedFields() {
    for (const [kind, field] of Object.entries(incomeInputs)) {
      if (dirtyFields.has(field)) continue;
      field.value = budget[kind] === null ? "" : formatNumber(budget[kind]);
      setFieldError(field, "");
    }
    rowFields.forEach((fields, index) => {
      const row = budget.rows[index];
      for (const [field, value] of [
        [fields.limit, row.limit],
        [fields.amount, row.amount],
        [fields.comment, row.comment]
      ]) {
        if (dirtyFields.has(field)) continue;
        field.value = value === null ? "" : typeof value === "number" ? formatNumber(value) : value;
        setFieldError(field, "");
        if (field === fields.comment) resizeComment(field);
      }
    });
    renderTotals();
  }

  function syncVisibleMonth() {
    try {
      const current = readBudget(visibleMonth, true);
      budget = current.data;
      currentRecordExists = current.exists;
      loaded = true;
      currentReadFailed = false;
      clearStorageError();
      refreshSavedFields();
      updateSaveStatus();
    } catch {
      currentReadFailed = true;
      loaded = false;
      showStorageError("Не удалось прочитать таблицу. Проверьте настройки хранения данных в браузере. Введённые данные остались в полях.");
      renderTotals();
    }
  }

  function loadMonth(month) {
    visibleMonth = month;
    setCopyReportStatus("");
    try {
      const current = readBudget(month, true);
      budget = current.data;
      currentRecordExists = current.exists;
      loaded = true;
      currentReadFailed = false;
      clearStorageError();
    } catch {
      budget = emptyBudget();
      loaded = false;
      currentRecordExists = false;
      currentReadFailed = true;
      showStorageError("Не удалось прочитать таблицу. Проверьте настройки хранения данных в браузере и обновите страницу. Сохранённые данные не изменены.");
    }
    refreshMonthOptions();
    paintFields();
    monthNotice.hidden = true;
    updateSaveStatus();
  }

  function checkMonth() {
    if (printing) return;
    const month = currentMonth();
    if (optionsYear !== month.slice(0, 4)) refreshMonthOptions();
    if (!followsCurrentMonth || month === visibleMonth) {
      if (!dirtyFields.size) monthNotice.hidden = true;
      return;
    }
    const editing = document.activeElement && (document.activeElement.matches("[data-budget-field]") || document.activeElement === monthSelect || document.activeElement === pdfButton);
    if (dirtyFields.size || editing) {
      monthNotice.textContent = `Наступил новый месяц. Завершите ввод за ${monthName(visibleMonth)} — затем откроется новая таблица. Начатые изменения относятся к прежнему месяцу.`;
      monthNotice.hidden = false;
      return;
    }
    loadMonth(month);
  }

  function chooseMonth() {
    const requested = monthSelect.value;
    if (requested === visibleMonth) return;
    for (const field of [...dirtyFields]) commitField(field);
    if (dirtyFields.size) {
      monthSelect.value = visibleMonth;
      monthNotice.textContent = "Месяц не изменён. Исправьте неверный ввод или ошибку сохранения, затем выберите месяц ещё раз. Введённые данные остались на месте.";
      monthNotice.hidden = false;
      return;
    }
    followsCurrentMonth = false;
    loadMonth(requested);
  }

  function updatePrintValues() {
    const money = amount => amount === null ? "—" : `${formatNumber(amount)} ₸`;
    document.getElementById("print-month").textContent = monthName(visibleMonth);
    document.getElementById("print-income").textContent = money(budget.income);
    document.getElementById("print-additional-income").textContent = money(budget.additionalIncome);
    rowFields.forEach((fields, index) => {
      fields.printLimit.textContent = money(budget.rows[index].limit);
      fields.printAmount.textContent = money(budget.rows[index].amount);
      fields.printComment.textContent = budget.rows[index].comment;
    });
  }

  function preparePrint() {
    if (printing) return;
    for (const field of [...dirtyFields]) commitField(field);
    const blocked = dirtyFields.size > 0;
    document.body.classList.toggle("print-blocked", blocked);
    if (!blocked) updatePrintValues();
  }

  function savePdf() {
    if (printing) return;
    pdfError.hidden = true;
    for (const field of [...dirtyFields]) commitField(field);
    if (dirtyFields.size) {
      pdfError.textContent = "PDF не открыт. Исправьте неверный ввод или ошибку сохранения и нажмите кнопку ещё раз. Введённые данные остались в полях.";
      pdfError.hidden = false;
      return;
    }
    try {
      const current = readBudget(visibleMonth, true);
      budget = current.data;
      currentRecordExists = current.exists;
      loaded = true;
      currentReadFailed = false;
      clearStorageError();
      paintFields();
    } catch {
      loaded = false;
      currentReadFailed = true;
      showStorageError("Не удалось прочитать таблицу для PDF. Проверьте настройки хранения данных и обновите страницу. Сохранённые данные не изменены.");
      renderTotals();
      pdfError.textContent = "Не удалось подготовить PDF. Сначала устраните ошибку чтения таблицы.";
      pdfError.hidden = false;
      return;
    }
    updatePrintValues();
    printing = true;
    try {
      window.print();
    } catch {
      pdfError.textContent = "Не удалось открыть окно печати. Попробуйте ещё раз в браузере с поддержкой печати.";
      pdfError.hidden = false;
    } finally {
      printing = false;
    }
  }

  function setCopyReportStatus(message, state = "idle") {
    copyReportStatus.textContent = message;
    copyReportStatus.dataset.state = state;
  }

  function copyWithLegacyCommand(text) {
    if (typeof document.execCommand !== "function") return false;
    const focusedElement = document.activeElement;
    const temporaryField = document.createElement("textarea");
    temporaryField.value = text;
    temporaryField.setAttribute("readonly", "");
    temporaryField.setAttribute("aria-hidden", "true");
    temporaryField.tabIndex = -1;
    temporaryField.style.position = "fixed";
    temporaryField.style.left = "-10000px";
    temporaryField.style.top = "0";
    document.body.append(temporaryField);
    temporaryField.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    } finally {
      temporaryField.remove();
      if (focusedElement && focusedElement.isConnected && typeof focusedElement.focus === "function") {
        focusedElement.focus({ preventScroll: true });
      }
    }
    return copied;
  }

  async function writeReportToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch {
        if (copyWithLegacyCommand(text)) return;
        throw new Error("Копирование запрещено браузером");
      }
    }
    if (!copyWithLegacyCommand(text)) throw new Error("Копирование не поддерживается браузером");
  }

  async function copyMonthlyReport() {
    if (copyingReport) return;
    setCopyReportStatus("");

    for (const field of [...dirtyFields]) commitField(field);
    if (dirtyFields.size) {
      setCopyReportStatus("Не удалось подготовить отчёт. Исправьте неверный ввод или ошибку сохранения; введённый текст остался в полях.", "error");
      return;
    }

    const reportMonth = visibleMonth;
    let currentBudget;
    let reportMonthExists;
    try {
      const current = readBudget(reportMonth, true);
      currentBudget = current.data;
      reportMonthExists = current.exists;
    } catch {
      loaded = false;
      currentReadFailed = true;
      showStorageError(`Не удалось прочитать данные за ${monthName(reportMonth)}. Проверьте настройки хранения и обновите страницу. Сохранённые данные не изменены.`);
      renderTotals();
      setCopyReportStatus(`Не удалось прочитать данные за ${monthName(reportMonth)}. Отчёт не скопирован.`, "error");
      return;
    }

    const needsPreviousMonth = !currentBudget.rows.every(row => row.amount === null);
    const previousMonth = previousCalendarMonth(reportMonth);
    let previousMonthReadFailed = false;
    if (needsPreviousMonth) {
      try {
        readBudget(previousMonth);
      } catch {
        previousMonthReadFailed = true;
      }
    }

    budget = currentBudget;
    loaded = true;
    currentRecordExists = reportMonthExists;
    currentReadFailed = false;
    clearStorageError();
    paintFields();

    if (previousMonthReadFailed) {
      setCopyReportStatus(`Не удалось прочитать данные за ${monthName(previousMonth)}. Отчёт не скопирован; сохранённые данные не изменены.`, "error");
      return;
    }

    const report = monthlyReportText.textContent;
    copyingReport = true;
    copyReportButton.disabled = true;
    try {
      await writeReportToClipboard(report);
      if (visibleMonth === reportMonth) {
        setCopyReportStatus(`Отчёт за ${monthName(reportMonth)} скопирован`, "success");
      }
    } catch {
      if (visibleMonth === reportMonth) {
        setCopyReportStatus("Не удалось скопировать. Выделите текст отчёта и скопируйте вручную.", "error");
      }
    } finally {
      copyingReport = false;
      copyReportButton.disabled = false;
    }
  }

  // Проверяет изменённое поле и сохраняет его без подмены прежних расчётов при ошибке.
  function commitField(field) {
    if (!dirtyFields.has(field)) return;
    let latest;
    try {
      // Читаем месяц заново, чтобы не затереть правки других строк из другой вкладки.
      const current = readBudget(visibleMonth, true);
      budget = current.data;
      // Проверяем и сохраняем отдельную копию: отказ не меняет данные расчётов.
      latest = { ...budget, rows: budget.rows.map(row => ({ ...row })) };
      currentRecordExists = current.exists;
      loaded = true;
      currentReadFailed = false;
      clearStorageError();
      renderTotals();
    } catch {
      loaded = false;
      currentReadFailed = true;
      showStorageError("Не удалось прочитать таблицу. Проверьте настройки хранения данных и повторите ввод. Введённые данные остались в полях.");
      renderTotals();
      return;
    }

    const kind = field.dataset.budgetField;
    const index = Number(field.dataset.row);
    const incomeField = incomeInputs[kind];
    const limitField = kind === "limit" ? rowFields[index].limit : null;
    const amountField = incomeField || limitField || rowFields[index].amount;
    const amount = kind === "comment" ? latest.rows[index].amount : parseAmount(amountField.value);
    const expenseAmountError = kind === "amount" ? getExpenseAmountError(amountField.value) : "";
    if (kind === "comment" && amount === null && !field.value.trim()) {
      dirtyFields.delete(field);
      field.value = "";
      setFieldError(field, "");
      setFieldError(amountField, "");
      resizeComment(field);
      updateSaveStatus();
      return;
    }
    if (amount === null || expenseAmountError) {
      if (kind === "amount") {
        setFieldError(amountField, expenseAmountError);
      } else {
        setFieldError(amountField, limitField
          ? "Введите целый лимит от 0 до 9 007 199 254 740 991 ₸. Например, 15 000."
          : "Введите целую сумму от 0 до 9 007 199 254 740 991 ₸. Например, 5 000. Чтобы убрать сумму, укажите 0.");
      }
      if (kind === "comment") setFieldError(field, "Сначала укажите корректную сумму этой строки; можно 0.");
      updateSaveStatus();
      return;
    }

    if (incomeField) {
      latest[kind] = amount;
      try {
        totalIncome(latest);
      } catch {
        setFieldError(amountField, "Общий доход слишком велик для точного расчёта. Уменьшите основной или дополнительный доход.");
        updateSaveStatus();
        return;
      }
    } else if (limitField) {
      latest.rows[index].limit = amount;
      try {
        totalLimits(latest);
      } catch {
        setFieldError(limitField, "Сумма лимитов слишком велика для точного расчёта. Укажите меньший лимит.");
        updateSaveStatus();
        return;
      }
    } else if (kind === "amount") {
      latest.rows[index].amount = amount;
      try {
        totalExpenses(latest);
      } catch {
        setFieldError(amountField, "Общий итог слишком велик для точного расчёта. Укажите меньшую сумму.");
        updateSaveStatus();
        return;
      }
    } else if (kind === "comment") {
      latest.rows[index].comment = field.value.trim();
    }

    try {
      localStorage.setItem(STORAGE_PREFIX + visibleMonth, JSON.stringify(latest));
    } catch {
      showStorageError("Не удалось сохранить изменения. Разрешите хранение данных в браузере или освободите место. Ввод остался в полях: исправьте настройку и снова измените поле, чтобы повторить сохранение.");
      return;
    }

    budget = latest;
    loaded = true;
    currentRecordExists = true;
    currentReadFailed = false;
    clearStorageError();
    if (incomeField || limitField) {
      amountField.value = formatNumber(amount);
      dirtyFields.delete(amountField);
      setFieldError(amountField, "");
    } else if (kind === "amount") {
      const fields = rowFields[index];
      fields.amount.value = formatNumber(amount);
      dirtyFields.delete(fields.amount);
      setFieldError(fields.amount, "");
    } else if (kind === "comment") {
      field.value = latest.rows[index].comment;
      dirtyFields.delete(field);
      setFieldError(field, "");
      resizeComment(field);
    }
    renderTotals();
    updateSaveStatus(true);
  }

  // Подключает автосохранение и сохраняет фокус при ошибке суммы после Enter.
  function bindField(field) {
    field.addEventListener("focus", () => {
      // Переход в следующее поле после сохранения может открыть уже новый месяц.
      if (followsCurrentMonth && !dirtyFields.size && currentMonth() !== visibleMonth) loadMonth(currentMonth());
    });
    field.addEventListener("input", () => {
      dirtyFields.add(field);
      setFieldError(field, "");
      if (field.tagName === "TEXTAREA") resizeComment(field);
      updateSaveStatus();
    });
    field.addEventListener("change", () => commitField(field));
    field.addEventListener("blur", () => {
      commitField(field);
      queueMicrotask(() => {
        if (document.activeElement !== monthSelect) checkMonth();
      });
    });
    if (field.tagName === "INPUT") {
      field.addEventListener("keydown", event => {
        if (event.key === "Enter") {
          event.preventDefault();
          if (field.dataset.budgetField === "amount") {
            commitField(field);
            if (dirtyFields.has(field)) {
              field.focus();
              return;
            }
          }
          field.blur();
        }
      });
    }
  }

  function createRows() {
    CATEGORIES.forEach((category, index) => {
      const row = document.createElement("tr");
      row.className = "focus-within:bg-primary-container/10";
      const categoryCell = document.createElement("th");
      categoryCell.scope = "row";
      categoryCell.className = "category-cell border-b border-outline-variant px-6 py-4 align-top pl-6 text-body font-medium leading-relaxed";
      const label = document.createElement("div");
      label.className = "category-label flex min-h-12 items-start gap-4 pt-2";
      const number = document.createElement("span");
      number.className = "row-number shrink-0 text-label leading-6 font-normal tabular-nums text-on-surface-variant";
      number.setAttribute("aria-hidden", "true");
      number.textContent = String(index + 1).padStart(2, "0");
      const name = document.createElement("span");
      name.id = `category-${index}`;
      name.className = "category-name break-words";
      name.lang = "kk";
      name.textContent = category;
      label.append(number, name);
      categoryCell.append(label);

      const limitCell = document.createElement("td");
      limitCell.className = "limit-cell border-b border-outline-variant px-6 py-4 align-top";
      const limitMoneyField = document.createElement("div");
      limitMoneyField.className = "money-field relative min-w-0";
      const limit = document.createElement("input");
      limit.id = `limit-${index}`;
      limit.className = "block min-h-12 w-full min-w-11 m-0 rounded-sm border border-outline-variant bg-surface-dim px-4 py-2 pr-12 font-sans text-body leading-6 tabular-nums text-on-surface placeholder:text-on-surface-variant hover:border-outline focus-visible:border-outline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-on-primary-container aria-[invalid=true]:border-error";
      limit.type = "text";
      limit.inputMode = "numeric";
      limit.autocomplete = "off";
      limit.placeholder = "Не задан";
      limit.dataset.budgetField = "limit";
      limit.dataset.row = String(index);
      limit.setAttribute("aria-labelledby", `${name.id} limit-heading`);
      limit.setAttribute("aria-describedby", `${limit.id}-hint ${limit.id}-error`);
      const limitLabel = document.createElement("label");
      limitLabel.htmlFor = limit.id;
      limitLabel.className = "sr-only";
      limitLabel.textContent = `${category}: лимит`;
      const limitCurrency = document.createElement("span");
      limitCurrency.className = "currency pointer-events-none absolute top-0 right-4 grid h-12 place-items-center text-body text-on-surface-variant";
      limitCurrency.setAttribute("aria-hidden", "true");
      limitCurrency.textContent = "₸";
      limitMoneyField.append(limit, limitCurrency);
      const limitHint = document.createElement("p");
      limitHint.id = `${limit.id}-hint`;
      limitHint.className = "muted limit-hint mt-2 text-label leading-relaxed text-on-surface-variant";
      limitHint.textContent = "Лимит не задан";
      const limitError = document.createElement("p");
      limitError.id = `${limit.id}-error`;
      limitError.className = "field-error mt-2 text-label leading-relaxed text-error break-words";
      limitError.hidden = true;
      const printLimit = document.createElement("p");
      printLimit.className = "print-only print-value print-money";
      limitCell.append(limitLabel, limitMoneyField, limitError, printLimit);

      const amountCell = document.createElement("td");
      amountCell.className = "border-b border-outline-variant px-6 py-4 align-top";
      const moneyField = document.createElement("div");
      moneyField.className = "money-field relative min-w-0";
      const amount = document.createElement("input");
      amount.id = `amount-${index}`;
      amount.className = "block min-h-12 w-full min-w-11 m-0 rounded-sm border border-outline-variant bg-surface-dim px-4 py-2 pr-12 font-sans text-body leading-6 tabular-nums text-on-surface placeholder:text-on-surface-variant hover:border-outline focus-visible:border-outline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-on-primary-container aria-[invalid=true]:border-error";
      amount.type = "text";
      amount.inputMode = "numeric";
      amount.autocomplete = "off";
      amount.placeholder = "Не указана";
      amount.dataset.budgetField = "amount";
      amount.dataset.row = String(index);
      amount.setAttribute("aria-labelledby", `${name.id} amount-heading`);
      amount.setAttribute("aria-describedby", `${amount.id}-error`);
      const amountLabel = document.createElement("label");
      amountLabel.htmlFor = amount.id;
      amountLabel.className = "sr-only";
      amountLabel.textContent = `${category}: сумма`;
      const currency = document.createElement("span");
      currency.className = "currency pointer-events-none absolute top-0 right-4 grid h-12 place-items-center text-body text-on-surface-variant";
      currency.setAttribute("aria-hidden", "true");
      currency.textContent = "₸";
      moneyField.append(amount, currency);
      const amountError = document.createElement("p");
      amountError.id = `${amount.id}-error`;
      amountError.className = "field-error mt-2 text-label leading-relaxed text-error break-words";
      amountError.hidden = true;
      amountCell.append(amountLabel, moneyField, amountError);
      const printAmount = document.createElement("p");
      printAmount.className = "print-only print-value print-money";
      amountCell.append(printAmount);

      const remainingCell = document.createElement("td");
      remainingCell.className = "remaining-cell border-b border-outline-variant px-6 py-4 align-top";
      const remaining = document.createElement("output");
      remaining.id = `remaining-${index}`;
      remaining.className = "remaining money block whitespace-normal break-words tabular-nums pt-3 text-body font-semibold leading-6 text-secondary data-[state=overrun]:text-error data-[state=unset]:text-on-surface-variant data-[state=unavailable]:text-on-surface-variant";
      remaining.setAttribute("aria-labelledby", `${name.id} remaining-heading`);
      remaining.setAttribute("aria-describedby", `${limitHint.id} ${remaining.id}-warning`);
      const remainingWarning = document.createElement("p");
      remainingWarning.id = `${remaining.id}-warning`;
      remainingWarning.className = "remaining-warning mt-2 text-label leading-relaxed text-error break-words";
      remainingWarning.hidden = true;
      remainingCell.append(remaining, limitHint, remainingWarning);

      const commentCell = document.createElement("td");
      commentCell.className = "border-b border-outline-variant px-6 py-4 align-top";
      const comment = document.createElement("textarea");
      comment.id = `comment-${index}`;
      comment.className = "block min-h-12 w-full min-w-11 m-0 resize-y overflow-y-hidden whitespace-pre-wrap break-words rounded-sm border border-outline-variant bg-surface-dim px-4 py-2 font-sans text-body leading-6 text-on-surface placeholder:text-on-surface-variant hover:border-outline focus-visible:border-outline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-on-primary-container aria-[invalid=true]:border-error";
      comment.rows = 1;
      comment.placeholder = "Необязательно";
      comment.dataset.budgetField = "comment";
      comment.dataset.row = String(index);
      comment.setAttribute("aria-labelledby", `${name.id} comment-heading`);
      comment.setAttribute("aria-describedby", `${comment.id}-error`);
      const commentLabel = document.createElement("label");
      commentLabel.htmlFor = comment.id;
      commentLabel.className = "sr-only";
      commentLabel.textContent = `${category}: комментарий`;
      const commentError = document.createElement("p");
      commentError.id = `${comment.id}-error`;
      commentError.className = "field-error mt-2 text-label leading-relaxed text-error break-words";
      commentError.hidden = true;
      commentCell.append(commentLabel, comment, commentError);
      const printComment = document.createElement("p");
      printComment.className = "print-only print-value";
      commentCell.append(printComment);

      const shareCell = document.createElement("td");
      shareCell.className = "share-cell border-b border-outline-variant px-6 py-4 align-top pr-6 text-right";
      const share = document.createElement("output");
      share.id = `share-${index}`;
      share.className = "share block pt-3 text-body font-semibold leading-6 text-secondary whitespace-nowrap tabular-nums";
      share.setAttribute("aria-labelledby", `${name.id} share-heading`);
      share.textContent = "0 %";
      shareCell.append(share);
      row.append(categoryCell, limitCell, amountCell, remainingCell, commentCell, shareCell);
      rowsBody.append(row);
      rowFields.push({ limit, limitHint, amount, remaining, remainingWarning, comment, share, printLimit, printAmount, printComment });
      bindField(limit);
      bindField(amount);
      bindField(comment);
    });
  }

  createRows();
  Object.values(incomeInputs).forEach(bindField);
  monthSelect.addEventListener("change", chooseMonth);
  copyReportButton.addEventListener("click", copyMonthlyReport);
  pdfButton.addEventListener("click", savePdf);
  feedbackForm.addEventListener("submit", event => {
    event.preventDefault();
    feedbackForm.reset();
    feedbackStatus.textContent = "Спасибо, сообщение получено";
    feedbackStatus.hidden = false;
  });
  window.addEventListener("beforeprint", preparePrint);
  window.addEventListener("afterprint", () => document.body.classList.remove("print-blocked"));
  loadMonth(visibleMonth);
  window.setInterval(checkMonth, 30000);
  window.addEventListener("focus", checkMonth);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) checkMonth();
  });
  window.addEventListener("storage", event => {
    if (printing) return;
    if (event.key === STORAGE_PREFIX + visibleMonth || event.key === null) {
      if (!dirtyFields.size) loadMonth(visibleMonth);
      else {
        syncVisibleMonth();
        refreshMonthOptions();
      }
    } else if (event.key && event.key.startsWith(STORAGE_PREFIX)) {
      refreshMonthOptions();
      if (event.key === STORAGE_PREFIX + previousCalendarMonth(visibleMonth)) renderTotals();
    }
  });
})();
