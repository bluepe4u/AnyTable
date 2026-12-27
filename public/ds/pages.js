'use strict';

// Inside Discord nothing scrolls (public/ds/discord.css). A box that can't show everything at once is
// turned like a book instead: arrows under it, the wheel or a swipe go to the next page, and a page
// never ends in the middle of a line, a card or a button.
//   Pages.add(box): `box` keeps its size and hides what's too much; its content may change at any time.
// Text set in columns goes on to the right instead, so a page is as many columns as the box is wide.
const Pages = (() => {
  const NAV = 44; // what the arrows need under a page
  // never cut in two; anything without elements of its own isn't either
  const WHOLE = 'li, tr, label, button, p, h2, h3, h4, input, select, textarea, img, svg, .row, .rank-row, .recap-step, .dcard, .panel-head';
  const books = new Map(); // box -> { page, starts, nav, tail }

  // the lines of the text that stands in `el` itself, for a text longer than a page. Letters may reach
  // into the next line, which is no reason to keep two lines together.
  function lines(el) {
    const rows = [];
    for (const node of el.childNodes) {
      if (node.nodeType !== 3 || !node.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.width) rows.push([r.top, r.bottom, false]);
    }
    rows.sort((a, b) => a[0] - b[0]);
    rows.forEach((row, i) => { const next = rows.slice(i + 1).find(x => x[0] > row[0] + 2); if (next) row[1] = Math.min(row[1], next[0]); });
    return rows;
  }

  // where each page starts, in pixels from the top of the content
  function cut(box, total, room) {
    const zero = box.getBoundingClientRect().top + box.clientTop - box.scrollTop, spans = [];
    const walk = el => {
      const own = lines(el);
      for (const [top, bottom] of own) spans.push([top - zero, bottom - zero, false]);
      // a picture higher than a page: piece by piece
      if (!own.length && !el.children.length) { const r = el.getBoundingClientRect(); for (let y = r.top - zero; y < r.bottom - zero - 1; y += room) spans.push([y, Math.min(y + room, r.bottom - zero), false]); }
      for (const c of el.children) {
        const r = c.getBoundingClientRect();
        if (!r.height || !r.width) { if (getComputedStyle(c).display === 'contents') walk(c); continue; }
        const span = [r.top - zero, r.bottom - zero, /^H[2-4]$/.test(c.tagName)];
        if (r.height <= room && (!c.children.length || c.matches(WHOLE))) spans.push(span); else walk(c);
      }
    };
    walk(box);
    spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    // a heading stays with what it's about
    spans.forEach((s, i) => { if (s[2]) { const next = spans.slice(i + 1).find(x => x[0] >= s[1] - 1); if (next && next[1] - s[0] <= room) s[1] = Math.max(s[1], next[1]); } });
    const starts = [0];
    while (starts.length < 400) {
      const from = starts[starts.length - 1];
      if (total - from <= room + 1) break;
      let to = from + room;
      for (let again = true; again;) {
        again = false;
        for (const [top, bottom] of spans) if (top > from + 1 && top < to - .5 && bottom > to + .5) { to = top; again = true; }
      }
      const next = spans.find(s => s[0] >= to - .5);
      if (!next) break;
      starts.push(Math.max(next[0] - 2, from + 1));
    }
    return starts;
  }

  const place = (box, book) => (book.columns ? box.scrollLeft : box.scrollTop);
  function show(box, book, turned) {
    const { starts, page, nav, total } = book, from = starts[page], to = page + 1 < starts.length ? starts[page + 1] : total;
    if (book.columns) box.scrollLeft = from;
    else {
      box.scrollTop = from;
      box.style.clipPath = `inset(-6px -6px ${Math.max(0, Math.floor(box.clientHeight - (to - from)))}px)`;
    }
    // how many pages a log has says nothing
    nav.querySelector('b').textContent = box.matches('.log, .chat-list') ? '' : `${page + 1} / ${starts.length}`;
    nav.firstChild.disabled = page === 0;
    nav.lastChild.disabled = page === starts.length - 1;
    if (turned && box.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) box.animate([{ opacity: .2, translate: `0 ${turned * 14}px` }, { opacity: 1, translate: '0 0' }], { duration: 170, easing: 'ease-out' });
  }
  function turn(box, by) {
    const book = books.get(box), page = Math.min(book.starts.length - 1, Math.max(0, book.page + by));
    if (page === book.page) return;
    book.page = page;
    show(box, book, by);
  }

  function arrows(box) {
    const nav = document.createElement('div');
    nav.className = 'dc-pages';
    const arrow = (d, key) => `<button type="button" data-i18n-aria="${key}" aria-label="${t(key)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></button>`;
    nav.innerHTML = `${arrow('M15 5l-7 7 7 7', 'dc.pageBack')}<b aria-live="polite"></b>${arrow('M9 5l7 7-7 7', 'dc.pageNext')}`;
    nav.firstChild.onclick = () => turn(box, -1);
    nav.lastChild.onclick = () => turn(box, 1);
    return nav;
  }

  function fit(box, book) {
    box.style.removeProperty('--tail');
    if (box.classList.contains('paged')) box.classList.remove('paged');
    // a chat opens at its newest message and stays with it, everything else opens at its start
    const height = box.clientHeight, first = box.matches('.chat-list') ? Infinity : 0;
    if (first && book.page >= book.starts.length - 1) book.page = first;
    if (!height || !box.offsetParent) { book.page = first; book.nav.remove(); return; }
    book.columns = getComputedStyle(box).columnCount !== 'auto';
    const total = book.columns ? box.scrollWidth : box.scrollHeight;
    // a box whose inside is turned already isn't turned itself
    if (total <= (book.columns ? box.clientWidth : height) + 2 || [...box.children].some(c => c.classList.contains('dc-fit') && getComputedStyle(c).overflowY === 'hidden')) {
      book.page = first; book.starts = [0]; book.nav.remove();
      box.style.clipPath = '';
      if (place(box, book)) box.scrollTo(0, 0);
      return;
    }
    box.classList.add('paged'); // in columns it gets lower, to leave the arrows their room
    book.total = total;
    if (book.columns) {
      const gap = parseFloat(getComputedStyle(box).columnGap), wide = box.clientWidth + gap, end = box.scrollWidth - box.clientWidth;
      book.starts = Array.from({ length: Math.max(2, Math.ceil((box.scrollWidth + gap) / wide - .02)) }, (_, i) => Math.min(end, i * wide));
    } else book.starts = cut(box, total, height - NAV);
    book.page = Math.min(book.page, book.starts.length - 1);
    // the last page can start at the top, or at the left, too
    box.style.setProperty('--tail', book.columns ? '0px' : `${Math.max(0, Math.ceil(book.starts[book.starts.length - 1] + height - total))}px`);
    const parent = box.parentElement;
    if (book.nav.parentElement !== parent) { parent.append(book.nav); if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative'; }
    const p = parent.getBoundingClientRect(), r = box.getBoundingClientRect();
    book.nav.style.cssText = `left:${r.left - p.left - parent.clientLeft + r.width / 2}px;top:${(book.columns ? r.top + height : r.bottom) - p.top - parent.clientTop + parent.scrollTop - NAV + 4}px`;
    show(box, book);
  }

  let due = false;
  function check() {
    if (due) return;
    due = true;
    const go = () => {
      due = false;
      for (const [box, book] of books) if (box.isConnected) fit(box, book);
      watch.takeRecords(); // what fit() changed itself is no reason to look again, or it would never rest
    };
    if (document.hidden) setTimeout(go, 50); else requestAnimationFrame(go);
  }
  const sizes = new ResizeObserver(check), watch = new MutationObserver(check);

  function add(box) {
    if (!box || books.has(box)) return;
    if (!books.size) watch.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'data-phase', 'data-show'] });
    const book = { page: 0, starts: [0], total: 0 };
    book.nav = arrows(box);
    books.set(box, book);
    box.classList.add('dc-fit');
    // the page, the game's script or the keyboard's focus moved it: go to that whole page
    box.addEventListener('scroll', () => {
      if (book.starts.length < 2 || Math.abs(place(box, book) - book.starts[book.page]) < 2) return;
      if (book.columns) { book.page = Math.max(0, book.starts.findLastIndex(s => s <= box.scrollLeft + 2)); return show(box, book); }
      const at = box.scrollTop, focused = box.contains(document.activeElement) && document.activeElement !== box ? document.activeElement.getBoundingClientRect().top - box.getBoundingClientRect().top + at : at;
      const page = at >= box.scrollHeight - box.clientHeight - 2 ? book.starts.length - 1 : book.starts.findLastIndex(s => s <= focused + 2);
      book.page = Math.max(0, page);
      show(box, book);
    });
    let last = 0;
    const wheel = by => { const now = Date.now(); if (now - last > 260) turn(box, by); last = now; };
    box.addEventListener('wheel', e => { if (book.starts.length < 2 || Math.abs(e.deltaY) < 4) return; e.preventDefault(); e.stopPropagation(); wheel(Math.sign(e.deltaY)); }, { passive: false });
    let touch = null;
    box.addEventListener('touchstart', e => { touch = book.starts.length > 1 && e.touches.length === 1 ? e.touches[0] : null; }, { passive: true });
    box.addEventListener('touchend', e => {
      if (!touch) return;
      const x = e.changedTouches[0].clientX - touch.clientX, y = e.changedTouches[0].clientY - touch.clientY, d = Math.abs(x) > Math.abs(y) ? x : y;
      touch = null;
      if (Math.abs(d) > 36) { e.stopPropagation(); turn(box, d < 0 ? 1 : -1); }
    }, { passive: true });
    sizes.observe(box);
    check();
  }
  return { add, check };
})();
