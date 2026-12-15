/*
 * Small pieces of interface used on several pages.
 * dayCells: the week as seven small squares, Monday to Sunday. A square fills with the hours worked that day:
 * a full day (8 hours) is solid, a part day is part filled and marked, an empty day is blank.
 */
window.UI = (function () {
  const H = window.Hours;
  const LET = ['M', 'T', 'W', 'T', 'F', 'S', 'S'], NAME = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  // perDay: [{ day: 0..6 (Monday first), hours }]
  function dayCells(perDay) {
    const by = {}; (perDay || []).forEach(d => { by[d.day] = (by[d.day] || 0) + (+d.hours || 0); });
    const label = NAME.map((n, i) => (by[i] ? `${n} ${H.fmtHours(by[i])}` : '')).filter(Boolean).join(', ') || 'No days';
    return `<span class="dcs" role="img" aria-label="${label}">` + NAME.map((n, i) => {
      const h = by[i] || 0, f = Math.min(1, h / H.PER_DAY);
      return `<i class="dc${h > 0 && h < H.PER_DAY ? ' part' : ''}${i > 4 ? ' we' : ''}" style="--h:${f}" title="${n} ${h ? H.fmtHours(h) : 'none'}"></i>`;
    }).join('') + '</span>';
  }
  const dayHeads = () => `<span class="dcs dch" aria-hidden="true">${LET.map(l => `<i>${l}</i>`).join('')}</span>`;
  return { dayCells, dayHeads };
})();
