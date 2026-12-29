// Themed listbox for every single-choice <select>. The native select stays in the page as the
// trigger and the source of truth (value, label, disabled state, form data); only its picker is
// replaced. Events are delegated from the document, so selects rendered later need no setup.
(() => {
  if (!HTMLElement.prototype.showPopover) return; // no popover support: keep the native picker
  let box = null, owner = null, items = [], active = -1, pressed = null, wasOpen = false, typed = '', typedAt = 0, seq = 0, anchor = null;
  const eligible = el => el instanceof HTMLSelectElement && !el.multiple && el.size <= 1 && !el.disabled;
  const labelOf = s => s.getAttribute('aria-label') || (s.labels && s.labels[0] ? s.labels[0].textContent.trim() : '') || s.title || 'Options';

  function close() { if (box && box.matches(':popover-open')) box.hidePopover(); }

  function setActive(i, scroll) {
    if (i < 0 || i >= items.length) return;
    if (items[active]) items[active].el.classList.remove('is-active');
    active = i;
    items[i].el.classList.add('is-active');
    box.setAttribute('aria-activedescendant', items[i].el.id);
    if (scroll) items[i].el.scrollIntoView({ block: 'nearest' });
  }

  function step(from, dir) {
    for (let i = from + dir; i >= 0 && i < items.length; i += dir) if (!items[i].disabled) return i;
    return -1;
  }

  function pick(i) {
    const item = items[i], select = owner;
    if (!item || item.disabled) return;
    close();
    if (!select || !select.isConnected || select.selectedIndex === item.index) return;
    select.selectedIndex = item.index;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    if (!select.isConnected && select.id) { const again = document.getElementById(select.id); if (again) again.focus({ preventScroll: true }); } // the change handler re-rendered the select
  }

  function addOption(parent, option, groupDisabled) {
    const el = document.createElement('div'), disabled = option.disabled || groupDisabled;
    el.className = 'listbox-option';
    el.id = `listbox-${seq}-${items.length}`;
    el.setAttribute('role', 'option');
    el.setAttribute('aria-selected', String(option.selected));
    if (disabled) el.setAttribute('aria-disabled', 'true');
    el.textContent = option.label || option.text;
    el.dataset.i = items.length;
    items.push({ el, index: option.index, disabled, text: el.textContent.trim().toLowerCase() });
    parent.append(el);
  }

  function place() {
    const r = owner.getBoundingClientRect(), edge = 12, gap = 8, vw = innerWidth, vh = innerHeight;
    anchor = r;
    const below = vh - r.bottom - gap - edge, above = r.top - gap - edge;
    const up = below < Math.min(200, box.scrollHeight) && above > below;
    box.style.minWidth = `${Math.min(r.width, vw - edge * 2)}px`;
    box.style.maxHeight = `${Math.max(120, Math.min(340, vh * .6, up ? above : below))}px`;
    const w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = `${Math.max(edge, Math.min(r.left, vw - edge - w))}px`;
    box.style.top = `${up ? Math.max(edge, r.top - gap - h) : r.bottom + gap}px`;
  }

  function open(select) {
    close();
    owner = select; items = []; active = -1; typed = ''; seq++;
    box = document.createElement('div');
    box.className = 'listbox';
    box.setAttribute('role', 'listbox');
    box.setAttribute('popover', 'auto');
    box.setAttribute('aria-label', labelOf(select));
    box.tabIndex = -1;
    box.style.textTransform = getComputedStyle(select).textTransform;
    for (const child of select.children) {
      if (child instanceof HTMLOptGroupElement) {
        const group = document.createElement('div'), label = document.createElement('div');
        group.className = 'listbox-group';
        group.setAttribute('role', 'group');
        label.className = 'listbox-group-label';
        label.id = `listbox-${seq}-g${box.childElementCount}`;
        label.textContent = child.label;
        group.setAttribute('aria-labelledby', label.id);
        group.append(label);
        for (const option of child.children) if (option instanceof HTMLOptionElement && !option.hidden) addOption(group, option, child.disabled);
        box.append(group);
      } else if (child instanceof HTMLOptionElement && !child.hidden) addOption(box, child, false);
    }
    const self = box;
    box.addEventListener('toggle', event => {
      if (event.newState !== 'closed') return;
      select.removeAttribute('aria-expanded');
      self.remove();
      if (box === self) { box = null; owner = null; items = []; }
    });
    box.addEventListener('click', event => { const el = event.target.closest('.listbox-option'); if (el) pick(Number(el.dataset.i)); });
    box.addEventListener('pointermove', event => { const el = event.target.closest('.listbox-option'); if (el && !items[el.dataset.i].disabled) setActive(Number(el.dataset.i), false); });
    box.addEventListener('keydown', onBoxKey);
    (select.closest('dialog') || document.body).append(box); // inside a modal dialog, or it would be inert
    select.focus({ preventScroll: true }); // the browser returns focus here when the popup closes
    box.showPopover();
    select.setAttribute('aria-expanded', 'true');
    place();
    const selected = items.findIndex(item => item.index === select.selectedIndex);
    setActive(selected >= 0 && !items[selected].disabled ? selected : step(-1, 1), true);
    box.focus({ preventScroll: true });
  }

  function onBoxKey(event) {
    event.stopPropagation(); // keys typed in the list must not reach the app's shortcuts
    const key = event.key;
    let next = null;
    if (key === 'ArrowDown') next = step(active, 1);
    else if (key === 'ArrowUp') next = step(active, -1);
    else if (key === 'Home') next = step(-1, 1);
    else if (key === 'End') next = step(items.length, -1);
    else if (key === 'PageDown' || key === 'PageUp') {
      const dir = key === 'PageDown' ? 1 : -1;
      next = active;
      for (let n = 0; n < 8; n++) { const s = step(next, dir); if (s < 0) break; next = s; }
    } else if (key === 'Enter' || key === ' ') { event.preventDefault(); pick(active); return; }
    else if (key === 'Tab') { close(); return; } // focus is back on the select; Tab then moves on from it
    else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      typed = now - typedAt > 600 ? key.toLowerCase() : typed + key.toLowerCase();
      typedAt = now;
      const from = typed.length === 1 ? active + 1 : active;
      const order = items.map((item, i) => i).slice(from).concat(items.map((item, i) => i).slice(0, from));
      const hit = order.find(i => !items[i].disabled && items[i].text.startsWith(typed));
      if (hit !== undefined) setActive(hit, true);
      event.preventDefault();
      return;
    } else return;
    event.preventDefault();
    if (next !== null && next >= 0) setActive(next, true);
  }

  document.addEventListener('pointerdown', event => {
    pressed = eligible(event.target) ? event.target : null;
    wasOpen = !!pressed && owner === pressed && !!box;
  }, true);
  document.addEventListener('mousedown', event => { if (event.button === 0 && eligible(event.target)) event.preventDefault(); }, true); // stops the native picker
  document.addEventListener('click', event => {
    if (!eligible(event.target) || pressed !== event.target) return; // a label click focuses, it does not open
    event.preventDefault();
    pressed = null;
    if (wasOpen) { close(); event.target.focus({ preventScroll: true }); } else open(event.target);
  }, true);
  document.addEventListener('touchend', event => {
    if (!event.cancelable || !eligible(event.target) || pressed !== event.target) return;
    event.preventDefault();
    pressed = null;
    if (wasOpen) { close(); event.target.focus({ preventScroll: true }); } else open(event.target);
  }, { capture: true, passive: false });
  document.addEventListener('keydown', event => {
    if (!eligible(event.target) || event.ctrlKey || event.metaKey) return;
    if ([' ', 'Enter', 'ArrowDown', 'ArrowUp', 'F4'].includes(event.key)) { event.preventDefault(); open(event.target); }
  }, true);
  addEventListener('resize', close);
  // A scroll that leaves the select where it was (scroll anchoring after a reflow) keeps the list open.
  document.addEventListener('scroll', event => {
    if (!box || box.contains(event.target)) return;
    const r = owner.getBoundingClientRect();
    if (Math.abs(r.top - anchor.top) > 1 || Math.abs(r.left - anchor.left) > 1) close();
  }, true);
})();
