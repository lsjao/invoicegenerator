/*
 * Property map: every property as a circle on an OpenStreetMap map, sized and coloured by what has been spent there.
 * Gold and large is high spend, dark is medium, pale and small is low. Click a circle for the figures.
 *
 * Two things leave the browser, and only when the map is used:
 *   - the postcodes of properties with no saved location, to postcodes.io (a free UK service), once. Nothing else goes with them.
 *     The coordinates that come back are saved with the property, in your encrypted data.
 *   - the map picture tiles, requested from tile.openstreetmap.org as you pan and zoom (they show which area you are looking at).
 */
window.initPropMap = function () {
  const $ = s => document.querySelector(s);
  const IM = window.IM, db = IM.db, esc = IM.esc;
  const gbp = n => IM.gbp(n);
  let map = null, layer = null, markers = {}, showUnused = false, fitted = false;
  const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;
  const pc = s => String(s || '').trim().toUpperCase().replace(/\s+/g, ' ');
  const located = s => Number.isFinite(+s.lat) && Number.isFinite(+s.lng) && s.lat !== '' && s.lng !== '';

  // each property with its figures; locations that need looking up are those with a postcode and no (current) coordinates
  function model() {
    const list = db.sites.filter(s => s.code).map(s => ({ s, st: window.Properties.stats(s.code) }));
    const need = list.filter(x => POSTCODE.test(pc(x.s.postcode)) && x.s.geoMiss !== pc(x.s.postcode) && (!located(x.s) || x.s.geoPc !== pc(x.s.postcode)));
    const notFound = list.filter(x => x.s.geoMiss && x.s.geoMiss === pc(x.s.postcode) && !located(x.s));
    const withLoc = list.filter(x => located(x.s));
    const noPc = list.filter(x => !POSTCODE.test(pc(x.s.postcode)) && !located(x.s));
    // spend bands among the located properties that have spend: top fifth high, bottom two fifths low
    const spent = withLoc.filter(x => x.st.amt > 0).map(x => x.st.amt).sort((a, b) => a - b);
    const q = p => (spent.length ? spent[Math.min(spent.length - 1, Math.floor(p * spent.length))] : 0);
    const hiCut = q(0.8), loCut = q(0.4);
    withLoc.forEach(x => { x.band = x.st.amt <= 0 ? 'none' : x.st.amt >= hiCut && spent.length >= 3 ? 'high' : x.st.amt <= loCut ? 'low' : 'mid'; });
    return { list, need, notFound, withLoc, noPc, hiCut, loCut, spent };
  }
  const STYLE = {
    high: { r: 17, fill: '#C8B21B', stroke: '#37312B', w: 2, op: .9 },
    mid: { r: 11, fill: '#37312B', stroke: '#FFFFFF', w: 1.5, op: .85 },
    low: { r: 7, fill: '#BDB7AD', stroke: '#6B6A66', w: 1, op: .9 },
    none: { r: 5, fill: '#FFFFFF', stroke: '#9A958C', w: 1, op: .9 },
  };

  async function geocode(m) {
    const note = $('#pmNote');
    const codes = [...new Set(m.need.map(x => pc(x.s.postcode)))];
    if (!codes.length) return;
    note.textContent = `Looking up ${codes.length} postcode${codes.length === 1 ? '' : 's'}…`;
    let found = 0;
    try {
      for (let i = 0; i < codes.length; i += 100) {
        const chunk = codes.slice(i, i + 100);
        const res = await fetch('https://api.postcodes.io/postcodes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ postcodes: chunk }), referrerPolicy: 'no-referrer', credentials: 'omit' });
        if (!res.ok) throw new Error('The postcode service answered ' + res.status);
        const data = await res.json();
        (data.result || []).forEach(r => {
          if (!r.result) { m.need.filter(x => pc(x.s.postcode) === pc(r.query)).forEach(x => { x.s.geoMiss = pc(x.s.postcode); }); return; }   // not recognised: do not ask again until the postcode changes
          m.need.filter(x => pc(x.s.postcode) === pc(r.query)).forEach(x => { delete x.s.geoMiss; x.s.lat = +r.result.latitude; x.s.lng = +r.result.longitude; x.s.geoPc = pc(x.s.postcode); found++; });
        });
      }
      IM.save();
      note.textContent = found ? `Found ${found} location${found === 1 ? '' : 's'}.` : 'No postcodes were found.';
    } catch (e) { note.textContent = 'Could not look up the postcodes: ' + e.message; }
  }

  function ensureMap() {
    if (map) return;
    map = L.map('propMap', { zoomControl: true, attributionControl: true, scrollWheelZoom: true }).setView([52.37, -1.26], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, referrerPolicy: 'origin', attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors' }).addTo(map);
    layer = L.layerGroup().addTo(map);
  }

  function popup(x) {
    const st = x.st, last = st.last ? ` · last worked ${IM.shortDate(st.last)}` : '';
    return `<div class="pm-pop"><b>${esc(x.s.code)}</b><div class="muted">${esc([x.s.name, x.s.area, x.s.postcode].filter(Boolean).join(', '))}</div>
      <table><tr><td>Spend</td><td class="r">${gbp(st.amt)}</td></tr><tr><td>Unpaid</td><td class="r">${gbp(st.unpaid)}</td></tr><tr><td>Days</td><td class="r">${Hours.trim(st.days)}</td></tr><tr><td>People</td><td class="r">${st.subs.length}</td></tr></table>
      <div class="muted small">${window.IM.pl(st.invs, 'invoice')}${esc(last)}</div>
      <button type="button" class="btn small" data-pmopen="${esc(x.s.code)}">Open property</button></div>`;
  }

  function draw(m) {
    layer.clearLayers(); markers = {};
    const pts = [];
    m.withLoc.filter(x => showUnused || x.band !== 'none').sort((a, b) => b.st.amt - a.st.amt).forEach(x => {
      const st = STYLE[x.band];
      const c = L.circleMarker([+x.s.lat, +x.s.lng], { radius: st.r, fillColor: st.fill, fillOpacity: st.op, color: st.stroke, weight: st.w, className: 'pm-dot pm-' + x.band }).addTo(layer);
      c.bindPopup(popup(x), { maxWidth: 260 });
      if (x.band === 'high') c.bindTooltip(esc(x.s.code), { permanent: true, direction: 'top', offset: [0, -st.r], className: 'pm-label' });
      c.options.title = x.s.code; markers[x.s.code] = c; pts.push([+x.s.lat, +x.s.lng]);
    });
    if (pts.length && !fitted) { map.fitBounds(pts, { padding: [40, 40], maxZoom: 14 }); fitted = true; }
  }

  function side(m) {
    const top = m.withLoc.filter(x => x.band !== 'none').sort((a, b) => b.st.amt - a.st.amt);
    const max = top.length ? top[0].st.amt : 1;
    const cnt = b => m.withLoc.filter(x => x.band === b).length;
    $('#pmLegend').innerHTML = `
      <div class="pm-key"><i class="pm-sw hi"></i><span><b>High</b> ${m.spent.length >= 3 ? gbp(m.hiCut) + ' and over' : ''}</span><em>${cnt('high')}</em></div>
      <div class="pm-key"><i class="pm-sw mid"></i><span><b>Medium</b></span><em>${cnt('mid')}</em></div>
      <div class="pm-key"><i class="pm-sw lo"></i><span><b>Low</b> ${m.spent.length >= 3 ? gbp(m.loCut) + ' and under' : ''}</span><em>${cnt('low')}</em></div>
      <label class="check pm-unused"><input type="checkbox" id="pmUnused"${showUnused ? ' checked' : ''}> Show properties with no spend (${cnt('none')})</label>`;
    $('#pmRank').innerHTML = top.length ? top.slice(0, 12).map(x => `<button type="button" class="pm-row" data-pmgo="${esc(x.s.code)}"><span class="pm-code">${esc(x.s.code)}</span><span class="pm-bar"><i style="width:${Math.max(2, x.st.amt / max * 100)}%"></i></span><span class="pm-amt">${gbp(x.st.amt)}</span></button>`).join('') : '<p class="muted small">No spend on the located properties yet.</p>';
    const miss = [];
    if (m.need.length) miss.push(`<button type="button" class="btn small primary" id="pmFind">Find ${m.need.length} location${m.need.length === 1 ? '' : 's'} from postcodes</button> <span class="muted small">Sends only the postcodes to postcodes.io, a free UK service. The results are saved with the properties.</span>`);
    if (m.notFound.length) miss.push(`<span class="muted small">Postcode not recognised: ${m.notFound.map(x => `${esc(x.s.code)} (${esc(x.s.postcode)})`).join(', ')}. Check the postcode in the property details.</span>`);
    if (m.noPc.length) miss.push(`<span class="muted small">No postcode yet, so not on the map: ${m.noPc.map(x => esc(x.s.code)).join(', ')}. Add a postcode in the property details.</span>`);
    $('#pmMissing').innerHTML = miss.join('<br>');
  }

  function render() {
    if (!$('#propMap') || typeof L === 'undefined') return;
    ensureMap();
    const m = model();
    draw(m); side(m);
    setTimeout(() => map.invalidateSize(), 0);
  }

  document.addEventListener('click', async e => {
    if (e.target.id === 'pmFind') { e.target.disabled = true; await geocode(model()); fitted = false; render(); return; }
    const go = e.target.closest && e.target.closest('[data-pmgo]');
    if (go && markers[go.dataset.pmgo]) { const c = markers[go.dataset.pmgo]; map.flyTo(c.getLatLng(), Math.max(map.getZoom(), 14), { duration: .6 }); c.openPopup(); return; }
    const op = e.target.closest && e.target.closest('[data-pmopen]');
    if (op) { map.closePopup(); window.Properties.select(op.dataset.pmopen); }
  });
  document.addEventListener('change', e => { if (e.target.id === 'pmUnused') { showUnused = e.target.checked; render(); } });

  // List or Map
  let view = 'list';
  function setView(v) {
    view = v;
    document.querySelectorAll('#propView button').forEach(b => b.classList.toggle('active', b.dataset.pv === v));
    $('#propListWrap').hidden = v === 'map'; $('#propDetail').hidden = v === 'map' || $('#propDetail').hidden; $('#propMapWrap').hidden = v !== 'map';
    $('#propSort').hidden = v === 'map'; $('#addProp').hidden = v === 'map';
    if (v === 'map') render(); else window.Properties.render();
  }
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('#propView [data-pv]'); if (b) setView(b.dataset.pv); });
  const orig = window.Properties.render;
  window.Properties.render = () => { orig(); if (view === 'map') render(); };

  window.PropMap = { render, model, setView };
};
