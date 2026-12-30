// Staging outline. Loan fields live only in this signed-in page.
window.loanPreview = (() => {
  const root = document.getElementById('tab-loans');
  const drafts = new Map();
  const catalog = [
    ['catalogNumber','Catalog number'],
    ['other_catalog_numbers','Previous Catalog Number(s)','textarea'],
    ['collection_code','Storage Location'],
    ['institution_code','Institution']
  ];
  const defaults = {
    research: 'Wyoming Dinosaur Center',
    credit: 'The specimen shall be used for purposes outlined in the agreement. The specimen will be displayed (exhibition purpose) and handled by experienced staff with proper care and proper etiquette. The institution is responsible for returning the item in the same condition as received. The above named item may NOT be subjected to any treatments or modifications without prior written consent of the Lender. If any damage occurs during the stay of the specimen, pictures must be taken and the WDC must be notified immediately. The borrower is responsible for any damages or loss of loaned property.  All specimens are to be displayed and kept in a secure and protected manner in which to protect it from loss, damage, or theft. The specimen must remain in a secure locked case during the duration of the exhibition. The object will not be displayed unprotected by glass or similar means of protection, unless prior written consent of the Lender. Pictures used for research or publication must be approved by the WDC management. The agreement begins on the date signed and ends 6 months following. Borrower must contact Lender for renewal of agreement.'
  };
  const columns = ['Code','Catalog #','Taxon','Element','Site','Borrower Name','Institution','Start Date','End Date'];
  const notice = '<div class="specs-note">Staging preview · Loan entries clear on refresh or sign-out. Catalog information is read-only.</div>';
  let generation = 0, records = [], search = '', filter = '', limit = SPEC_PAGE;

  function reset() {
    generation++;
    drafts.clear();
    records = [];
    search = filter = '';
    limit = SPEC_PAGE;
    root.replaceChildren();
    root.classList.remove('active');
    document.querySelector('[data-tab="loans"]').style.display = 'none';
  }

  async function open() {
    if (!canViewLoans()) return;
    const request = ++generation;
    root.innerHTML = '<div class="spec-empty">Loading specimens…</div>';
    try {
      const rows = [];
      await loadSpecimenCodes();
      const fields = ['id','scientific_name','collections_element','verbatim_element',
        ...catalog.map(([key]) => key === 'catalogNumber' ? '"catalogNumber"' : key)];
      while (canViewLoans() && request === generation) {
        const { data, error } = await db.from('occurrences')
          .select(fields.join(',') + ',locations(site_code,site_name)')
          .order('catalog_specimen_type_order').order('catalog_natural_sort', { nullsFirst: false })
          .order('id').range(rows.length, rows.length + 499);
        if (error) throw error;
        rows.push(...data);
        if (data.length < 500) break;
      }
      if (request !== generation || !canViewLoans()) return;
      records = rows;
      browse();
    } catch (error) {
      if (request !== generation) return;
      root.innerHTML = '<div class="spec-empty">Could not load specimens. <button class="btn btn-ghost">Retry</button></div>';
      root.querySelector('button').onclick = open;
    }
  }

  function browse() {
    if (!canViewLoans()) return;
    root.innerHTML = `<div class="specs-filterbar">
      <input class="specs-search" type="search" aria-label="Search loans" placeholder="Search specimens or borrowers">
      <select aria-label="Filter loans"><option value="">All specimens</option><option value="loan">On Loan</option><option value="draft">Preview entries</option></select>
      <span class="spec-detail-sub" role="status"></span></div>${notice}
      <div style="overflow:auto"><table class="spec-table"><thead><tr>${columns.map(c => '<th>'+c+'</th>').join('')}</tr></thead><tbody></tbody></table></div>
      <button class="btn btn-ghost spec-loadmore">Load more…</button>`;
    const input = root.querySelector('input'), select = root.querySelector('select');
    input.value = search;
    select.value = filter;
    input.oninput = select.onchange = () => {
      search = input.value;
      filter = select.value;
      limit = SPEC_PAGE;
      render();
    };
    const more = root.querySelector('button');
    more.onclick = () => { limit += SPEC_PAGE; render(); };
    function render() {
      const body = root.querySelector('tbody');
      body.replaceChildren();
      const term = search.trim().toLowerCase();
      let count = 0;
      for (const row of records) {
        if (filter === 'loan' && row.collection_code !== 'ON_LOAN') continue;
        if (filter === 'draft' && !drafts.has(row.id)) continue;
        const draft = drafts.get(row.id) || {};
        const { code, category } = specsSpeciesInfo(row.scientific_name);
        const values = [code,row.catalogNumber,row.scientific_name,specimenElement(row),row.locations?.site_code,
          draft.borrower,draft.institution,draft.start,draft.end];
        if (term && ![...values,row.other_catalog_numbers].some(v => String(v || '').toLowerCase().includes(term))) continue;
        if (++count > limit) continue;
        const tr = body.insertRow();
        values.forEach((value,i) => {
          const cell = tr.insertCell();
          const label = document.createElement(i === 1 ? 'b' : 'span');
          if (!i) label.className = 'flagtip-code cat-' + category;
          label.textContent = value || (i === 2 ? 'unidentified' : '—');
          cell.append(label);
        });
        tr.tabIndex = 0;
        tr.onclick = () => detail(row);
        tr.onkeydown = event => { if (event.key === 'Enter') detail(row); };
      }
      more.style.display = count <= limit ? 'none' : '';
      root.querySelector('[role=status]').textContent = count ? Math.min(limit,count) + ' of ' + count : 'No matching specimens';
    }
    render();
  }

  function detail(row) {
    if (!canViewLoans()) return;
    const top = window.scrollY;
    const draft = drafts.get(row.id) || {};
    root.innerHTML = `<div class="spec-detail-head"><button class="btn btn-ghost btn-sm">← Back to loans</button>
      <div><div class="spec-detail-title"></div><div class="spec-detail-sub"></div></div></div>
      ${notice}<div class="spec-detail-body"></div>`;
    root.querySelector('button').onclick = () => { browse(); window.scrollTo(0, top); };
    root.querySelector('.spec-detail-title').textContent = row.catalogNumber;
    root.querySelector('.spec-detail-sub').textContent = [row.scientific_name,specimenElement(row),row.locations?.site_code].filter(Boolean).join(' · ');
    const sections = [
      ['Cataloging', [...catalog,['site','Dig Site']]],
      ['Purpose of the Loan', [['start','Start Date','date'],['end','Returned Date','date'],['purpose','Purpose of the Loan','textarea']]],
      ['Borrower Name & Institution', [['borrower','Borrower Name'],['institution','Institution'],['address','Address'],['city','City'],['state','State'],['zip','Zip'],['phone','Phone','tel'],['email','Email','email'],
        ['transport','Transportation Method/By','textarea']]],
      ['Exhibition Credit and Research Acknowledgements', [['credit','Exhibition Credit','textarea'],['research','Research Acknowledgements','textarea']]],
      ['Return of Specimen', [['returned','Return Date','date'],['notes','Return Notes','textarea']]]
    ];
    const info = {...row, collection_code: SPECIMEN_STAGES[row.collection_code || 'FIELD'], site: row.locations?.site_code};
    sections.forEach(([title,fields],index) => {
      const section = document.createElement('details');
      section.className = 'spec-section';
      section.open = index < 3;
      section.innerHTML = '<summary></summary><div class="spec-fields"></div>';
      section.firstChild.textContent = title;
      for (const [key,label,type = 'text'] of fields) {
        const area = type === 'textarea';
        const group = document.createElement('div');
        group.className = 'spec-fg' + (area ? ' full' : '');
        const caption = document.createElement('label');
        const control = document.createElement(area ? 'textarea' : 'input');
        caption.textContent = label;
        caption.htmlFor = control.id = 'loan-' + key;
        if (index === 0) {
          control.readOnly = true;
          control.value = info[key] || '—';
        } else {
          if (!area) control.type = type;
          control.autocomplete = 'off';
          if (key === 'credit') control.rows = 14;
          const initial = defaults[key] ?? '';
          control.value = draft[key] ?? initial;
          control.oninput = () => {
            if (control.value === initial) delete draft[key];
            else draft[key] = control.value;
            if (Object.keys(draft).length) drafts.set(row.id,draft);
            else drafts.delete(row.id);
          };
        }
        group.append(caption,control);
        if (key === 'transport') {
          const panel = document.createElement('details');
          panel.className = 'spec-section';
          panel.style.cssText = 'grid-column:1 / -1;margin-bottom:0';
          panel.innerHTML = '<summary></summary><div class="spec-fields"></div>';
          panel.firstChild.textContent = label;
          caption.textContent = 'Method and person or carrier';
          panel.lastChild.append(group);
          section.lastChild.append(panel);
        } else {
          section.lastChild.append(group);
        }
      }
      root.querySelector('.spec-detail-body').append(section);
    });
    window.scrollTo(0,0);
  }
  return {open,reset};
})();
