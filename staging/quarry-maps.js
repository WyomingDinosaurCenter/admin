'use strict';

const quarry = { records: [], selected: null, loadRequest: 0, photoRequest: 0, sides: new Map() };
const quarryNorthStakeBearing = 17; // True bearing, South stake toward North stake.
const quarryZoomLevels = [100, 125, 160, 200, 250, 320, 400];
let quarryZoomIndex = 0;
const quarryShapes = {
  Bone: 'M-18,-50 Q0,-46 18,-50 Q43,-60 49,-38 Q52,-23 28,-16 Q15,-10 15,10 Q18,21 38,25 Q56,31 48,45 Q44,56 21,49 Q0,43 -22,50 Q-46,58 -49,41 Q-52,27 -31,19 Q-15,13 -15,-4 Q-16,-17 -33,-21 Q-52,-26 -49,-42 Q-45,-56 -18,-50Z',
  Rib: 'M-48,-43 Q25,-58 43,-18 Q55,11 15,49 L4,45 Q35,8 21,-14 Q7,-37 -45,-31Z',
  Vertebra: 'M-50,-19 L-33,-28 L-19,-24 L-9,-49 L12,-44 L17,-23 L39,-31 L49,-10 L24,3 L39,23 L23,42 L0,34 L-23,48 L-42,30 L-29,8 L-48,0Z',
  Fragment: 'M-45,-39 L-9,-50 L28,-33 L49,-7 L23,10 L32,41 L-8,49 L-29,27 L-48,13Z',
  Tooth: 'M-48,-44 Q0,-58 45,-41 Q43,-4 10,48 Q-2,53 -10,39 Q-37,17 -48,-44Z',
  Miscellaneous: 'M-46,-28 Q-26,-49 8,-47 Q40,-44 49,-10 Q43,27 16,46 Q-16,54 -40,31 Q-54,7 -46,-28Z',
  'Block/Jacket': 'M-46,-37 L-22,-48 L36,-44 L49,-24 L45,34 L20,49 L-38,42 L-48,16Z'
};

function quarryType(record) {
  const number = record.catalogNumber || '';
  if (/-Block-/i.test(number)) return 'Block/Jacket';
  const prefix = /-(F|T|MS)(?:\d{2}|\d{4})-\d+$/i.exec(number)?.[1]?.toUpperCase();
  return ({ F: 'Fragment', T: 'Tooth', MS: 'Miscellaneous' })[prefix] || 'Bone';
}

function quarryShape(record) {
  if (record.quarry_map_evidence?.outline) return record.quarry_map_evidence.outline;
  const type = quarryType(record);
  const element = record.verbatim_element || '';
  return quarryShapes[type === 'Bone' && /\brib\b/i.test(element) ? 'Rib'
    : type === 'Bone' && /vertebr/i.test(element) ? 'Vertebra' : type];
}

function quarryRadials(record) {
  const values = record.radial_measurements;
  return Array.isArray(values) ? values.filter(Boolean)
    : Object.entries(values || {}).map(([label, point]) => ({ ...point, label }));
}

