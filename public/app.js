// Entry point: wires sign-in, tabs and views. Each view lives in /js/views.

import { $, toastError } from './js/dom.js';
import { setUser, load } from './js/store.js';
import { initAuth } from './js/auth.js';
import { bindTabs, registerView, registerGlobal, refresh } from './js/render.js';
import { renderData, renderYears, bindData } from './js/views/data.js';
import { renderInsights, bindInsights } from './js/views/insights.js';
import { renderFocus } from './js/views/focus.js';
import { renderChat, bindAsk } from './js/views/ask.js';
import { renderPlan, bindPlan } from './js/views/plan.js';
import { renderStory, bindStory } from './js/views/story.js';

registerGlobal(renderYears);
registerView('panel-data', renderData);
registerView('panel-insights', renderInsights);
registerView('panel-focus', renderFocus);
registerView('panel-ask', renderChat);
registerView('panel-plan', renderPlan);
registerView('panel-story', renderStory);

bindTabs();
bindData();
bindInsights();
bindAsk();
bindPlan();
bindStory();

initAuth((user) => {
  $('auth-view').hidden = !!user;
  $('app-view').hidden = !user;
  if (!user) return;
  $('user-email').textContent = user.email || '';
  setUser(user.uid);
  load();
  refresh();
}).catch(() => toastError('Could not load sign-in configuration.'));
