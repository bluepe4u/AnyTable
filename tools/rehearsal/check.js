'use strict';

// Runs in the page: what doesn't fit. A list of short lines, empty when all is well.
module.exports = () => {
  const out = [];
  const W = document.documentElement.clientWidth, H = innerHeight;
  const shown = e => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && Number(s.opacity) > 0.05; };
  const name = e => `${e.id ? `#${e.id}` : `${e.tagName.toLowerCase()}.${[...e.classList].slice(0, 2).join('.')}`} "${(e.innerText || e.value || '').trim().slice(0, 28).replace(/\n/g, '|')}"`;
  const page = document.scrollingElement;
  if (page.scrollWidth > W) out.push(`page wider than the box: ${page.scrollWidth} > ${W}`);
  if (page.scrollHeight > H + 1) out.push(`page scrolls: ${page.scrollHeight} > ${H}`);
  const scrolls = (e, axis) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p)[axis])) return true; return false; };
  for (const e of document.querySelectorAll('button, a, input, select')) {
    if (!shown(e) || e.closest('.hidden')) continue;
    const r = e.getBoundingClientRect();
    if ((r.left < -1 || r.right > W + 1) && !scrolls(e, 'overflowX')) out.push(`off the side: ${name(e)}`);
    if (e.matches('.primary, .ready-btn') && r.top > H - 10 && !scrolls(e, 'overflowY')) out.push(`main button below the box: ${name(e)}`);
    if (e.tagName === 'BUTTON' && !e.closest('.mboard') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible') out.push(`words cut: ${name(e)}`);
    if (matchMedia('(pointer: coarse)').matches && e.tagName !== 'A' && (r.height < 32 || r.width < 32)) out.push(`too small for a finger: ${name(e)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  for (const e of document.querySelectorAll('body *')) {
    if (e.children.length || !e.textContent.trim() || /^(SCRIPT|STYLE|OPTION)$/.test(e.tagName) || !shown(e) || e.closest('.hidden')) continue;
    const s = getComputedStyle(e);
    if (s.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1) out.push(`shortened: ${name(e)}`);
    if (parseFloat(s.fontSize) < 11 && parseFloat(s.fontSize) > 0 && !e.closest('.mboard')) out.push(`tiny words, ${s.fontSize}: ${name(e)}`);
  }
  return [...new Set(out)].slice(0, 14);
};
