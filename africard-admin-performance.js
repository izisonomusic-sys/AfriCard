(() => {
  const pad = value => String(value).padStart(2, '0');

  function parse(value) {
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
    if (!Number.isInteger(year) || year < 2020 || year > 2100 ||
        !Number.isInteger(month) || month < 1 || month > 12 ||
        !Number.isInteger(day) || day < 1 || day > 31) return '';
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day) return '';
    return year + '-' + pad(month) + '-' + pad(day);
  }

  const format = value => {
    const iso = parse(value);
    if (!iso) return '';
    const [year, month, day] = iso.split('-');
    return day + '/' + month + '/' + year;
  };

  function init(root = document) {
    root.querySelectorAll('[data-admin-date]').forEach(input => {
      const control = input.closest('.admin-perf-date-control');
      const trigger = control?.querySelector('[data-admin-date-open]');
      const popup = control?.querySelector('.admin-perf-calendar');
      if (!trigger || !popup || input.dataset.calendarReady === 'yes') return;
      input.dataset.calendarReady = 'yes';

      const today = new Date();
      const minYear = 2020;
      const maxYear = Math.max(2100, today.getFullYear() + 2);
      const months = Array.from({ length: 12 }, (_, month) =>
        new Intl.DateTimeFormat('fr-FR', { month: 'long' }).format(new Date(2026, month, 1))
      );
      const weekdays = ['Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa', 'Di'];
      let view = new Date(today.getFullYear(), today.getMonth(), 1);

      function close() {
        popup.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
      }

      function render() {
        popup.replaceChildren();
        const toolbar = document.createElement('div');
        toolbar.className = 'admin-perf-calendar-toolbar';

        const previous = document.createElement('button');
        previous.type = 'button';
        previous.textContent = '‹';
        previous.setAttribute('aria-label', 'Mois précédent');
        previous.disabled = view.getFullYear() <= minYear && view.getMonth() === 0;
        previous.addEventListener('click', () => {
          view = new Date(view.getFullYear(), view.getMonth() - 1, 1);
          render();
        });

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
        for (let year = minYear; year <= maxYear; year++) {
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
        next.disabled = view.getFullYear() >= maxYear && view.getMonth() === 11;
        next.addEventListener('click', () => {
          view = new Date(view.getFullYear(), view.getMonth() + 1, 1);
          render();
        });

        toolbar.append(previous, monthSelect, yearSelect, next);
        popup.append(toolbar);

        const weekdayRow = document.createElement('div');
        weekdayRow.className = 'admin-perf-calendar-weekdays';
        weekdays.forEach(name => {
          const day = document.createElement('span');
          day.textContent = name;
          weekdayRow.append(day);
        });
        popup.append(weekdayRow);

        const daysGrid = document.createElement('div');
        daysGrid.className = 'admin-perf-calendar-days';
        const first = new Date(view.getFullYear(), view.getMonth(), 1);
        const offset = (first.getDay() + 6) % 7;
        const count = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
        const selectedIso = parse(input.value);
        const todayIso = today.getFullYear() + '-' + pad(today.getMonth() + 1) + '-' + pad(today.getDate());

        for (let cell = 0; cell < 42; cell++) {
          const number = cell - offset + 1;
          if (number < 1 || number > count) {
            const blank = document.createElement('span');
            blank.setAttribute('aria-hidden', 'true');
            daysGrid.append(blank);
            continue;
          }
          const date = new Date(view.getFullYear(), view.getMonth(), number);
          const iso = date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = String(number);
          button.setAttribute('aria-label', pad(number) + '/' + pad(view.getMonth() + 1) + '/' + view.getFullYear());
          if (iso === selectedIso) {
            button.classList.add('is-selected');
            button.setAttribute('aria-pressed', 'true');
          }
          if (iso === todayIso) button.classList.add('is-today');
          button.addEventListener('click', () => {
            input.value = format(iso);
            input.setCustomValidity('');
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            close();
            input.focus();
          });
          daysGrid.append(button);
        }
        popup.append(daysGrid);
        const footer = document.createElement('div');
        footer.className = 'admin-perf-calendar-footer';
        footer.textContent = 'Sélectionnez une date pour filtrer les performances.';
        popup.append(footer);
      }

      function open() {
        document.querySelectorAll('.admin-perf-calendar:not([hidden])').forEach(other => {
          other.hidden = true;
          other.closest('.admin-perf-date-control')?.querySelector('[data-admin-date-open]')?.setAttribute('aria-expanded', 'false');
        });
        const iso = parse(input.value);
        if (iso) {
          const [year, month] = iso.split('-').map(Number);
          view = new Date(year, month - 1, 1);
        } else {
          view = new Date(today.getFullYear(), today.getMonth(), 1);
        }
        render();
        popup.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
      }

      trigger.addEventListener('click', () => popup.hidden ? open() : close());
      input.addEventListener('blur', () => {
        if (!input.value.trim()) return;
        const iso = parse(input.value);
        if (iso) {
          input.value = format(iso);
          input.setCustomValidity('');
        } else {
          input.setCustomValidity('Saisissez une date valide au format JJ/MM/AAAA.');
        }
      });
      input.addEventListener('input', () => input.setCustomValidity(''));
      input.addEventListener('keydown', event => {
        if (event.key === 'Escape') close();
        if (event.altKey && event.key === 'ArrowDown') {
          event.preventDefault();
          open();
        }
      });
    });
  }

  document.addEventListener('click', event => {
    if (event.target.closest('.admin-perf-date-control')) return;
    document.querySelectorAll('.admin-perf-calendar:not([hidden])').forEach(popup => {
      popup.hidden = true;
      popup.closest('.admin-perf-date-control')?.querySelector('[data-admin-date-open]')?.setAttribute('aria-expanded', 'false');
    });
  });

  window.AfriAdminDatePicker = { parse, format, init };
})();