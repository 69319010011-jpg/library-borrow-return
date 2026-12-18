/* ================= Books ================= */
const booksFilter = { search: '', category_id: '', status: '' };
let booksSearchTimer = null;

async function viewBooks() {
  state.cats = await api('/categories');
  const staff = isStaff();
  const ddcCats = state.cats.filter((c) => c.ddc_code);
  const activeCat = (id) => String(booksFilter.category_id) === String(id) ? 'active' : '';
  $('#content').innerHTML = `
    <div class="ddc-bar" id="ddc-bar" title="หมวดหมู่ตามระบบทศนิยมดิวอี้ 10 หมู่ใหญ่">
      <button type="button" class="ddc-chip ${activeCat('')}" data-cat=""><strong>ทั้งหมด</strong><span>ทุกหมู่ดิวอี้</span></button>
      ${ddcCats.map((c) => `<button type="button" class="ddc-chip ${activeCat(c.id)}" data-cat="${c.id}"><strong>${esc(c.ddc_code)}</strong><span>${esc(c.name)}</span><small>${c.book_count}</small></button>`).join('')}
    </div>
    <div class="toolbar">
      <input class="input grow" id="b-search" placeholder="🔍 ค้นหาชื่อเรื่อง ผู้แต่ง ISBN สำนักพิมพ์ หรือเลขดิวอี้..." value="${esc(booksFilter.search)}">
      <select id="b-cat" class="input">
        <option value="">ทุกหมวดหมู่ (ดิวอี้)</option>
        ${state.cats.map((c) => `<option value="${c.id}" ${String(booksFilter.category_id) === String(c.id) ? 'selected' : ''}>${esc(c.ddc_code ? c.ddc_code + ' – ' : '')}${esc(c.name)} (${c.book_count})</option>`).join('')}
      </select>
      <select id="b-status" class="input">
        <option value="">ทุกสถานะ</option>
        <option value="available" ${booksFilter.status === 'available' ? 'selected' : ''}>มีเล่มว่าง</option>
        <option value="unavailable" ${booksFilter.status === 'unavailable' ? 'selected' : ''}>ไม่ว่าง</option>
      </select>
      ${staff ? '<button class="btn" onclick="app.bookForm()">➕ เพิ่มหนังสือ</button>' : ''}
    </div>
    <div id="books-grid" class="books-grid"><div class="empty">กำลังโหลด...</div></div>`;
  $('#b-search').addEventListener('input', (e) => {
    booksFilter.search = e.target.value;
    clearTimeout(booksSearchTimer);
    booksSearchTimer = setTimeout(loadBooks, 250);
  });
  $('#ddc-bar').addEventListener('click', (e) => {
    const btn = e.target.closest('.ddc-chip');
    if (!btn) return;
    booksFilter.category_id = btn.dataset.cat;
    $('#b-cat').value = booksFilter.category_id;
    document.querySelectorAll('#ddc-bar .ddc-chip').forEach((x) => x.classList.toggle('active', x === btn));
    loadBooks();
  });
  $('#b-cat').addEventListener('change', (e) => {
    booksFilter.category_id = e.target.value;
    document.querySelectorAll('#ddc-bar .ddc-chip').forEach((x) => x.classList.toggle('active', String(x.dataset.cat) === String(booksFilter.category_id)));
    loadBooks();
  });
  $('#b-status').addEventListener('change', (e) => { booksFilter.status = e.target.value; loadBooks(); });
  await loadBooks();
}

async function loadBooks() {
  const q = new URLSearchParams();
  if (booksFilter.search) q.set('search', booksFilter.search);
  if (booksFilter.category_id) q.set('category_id', booksFilter.category_id);
  if (booksFilter.status) q.set('status', booksFilter.status);
  const rows = await api('/books?' + q.toString());
  state.books = rows;
  const grid = $('#books-grid');
  if (!grid) return;
  grid.innerHTML = rows.length
    ? rows.map(bookCard).join('')
    : '<div class="empty" style="grid-column:1/-1"><span class="big">🔍</span>ไม่พบหนังสือที่ตรงกับเงื่อนไข</div>';
}

