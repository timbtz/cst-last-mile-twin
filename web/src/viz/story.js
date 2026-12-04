/**
 * Story sections added around the walkthrough: who / when / how, the visual formula derivation,
 * the six business questions, the operating concept and the pilot. Loaded as its own module so it
 * starts independently of main.js; each section is lazy and isolated like the others.
 */
import { $, html } from '../lib/dom.js';
import { whenReady } from '../lib/state.js';
import { initCase } from './case.js';
import { initDerive } from './derive.js';
import { initQuestions } from './questions.js';
import { initOperations } from './operations.js';
import { initPilot } from './pilot.js';

function lazy(selector, fn) {
  const el = $(selector);
  if (!el) return;
  const io = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    Promise.resolve().then(() => fn(el)).catch(err => {
      console.error(`[${selector}]`, err);
      html('div', { class: 'error-box', text: `This section could not load: ${err.message}` }, $('.wrap', el) || el);
    });
  }, { rootMargin: '600px 0px' });
  io.observe(el);
}

whenReady().then(() => {
  lazy('#case', initCase);
  lazy('#formulas', initDerive);
  lazy('#questions', initQuestions);
  lazy('#operations', initOperations);
  lazy('#pilot', initPilot);
});
