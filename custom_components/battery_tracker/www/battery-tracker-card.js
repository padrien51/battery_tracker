// Battery Tracker card: five layouts, chosen with the `layout` option.
//   list (default) | tiles | dashboard | visual | classic

const LAYOUTS = {
  list: 'Liste épurée',
  tiles: 'Tuiles avec jauge',
  dashboard: 'Tableau de bord',
  visual: 'Piles visuelles',
  classic: 'Classique',
};
const DEFAULT_LAYOUT = 'list';
const NO_AREA = 'Sans pièce';
const LOW = 20;   // red at or below
const MID = 50;   // orange at or below

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICON_SWAP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/></svg>';
const ICON_SPARK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/></svg>';
const ICON_WARN = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"/></svg>';
const ICON_CHEVRON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';

class BatteryTrackerCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._editingEntityId = null;
    this._expanded = new Set();
    this._signature = null;
  }

  static getConfigElement() {
    return document.createElement('battery-tracker-card-editor');
  }

  static getStubConfig() {
    return { title: 'Suivi des piles', layout: DEFAULT_LAYOUT };
  }

  setConfig(config) {
    const layout = config.layout || DEFAULT_LAYOUT;
    if (!LAYOUTS[layout]) {
      throw new Error(`layout inconnu : "${layout}". Valeurs possibles : ${Object.keys(LAYOUTS).join(', ')}`);
    }
    this._config = { ...config, layout };
    this._signature = null;

    this.shadowRoot.innerHTML = '';
    const card = document.createElement('ha-card');
    card.header = config.title ?? 'Suivi des piles';
    const style = document.createElement('style');
    style.textContent = STYLES;
    const content = document.createElement('div');
    content.className = `card-content layout-${layout}`;
    content.addEventListener('click', ev => this._onClick(ev));
    card.appendChild(content);

    const dialog = document.createElement('div');
    dialog.className = 'dialog-overlay';
    dialog.innerHTML = `
      <div class="dialog-content">
        <h3>Date de remplacement</h3>
        <input type="date" />
        <div class="dialog-actions">
          <button class="btn text" data-dialog="cancel">Annuler</button>
          <button class="btn filled" data-dialog="ok">Confirmer</button>
        </div>
      </div>`;
    dialog.querySelector('[data-dialog="cancel"]').addEventListener('click', () => this._closeDatePicker());
    dialog.querySelector('[data-dialog="ok"]').addEventListener('click', () => this._confirmDateChange());
    dialog.addEventListener('click', ev => { if (ev.target === dialog) this._closeDatePicker(); });

    this.shadowRoot.append(style, card, dialog);
    if (this._hass) this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  getCardSize() {
    return this._items ? Math.max(3, Math.ceil(this._items.length * 1.2)) : 3;
  }

  // ---------- data ----------

  _collect() {
    const hass = this._hass;
    const items = [];
    Object.values(hass.states)
      .filter(e => e.entity_id.startsWith('sensor.') && e.entity_id.endsWith('_last_battery_change'))
      .forEach(companion => {
        const id = companion.entity_id.replace('_last_battery_change', '');
        const original = hass.states[id];
        if (!original) return;

        let areaId = null;
        const entry = hass.entities && hass.entities[id];
        if (entry) {
          areaId = entry.area_id;
          if (!areaId && entry.device_id && hass.devices && hass.devices[entry.device_id]) {
            areaId = hass.devices[entry.device_id].area_id;
          }
        }
        const area = (areaId && hass.areas && hass.areas[areaId] && hass.areas[areaId].name) || NO_AREA;

        const known = hass.states[companion.entity_id.replace('_last_battery_change', '_last_known_battery_level')];
        const unavailable = original.state === 'unavailable' || original.state === 'unknown';
        let raw = original.state;
        let stale = false;
        if (unavailable && known && !isNaN(Number(known.state))) { raw = known.state; stale = true; }
        const level = isNaN(Number(raw)) || raw === '' ? null : Math.round(Number(raw));

        const changed = new Date(companion.state);
        const changedIso = companion.state && companion.state !== 'Non changée' && !isNaN(changed) ? companion.state : null;

        items.push({
          id,
          name: original.attributes.friendly_name || id,
          area,
          level,
          stale,
          unavailableText: unavailable && !stale ? (original.state === 'unavailable' ? 'Indisp.' : 'Inconnu') : null,
          changedIso,
          probableAt: known ? known.attributes.probable_change_at || null : null,
          probableFrom: known ? known.attributes.probable_change_from ?? null : null,
        });
      });
    items.sort((a, b) => a.name.localeCompare(b.name));
    return items;
  }

  _groups(items) {
    const groups = {};
    items.forEach(i => { (groups[i.area] = groups[i.area] || []).push(i); });
    const names = Object.keys(groups).sort((a, b) => {
      if (a === NO_AREA) return 1;
      if (b === NO_AREA) return -1;
      return a.localeCompare(b);
    });
    return names.map(name => ({ name, items: groups[name] }));
  }

  // ---------- helpers ----------

  _lang() {
    return (this._hass && (this._hass.locale?.language || this._hass.language)) || navigator.language || 'fr';
  }

  _color(i) {
    if (i.level === null) return 'var(--bt-unknown)';
    if (i.stale) return 'var(--bt-orange)';
    if (i.level <= LOW) return 'var(--bt-red)';
    if (i.level <= MID) return 'var(--bt-orange)';
    return 'var(--bt-green)';
  }

  _levelText(i) {
    if (i.level === null) return i.unavailableText || '?';
    return `${i.level}%`;
  }

  _levelTitle(i) {
    return i.stale ? ' title="Dernière valeur connue avant indisponibilité"' : '';
  }

  _date(iso) {
    return new Date(iso).toLocaleDateString(this._lang());
  }

  _relative(iso) {
    const days = (Date.now() - new Date(iso).getTime()) / 86400000;
    const rtf = new Intl.RelativeTimeFormat(this._lang(), { numeric: 'auto' });
    if (days < 1) return rtf.format(0, 'day');
    if (days < 45) return rtf.format(-Math.round(days), 'day');
    if (days < 365) return rtf.format(-Math.round(days / 30.44), 'month');
    return rtf.format(-Math.round(days / 365.25), 'year');
  }

  _changedShort(i) {
    return i.changedIso ? this._relative(i.changedIso) : 'Jamais changée';
  }

  _changedLong(i) {
    return i.changedIso ? `Changée ${this._relative(i.changedIso)} · ${this._date(i.changedIso)}` : 'Jamais changée';
  }

  _battery(i, w = 20, h = 11) {
    const fill = i.level === null ? 0 : Math.max(1.5, (w - 5) * Math.min(100, i.level) / 100);
    return `<svg class="bat" width="${w + 3}" height="${h}" viewBox="0 0 ${w + 3} ${h}">
      <rect x=".75" y=".75" width="${w - 1.5}" height="${h - 1.5}" rx="3" fill="none" stroke="currentColor" stroke-opacity=".5" stroke-width="1.5"/>
      <rect x="${w}" y="${h / 2 - 2.5}" width="2.2" height="5" rx="1" fill="currentColor" fill-opacity=".5"/>
      <rect x="2.5" y="2.5" width="${fill}" height="${h - 5}" rx="1.5" fill="currentColor"/></svg>`;
  }

  _ring(i, size = 56, sw = 5) {
    const r = (size - sw) / 2;
    const c = 2 * Math.PI * r;
    const d = i.level === null ? 0 : c * Math.min(100, i.level) / 100;
    return `<svg class="ring" width="${size}" height="${size}" style="color:${this._color(i)}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--primary-text-color)" stroke-opacity=".12" stroke-width="${sw}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round"
        stroke-dasharray="${d} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
      <text x="50%" y="52%" text-anchor="middle" dominant-baseline="middle">${esc(this._levelText(i))}</text></svg>`;
  }

  _chip(i, cls = '') {
    return `<div class="chip ${cls}" style="--c:${this._color(i)}">${this._battery(i)}</div>`;
  }

  _changeButton(i, kind = 'icon') {
    const label = `Pile de ${esc(i.name)} changée`;
    if (kind === 'icon') return `<button class="icon-btn" data-action="change" data-id="${esc(i.id)}" title="${label}" aria-label="${label}">${ICON_SWAP}</button>`;
    if (kind === 'outlined') return `<button class="btn outlined" data-action="change" data-id="${esc(i.id)}" aria-label="${label}">Changée</button>`;
    if (kind === 'classic') return `<button class="btn outlined upper" data-action="change" data-id="${esc(i.id)}" aria-label="${label}">Changée</button>`;
    return `<button class="btn soft" data-action="change" data-id="${esc(i.id)}" aria-label="${label}">${kind === 'soft-icon' ? ICON_SWAP : ''}Changée</button>`;
  }

  _suggestion(i, withName = false) {
    if (!i.probableAt) return '';
    const when = this._date(i.probableAt);
    const from = i.probableFrom != null ? Math.round(i.probableFrom) : null;
    const detail = from != null
      ? `Remontée de ${from} %${i.level !== null && !i.stale ? ` à ${i.level} %` : ''}`
      : 'Niveau remonté d\'un coup';
    return `<div class="suggestion">
      <span class="s-icon">${ICON_SPARK}</span>
      <div class="s-text">${withName ? `<b>${esc(i.name)}</b> : pile` : 'Pile'} changée le ${esc(when)} ?<small>${esc(detail)}</small></div>
      <div class="s-actions">
        <button class="btn text" data-action="dismiss" data-id="${esc(i.id)}">Ignorer</button>
        <button class="btn filled" data-action="confirm" data-id="${esc(i.id)}">Confirmer</button>
      </div></div>`;
  }

  // ---------- rendering ----------

  _render() {
    if (!this._hass || !this._config) return;
    const content = this.shadowRoot.querySelector('.card-content');
    if (!content) return;

    const items = this._collect();
    // Only rebuild when something shown on the card changed (hass updates arrive constantly).
    const signature = JSON.stringify([items, [...this._expanded], new Date().toDateString(), this._lang()]);
    if (signature === this._signature) return;
    this._signature = signature;
    this._items = items;
    this._byId = Object.fromEntries(items.map(i => [i.id, i]));

    if (items.length === 0) {
      content.innerHTML = '<div class="empty">Aucun capteur de batterie suivi trouvé.</div>';
      return;
    }
    const layout = this._config.layout;
    content.innerHTML = this[`_render_${layout}`](items);
  }

  _render_list(items) {
    return this._groups(items).map(g => `
      <section class="area">
        <div class="area-title"><span>${esc(g.name)}</span><span>${g.items.length} appareil${g.items.length > 1 ? 's' : ''}</span></div>
        ${g.items.map(i => `
          <div class="row">
            ${this._chip(i)}
            <div class="main">
              <div class="name">${esc(i.name)}</div>
              <div class="meta">${esc(this._changedLong(i))}</div>
              <div class="bar"><i style="width:${i.level ?? 0}%;background:${this._color(i)}"></i></div>
            </div>
            <div class="pct" style="color:${this._color(i)}"${this._levelTitle(i)}>${esc(this._levelText(i))}</div>
            ${this._changeButton(i, 'icon')}
          </div>
          ${i.probableAt ? `<div class="indent">${this._suggestion(i)}</div>` : ''}`).join('')}
      </section>`).join('');
  }

  _render_tiles(items) {
    const sorted = [...items].sort((a, b) => (a.level ?? 101) - (b.level ?? 101));
    const showArea = new Set(items.map(i => i.area)).size > 1 || items[0].area !== NO_AREA;
    return `
      <div class="area-title"><span>Triées du plus faible au plus chargé</span><span>${items.length} appareil${items.length > 1 ? 's' : ''}</span></div>
      <div class="tile-grid">
        ${sorted.map(i => `
          <div class="tile${i.probableAt ? ' suggested' : ''}">
            ${showArea ? `<div class="tag">${esc(i.area)}</div>` : ''}
            ${this._ring(i)}
            <div class="name">${esc(i.name)}</div>
            <div class="meta">${esc(this._changedShort(i))}</div>
            ${i.probableAt ? '<div class="new">Nouvelle pile ?</div>' : ''}
            ${this._changeButton(i, 'soft-icon')}
          </div>`).join('')}
      </div>
      ${sorted.filter(i => i.probableAt).map(i => this._suggestion(i, true)).join('')}`;
  }

  _render_dashboard(items) {
    const low = items.filter(i => i.level !== null && i.level <= LOW).sort((a, b) => a.level - b.level);
    const dated = items.filter(i => i.changedIso).map(i => new Date(i.changedIso).getTime());
    let oldest = '—';
    if (dated.length) {
      const months = Math.floor((Date.now() - Math.min(...dated)) / (86400000 * 30.44));
      oldest = months < 1 ? '< 1 mois' : months < 24 ? `${months} mois` : `${Math.floor(months / 12)} ans`;
    }
    const suggestions = items.filter(i => i.probableAt);

    const stats = `
      <div class="stats">
        <div class="stat"><b>${items.length}</b><span>appareils suivis</span></div>
        <div class="stat"><b style="color:${low.length ? 'var(--bt-red)' : 'var(--bt-green)'}">${low.length}</b><span>pile${low.length > 1 ? 's' : ''} faible${low.length > 1 ? 's' : ''}</span></div>
        <div class="stat"><b>${esc(oldest)}</b><span>plus vieille pile</span></div>
      </div>`;

    const alert = low.length ? `
      <div class="alert">
        <div class="alert-title">${ICON_WARN}À remplacer</div>
        ${low.map(i => `
          <div class="row">
            ${this._chip(i)}
            <div class="main">
              <div class="name">${esc(i.name)}</div>
              <div class="meta">${esc(i.area)} · ${esc(this._changedShort(i))}</div>
            </div>
            <div class="pct" style="color:${this._color(i)}">${esc(this._levelText(i))}</div>
            ${this._changeButton(i, 'outlined')}
          </div>`).join('')}
      </div>` : '';

    const areas = this._groups(items).map(g => {
      const open = this._expanded.has(g.name);
      return `
        <section class="acc${open ? ' open' : ''}">
          <button class="acc-head" data-action="toggle" data-area="${esc(g.name)}" aria-expanded="${open}">
            <span>${esc(g.name)}</span>
            <span class="acc-info">
              <span class="dots">${g.items.map(i => `<i style="background:${this._color(i)}"></i>`).join('')}</span>
              ${g.items.length}<span class="chev">${ICON_CHEVRON}</span>
            </span>
          </button>
          ${open ? `<div class="acc-body">${g.items.map(i => `
            <div class="row compact">
              ${this._chip(i, 'small')}
              <div class="main">
                <div class="name">${esc(i.name)}</div>
                <div class="meta">${esc(i.changedIso ? 'Changée ' + this._changedShort(i) : 'Jamais changée')}</div>
              </div>
              <span class="pill" style="--c:${this._color(i)}"${this._levelTitle(i)}>${esc(this._levelText(i))}</span>
              ${this._changeButton(i, 'icon')}
            </div>`).join('')}</div>` : ''}
        </section>`;
    }).join('');

    return `${stats}${alert}${suggestions.map(i => this._suggestion(i, true)).join('')}<div class="acc-list">${areas}</div>`;
  }

  _render_visual(items) {
    return this._groups(items).map(g => `
      <section class="area">
        <div class="area-title"><span>${esc(g.name)}</span></div>
        <div class="cell-grid">
          ${g.items.map(i => `
            <div class="cell">
              ${i.probableAt ? '<span class="dot" title="Nouvelle pile ?"></span>' : ''}
              <div class="vbat"><i style="height:${i.level === null ? 0 : Math.max(6, Math.min(100, i.level))}%;background:${this._color(i)}"></i></div>
              <div class="big" style="color:${this._color(i)}"${this._levelTitle(i)}>${esc(this._levelText(i))}</div>
              <div class="name">${esc(i.name)}</div>
              <div class="meta">${esc(this._changedShort(i))}</div>
              ${this._changeButton(i, 'soft')}
            </div>`).join('')}
        </div>
        ${g.items.filter(i => i.probableAt).map(i => this._suggestion(i, g.items.length > 1)).join('')}
      </section>`).join('');
  }

  _render_classic(items) {
    return this._groups(items).map(g => `
      <div class="c-group">
        <h3 class="c-header">${esc(g.name)}</h3>
        ${g.items.map(i => `
          <div class="c-row">
            <div class="c-name"><span style="color:${this._color(i)}">${this._battery(i, 22, 12)}</span><span class="name">${esc(i.name)}</span></div>
            <div class="c-controls">
              <div class="c-badge"${this._levelTitle(i)} style="${i.stale ? 'color:var(--bt-orange)' : ''}">${esc(this._levelText(i))}</div>
              <div class="c-last">${i.changedIso
                ? `<div class="abs">${esc(this._date(i.changedIso))}</div><div>${esc(this._relative(i.changedIso))}</div>`
                : '<div class="abs">Non changée</div>'}</div>
              ${this._changeButton(i, 'classic')}
            </div>
            ${this._suggestion(i)}
          </div>`).join('')}
      </div>`).join('');
  }

  // ---------- actions ----------

  _onClick(ev) {
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    if (action === 'toggle') {
      const area = el.dataset.area;
      if (this._expanded.has(area)) this._expanded.delete(area); else this._expanded.add(area);
      this._signature = null;
      this._render();
      return;
    }
    const item = this._byId && this._byId[el.dataset.id];
    if (!item) return;
    if (action === 'change') this._openDatePicker(item);
    else if (action === 'dismiss') {
      this._hass.callService('battery_tracker', 'dismiss_probable_change', { entity_id: item.id });
    } else if (action === 'confirm') {
      this._hass.callService('battery_tracker', 'set_battery_changed_date', { entity_id: item.id, changed_at: item.probableAt });
    }
  }

  _openDatePicker(item) {
    this._editingEntityId = item.id;
    const dialog = this.shadowRoot.querySelector('.dialog-overlay');
    const input = dialog.querySelector('input[type="date"]');
    // Today's date in the browser's local time zone (toISOString() gives the UTC date).
    const today = new Date();
    const pad = n => String(n).padStart(2, '0');
    input.value = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    dialog.querySelector('h3').textContent = `Pile changée : ${item.name}`;
    dialog.style.display = 'flex';
  }

  _closeDatePicker() {
    this.shadowRoot.querySelector('.dialog-overlay').style.display = 'none';
    this._editingEntityId = null;
  }

  _confirmDateChange() {
    const input = this.shadowRoot.querySelector('input[type="date"]');
    if (input.value && this._editingEntityId) {
      const [year, month, day] = input.value.split('-').map(n => parseInt(n, 10));
      const selected = new Date(); // keep the current time of day
      selected.setFullYear(year, month - 1, day);
      this._hass.callService('battery_tracker', 'set_battery_changed_date', {
        entity_id: this._editingEntityId,
        changed_at: selected.toISOString(),
      });
    }
    this._closeDatePicker();
  }
}