function bookCard(b) {
  const staff = isStaff();
  const avail = b.available_copies > 0;
  let actions = '';
  if (staff) {
    actions = `<button class="btn btn-ghost btn-sm" onclick="app.bookForm(${b.id})">✏️ แก้ไข</button>
      <button class="btn btn-danger btn-sm" onclick="app.deleteBook(${b.id})">🗑️ ลบ</button>`;
  } else if (avail) {
    actions = `<button class="btn btn-sm" onclick="app.borrow(${b.id})">📥 ยืมหนังสือ</button>`;
  } else {
    actions = `<button class="btn btn-warning btn-sm" onclick="app.reserve(${b.id})">🔖 จองคิว</button>`;
  }
  return `<div class="book-card">
    <div class="book-cover">
      ${b.cover_path ? `<img src="${esc(b.cover_path)}" alt="${esc(b.title)}">` : '<span class="ph">📕</span>'}
      <span class="stock-tag chip ${avail ? 'chip-success' : 'chip-danger'}">${avail ? `ว่าง ${b.available_copies}/${b.total_copies}` : 'ไม่ว่าง'}</span>
    </div>
    <div class="book-body">
      <h3>${esc(b.title)}</h3>
      <div class="author">✍️ ${esc(b.author)}</div>
      <div class="meta">${b.ddc_number ? `<span class="chip chip-info" title="เลขหมู่ตามระบบทศนิยมดิวอี้">DDC ${esc(b.ddc_number)}</span> ` : ''}${b.category_name ? `<span class="chip chip-primary">${esc(b.category_name)}</span> ` : ''}${b.year ? esc(b.year) + ' • ' : ''}ISBN ${esc(b.isbn || '-')}</div>
      ${b.description ? `<div class="book-desc">${esc(b.description)}</div>` : ''}
      ${staff && b.low_stock ? `<div class="small" style="color:var(--warning)">⚠️ สต็อกเหลือน้อย (${b.available_copies} เล่ม)</div>` : ''}
      ${!staff && !avail ? `<div class="small muted">มีผู้จองคิวอยู่ ${b.reservation_count} รายการ</div>` : ''}
      <div class="book-actions">${actions}</div>
    </div>
  </div>`;
}

