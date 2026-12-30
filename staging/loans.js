// Loan details belong to an existing specimen. Never copy catalog data into the loan.
window.loanPreview = (() => {
  const root = document.getElementById('tab-loans');
  const catalog = [
    ['catalogNumber','Catalog number'],
    ['other_catalog_numbers','Previous Catalog Number(s)','textarea'],
    ['collection_code','Storage Location (Stage)','select'],
    ['institution_code','Institution'],
    ['location_id','Dig Site','select'],
    ['temp_storage_location','Temporary Storage'],
    ['storage','Storage Location (cabinet, drawer or shelf)']
  ];
  const specimenFields = 'id,"catalogNumber",other_catalog_numbers,collection_code,institution_code,location_id,temp_storage_location,updated_at,scientific_name,collections_element,verbatim_element,locations(site_code,site_name)';
  const defaults = {
    research: 'Wyoming Dinosaur Center',
    credit: 'The specimen shall be used for purposes outlined in the agreement. The specimen will be displayed (exhibition purpose) and handled by experienced staff with proper care and proper etiquette. The institution is responsible for returning the item in the same condition as received. The above named item may NOT be subjected to any treatments or modifications without prior written consent of the Lender. If any damage occurs during the stay of the specimen, pictures must be taken and the WDC must be notified immediately. The borrower is responsible for any damages or loss of loaned property.  All specimens are to be displayed and kept in a secure and protected manner in which to protect it from loss, damage, or theft. The specimen must remain in a secure locked case during the duration of the exhibition. The object will not be displayed unprotected by glass or similar means of protection, unless prior written consent of the Lender. Pictures used for research or publication must be approved by the WDC management. The agreement begins on the date signed and ends 6 months following. Borrower must contact Lender for renewal of agreement.'
  };
  const columns = ['Code','Catalog #','Taxon','Element','Site','Borrower Name','Institution','Start Date','End Date'];
  const notice = '<div class="specs-note">Cataloging changes update the linked specimen. Borrower and agreement details stay in Loans.</div>';
  let generation = 0, records = [], search = '', limit = SPEC_PAGE, dirty = false, saving = false;
  function leave() {
    if (saving || (dirty && !confirm('Discard unsaved loan changes?'))) return false;
    dirty = false;
    generation++;
    return true;
  }
  function reset() {
    generation++;
    records = [];
    search = '';
    limit = SPEC_PAGE;
    dirty = saving = false;
    root.replaceChildren();
    root.classList.remove('active');
    document.querySelector('[data-tab="loans"]').style.display = 'none';
  }

  async function open(id) {
    if (!canViewLoans()) return;
    if (id) return detail(id);
    const request = ++generation;
    root.innerHTML = '<div class="spec-empty">Loading loans…</div>';
    try {
      const rows = [];
      await loadSpecimenCodes();
      while (request === generation && canViewLoans()) {
        const {data,error} = await db.from('specimen_loans')
          .select('details,occurrences!inner(' + specimenFields + ')')
          .order('occurrence_id').range(rows.length,rows.length+499);
        if (error) throw error;
        rows.push(...data.map(r => ({...r.occurrences,loan:r.details})));
        if (data.length < 500) break;
      }
      if (request !== generation || !canViewLoans()) return;
      records = rows.sort((a,b)=>a.catalogNumber.localeCompare(b.catalogNumber,undefined,{numeric:true}));
      browse();
    } catch {
      if (request !== generation) return;
      root.innerHTML = '<div class="spec-empty">Could not load loans. <button class="btn btn-ghost">Retry</button></div>';
      root.querySelector('button').onclick = () => open();
    }
  }

  function browse() {
    if (!canViewLoans()) return;
    root.innerHTML = `<div class="specs-filterbar">
      <input class="specs-search" type="search" aria-label="Search loans" placeholder="Search loans or borrowers">
      <span class="spec-detail-sub" role="status"></span>
      <form style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap">
        <input class="specs-search" required aria-label="Specimen catalog number" placeholder="Enter exact catalog number">
        <button class="btn btn-gold btn-sm">+ Add to Loans</button>
      </form></div>
      <div style="overflow:auto"><table class="spec-table"><thead><tr>${columns.map(c => '<th>'+c+'</th>').join('')}</tr></thead><tbody></tbody></table></div>
      <button class="btn btn-ghost spec-loadmore">Load more…</button>`;
    const form = root.querySelector('form');
    form.onsubmit = async event => {
      event.preventDefault();
      const number = form.querySelector('input').value.trim();
      if (!number) return;
      const literal = number.replace(/[\\%_]/g, c=>'\\'+c);
      const {data,error} = await db.from('occurrences').select('id,catalogNumber').ilike('catalogNumber',literal).limit(2);
      if (!form.isConnected || !root.classList.contains('active')) return;
      if (error || data.length !== 1 || data[0].catalogNumber.toLowerCase() !== number.toLowerCase()) {
        showToast('Enter an exact catalog number or open the record from Specimens.', true);
        return;
      }
      detail(data[0].id);
    };
    const input = root.querySelector('input');
    input.value = search;
    input.oninput = () => { search=input.value; limit=SPEC_PAGE; render(); };
    const more = root.querySelector('.spec-loadmore');
    more.onclick = () => { limit += SPEC_PAGE; render(); };
    function render() {
      const body = root.querySelector('tbody');
      body.replaceChildren();
      const term = search.trim().toLowerCase();
      let count = 0;
      for (const row of records) {
        const draft = row.loan;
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
        tr.onclick = () => detail(row.id);
        tr.onkeydown = event => { if (event.key === 'Enter') detail(row.id); };
      }
      more.style.display = count <= limit ? 'none' : '';
      root.querySelector('[role=status]').textContent = count ? Math.min(limit,count) + ' of ' + count : records.length ? 'No matching loans' : 'No loans yet. Add a specimen by catalog number.';
    }
    render();
  }

  async function detail(id) {
    if (!canViewLoans()) return;
    const request = ++generation;
    root.innerHTML = '<div class="spec-empty">Loading linked specimen…</div>';
    const [spec,loan,sites,storage] = await Promise.all([
      db.from('occurrences').select(specimenFields).eq('id',id).single(),
      db.from('specimen_loans').select('details,revision,previous_stage').eq('occurrence_id',id).maybeSingle(),
      db.from('locations').select('id,site_code,site_name').order('site_code'),
      db.from('custody_events').select('location').eq('occurrence_id',id).eq('event_type','in_storage').order('created_at',{ascending:false}).limit(1)
    ]);
    if (request !== generation || !canViewLoans()) return;
    if ([spec,loan,sites,storage].some(r=>r.error) || !spec.data) {
      showToast('Could not load the linked specimen.',true);
      return open();
    }
    const row = spec.data;
    const draft = {...defaults,...loan.data?.details};
    const changes = {};
    const info = {...row,collection_code:row.collection_code || 'FIELD',storage:storage.data[0]?.location || ''};
    root.innerHTML = `<div class="spec-detail-head"><button class="btn btn-ghost btn-sm">← Back to loans</button>
      <div style="flex:1"><div class="spec-detail-title"></div><div class="spec-detail-sub"></div></div>
      <button class="btn btn-primary" id="save-loan">${loan.data?'Save changes':'Save loan'}</button></div>
      ${notice}<div class="spec-detail-body"></div>`;
    root.querySelector('button').onclick = () => { if (leave()) open(); };
    const save = root.querySelector('#save-loan');
    save.onclick = async () => {
      if (saving || !canViewLoans() || request !== generation) return;
      for (const el of root.querySelectorAll('input,textarea,select')) {
        if (!el.checkValidity()) {
          for (let parent=el.parentElement; parent!==root; parent=parent.parentElement) {
            if (parent.tagName==='DETAILS') parent.open=true;
          }
          el.reportValidity();
          return;
        }
      }
      const {storage:location,...patch} = changes;
      const body = root.querySelector('.spec-detail-body');
      saving = save.disabled = body.inert = true;
      try {
        const {error} = await db.rpc('save_specimen_loan',{
          specimen:id,expected_revision:loan.data?.revision || 0,details_input:draft,
          changes:patch,expected_update:row.updated_at,storage_input:location || null
        });
        if (request !== generation) return;
        if (error) {
          showToast(error.code === '23505' ? 'This loan or catalog number already exists. Reopen the record.' : error.message,true);
          return;
        }
        dirty = false;
        search = '';
        const returning = draft.returned && !loan.data?.details.returned;
        let message = 'Loan saved';
        if (!loan.data || returning) {
          const {data:updated} = await db.from('occurrences').select('collection_code').eq('id',id).single();
          if (request !== generation) return;
          if (updated) {
            patch.collection_code = updated.collection_code;
            message = (returning ? 'Return saved' : 'Loan saved') + ' · Stage: ' +
              (SPECIMEN_STAGES[updated.collection_code] || updated.collection_code || 'Field');
          } else message = 'Loan saved. Reopen the specimen to check its stage.';
        }
        showToast(message);
        if (specsState.currentId === id && document.getElementById('specs-detail').style.display === 'block') {
          const fields = {...patch};
          for (const [key,value] of Object.entries(fields)) {
            const el = document.getElementById(key==='location_id'?'spec-dig-site':'sd2-'+key);
            if (el) {
              el.value = value ?? '';
              if (key==='location_id') el.dataset.original=el.value;
            }
          }
          document.querySelector('#specs-detail .spec-detail-title').textContent = patch.catalogNumber ?? row.catalogNumber;
          const site = sites.data.find(s=>s.id===('location_id' in patch ? patch.location_id : row.location_id));
          document.querySelector('#specs-detail .spec-detail-sub').textContent = (row.scientific_name || 'unidentified') + ' · ' + (site?.site_code || '—');
          if (location) specsLoadMediaAndCustody(id);
        }
        if (specsState.inited) specsLoad();
        open();
      } finally {
        if (save.isConnected) save.disabled = body.inert = false;
        saving = false;
      }
    };
    root.querySelector('.spec-detail-title').textContent = row.catalogNumber;
    root.querySelector('.spec-detail-sub').textContent = [row.scientific_name,specimenElement(row),row.locations?.site_code].filter(Boolean).join(' · ');
    const sections = [
      ['Cataloging', catalog],
      ['Purpose of the Loan', [['start','Start Date','date'],['end','Returned Date','date'],['purpose','Purpose of the Loan','textarea']]],
      ['Borrower Name & Institution', [['borrower','Borrower Name'],['institution','Institution'],['address','Address'],['city','City'],['state','State'],['zip','Zip'],['phone','Phone','tel'],['email','Email','email'],
        ['transport','Transportation Method/By','textarea']]],
      ['Exhibition Credit and Research Acknowledgements', [['credit','Exhibition Credit','textarea'],['research','Research Acknowledgements','textarea']]],
      ['Return of Specimen', [['returned','Return Date','date'],['notes','Return Notes','textarea']]]
    ];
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
        const control = document.createElement(area ? 'textarea' : type === 'select' ? 'select' : 'input');
        caption.textContent = label;
        caption.htmlFor = control.id = 'loan-' + key;
        if (index === 0) {
          const original = info[key] ?? '';
          if (key === 'collection_code') {
            for (const [code,name] of Object.entries(SPECIMEN_STAGES)) control.add(new Option(name,code));
          }
          if (key === 'location_id') {
            control.add(new Option('No dig site',''));
            for (const site of sites.data) control.add(new Option([site.site_code,site.site_name].filter(Boolean).join(' — '),site.id));
          }
          if (type==='select' && !Array.from(control.options).some(o=>o.value===original)) control.add(new Option(original,original));
          control.value = original;
          if (key === 'collection_code' && !loan.data) {
            control.value = 'ON_LOAN';
            control.disabled = true;
            caption.textContent = 'Stage after saving the loan';
          }
          if (['catalogNumber','institution_code'].includes(key)) control.required = !!original;
          if (key === 'storage' && original) control.required = true;
          if (control.required) control.pattern = '.*\\S.*';
          control.oninput = () => {
            const value = control.value.trim();
            if (value === original) delete changes[key];
            else changes[key] = value || null;
            dirty = true;
          };
        } else {
          if (!area) control.type = type;
          control.autocomplete = 'off';
          if (key === 'credit') control.rows = 14;
          control.value = draft[key] ?? '';
          control.oninput = () => { draft[key] = control.value; dirty = true; };
        }
        group.append(caption,control);
        if (key === 'returned' && !loan.data?.details.returned) {
          const stage = root.querySelector('#loan-collection_code');
          const hint = document.createElement('small');
          const refresh = () => {
            const prior = loan.data ? loan.data.previous_stage : info.collection_code;
            if (!loan.data) stage.value = control.value ? prior : 'ON_LOAN';
            hint.textContent = !loan.data ? 'A loan saved with a return date keeps the current stage.'
              : stage.value !== 'ON_LOAN' ? 'The selected stage will be kept.'
              : prior ? 'Saving a return date restores ' + (SPECIMEN_STAGES[prior] || prior) + '.'
              : 'Previous stage unknown. Select the correct stage under Cataloging.';
          };
          group.append(hint);
          control.addEventListener('input',refresh);
          stage.addEventListener('change',refresh);
          refresh();
        }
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
  return {open,reset,leave};
})();