// ---------- visual editor ----------

class BatteryTrackerCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = { ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  _render() {
    if (!this._form) {
      this._form = document.createElement('ha-form');
      this._form.schema = [
        { name: 'title', selector: { text: {} } },
        {
          name: 'layout',
          selector: {
            select: {
              mode: 'list',
              options: Object.entries(LAYOUTS).map(([value, label]) => ({ value, label })),
            },
          },
        },
      ];
      this._form.computeLabel = s => ({ title: 'Titre', layout: 'Disposition' }[s.name] || s.name);
      this._form.addEventListener('value-changed', ev => {
        const config = { ...this._config, ...ev.detail.value };
        if (!config.title) delete config.title;
        this._config = config;
        this.dispatchEvent(new CustomEvent('config-changed', { detail: { config }, bubbles: true, composed: true }));
      });
      this.appendChild(this._form);
    }
    if (this._hass) this._form.hass = this._hass;
    this._form.data = { layout: DEFAULT_LAYOUT, ...this._config };
  }
}

const STYLES = `
  :host {
    --bt-red: var(--error-color, #db4437);
    --bt-orange: var(--warning-color, #ffa600);
    --bt-green: var(--success-color, #43a047);
    --bt-unknown: var(--disabled-text-color, #9e9e9e);
    --bt-soft: color-mix(in srgb, var(--primary-text-color) 5%, transparent);
    --bt-radius: var(--ha-card-border-radius, 12px);
  }
  .card-content { padding: 0 16px 16px; display: flex; flex-direction: column; gap: 4px; }
  .empty { text-align: center; padding: 24px; color: var(--secondary-text-color); font-style: italic; }
  .name { font-weight: 500; color: var(--primary-text-color); line-height: 1.25; overflow-wrap: anywhere; }
  .meta { font-size: 0.85em; color: var(--secondary-text-color); margin-top: 2px; }
  svg { display: block; }

  /* shared bits */
  .area-title { display: flex; justify-content: space-between; gap: 8px; font-size: 0.85em; font-weight: 600; color: var(--secondary-text-color); padding: 12px 4px 4px; }
  .row { display: flex; align-items: center; gap: 12px; padding: 8px 4px; }
  .main { flex: 1; min-width: 0; }
  .chip { --c: var(--bt-green); width: 40px; height: 40px; border-radius: 12px; flex: none; display: grid; place-items: center; color: var(--c); background: color-mix(in srgb, var(--c) 15%, transparent); }
  .chip.small { width: 34px; height: 34px; border-radius: 10px; }
  .pct { font-weight: 700; min-width: 44px; text-align: right; }
  .bar { height: 6px; border-radius: 3px; background: var(--bt-soft); margin-top: 6px; overflow: hidden; }
  .bar i { display: block; height: 100%; border-radius: 3px; }
  .pill { --c: var(--bt-green); font-size: 0.8em; font-weight: 600; padding: 3px 9px; border-radius: 10px; color: var(--c); background: color-mix(in srgb, var(--c) 15%, transparent); }

  button { font-family: inherit; cursor: pointer; }
  .icon-btn { width: 38px; height: 38px; flex: none; border: none; border-radius: 50%; background: var(--bt-soft); color: var(--primary-color); display: grid; place-items: center; padding: 0; transition: background .2s; }
  .icon-btn svg { width: 18px; height: 18px; }
  .row.compact .icon-btn { width: 32px; height: 32px; }
  .row.compact .icon-btn svg { width: 15px; height: 15px; }
  .icon-btn:hover { background: color-mix(in srgb, var(--primary-color) 15%, transparent); }
  .btn { border: none; border-radius: 18px; padding: 6px 14px; font-size: 0.85em; font-weight: 500; background: none; color: var(--primary-color); display: inline-flex; align-items: center; justify-content: center; gap: 6px; transition: background .2s, opacity .2s; }
  .btn svg { width: 14px; height: 14px; }
  .btn.filled { background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .btn.filled:hover { opacity: .9; }
  .btn.text { color: var(--secondary-text-color); }
  .btn.text:hover, .btn.outlined:hover { background: var(--bt-soft); }
  .btn.outlined { border: 1px solid var(--divider-color); }
  .btn.soft { background: var(--card-background-color, var(--ha-card-background)); border-radius: 10px; }
  .btn.soft:hover { background: color-mix(in srgb, var(--primary-color) 12%, var(--card-background-color, #fff)); }
  .btn.upper { text-transform: uppercase; border: 1px solid var(--primary-color); border-radius: 4px; padding: 6px 16px; }

  .suggestion { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 10px 12px; margin: 4px 0 8px; border-radius: 12px; background: color-mix(in srgb, var(--primary-color) 12%, transparent); color: var(--primary-text-color); font-size: 0.9em; }
  .s-icon { color: var(--primary-color); }
  .s-icon svg { width: 16px; height: 16px; }
  .s-text { flex: 1 1 160px; }
  .s-text small { display: block; color: var(--secondary-text-color); font-size: 0.85em; margin-top: 1px; }
  .s-actions { display: flex; gap: 4px; margin-left: auto; }
  .indent { padding-left: 56px; }

  /* tiles */
  .tile-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 10px; padding: 4px 0 8px; }
  .tile { background: var(--bt-soft); border-radius: 14px; padding: 12px 10px 10px; text-align: center; display: flex; flex-direction: column; align-items: center; }
  .tile.suggested { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .tile .tag { font-size: 0.68em; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: var(--secondary-text-color); margin-bottom: 8px; }
  .tile .name { font-size: 0.9em; margin-top: 8px; }
  .tile .meta { font-size: 0.78em; }
  .tile .new { font-size: 0.75em; font-weight: 600; color: var(--primary-color); margin-top: 4px; }
  .tile .btn { margin-top: auto; width: 100%; }
  .tile .meta + .btn, .tile .new + .btn { margin-top: 10px; }
  .ring text { font-size: 14px; font-weight: 700; fill: var(--primary-text-color); }

  /* dashboard */
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; padding-top: 4px; }
  .stat { background: var(--bt-soft); border-radius: 14px; padding: 10px 12px; min-width: 0; }
  .stat b { display: block; font-size: 1.45em; color: var(--primary-text-color); white-space: nowrap; }
  .stat span { font-size: 0.78em; color: var(--secondary-text-color); }
  .alert { margin-top: 10px; border-radius: 14px; padding: 6px 10px; background: color-mix(in srgb, var(--bt-red) 10%, transparent); }
  .alert-title { display: flex; align-items: center; gap: 6px; color: var(--bt-red); font-weight: 600; font-size: 0.85em; padding: 6px 2px 2px; }
  .alert-title svg { width: 15px; height: 15px; }
  .alert .suggestion, .card-content > .suggestion { margin-top: 10px; }
  .acc-list { margin: 8px -16px 0; }
  .acc { border-top: 1px solid var(--divider-color); }
  .acc-head { width: 100%; display: flex; align-items: center; gap: 10px; padding: 13px 20px; border: none; background: none; color: var(--primary-text-color); font-size: 1em; font-weight: 500; text-align: left; }
  .acc-head:hover { background: var(--bt-soft); }
  .acc-info { margin-left: auto; display: flex; align-items: center; gap: 8px; font-size: 0.85em; font-weight: 400; color: var(--secondary-text-color); }
  .dots { display: flex; gap: 4px; }
  .dots i { width: 8px; height: 8px; border-radius: 50%; }
  .chev svg { width: 16px; height: 16px; transition: transform .2s; }
  .acc.open .chev svg { transform: rotate(90deg); }
  .acc-body { padding: 0 16px 8px; }
  .acc-body .row { padding: 6px 4px; }

  /* visual */
  .cell-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(115px, 1fr)); gap: 10px; padding: 4px 0 8px; }
  .cell-grid > .cell:only-child { width: 50%; min-width: 115px; justify-self: start; box-sizing: border-box; }
  .cell { position: relative; background: var(--bt-soft); border-radius: 16px; padding: 16px 8px 10px; display: flex; flex-direction: column; align-items: center; text-align: center; }
  .vbat { position: relative; width: 36px; height: 62px; padding: 3px; display: flex; align-items: flex-end; border: 2.5px solid color-mix(in srgb, var(--primary-text-color) 35%, transparent); border-radius: 9px; box-sizing: border-box; }
  .vbat::before { content: ""; position: absolute; top: -7px; left: 50%; transform: translateX(-50%); width: 10px; height: 4px; border-radius: 2px 2px 0 0; background: color-mix(in srgb, var(--primary-text-color) 35%, transparent); }
  .vbat i { display: block; width: 100%; border-radius: 5px; }
  .cell .big { font-size: 1.15em; font-weight: 700; margin-top: 8px; }
  .cell .name { font-size: 0.85em; margin-top: 2px; }
  .cell .meta { font-size: 0.75em; }
  .cell .btn { margin-top: auto; }
  .cell .meta + .btn { margin-top: 8px; }
  .dot { position: absolute; top: 9px; right: 9px; width: 10px; height: 10px; border-radius: 50%; background: var(--primary-color); box-shadow: 0 0 0 3px color-mix(in srgb, var(--primary-color) 25%, transparent); }

  /* classic (former look) */
  .layout-classic { gap: 16px; }
  .c-group { border: 1px solid var(--divider-color); border-radius: 8px; padding: 0 16px; }
  .c-header { margin: 16px 0 8px; font-size: 1.1em; font-weight: 500; color: var(--primary-text-color); border-bottom: 1px solid var(--divider-color); padding-bottom: 8px; }
  .c-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--divider-color); }
  .c-row:last-child { border-bottom: none; }
  .c-row .suggestion { flex-basis: 100%; margin: 0; }
  .c-name { display: flex; align-items: center; gap: 12px; flex: 1 1 150px; min-width: 150px; }
  .c-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; flex: 1 0 auto; justify-content: flex-end; }
  .c-badge { font-weight: 500; font-size: 0.9em; background: var(--bt-soft); padding: 4px 10px; border-radius: 16px; min-width: 40px; text-align: center; color: var(--primary-text-color); }
  .c-last { display: flex; flex-direction: column; align-items: flex-end; color: var(--secondary-text-color); font-size: 0.85em; min-width: 90px; }
  .c-last .abs { color: var(--primary-text-color); }

  /* date dialog */
  .dialog-overlay { display: none; position: fixed; inset: 0; background: rgba(0,0,0,.6); justify-content: center; align-items: center; z-index: 100; backdrop-filter: blur(2px); }
  .dialog-content { background: var(--card-background-color, #fff); padding: 24px; border-radius: 16px; box-shadow: 0 4px 12px rgba(0,0,0,.15); max-width: 320px; width: calc(100% - 32px); }
  .dialog-content h3 { margin: 0; font-weight: 500; font-size: 1.1em; color: var(--primary-text-color); }
  .dialog-content input[type="date"] { width: 100%; box-sizing: border-box; padding: 10px; margin: 16px 0; font-size: 16px; color: var(--primary-text-color); background: var(--secondary-background-color); border: 1px solid var(--divider-color); border-radius: 8px; outline: none; color-scheme: light dark; }
  .dialog-content input[type="date"]:focus { border-color: var(--primary-color); }
  .dialog-actions { display: flex; justify-content: flex-end; gap: 8px; }
`;

if (!customElements.get('battery-tracker-card')) {
  customElements.define('battery-tracker-card', BatteryTrackerCard);
}
if (!customElements.get('battery-tracker-card-editor')) {
  customElements.define('battery-tracker-card-editor', BatteryTrackerCardEditor);
}

window.customCards = window.customCards || [];
if (!window.customCards.some(c => c.type === 'battery-tracker-card')) {
  window.customCards.push({
    type: 'battery-tracker-card',
    name: 'Battery Tracker',
    description: 'Suivi des changements de piles, avec 5 dispositions au choix.',
    preview: true,
  });
}