async function bookForm(id) {
  let b = { total_copies: 1, category_id: '', ddc_number: '', title: '', author: '', publisher: '', year: '', isbn: '', description: '', cover_path: null };
  if (id) {
    const found = state.books.find((x) => x.id === id);
    b = found || (await run(() => api('/books/' + id)));
    if (!b) return;
  }
  if (!state.cats.length) state.cats = await api('/categories');
  openModal(id ? 'แก้ไขหนังสือ' : 'เพิ่มหนังสือใหม่', `
    <form id="book-form">
      <div class="field-row">
        <div class="field"><label>ชื่อเรื่อง *</label><input name="title" required value="${esc(b.title)}"></div>
        <div class="field"><label>ผู้แต่ง *</label><input name="author" required value="${esc(b.author)}"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>สำนักพิมพ์</label><input name="publisher" value="${esc(b.publisher || '')}"></div>
        <div class="field"><label>ปีที่พิมพ์</label><input type="number" name="year" min="1000" max="2100" value="${esc(b.year || '')}"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>ISBN</label><input name="isbn" value="${esc(b.isbn || '')}"></div>
        <div class="field"><label>จำนวนเล่มทั้งหมด *</label><input type="number" name="total_copies" min="0" required value="${esc(b.total_copies)}"></div>
      </div>
      <div class="field-row">
        <div class="field">
          <label>หมวดหมู่ตามระบบดิวอี้ (10 หมู่ใหญ่)</label>
          <select name="category_id" id="bf-cat">
            <option value="">-- ไม่ระบุ --</option>
            ${state.cats.map((c) => `<option value="${c.id}" ${String(b.category_id) === String(c.id) ? 'selected' : ''}>${esc(c.ddc_code ? c.ddc_code + ' – ' : '')}${esc(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label>เลขหมู่ดิวอี้ (DDC)</label>
          <input name="ddc_number" id="bf-ddc" list="ddc-examples" placeholder="เช่น 005.133, 530, 823.92" value="${esc(b.ddc_number || '')}">
          <datalist id="ddc-examples">
            <option value="005.133">คอมพิวเตอร์และการเขียนโปรแกรม</option>
            <option value="530">ฟิสิกส์</option>
            <option value="741.5952">การ์ตูนญี่ปุ่น</option>
            <option value="823.92">นวนิยายภาษาอังกฤษ</option>
            <option value="959.3">ประวัติศาสตร์ไทย</option>
          </datalist>
        </div>
      </div>
      <div class="field-hint" style="margin:-6px 0 12px">เลข 3 หลักแรกบอกหมู่ใหญ่ เช่น 5xx = วิทยาศาสตร์, 8xx = วรรณกรรม (ต้องตรงกับหมวดที่เลือก) ถ้าไม่กรอก ระบบจะใช้รหัสหมู่ใหญ่ให้</div>
      <div class="field">
        <div class="cat-add"><input class="input" id="new-cat-ddc" placeholder="รหัส เช่น 500" maxlength="3" style="max-width:120px"><input class="input" id="new-cat" placeholder="ชื่อหมวดหมู่ใหม่..."><button type="button" class="btn btn-ghost btn-sm" onclick="app.addCategory()">＋ เพิ่มหมวด</button></div>
      </div>
      <div class="field"><label>รายละเอียด / คำโปรย</label><textarea name="description">${esc(b.description || '')}</textarea></div>
      <div class="field">
        <label>ภาพปก (JPG, PNG, WEBP, GIF ไม่เกิน 2 MB)</label>
        <div style="display:flex;gap:12px;align-items:center">
          ${b.cover_path ? `<img src="${esc(b.cover_path)}" class="cover-preview" id="bf-preview" alt="">` : `<span class="cover-preview" id="bf-preview" style="display:inline-flex;align-items:center;justify-content:center;font-size:30px">📕</span>`}
          <input type="file" name="cover" accept="image/*" id="bf-cover">
        </div>
      </div>
    </form>`, `
      <button class="btn btn-ghost" type="button" onclick="app.closeModal()">ยกเลิก</button>
      <button class="btn" type="submit" form="book-form">💾 บันทึก</button>`);
  $('#bf-cat').addEventListener('change', (e) => {
    const c = state.cats.find((x) => String(x.id) === e.target.value);
    const ddcInput = $('#bf-ddc');
    if (c?.ddc_code && (!ddcInput.value.trim() || /^\d{3}$/.test(ddcInput.value.trim()))) ddcInput.value = c.ddc_code;
  });
  const coverInput = $('#bf-cover');
  coverInput.addEventListener('change', () => {
    const f = coverInput.files[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    const prev = $('#bf-preview');
    prev.outerHTML = `<img src="${url}" class="cover-preview" id="bf-preview" alt="">`;
  });
  $('#book-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const r = await run(() => api(id ? '/books/' + id : '/books', { method: id ? 'PUT' : 'POST', body: fd }));
    if (r) {
      closeModal();
      toast(id ? 'บันทึกการแก้ไขหนังสือแล้ว' : 'เพิ่มหนังสือเข้าคลังเรียบร้อยแล้ว');
      if (currentPage() === 'books') await loadBooks();
      else route();
    }
  });
}

async function addCategory() {
  const input = $('#new-cat');
  const codeInput = $('#new-cat-ddc');
  const name = input.value.trim();
  const ddc_code = codeInput.value.trim();
  if (!/^[0-9]00$/.test(ddc_code)) { toast('กรุณากรอกรหัสหมู่ใหญ่ดิวอี้ 3 หลัก เช่น 000, 100, ..., 900', 'warning'); return; }
  if (!name) { toast('กรุณากรอกชื่อหมวดหมู่ใหม่', 'warning'); return; }
  const c = await run(() => api('/categories', { body: { name, ddc_code } }));
  if (!c) return;
  state.cats.push({ ...c, book_count: 0 });
  state.cats.sort((a, b2) => String(a.ddc_code || 'zzz').localeCompare(String(b2.ddc_code || 'zzz')));
  input.value = '';
  codeInput.value = '';
  const sel = $('#bf-cat');
  const opt = document.createElement('option');
  opt.value = c.id;
  opt.textContent = `${c.ddc_code} – ${c.name}`;
  sel.appendChild(opt);
  sel.value = String(c.id);
  const ddcInput = $('#bf-ddc');
  if (ddcInput && !ddcInput.value.trim()) ddcInput.value = c.ddc_code;
  toast('เพิ่มหมวดหมู่แล้ว');
}

async function deleteBook(id) {
  const b = state.books.find((x) => x.id === id);
  if (!confirm(`ต้องการลบหนังสือ "${b ? b.title : ''}" ออกจากระบบหรือไม่?\n(ประวัติการยืมเดิมจะยังถูกเก็บไว้)`)) return;
  const ok = await run(() => api('/books/' + id, { method: 'DELETE' }), 'ลบหนังสือเรียบร้อยแล้ว');
  if (ok) await loadBooks();
}

async function borrow(bookId) {
  const r = await run(() => api('/loans', { body: { book_id: bookId } }));
  if (r) {
    toast(`ยืมหนังสือ "${r.book_title}" สำเร็จ กำหนดคืน ${fmtDate(r.due_at)}`);
    loadUnread().catch(() => {});
    if (currentPage() === 'books') await loadBooks();
    else route();
  }
}

async function reserve(bookId) {
  if (!confirm('หนังสือเล่มนี้ไม่ว่าง ต้องการจองคิวหรือไม่?')) return;
  const r = await run(() => api('/reservations', { body: { book_id: bookId } }));
  if (r) {
    toast(`จองหนังสือสำเร็จ คุณอยู่ในลำดับคิวที่ ${r.queue_position}`);
    loadUnread().catch(() => {});
    if (currentPage() === 'books') await loadBooks();
    else route();
  }
}

/* ================= My loans (member) ================= */
async function viewMyLoans() {
  const loans = await api('/my/loans');
  state.myLoans = loans;
  const active = loans.filter((l) => l.status !== 'returned');
  const history = loans.filter((l) => l.status === 'returned');
  const fineChip = (l) => {
    if (!(l.fine_amount > 0)) return '<span class="muted">-</span>';
    const map = { paid: ['ชำระแล้ว', 'chip-success'], waived: ['ยกเว้น', 'chip-info'], unpaid: [`ค้างชำระ ${money(l.fine_amount)} บาท`, 'chip-danger'] };
    const [t, c] = map[l.fine_status] || ['', ''];
    return `<span class="chip ${c}">${t}</span>`;
  };
  $('#content').innerHTML = `
    <div class="card">
      <div class="card-title">📖 กำลังยืมอยู่ (${active.length})</div>
      ${active.length ? active.map(memberLoanItem).join('') : emptyBox('ยังไม่มีหนังสือที่กำลังยืม', 'ไปที่เมนู "ค้นหาหนังสือ" เพื่อเริ่มยืม')}
    </div>
    <div class="card">
      <div class="card-title">🗂️ ประวัติการยืม-คืน (${history.length})</div>
      ${history.length ? `<div class="table-wrap"><table><thead><tr><th>หนังสือ</th><th>วันที่ยืม</th><th>กำหนดคืน</th><th>วันที่คืน</th><th>สภาพ</th><th>ค่าปรับ</th></tr></thead><tbody>
        ${history.map((l) => `<tr>
          <td><div class="book-cell">${coverMini(l.cover_path)}<div><strong>${esc(l.book_title)}</strong><small>${esc(l.book_author)}</small></div></div></td>
          <td>${fmtDate(l.borrowed_at)}</td><td>${fmtDate(l.due_at)}</td><td>${fmtDate(l.returned_at)}</td>
          <td>${esc(COND_LABEL[l.return_condition] || '-')}</td><td>${fineChip(l)}</td>
        </tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">ยังไม่มีประวัติการยืม</div>'}
    </div>`;
}

async function renewLoan(id) {
  if (!confirm('ต้องการต่ออายุการยืมหนังสือเล่มนี้หรือไม่?')) return;
  const r = await run(() => api(`/loans/${id}/renew`, { method: 'POST' }));
  if (r) {
    toast(`ต่ออายุการยืมสำเร็จ กำหนดคืนใหม่ ${fmtDate(r.due_at)}`);
    route();
  }
}

function returnOwn(id) {
  const l = state.myLoans.find((x) => x.id === id);
  if (!l) return;
  openModal('ยืนยันการคืนหนังสือ', `
    <p>ต้องการคืนหนังสือ <strong>${esc(l.book_title)}</strong> ใช่หรือไม่?</p>
    ${l.status === 'overdue' ? `<div class="notice warn">หนังสือเกินกำหนด ${l.days_overdue} วัน ค่าปรับประมาณ <strong>${money(l.accrued_fine)} บาท</strong> (ระบบจะคำนวณอีกครั้งตอนยืนยัน)</div>` : '<p class="muted small">หากหนังสือชำรุดหรือสูญหาย กรุณาคืนที่เคาน์เตอร์เพื่อให้บรรณารักษ์บันทึกสภาพหนังสือ</p>'}
    `, `<button class="btn btn-ghost" onclick="app.closeModal()">ยกเลิก</button>
      <button class="btn" onclick="app.returnOwnConfirm(${id})">ยืนยันการคืน</button>`);
}

async function returnOwnConfirm(id) {
  const r = await run(() => api(`/loans/${id}/return`, { body: { condition: 'good' } }));
  if (r) {
    closeModal();
    toast(r.fine > 0 ? `คืนหนังสือแล้ว ค่าปรับ ${money(r.fine)} บาท กรุณาชำระที่เคาน์เตอร์` : 'คืนหนังสือเรียบร้อยแล้ว', r.fine > 0 ? 'warning' : 'success');
    loadUnread().catch(() => {});
    route();
  }
}

/* ================= Loans (staff) ================= */
const loansFilter = { search: '', status: 'active' };
let loansSearchTimer = null;

async function viewLoans() {
  $('#content').innerHTML = `
    <div class="toolbar">
      <input class="input grow" id="l-search" placeholder="🔍 ค้นหาชื่อหนังสือ สมาชิก อีเมล รหัสนักศึกษา..." value="${esc(loansFilter.search)}">
      <select id="l-status" class="input">
        <option value="">ทั้งหมด</option>
        <option value="active" ${loansFilter.status === 'active' ? 'selected' : ''}>กำลังยืม/เกินกำหนด</option>
        <option value="borrowed" ${loansFilter.status === 'borrowed' ? 'selected' : ''}>กำลังยืม (ไม่เกินกำหนด)</option>
        <option value="overdue" ${loansFilter.status === 'overdue' ? 'selected' : ''}>เกินกำหนด</option>
        <option value="returned" ${loansFilter.status === 'returned' ? 'selected' : ''}>คืนแล้ว</option>
      </select>
      <button class="btn" onclick="app.borrowForm()">➕ บันทึกการยืม</button>
    </div>
    <div id="loans-list"><div class="empty">กำลังโหลด...</div></div>`;
  $('#l-search').addEventListener('input', (e) => {
    loansFilter.search = e.target.value;
    clearTimeout(loansSearchTimer);
    loansSearchTimer = setTimeout(loadLoans, 250);
  });
  $('#l-status').addEventListener('change', (e) => { loansFilter.status = e.target.value; loadLoans(); });
  await loadLoans();
}

async function loadLoans() {
  const q = new URLSearchParams();
  if (loansFilter.search) q.set('search', loansFilter.search);
  if (loansFilter.status) q.set('status', loansFilter.status);
  const rows = await api('/loans?' + q.toString());
  state.loans = rows;
  const box = $('#loans-list');
  if (!box) return;
  box.innerHTML = rows.length ? `<div class="table-wrap"><table><thead><tr>
      <th>หนังสือ</th><th>สมาชิก</th><th>วันที่ยืม</th><th>กำหนดคืน</th><th>สถานะ</th><th>ค่าปรับ / เกินกำหนด</th><th>จัดการ</th>
    </tr></thead><tbody>${rows.map(loanRow).join('')}</tbody></table></div>` : emptyBox('ไม่พบรายการยืม-คืน');
}

function loanRow(l) {
  const [stText, stCls] = LOAN_STATUS[l.status] || [l.status, ''];
  const active = l.status !== 'returned';
  let fine = '-';
  if (active && l.status === 'overdue') fine = `<span class="chip chip-danger">เกิน ${l.days_overdue} วัน</span><div class="small" style="margin-top:3px">ค่าปรับ ${money(l.accrued_fine)} บาท</div>`;
  else if (!active && l.fine_amount > 0) {
    const map = { paid: [`ชำระแล้ว ${money(l.fine_amount)} บาท`, 'chip-success'], waived: [`ยกเว้น ${money(l.fine_amount)} บาท`, 'chip-info'], unpaid: [`ค้างชำระ ${money(l.fine_amount)} บาท`, 'chip-danger'] };
    const [t, c] = map[l.fine_status] || ['', ''];
    fine = `<span class="chip ${c}">${t}</span>`;
  } else if (!active) fine = `<span class="small muted">${COND_LABEL[l.return_condition] || ''}</span>`;
  const canRenew = active && l.status === 'borrowed';
  return `<tr>
    <td><div class="book-cell">${coverMini(l.cover_path)}<div><strong>${esc(l.book_title)}</strong><small>${esc(l.book_author)}</small></div></div></td>
    <td>${esc(l.member_name)}<br><small class="muted">${esc(l.member_student_id || l.member_email)}</small></td>
    <td>${fmtDate(l.borrowed_at)}</td>
    <td>${fmtDate(l.due_at)}${l.renewed_count ? `<br><small class="muted">ต่ออายุ ${l.renewed_count} ครั้ง</small>` : ''}</td>
    <td><span class="chip ${stCls}">${stText}</span></td>
    <td>${fine}</td>
    <td>${active ? `<div class="actions">
      <button class="btn btn-sm" onclick="app.returnForm(${l.id})">📤 รับคืน</button>
      ${canRenew ? `<button class="btn btn-ghost btn-sm" onclick="app.renewLoan(${l.id})">🔄 ต่ออายุ</button>` : ''}
    </div>` : `<span class="small muted">${l.returned_at ? 'คืนเมื่อ ' + fmtDate(l.returned_at) : ''}</span>`}</td>
  </tr>`;
}

async function borrowForm() {
  let members, books;
  try {
    [members, books] = await Promise.all([api('/members?status=active'), api('/books')]);
  } catch (e) { toast(e.message, 'error'); return; }
  const usable = books.filter((b) => b.available_copies > 0 || b.reservation_count > 0);
  openModal('บันทึกการยืมหนังสือ (โดยบรรณารักษ์)', `
    <form id="borrow-form">
      <div class="field"><label>สมาชิก *</label>
        <select name="user_id" required>
          <option value="">-- เลือกสมาชิก --</option>
          ${members.map((m) => `<option value="${m.id}">${esc(m.name)} • ${esc(m.student_id || m.email)} • ${TYPE_LABEL[m.member_type] || ''} (ยืมอยู่ ${m.active_loans} เล่ม${m.overdue_loans ? `, เกินกำหนด ${m.overdue_loans}` : ''}${m.unpaid_fines ? `, ค่าปรับค้าง ${money(m.unpaid_fines)} บาท` : ''})</option>`).join('')}
        </select>
        <div class="field-hint">สมาชิกที่บัตรหมดอายุหรือถูกระงับจะไม่แสดงในรายการ</div>
      </div>
      <div class="field"><label>หนังสือ *</label>
        <select name="book_id" required>
          <option value="">-- เลือกหนังสือ --</option>
          ${usable.map((b) => `<option value="${b.id}">${esc(b.title)} • ${esc(b.author)} (${b.available_copies > 0 ? `ว่าง ${b.available_copies}/${b.total_copies} เล่ม` : 'มีการจองพร้อมรับ'})</option>`).join('')}
        </select>
      </div>
    </form>`, `<button class="btn btn-ghost" onclick="app.closeModal()">ยกเลิก</button>
      <button class="btn" type="submit" form="borrow-form">📥 ยืนยันการยืม</button>`);
  $('#borrow-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target).entries());
    const r = await run(() => api('/loans', { body: { user_id: Number(fd.user_id), book_id: Number(fd.book_id) } }));
    if (r) {
      closeModal();
      toast(`บันทึกการยืม "${r.book_title}" สำเร็จ กำหนดคืน ${fmtDate(r.due_at)}`);
      loadUnread().catch(() => {});
      await loadLoans();
    }
  });
}

function returnForm(id) {
  const l = state.loans.find((x) => x.id === id);
  if (!l) return;
  openModal('รับคืนหนังสือ', `
    <div class="book-cell" style="margin-bottom:14px">${coverMini(l.cover_path)}<div><strong>${esc(l.book_title)}</strong><small>ผู้ยืม: ${esc(l.member_name)} • กำหนดคืน ${fmtDate(l.due_at)}</small></div></div>
    ${l.status === 'overdue' ? `<div class="notice danger">เกินกำหนด ${l.days_overdue} วัน ค่าปรับที่จะเกิดขึ้น <strong>${money(l.accrued_fine)} บาท</strong> (${l.days_overdue} วัน × ${money(l.days_overdue ? l.accrued_fine / l.days_overdue : 0)} บาท)</div>` : ''}
    <form id="return-form">
      <label style="display:block;font-size:13px;font-weight:600;margin-bottom:6px">สภาพหนังสือที่รับคืน *</label>
      <div class="radio-cards">
        <label class="radio-card"><input type="radio" name="condition" value="good" checked>✅ ปกติ<small>กลับเข้าชั้นปกติ</small></label>
        <label class="radio-card"><input type="radio" name="condition" value="damaged">⚠️ ชำรุด<small>บันทึกว่าชำรุด</small></label>
        <label class="radio-card"><input type="radio" name="condition" value="lost">❌ สูญหาย<small>ตัดออกจากสต็อก 1 เล่ม</small></label>
      </div>
    </form>`, `<button class="btn btn-ghost" onclick="app.closeModal()">ยกเลิก</button>
      <button class="btn" type="submit" form="return-form">📤 ยืนยันรับคืน</button>`);
  $('#return-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const condition = new FormData(e.target).get('condition');
    const r = await run(() => api(`/loans/${id}/return`, { body: { condition } }));
    if (r) {
      closeModal();
      let msg = `รับคืนหนังสือแล้ว (สภาพ: ${COND_LABEL[r.condition]})`;
      if (r.fine > 0) msg += ` • ค่าปรับเกินกำหนด ${money(r.fine)} บาท`;
      toast(msg, r.fine > 0 ? 'warning' : 'success');
      loadUnread().catch(() => {});
      await loadLoans();
    }
  });
}