function quarryNumber(value) {
  if (value == null || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// Intersections of two circles centered on the North and South stakes.
function quarryIntersection(point, baseline) {
  const north = quarryNumber(point.m1);
  const south = quarryNumber(point.m2);
  if (!(baseline > 0) || north == null || south == null || north < 0 || south < 0) return null;
  const y = (north ** 2 - south ** 2 + baseline ** 2) / (2 * baseline);
  const xSquared = north ** 2 - y ** 2;
  if (xSquared < -1e-6) return null;
  return { x: Math.sqrt(Math.max(0, xSquared)), y, label: point.label };
}

function quarryPoints(record, baseline) {
  return quarryRadials(record).map(point => quarryIntersection(point, baseline)).filter(Boolean);
}

function quarryTrueCoordinates(point) {
  const radians = quarryNorthStakeBearing * Math.PI / 180;
  const sine = Math.sin(radians), cosine = Math.cos(radians);
  return { ...point, north: -point.y * cosine - point.x * sine, east: point.x * cosine - point.y * sine };
}

function quarryRecordedSide(record, baseline) {
  const evidence = record.quarry_map_evidence;
  return evidence?.baseline_cm === baseline && ['east', 'west'].includes(evidence.side) ? evidence.side : '';
}

function quarrySvg(tag, attrs, label) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  if (label != null) element.textContent = label;
  return element;
}

function quarryElement(id) {
  return document.getElementById('quarry-' + id);
}

function updateQuarryZoomControls(hasMap) {
  quarryElement('zoom-out').disabled = !hasMap || quarryZoomIndex === 0;
  quarryElement('zoom-in').disabled = !hasMap || quarryZoomIndex === quarryZoomLevels.length - 1;
  quarryElement('zoom-fit').disabled = !hasMap || quarryZoomIndex === 0;
  quarryElement('zoom-level').textContent = quarryZoomLevels[quarryZoomIndex] + '%';
}

function setQuarryZoom(index) {
  const plate = quarryElement('plate');
  const svg = plate.querySelector('svg');
  if (!svg || index < 0 || index >= quarryZoomLevels.length || index === quarryZoomIndex) return;
  const before = svg.getBoundingClientRect();
  const centerX = (plate.scrollLeft + plate.clientWidth / 2) / before.width;
  const centerY = (plate.scrollTop + plate.clientHeight / 2) / before.height;
  quarryZoomIndex = index;
  plate.style.setProperty('--quarry-map-width', quarryZoomLevels[index] + '%');
  const after = svg.getBoundingClientRect();
  plate.scrollLeft = index ? centerX * after.width - plate.clientWidth / 2 : 0;
  plate.scrollTop = index ? centerY * after.height - plate.clientHeight / 2 : 0;
  updateQuarryZoomControls(true);
}

async function loadQuarryMap() {
  const request = ++quarry.loadRequest;
  quarryElement('status').textContent = 'Loading FS specimens…';
  const { data: site, error: siteError } = await db.from('locations').select('id')
    .eq('site_code', 'FS').maybeSingle();
  if (request !== quarry.loadRequest) return;
  if (siteError || !site) {
    quarryElement('status').textContent = 'Could not load the FS site.';
    return;
  }
  const records = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db.from('occurrences')
      .select('id,catalogNumber,verbatim_element,date_collected,partially_removed,radial_measurements,orientation_degrees,plunge_degrees,max_length_cm,mid_width_cm,quarry_map_evidence')
      .eq('location_id', site.id).gte('date_collected', '2026-01-01').lt('date_collected', '2027-01-01')
      .order('id').range(offset, offset + pageSize - 1);
    if (request !== quarry.loadRequest) return;
    if (error) {
      quarryElement('status').textContent = 'Could not load the FS specimen records.';
      return;
    }
    records.push(...data);
    if (data.length < pageSize) break;
  }
  const alphabet = new Intl.Collator('en', { numeric: true });
  quarry.records = records.sort((a, b) => alphabet.compare(a.catalogNumber || '', b.catalogNumber || ''));
  renderQuarryMap();
  if (quarry.selected) showQuarrySpecimen(quarry.selected);
}

