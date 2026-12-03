const { setIcon } = require('obsidian');

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toIsoDate(year, month, day) {
  return `${year}-${pad2(month + 1)}-${pad2(day)}`;
}

function closeDatePickers() {
  for (const existing of document.querySelectorAll('.fe-rich-date-popover')) {
    if (existing.feRichClose) existing.feRichClose();
    else existing.remove();
  }
}

function openDatePicker(anchorRectOrEl, { value = '', onSelect, onClose } = {}) {
  closeDatePickers();
  const now = new Date();
  const today = toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
  const match = typeof value === 'string' ? value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  let viewYear = match ? Number(match[1]) : now.getFullYear();
  let viewMonth = match ? Number(match[2]) - 1 : now.getMonth();
  let selectedIso = match ? match[0] : '';

  const popover = document.body.createDiv({
    cls: 'fe-rich-date-popover',
    attr: { role: 'dialog', 'aria-label': '选择提醒日期' },
  });

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    popover.remove();
    document.removeEventListener('pointerdown', dismiss, true);
    document.removeEventListener('keydown', keydown, true);
    window.removeEventListener('resize', close);
    onClose?.();
  };
  popover.feRichClose = close;

  const header = popover.createDiv({ cls: 'fe-rich-date-header' });
  const prevBtn = header.createEl('button', {
    cls: 'fe-rich-date-nav clickable-icon',
    attr: { type: 'button', 'aria-label': '上个月' },
  });
  setIcon(prevBtn, 'chevron-left');
  const monthLabel = header.createDiv({ cls: 'fe-rich-date-month' });
  const nextBtn = header.createEl('button', {
    cls: 'fe-rich-date-nav clickable-icon',
    attr: { type: 'button', 'aria-label': '下个月' },
  });
  setIcon(nextBtn, 'chevron-right');

  const weekdays = popover.createDiv({ cls: 'fe-rich-date-weekdays' });
  for (const name of ['一', '二', '三', '四', '五', '六', '日']) {
    weekdays.createSpan({ text: name });
  }
  const grid = popover.createDiv({ cls: 'fe-rich-date-grid' });

  const footer = popover.createDiv({ cls: 'fe-rich-date-footer' });
  const todayBtn = footer.createEl('button', {
    cls: 'fe-rich-date-action',
    text: '今天',
    attr: { type: 'button' },
  });
  todayBtn.addEventListener('click', () => {
    selectedIso = today;
    close();
    onSelect?.(today);
  });

  const renderDays = () => {
    monthLabel.textContent = `${viewYear} 年 ${viewMonth + 1} 月`;
    grid.replaceChildren();
    const first = new Date(viewYear, viewMonth, 1);
    const startOffset = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();

    for (let i = 0; i < 42; i++) {
      let y = viewYear;
      let m = viewMonth;
      let day;
      let outside = false;
      if (i < startOffset) {
        outside = true;
        m = viewMonth - 1;
        if (m < 0) { m = 11; y--; }
        day = prevMonthDays - startOffset + i + 1;
      } else if (i >= startOffset + daysInMonth) {
        outside = true;
        m = viewMonth + 1;
        if (m > 11) { m = 0; y++; }
        day = i - startOffset - daysInMonth + 1;
      } else {
        day = i - startOffset + 1;
      }
      const iso = toIsoDate(y, m, day);
      const cell = grid.createEl('button', {
        cls: [
          'fe-rich-date-day',
          outside ? 'is-outside' : '',
          iso === today ? 'is-today' : '',
          iso === selectedIso ? 'is-selected' : '',
        ].filter(Boolean).join(' '),
        text: String(day),
        attr: { type: 'button', 'aria-label': iso },
      });
      cell.addEventListener('click', () => {
        selectedIso = iso;
        close();
        onSelect?.(iso);
      });
    }
  };

  prevBtn.addEventListener('click', () => {
    viewMonth--;
    if (viewMonth < 0) { viewMonth = 11; viewYear--; }
    renderDays();
  });
  nextBtn.addEventListener('click', () => {
    viewMonth++;
    if (viewMonth > 11) { viewMonth = 0; viewYear++; }
    renderDays();
  });

  renderDays();

  const rect = typeof anchorRectOrEl?.getBoundingClientRect === 'function'
    ? anchorRectOrEl.getBoundingClientRect()
    : anchorRectOrEl || { left: 24, bottom: 80, top: 80 };
  const box = popover.getBoundingClientRect();
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8));
  const top = rect.bottom + box.height + 6 > window.innerHeight
    ? Math.max(8, (rect.top ?? rect.bottom) - box.height - 6)
    : Math.max(8, rect.bottom + 6);
  popover.style.left = `${left}px`;
  popover.style.top = `${top}px`;

  const dismiss = event => {
    if (!popover.contains(event.target)) close();
  };
  const keydown = event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  };
  document.addEventListener('pointerdown', dismiss, true);
  document.addEventListener('keydown', keydown, true);
  window.addEventListener('resize', close);
  return { popover, close };
}

module.exports = { openDatePicker, closeDatePickers };
