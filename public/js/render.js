// Lazy rendering: only the visible tab is drawn. Other tabs are marked dirty
// and drawn when opened, so a data change doesn't rebuild six screens.

import { $ } from './dom.js';

/** @type {Map<string, () => void>} panel id → render function */
const views = new Map();
const dirty = new Set();
const always = [];

export function registerView(panelId, render) { views.set(panelId, render); dirty.add(panelId); }
/** Renderers that must run on every refresh (e.g. the year selector in the header). */
export function registerGlobal(render) { always.push(render); }

const activePanel = () => document.querySelector('[role=tab][aria-selected=true]')?.getAttribute('aria-controls');

/** Mark views dirty and redraw the visible one. With no ids, everything is dirty. */
export function refresh(...panelIds) {
  for (const id of panelIds.length ? panelIds : views.keys()) dirty.add(id);
  always.forEach((fn) => fn());
  drawActive();
}

function drawActive() {
  const id = activePanel();
  if (id && dirty.has(id)) { dirty.delete(id); views.get(id)?.(); }
}

/** WAI-ARIA tabs: arrow keys, Home/End, roving tabindex; draws a tab when it is opened. */
export function bindTabs() {
  const tabs = [...document.querySelectorAll('[role=tab]')];
  const select = (tab, focus = true) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    }
    drawActive();
    if (focus) tab.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t));
    t.addEventListener('keydown', (e) => {
      const dir = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (dir) { e.preventDefault(); select(tabs[(i + dir + tabs.length) % tabs.length]); }
      if (e.key === 'Home') { e.preventDefault(); select(tabs[0]); }
      if (e.key === 'End') { e.preventDefault(); select(tabs[tabs.length - 1]); }
    });
  });
}