function renderQuarryMap() {
  const baseline = quarryElement('baseline').valueAsNumber;
  const rendered = quarry.records.map(record => ({
    record, points: quarryPoints(record, baseline),
    knownSide: quarry.sides.get(record.id) || quarryRecordedSide(record, baseline)
  }));
  const located = rendered.filter(item => item.points.length);
  const leftOut = rendered.length - located.length;
  const onPlate = located.filter(({ knownSide }) => knownSide !== 'west');
  const unknown = onPlate.filter(({ knownSide, points }) => !knownSide && points.some(point => point.x > 0)).length;
  quarryElement('status').textContent = rendered.length + ' specimens with a 2026 collection date · ' +
    onPlate.length + ' on the east plate (' + unknown + ' assumed) · ' +
    (located.length - onPlate.length) + ' west-side · ' + leftOut + ' unplaced';
  const plate = quarryElement('plate');
  renderQuarryInventory(rendered);
  if (!(baseline > 0)) {
    const message = document.createElement('p');
    message.textContent = 'Enter the measured North–South stake distance to calculate radial positions.';
    plate.replaceChildren(message);
    updateQuarryZoomControls(false);
    return;
  }

  const stakes = [{ name: 'North stake', x: 0, y: 0 }, { name: 'South stake', x: 0, y: baseline }].map(quarryTrueCoordinates);
  const plotRecords = onPlate.map(item => ({ ...item, points: item.points.map(quarryTrueCoordinates) }));
  const allPoints = [...stakes, ...plotRecords.flatMap(item => item.points)];
  const width = 1140, height = 560;
  const left = 86, right = width - 38, top = 50, bottom = height - 88;
  const south = Math.min(...allPoints.map(point => point.north)), north = Math.max(...allPoints.map(point => point.north));
  const west = Math.min(...allPoints.map(point => point.east)), east = Math.max(...allPoints.map(point => point.east));
  const scale = Math.min((right - left - 140) / Math.max(north - south, 1), (bottom - top - 70) / Math.max(east - west, 1));
  const x = distanceNorth => (left + right) / 2 + (distanceNorth - (north + south) / 2) * scale;
  const y = distanceEast => bottom - 28 - (distanceEast - west) * scale;
  const svg = quarrySvg('svg', { viewBox: '0 0 ' + width + ' ' + height, role: 'group', 'aria-label': 'FS east quarry plate, true north points right' });
  const [northStake, southStake] = stakes;
  svg.append(quarrySvg('rect', { x: left, y: top, width: right - left, height: bottom - top, fill: '#dedede' }),
    quarrySvg('line', { x1: x(northStake.north), y1: y(northStake.east), x2: x(southStake.north), y2: y(southStake.east), stroke: '#252525', 'stroke-width': 3 }));
  for (const stake of stakes) {
    svg.append(quarrySvg('circle', { cx: x(stake.north), cy: y(stake.east), r: 6, fill: '#252525' }),
      quarrySvg('text', { x: x(stake.north), y: y(stake.east) + 19, 'text-anchor': 'middle', fill: '#252525', 'font-size': 13, 'font-weight': 'bold' }, stake.name));
  }
  const maxBarCm = 115 / scale;
  const decade = 10 ** Math.floor(Math.log10(maxBarCm));
  const barCm = [5, 2, 1].map(step => step * decade).find(step => step <= maxBarCm);
  const axisX = left - 10, axisY = bottom + 25;
  const ruler = quarrySvg('g', { 'aria-label': 'Numbered meter scales on both axes', stroke: '#252525', 'stroke-width': 1.3 });
  const ticks = quarrySvg('g', { fill: '#252525', 'font-size': 11 });
  ruler.append(quarrySvg('path', { d: 'M' + axisX + ',' + top + ' V' + bottom + ' M' + left + ',' + axisY + ' H' + right, fill: 'none' }));
  const firstTick = Math.ceil((left - x(0)) / (barCm * scale)) * barCm;
  for (let cm = firstTick; x(cm) <= right; cm += barCm) {
    ruler.append(quarrySvg('line', { x1: x(cm), y1: axisY, x2: x(cm), y2: axisY + 6 }));
    const label = cm === 0 ? '0 m' : Math.abs(cm / 100) + (cm < 0 ? ' m S' : ' m N');
    ticks.append(quarrySvg('text', { x: x(cm), y: axisY + 19, 'text-anchor': 'middle' }, label));
  }
  const firstEastTick = Math.ceil((y(0) - bottom) / (barCm * scale)) * barCm;
  for (let cm = firstEastTick; y(cm) >= top; cm += barCm) {
    ruler.append(quarrySvg('line', { x1: axisX - 6, y1: y(cm), x2: axisX, y2: y(cm) }));
    const label = cm === 0 ? '0 m' : Math.abs(cm / 100) + (cm < 0 ? ' m W' : ' m E');
    ticks.append(quarrySvg('text', { x: axisX - 10, y: y(cm) + 4, 'text-anchor': 'end' }, label));
  }
  const compassX = right - 62, compassY = 16;
  const compass = quarrySvg('g', { 'aria-label': 'True north', transform: 'translate(' + compassX + ' ' + compassY + ')' });
  compass.append(quarrySvg('path', { d: 'M0 0 H42 M35 -5 L42 0 L35 5', fill: 'none', stroke: '#252525', 'stroke-width': 2 }));
  svg.append(ruler, ticks, compass,
    quarrySvg('text', { x: compassX - 8, y: compassY + 5, 'text-anchor': 'end', fill: '#252525', 'font-size': 13, 'font-weight': 'bold' }, 'True N'));

  const marks = quarrySvg('g', {}), labels = quarrySvg('g', { 'pointer-events': 'none' });
  const labelBoxes = [];
  for (const { record, points, knownSide } of plotRecords) {
    const ambiguous = !knownSide && points.some(point => point.x > 0);
    const chosen = record.id === quarry.selected;
    const anchor = points.find(point => point.label === 'A') || points[0];
    const px = x(anchor.north), py = y(anchor.east);
    const rotation = quarryNumber(record.orientation_degrees);
    const plunge = quarryNumber(record.plunge_degrees);
    const length = quarryNumber(record.max_length_cm), breadth = quarryNumber(record.mid_width_cm);
    const scaled = length > 0 && breadth > 0 && rotation !== null;
    const mark = quarrySvg('g', { cursor: 'pointer', role: 'button', tabindex: '0',
      'aria-label': (record.catalogNumber || 'Unnumbered specimen') + (ambiguous ? ' possible position' : '') });
    mark.append(quarrySvg('title', {}, record.catalogNumber || 'Unnumbered specimen'));
    mark.append(quarrySvg('circle', { cx: px, cy: py, r: 10, fill: 'transparent' }));
    const stroke = chosen ? '#a64225' : '#493927';
    const projected = length * Math.abs(Math.cos((plunge || 0) * Math.PI / 180));
    mark.append(quarrySvg('path', {
      d: quarryShape(record),
      transform: 'translate(' + px + ' ' + py + ') scale(-1 1) rotate(' + ((rotation || 0) - 90) + ') scale(' +
        (scaled ? breadth * scale / 100 : 0.09) + ' ' + (scaled ? Math.max(projected * scale / 100, 0.005) : 0.12) + ')',
      fill: chosen ? '#e3a585' : '#d9c5a3', 'fill-opacity': ambiguous ? 0.35 : 0.85,
      stroke, 'stroke-width': chosen ? 2.4 : 1.2, 'vector-effect': 'non-scaling-stroke',
      'stroke-dasharray': ambiguous ? '3 2' : 'none'
    }));
    for (const point of points) {
      mark.append(quarrySvg('circle', { cx: x(point.north), cy: y(point.east), r: 2.2, fill: stroke }));
      if (chosen) mark.append(quarrySvg('text', { x: x(point.north) + 4, y: y(point.east) - 4, fill: stroke, 'font-size': 10 }, point.label || ''));
    }
    const caption = record.catalogNumber || 'Unnumbered';
    const lx = Math.min(px + 7, right - caption.length * 6.1);
    let ly = Math.min(py - 6, bottom - 9);
    const textWidth = caption.length * 6.1;
    while (ly > top + 16 && labelBoxes.some(box => Math.abs(box.y - ly) < 12 && lx < box.x + box.w && lx + textWidth > box.x)) ly -= 12;
    labelBoxes.push({ x: lx, y: ly, w: textWidth });
    labels.append(quarrySvg('line', { x1: px, y1: py, x2: lx, y2: ly - 3, stroke: '#a18a6d', 'stroke-width': 0.6 }),
      quarrySvg('text', { x: lx, y: ly, fill: stroke, 'font-size': 10, stroke: '#dedede', 'stroke-width': 2,
        'paint-order': 'stroke', 'font-weight': chosen ? 'bold' : 'normal' }, caption));
    mark.addEventListener('click', () => showQuarrySpecimen(record.id));
    mark.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showQuarrySpecimen(record.id); }
    });
    marks.append(mark);
  }
  const clip = quarrySvg('clipPath', { id: 'quarry-east-clip' });
  clip.append(quarrySvg('rect', { x: left, y: top, width: right - left, height: bottom - top }));
  marks.setAttribute('clip-path', 'url(#quarry-east-clip)');
  svg.append(clip, marks, labels);
  plate.replaceChildren(svg);
  updateQuarryZoomControls(true);
}

