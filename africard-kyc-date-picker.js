(() => {
  const pad = value => String(value).padStart(2, '0');

  function parseKycDate(value) {
    const raw = String(value ?? '').trim();
    let day, month, year, match;
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      [year, month, day] = raw.split('-').map(Number);
    } else if (/^\d{8}$/.test(raw)) {
      day = Number(raw.slice(0, 2));
      month = Number(raw.slice(2, 4));
      year = Number(raw.slice(4, 8));
    } else {
      match = raw.match(/^(\d{1,2})[\/.\-\s](\d{1,2})[\/.\-\s](\d{4})$/);
      if (!match) return '';
      day = Number(match[1]);
      month = Number(match[2]);
      year = Number(match[3]);
    }
    if (!Number.isInteger(year) || year < 1900 || year > 9999 ||
        !Number.isInteger(month) || month < 1 || month > 12 ||
        !Number.isInteger(day) || day < 1 || day > 31) return '';
    const verified = new Date(Date.UTC(year, month - 1, day));
    if (verified.getUTCFullYear() !== year ||
        verified.getUTCMonth() !== month - 1 ||
        verified.getUTCDate() !== day) return '';
    return year + '-' + pad(month) + '-' + pad(day);
  }

  function formatKycDate(value) {
    const iso = parseKycDate(value);
    if (!iso) return String(value ?? '');
    const [year, month, day] = iso.split('-');
    return day + '/' + month + '/' + year;
  }

  window.afriKycDateToIso = parseKycDate;
  window.afriKycFormatDate = formatKycDate;

  const months = Array.from({ length: 12 }, (_, month) =>
    new Intl.DateTimeFormat('fr-FR', { month: 'long' }).format(new Date(2026, month, 1))
  );
  const weekdays = ['Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa', 'Di'];
  const dateToIso = date => date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());

  function startOfDay(date) {
    const value = new Date(date);
    value.setHours(0, 0, 0, 0);
    return value;
  }

  function getBounds(kind) {
    const today = startOfDay(new Date());
    if (kind === 'birth') {
      const min = new Date(today);
      min.setFullYear(min.getFullYear() - 120);
      const max = new Date(today);
      max.setFullYear(max.getFullYear() - 18);
      return { min, max };
    }
    const max = new Date(today);
    max.setFullYear(max.getFullYear() + 50);
    return { min: today, max };
  }

  function initPicker(input) {
    const control = input.closest('.kyc-date-control');
    if (!control) return;
    const trigger = control.querySelector('[data-kyc-date-open]');
    const popup = control.querySelector('.kyc-calendar');
    const kind = input.dataset.kycDate;
    if (!trigger || !popup || input.dataset.calendarReady === 'yes') return;

    input.dataset.calendarReady = 'yes';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', kind === 'birth' ? 'Calendrier de date de naissance' : 'Calendrier de date d’expiration');
    const bounds = getBounds(kind);
    const minIso = dateToIso(bounds.min);
    const maxIso = dateToIso(bounds.max);
    const initialView = kind === 'birth' ? bounds.max : bounds.min;
    let view = new Date(initialView.getFullYear(), initialView.getMonth(), 1);

    function close() {
      popup.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
    }

    function shiftMonth(amount) {
      const next = new Date(view.getFullYear(), view.getMonth() + amount, 1);
      const key = next.getFullYear() + '-' + pad(next.getMonth() + 1);
      if (key < minIso.slice(0, 7) || key > maxIso.slice(0, 7)) return;
      view = next;
      render();
    }

    function render() {
      popup.replaceChildren();
      const toolbar = document.createElement('div');
      toolbar.className = 'kyc-calendar-toolbar';

      const previous = document.createElement('button');
      previous.type = 'button';
      previous.textContent = '‹';
      previous.setAttribute('aria-label', 'Mois précédent');
      previous.disabled = view.getFullYear() === bounds.min.getFullYear() && view.getMonth() <= bounds.min.getMonth();
      previous.addEventListener('click', () => shiftMonth(-1));

      const monthSelect = document.createElement('select');
      monthSelect.setAttribute('aria-label', 'Mois');
      months.forEach((name, index) => {
        const option = document.createElement('option');
        option.value = String(index);
        option.textContent = name.charAt(0).toUpperCase() + name.slice(1);
        monthSelect.append(option);
      });
      monthSelect.value = String(view.getMonth());
      monthSelect.addEventListener('change', () => {
        view = new Date(view.getFullYear(), Number(monthSelect.value), 1);
        render();
      });

      const yearSelect = document.createElement('select');
      yearSelect.setAttribute('aria-label', 'Année');
      for (let year = bounds.min.getFullYear(); year <= bounds.max.getFullYear(); year++) {
        const option = document.createElement('option');
        option.value = String(year);
        option.textContent = String(year);
        yearSelect.append(option);
      }
      yearSelect.value = String(view.getFullYear());
      yearSelect.addEventListener('change', () => {
        view = new Date(Number(yearSelect.value), view.getMonth(), 1);
        render();
      });

      const next = document.createElement('button');
      next.type = 'button';
      next.textContent = '›';
      next.setAttribute('aria-label', 'Mois suivant');
      next.disabled = view.getFullYear() === bounds.max.getFullYear() && view.getMonth() >= bounds.max.getMonth();
      next.addEventListener('click', () => shiftMonth(1));

      toolbar.append(previous, monthSelect, yearSelect, next);
      popup.append(toolbar);

      const weekdayRow = document.createElement('div');
      weekdayRow.className = 'kyc-calendar-weekdays';
      weekdays.forEach(name => {
        const day = document.createElement('span');
        day.textContent = name;
        weekdayRow.append(day);
      });
      popup.append(weekdayRow);

      const daysGrid = document.createElement('div');
      daysGrid.className = 'kyc-calendar-days';
      const first = new Date(view.getFullYear(), view.getMonth(), 1);
      const offset = (first.getDay() + 6) % 7;
      const count = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
      const selectedIso = parseKycDate(input.value);
      const todayIso = dateToIso(startOfDay(new Date()));

      for (let cell = 0; cell < 42; cell++) {
        const dayNumber = cell - offset + 1;
        if (dayNumber < 1 || dayNumber > count) {
          const blank = document.createElement('span');
          blank.setAttribute('aria-hidden', 'true');
          daysGrid.append(blank);
          continue;
        }
        const date = new Date(view.getFullYear(), view.getMonth(), dayNumber);
        const iso = dateToIso(date);
        const dayButton = document.createElement('button');
        dayButton.type = 'button';
        dayButton.className = 'kyc-calendar-day';
        dayButton.textContent = String(dayNumber);
        dayButton.setAttribute('aria-label', pad(dayNumber) + '/' + pad(view.getMonth() + 1) + '/' + view.getFullYear());
        dayButton.disabled = iso < minIso || iso > maxIso;
        if (iso === selectedIso) {
          dayButton.classList.add('is-selected');
          dayButton.setAttribute('aria-pressed', 'true');
        }
        if (iso === todayIso) dayButton.classList.add('is-today');
        dayButton.addEventListener('click', () => {
          input.value = formatKycDate(iso);
          input.setCustomValidity('');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          close();
          input.focus();
        });
        daysGrid.append(dayButton);
      }
      popup.append(daysGrid);

      const footer = document.createElement('div');
      footer.className = 'kyc-calendar-footer';
      footer.textContent = kind === 'birth'
        ? 'Sélectionnez une date permettant au titulaire d’avoir au moins 18 ans.'
        : 'Choisissez une date à partir d’aujourd’hui.';
      popup.append(footer);
    }

    function open() {
      document.querySelectorAll('.kyc-calendar:not([hidden])').forEach(other => {
        other.hidden = true;
        other.closest('.kyc-date-control')?.querySelector('[data-kyc-date-open]')?.setAttribute('aria-expanded', 'false');
      });
      const selected = parseKycDate(input.value);
      if (selected) {
        const [year, month] = selected.split('-').map(Number);
        view = new Date(year, month - 1, 1);
      } else {
        const initialView = kind === 'birth' ? bounds.max : bounds.min;
        view = new Date(initialView.getFullYear(), initialView.getMonth(), 1);
      }
      let viewKey = view.getFullYear() + '-' + pad(view.getMonth() + 1);
      if (viewKey < minIso.slice(0, 7)) view = new Date(bounds.min.getFullYear(), bounds.min.getMonth(), 1);
      viewKey = view.getFullYear() + '-' + pad(view.getMonth() + 1);
      if (viewKey > maxIso.slice(0, 7)) view = new Date(bounds.max.getFullYear(), bounds.max.getMonth(), 1);
      render();
      popup.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
    }

    trigger.addEventListener('click', () => popup.hidden ? open() : close());
    input.addEventListener('input', () => input.setCustomValidity(''));
    input.addEventListener('blur', () => {
      const iso = parseKycDate(input.value);
      if (iso) input.value = formatKycDate(iso);
    });
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') close();
      if (event.altKey && event.key === 'ArrowDown') {
        event.preventDefault();
        open();
      }
    });
  }

  document.querySelectorAll('[data-kyc-date]').forEach(initPicker);

  document.addEventListener('click', event => {
    if (event.target.closest('.kyc-date-control')) return;
    document.querySelectorAll('.kyc-calendar:not([hidden])').forEach(popup => {
      popup.hidden = true;
      popup.closest('.kyc-date-control')?.querySelector('[data-kyc-date-open]')?.setAttribute('aria-expanded', 'false');
    });
  });

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    document.querySelectorAll('.kyc-calendar:not([hidden])').forEach(popup => {
      popup.hidden = true;
      popup.closest('.kyc-date-control')?.querySelector('[data-kyc-date-open]')?.setAttribute('aria-expanded', 'false');
    });
  });
})();