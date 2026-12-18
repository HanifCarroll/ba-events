/**
 * Shared Chromium DOM visible-text reader script.
 *
 * Chromium's `innerText` includes transparent text (`opacity: 0`) and
 * `aria-hidden="true"` slides. Both Instagram Intake official-page rendering
 * and the Pro Tier 1 freshness runner inject this helper so visible-text
 * extraction behaves identically across both pipelines.
 */

export function buildVisibleTextHelperSource(maxChars: number): string {
  return `
  const shown = el => el?.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ?? true;
  const body = document.body;
  const readVisible = read => {
    if (!body || !shown(body) || body.closest('[hidden], [aria-hidden="true"]')) return read('');
    const hidden = [];
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT, el => {
      const style = getComputedStyle(el);
      if (style.display === 'none') return NodeFilter.FILTER_REJECT;
      if (!el.matches('[hidden], [aria-hidden="true"]') && Number(style.opacity) !== 0) return NodeFilter.FILTER_ACCEPT;
      hidden.push([el, el.getAttribute('style')]);
      return NodeFilter.FILTER_REJECT;
    });
    while (walker.nextNode()) {}
    for (const [el] of hidden) el.style.setProperty('display', 'none', 'important');
    try { return read((body.innerText || '').slice(0, ${maxChars})); }
    finally {
      for (const [el, style] of hidden) {
        if (style === null) el.removeAttribute('style');
        else el.setAttribute('style', style);
      }
    }
  };
`;
}

export function buildReadVisibleTextIife(maxChars: number): string {
  return `(() => {${buildVisibleTextHelperSource(maxChars)}return readVisible(text => text);})()`;
}