function renderQuarryInventory(rendered) {
  const list = quarryElement('inventory');
  const search = quarryElement('search').value.trim().toLowerCase();
  const rows = rendered.filter(({ record }) => !search || (record.catalogNumber || '').toLowerCase().includes(search));
  list.replaceChildren(...rows.map(({ record, points, knownSide }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quarry-specimen';
    button.setAttribute('aria-pressed', String(quarry.selected === record.id));
    const icon = quarrySvg('svg', { viewBox: '-55 -55 110 110', 'aria-hidden': 'true' });
    icon.append(quarrySvg('path', { d: quarryShape(record), fill: '#d9c5a3', stroke: '#493927', 'stroke-width': 5 }));
    const summary = document.createElement('span');
    const placement = !points.length ? 'Unplaced' : knownSide === 'west' ? 'West side · off plate'
      : knownSide || points.every(point => point.x === 0) ? 'Placed' : 'Assumed east';
    summary.textContent = (record.catalogNumber || 'Unnumbered') + ' · ' + quarryType(record) + ' · ' + placement;
    button.append(icon, summary);
    button.addEventListener('click', () => showQuarrySpecimen(record.id));
    return button;
  }));
}

async function showQuarrySpecimen(id) {
  const record = quarry.records.find(item => item.id === id);
  if (!record) return;
  quarry.selected = id;
  const request = ++quarry.photoRequest;
  renderQuarryMap();
  const detail = quarryElement('detail');
  const title = document.createElement('h3');
  title.textContent = record.catalogNumber || 'Unnumbered specimen';
  const paragraph = text => Object.assign(document.createElement('p'), { textContent: text });
  const measures = paragraph([
    ['Orientation', record.orientation_degrees, '°'], ['Plunge', record.plunge_degrees, '°'],
    ['Length', record.max_length_cm, ' cm'], ['Width', record.mid_width_cm, ' cm']
  ].map(([label, value, unit]) => label + ' ' + (value == null ? '—' : value + unit)).join(' · '));
  const side = document.createElement('select');
  side.setAttribute('aria-label', 'Side of stake line for ' + title.textContent);
  for (const [value, label] of [['', 'Use recorded side or assume east'], ['east', 'East of stakes'], ['west', 'West of stakes']]) side.add(new Option(label, value));
  side.value = quarry.sides.get(id) || '';
  side.addEventListener('change', () => {
    quarry.sides.set(id, side.value);
    renderQuarryMap();
  });
  const media = document.createElement('div');
  media.className = 'quarry-media';
  const baseline = quarryElement('baseline').valueAsNumber;
  const evidence = record.quarry_map_evidence;
  const sources = [paragraph('Outline: ' + (evidence?.outline_source || 'Schematic based on the specimen form and element.'))];
  if (quarryRecordedSide(record, baseline)) sources.push(paragraph('Placement: ' + evidence.side_source));
  const points = quarryRadials(record).map(point => {
    const missing = quarryNumber(point.m1) == null || quarryNumber(point.m2) == null;
    const warning = missing ? ' · Distance missing'
      : baseline > 0 && !quarryIntersection(point, baseline) ? ' · Does not fit the stake distance' : '';
    return paragraph((point.label || 'Point') + ' · North ' + (point.m1 ?? '—') +
      ' / South ' + (point.m2 ?? '—') + ' cm' + warning);
  });
  detail.replaceChildren(title, paragraph([quarryType(record), record.verbatim_element, record.date_collected,
    record.partially_removed ? 'Partially removed' : ''].filter(Boolean).join(' · ')), measures, ...points, side, ...sources, media);
  media.textContent = 'Loading specimen photos…';
  const { data, error } = await db.from('media').select('filename,storage_path,media_type').eq('occurrence_id', id).order('sequence_number');
  if (request !== quarry.photoRequest) return;
  const files = (data || []).filter(file => file.storage_path);
  if (!files.length) { media.textContent = error ? 'Could not load specimen photos.' : 'No linked photos or sheets.'; return; }
  const { data: signed } = await db.storage.from('media').createSignedUrls(files.map(file => file.storage_path), 900);
  if (request !== quarry.photoRequest) return;
  const urls = new Map((signed || []).map(file => [file.path, file.signedUrl]));
  media.replaceChildren(...files.map(file => {
    const url = urls.get(file.storage_path);
    if (!url) return paragraph(file.filename + ' (unavailable)');
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    if (file.media_type?.startsWith('image/')) {
      const image = document.createElement('img');
      image.src = url;
      image.alt = file.filename || 'Specimen photo';
      link.append(image);
    } else link.textContent = file.filename || 'Specimen sheet';
    return link;
  }));
}

for (const id of ['baseline', 'search']) quarryElement(id).addEventListener('input', renderQuarryMap);
quarryElement('zoom-out').addEventListener('click', () => setQuarryZoom(quarryZoomIndex - 1));
quarryElement('zoom-in').addEventListener('click', () => setQuarryZoom(quarryZoomIndex + 1));
quarryElement('zoom-fit').addEventListener('click', () => setQuarryZoom(0));
