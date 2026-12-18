/* ================= Reservations ================= */
async function viewReservations() {
  const staff = isStaff();
  const rows = await api('/reservations');
  if (!rows.length) {
    $('#content').innerHTML = `<div class="card">${emptyBox('ไม่มีรายการจองหนังสือ', staff ? '' : 'จองหนังสือที่ไม่ว่างได้จากหน้าค้นหาหนังสือ')}</div>`;
    return;
  }
  if (staff) {
    $('#content').innerHTML = `<div class="card"><div class="card-title">🔖 รายการจองหนังสือทั้งหมด (${rows.length})</div>
      <div class="table-wrap"><table><thead><tr><th>หนังสือ</th><th>สมาชิก</th><th>วันที่จอง</th><th>สถานะ</th><th>กำหนดรับ / หมดอายุ</th><th>จัดการ</th></tr></thead><tbody>
      ${rows.map((r) => {
        const [t, c] = RES_STATUS[r.status] || [r.status, ''];
        return `<tr>
          <td><div class="book-cell">${coverMini(r.cover_path)}<div><strong>${esc(r.book_title)}</strong><small>${esc(r.book_author)}</small></div></div></td>
          <td>${esc(r.member_name)}<br><small class="muted">${esc(r.member_student_id || r.member_email)}</small></td>
          <td>${fmtDate(r.reserved_at)}</td>
          <td><span class="chip ${c}">${t}</span>${r.queue_position ? `<div class="small muted">คิวที่ ${r.queue_position}</div>` : ''}</td>
          <td>${r.status === 'ready' ? `รับภายใน <strong>${fmtDate(r.expires_at)}</strong>` : r.expires_at ? fmtDate(r.expires_at) : '-'}</td>
          <td>${['waiting', 'ready'].includes(r.status) ? `<button class="btn btn-ghost btn-sm" onclick="app.cancelReservation(${r.id})">ยกเลิก</button>` : '-'}</td>
        </tr>`;
      }).join('')}
      </tbody></table></div></div>`;
  } else {
    $('#content').innerHTML = `<div class="card"><div class="card-title">🔖 การจองหนังสือของฉัน (${rows.length})</div>
      ${rows.map((r) => {
        const [t, c] = RES_STATUS[r.status] || [r.status, ''];
        return `<div class="member-loan-card">
          <div class="book-cell">${coverMini(r.cover_path)}<div><strong>${esc(r.book_title)}</strong><small>${esc(r.book_author)} • จองเมื่อ ${fmtDate(r.reserved_at)}</small></div></div>
          <div>
            <span class="chip ${c}">${t}</span>
            ${r.status === 'waiting' ? `<span class="chip">คิวที่ ${r.queue_position}</span>` : ''}
            ${r.status === 'ready' ? `<div class="small" style="color:var(--warning);margin-top:4px">⚠️ กรุณามารับหนังสือภายใน ${fmtDate(r.expires_at)}</div>` : ''}
            ${r.status === 'expired' ? '<div class="small muted">เลยกำหนดรับหนังสือแล้ว</div>' : ''}
          </div>
          <div class="actions">
            ${r.status === 'ready' ? `<button class="btn btn-sm" onclick="app.borrow(${r.book_id})">📥 มารับหนังสือ (ยืมเลย)</button>` : ''}
            ${['waiting', 'ready'].includes(r.status) ? `<button class="btn btn-ghost btn-sm" onclick="app.cancelReservation(${r.id})">ยกเลิกการจอง</button>` : ''}
          </div>
        </div>`;
      }).join('')}
    </div>`;
  }
}

async function cancelReservation(id) {
  if (!confirm('ต้องการยกเลิกการจองนี้หรือไม่?')) return;
  const ok = await run(() => api(`/reservations/${id}/cancel`, { method: 'POST' }), 'ยกเลิกการจองแล้ว');
  if (ok) route();
}

/* ================= Fines ================= */
const finesTab = { tab: 'unpaid' };

async function viewFines() {
  $('#content').innerHTML = `
    <div class="card">
      <div class="section-head"><h2>💰 รายการค่าปรับ</h2></div>
      <div class="subtabs" id="fines-tabs">
        ${[['unpaid', 'ค้างชำระ'], ['paid', 'ชำระแล้ว'], ['waived', 'ยกเว้น'], ['all', 'ทั้งหมด']].map(([k, l]) =>
          `<button type="button" class="${finesTab.tab === k ? 'active' : ''}" data-tab="${k}" onclick="app.switchFinesTab('${k}')">${l}</button>`).join('')}
      </div>
      <div id="fines-list"><div class="empty">กำลังโหลด...</div></div>
    </div>
    <div class="card">
      <div class="card-title">⏳ ค่าปรับที่กำลังเกิดขึ้น (หนังสือเกินกำหนดที่ยังไม่คืน)</div>
      <div id="accruing-list"><div class="empty">กำลังโหลด...</div></div>
    </div>`;
  await Promise.all([loadFines(), loadAccruing()]);
}

async function switchFinesTab(tab) {
  finesTab.tab = tab;
  document.querySelectorAll('#fines-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  await loadFines();
}

async function loadFines() {
  const rows = await api('/fines?status=' + finesTab.tab);
  state.fines = rows;
  const box = $('#fines-list');
  if (!box) return;
  box.innerHTML = rows.length ? `<div class="table-wrap"><table><thead><tr>
      <th>หนังสือ</th><th>สมาชิก</th><th>กำหนดคืน</th><th>วันที่คืน</th><th>สภาพ</th><th>ค่าปรับ</th><th>สถานะ</th><th>จัดการ</th>
    </tr></thead><tbody>${rows.map(fineRow).join('')}</tbody></table></div>` : emptyBox('ไม่มีรายการค่าปรับในหมวดนี้');
}

function fineRow(f) {
  const map = { unpaid: ['ค้างชำระ', 'chip-danger'], paid: ['ชำระแล้ว', 'chip-success'], waived: ['ยกเว้นค่าปรับ', 'chip-info'] };
  const [t, c] = map[f.fine_status] || ['', ''];
  const p = f.payments && f.payments[0];
  const action = f.fine_status === 'unpaid'
    ? `<div class="actions"><button class="btn btn-sm" onclick="app.payFine(${f.id})">💵 ชำระเงิน</button>
        ${state.user.role === 'admin' ? `<button class="btn btn-ghost btn-sm" onclick="app.waiveFine(${f.id})">ยกเว้น</button>` : ''}</div>`
    : '-';
  return `<tr>
    <td><strong>${esc(f.book_title)}</strong><br><small class="muted">${esc(f.book_author)}</small></td>
    <td>${esc(f.member_name)}<br><small class="muted">${esc(f.member_student_id || f.member_email)}</small></td>
    <td>${fmtDate(f.due_at)}</td><td>${fmtDate(f.returned_at)}</td>
    <td>${esc(COND_LABEL[f.return_condition] || '-')}</td>
    <td><strong>${money(f.fine_amount)} บาท</strong></td>
    <td><span class="chip ${c}">${t}</span>${f.fine_waived && f.waive_reason ? `<div class="small muted" style="max-width:190px">${esc(f.waive_reason)}</div>` : ''}
      ${f.fine_paid && p ? `<div class="small muted">${p.method === 'cash' ? 'เงินสด' : 'โอนเงิน'} • ${fmtDate(p.paid_at)}</div>` : ''}</td>
    <td>${action}</td>
  </tr>`;
}

async function loadAccruing() {
  const rows = await api('/fines/accruing');
  const box = $('#accruing-list');
  if (!box) return;
  if (!rows.length) { box.innerHTML = '<div class="empty">ไม่มีหนังสือค้างเกินกำหนด</div>'; return; }
  box.innerHTML = `<div class="table-wrap"><table><thead><tr><th>หนังสือ</th><th>สมาชิก</th><th>กำหนดคืน</th><th>เกินกำหนด</th><th>ค่าปรับประมาณ</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${esc(r.book_title)}</td><td>${esc(r.member_name)}<br><small class="muted">${esc(r.member_student_id || r.member_email)}</small></td>
      <td>${fmtDate(r.due_at)}</td><td><span class="chip chip-danger">${r.days_overdue} วัน</span></td><td><strong>${money(r.accrued_fine)} บาท</strong></td></tr>`).join('')}
  </tbody></table></div>`;
}

function payFine(id) {
  const f = state.fines.find((x) => x.id === id);
  if (!f) return;
  openModal('บันทึกการชำระค่าปรับ', `
    <div class="notice">หนังสือ <strong>${esc(f.book_title)}</strong> • สมาชิก <strong>${esc(f.member_name)}</strong><br>ยอดค่าปรับที่ต้องชำระ <strong style="font-size:18px">${money(f.fine_amount)} บาท</strong></div>
    <form id="pay-form">
      <label style="display:block;font-size:13px;font-weight:600;margin-bottom:6px">วิธีชำระเงิน *</label>
      <div class="radio-cards" style="grid-template-columns:1fr 1fr">
        <label class="radio-card"><input type="radio" name="method" value="cash" checked>💵 เงินสด<small>รับเงินที่เคาน์เตอร์</small></label>
        <label class="radio-card"><input type="radio" name="method" value="transfer">🏦 โอนเงิน<small>โอนเข้าบัญชีห้องสมุด</small></label>
      </div>
    </form>`, `<button class="btn btn-ghost" onclick="app.closeModal()">ยกเลิก</button>
      <button class="btn" type="submit" form="pay-form">ยืนยันการชำระ ${money(f.fine_amount)} บาท</button>`);
  $('#pay-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const method = new FormData(e.target).get('method');
    const r = await run(() => api(`/fines/${id}/pay`, { body: { method } }));
    if (r) {
      closeModal();
      toast(`บันทึกการชำระค่าปรับ ${money(r.amount)} บาท เรียบร้อยแล้ว`);
      loadUnread().catch(() => {});
      await Promise.all([loadFines(), loadAccruing()]);
    }
  });
}

function waiveFine(id) {
  const f = state.fines.find((x) => x.id === id);
  if (!f) return;
  openModal('ยกเว้นค่าปรับ', `
    <div class="notice warn">หนังสือ <strong>${esc(f.book_title)}</strong> • สมาชิก <strong>${esc(f.member_name)}</strong><br>ค่าปรับ <strong>${money(f.fine_amount)} บาท</strong> จะถูกยกเว้นและบันทึกเหตุผลไว้ในระบบ</div>
    <form id="waive-form">
      <div class="field"><label>เหตุผลการยกเว้นค่าปรับ *</label><textarea name="reason" required placeholder="เช่น หนังสือชำรุดจากห้องสมุดเอง / ผู้บริหารอนุมัติยกเว้น"></textarea></div>
    </form>`, `<button class="btn btn-ghost" onclick="app.closeModal()">ยกเลิก</button>
      <button class="btn btn-warning" type="submit" form="waive-form">ยืนยันการยกเว้นค่าปรับ</button>`);
  $('#waive-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const reason = new FormData(e.target).get('reason');
    const r = await run(() => api(`/fines/${id}/waive`, { body: { reason } }));
    if (r) {
      closeModal();
      toast('ยกเว้นค่าปรับและบันทึกเหตุผลแล้ว');
      await loadFines();
    }
  });
}

async function viewMyFines() {
  const rows = await api('/my/fines');
  if (!rows.length) {
    $('#content').innerHTML = `<div class="card">${emptyBox('ไม่มีรายการค่าปรับ', 'คุณไม่มีประวัติค่าปรับค้างชำระ 🎉')}</div>`;
    return;
  }
  const map = { unpaid: ['ค้างชำระ', 'chip-danger'], paid: ['ชำระแล้ว', 'chip-success'], waived: ['ยกเว้นค่าปรับ', 'chip-info'] };
  const unpaidTotal = rows.filter((r) => r.fine_status === 'unpaid').reduce((s, r) => s + r.fine_amount, 0);
  $('#content').innerHTML = `
    ${unpaidTotal > 0 ? `<div class="notice danger">💰 คุณมีค่าปรับค้างชำระรวม <strong>${money(unpaidTotal)} บาท</strong> กรุณาติดต่อชำระที่เคาน์เตอร์ห้องสมุด</div>` : ''}
    <div class="card"><div class="card-title">💰 รายการค่าปรับของฉัน (${rows.length})</div>
      <div class="table-wrap"><table><thead><tr><th>หนังสือ</th><th>กำหนดคืน</th><th>วันที่คืน</th><th>สภาพ</th><th>ค่าปรับ</th><th>สถานะ</th></tr></thead><tbody>
      ${rows.map((f) => {
        const [t, c] = map[f.fine_status] || ['', ''];
        return `<tr><td><strong>${esc(f.book_title)}</strong><br><small class="muted">${esc(f.book_author)}</small></td>
          <td>${fmtDate(f.due_at)}</td><td>${fmtDate(f.returned_at)}</td><td>${esc(COND_LABEL[f.return_condition] || '-')}</td>
          <td><strong>${money(f.fine_amount)} บาท</strong></td>
          <td><span class="chip ${c}">${t}</span>${f.fine_waived && f.waive_reason ? `<div class="small muted">เหตุผล: ${esc(f.waive_reason)}</div>` : ''}</td></tr>`;
      }).join('')}
      </tbody></table></div></div>`;
}

/* ================= Members ================= */
const membersFilter = { search: '', status: '' };
let membersSearchTimer = null;

async function viewMembers() {
  $('#content').innerHTML = `
    <div class="toolbar">
      <input class="input grow" id="m-search" placeholder="🔍 ค้นหาชื่อ อีเมล รหัสนักศึกษา เบอร์โทร..." value="${esc(membersFilter.search)}">
      <select id="m-status" class="input">
        <option value="">ทุกสถานะ</option>
        <option value="active" ${membersFilter.status === 'active' ? 'selected' : ''}>ใช้งาน</option>
        <option value="suspended" ${membersFilter.status === 'suspended' ? 'selected' : ''}>ถูกระงับ</option>
      </select>
      <button class="btn" onclick="app.memberForm()">➕ เพิ่มสมาชิก</button>
    </div>
    <div id="members-list"><div class="empty">กำลังโหลด...</div></div>`;
  $('#m-search').addEventListener('input', (e) => {
    membersFilter.search = e.target.value;
    clearTimeout(membersSearchTimer);
    membersSearchTimer = setTimeout(loadMembers, 250);
  });
  $('#m-status').addEventListener('change', (e) => { membersFilter.status = e.target.value; loadMembers(); });
  await loadMembers();
}

async function loadMembers() {
  const q = new URLSearchParams();
  if (membersFilter.search) q.set('search', membersFilter.search);
  if (membersFilter.status) q.set('status', membersFilter.status);
  const rows = await api('/members?' + q.toString());
  state.members = rows;
  const box = $('#members-list');
  if (!box) return;
  const now = new Date();
  box.innerHTML = rows.length ? `<div class="table-wrap"><table><thead><tr>
      <th>สมาชิก</th><th>ประเภท</th><th>เบอร์โทร</th><th>บัตรหมดอายุ</th><th>ยืมอยู่ / เกินกำหนด</th><th>ค่าปรับค้าง</th><th>สถานะ</th><th>จัดการ</th>
    </tr></thead><tbody>${rows.map((m) => {
      const expired = m.card_expiry && new Date(m.card_expiry) < now;
      return `<tr>
        <td><strong>${esc(m.name)}</strong><br><small class="muted">${esc(m.student_id || '-')} • ${esc(m.email)}</small></td>
        <td><span class="chip chip-primary">${TYPE_LABEL[m.member_type] || '-'}</span></td>
        <td>${esc(m.phone || '-')}</td>
        <td>${m.card_expiry ? `<span class="chip ${expired ? 'chip-danger' : ''}">${fmtDate(m.card_expiry)}${expired ? ' (หมดอายุ)' : ''}</span>` : '-'}</td>
        <td>${m.active_loans} เล่ม ${m.overdue_loans ? `<span class="chip chip-danger">เกินกำหนด ${m.overdue_loans}</span>` : ''}</td>
        <td>${m.unpaid_fines > 0 ? `<span class="chip chip-warning">${money(m.unpaid_fines)} บาท</span>` : '-'}</td>
        <td><span class="chip ${m.status === 'active' ? 'chip-success' : 'chip-danger'}">${m.status === 'active' ? 'ใช้งาน' : 'ถูกระงับ'}</span></td>
        <td><div class="actions">
          <button class="btn btn-ghost btn-sm" onclick="app.memberHistory(${m.id})">📋 ประวัติ</button>
          <button class="btn btn-ghost btn-sm" onclick="app.memberForm(${m.id})">✏️ แก้ไข</button>
          <button class="btn btn-sm ${m.status === 'active' ? 'btn-danger' : ''}" onclick="app.toggleSuspend(${m.id})">${m.status === 'active' ? 'ระงับ' : 'เปิดใช้งาน'}</button>
        </div></td>
      </tr>`;
    }).join('')}</tbody></table></div>` : emptyBox('ไม่พบสมาชิก');
}

function memberForm(id) {
  const m = id ? state.members.find((x) => x.id === id) : null;
  const b = m || { name: '', email: '', student_id: '', phone: '', member_type: 'student', card_expiry: toInputDate(new Date(Date.now() + 365 * 86400000)), status: 'active' };
  openModal(id ? 'แก้ไขข้อมูลสมาชิก' : 'เพิ่มสมาชิกใหม่', `
    <form id="member-form">
      <div class="field-row">
        <div class="field"><label>ชื่อ-นามสกุล *</label><input name="name" required value="${esc(b.name)}"></div>
        <div class="field"><label>ประเภทสมาชิก *</label><select name="member_type" id="mf-type">
          ${Object.entries(TYPE_LABEL).map(([k, v]) => `<option value="${k}" ${b.member_type === k ? 'selected' : ''}>${v}</option>`).join('')}
        </select></div>
      </div>
      <div class="field-row">
        <div class="field"><label>อีเมล *</label><input type="email" name="email" required value="${esc(b.email)}"></div>
        <div class="field" id="mf-sid-wrap"><label>รหัสนักศึกษา *</label><input name="student_id" value="${esc(b.student_id || '')}"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>เบอร์โทร</label><input name="phone" value="${esc(b.phone || '')}"></div>
        <div class="field"><label>วันหมดอายุบัตร</label><input type="date" name="card_expiry" value="${toInputDate(b.card_expiry)}"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>${id ? 'รหัสผ่านใหม่ (ไม่กรอก = คงเดิม)' : 'รหัสผ่าน (ค่าเริ่มต้น member123)'}</label><input type="password" name="password" minlength="8" maxlength="128" placeholder="${id ? '••••••••' : 'member123'}"></div>
        ${id ? `<div class="field"><label>สถานะบัญชี</label><select name="status">
          <option value="active" ${b.status === 'active' ? 'selected' : ''}>ใช้งาน</option>
          <option value="suspended" ${b.status === 'suspended' ? 'selected' : ''}>ถูกระงับ</option></select></div>` : '<div></div>'}
      </div>
    </form>`, `<button class="btn btn-ghost" onclick="app.closeModal()">ยกเลิก</button>
      <button class="btn" type="submit" form="member-form">💾 บันทึก</button>`);
  const typeSel = $('#mf-type');
  const sidWrap = $('#mf-sid-wrap');
  const toggleSid = () => {
    const show = typeSel.value === 'student';
    sidWrap.style.display = show ? '' : 'none';
    sidWrap.querySelector('input').required = show;
  };
  typeSel.addEventListener('change', toggleSid);
  toggleSid();
  $('#member-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target).entries());
    if (!fd.password) delete fd.password;
    if (!id) delete fd.status;
    const r = await run(() => api(id ? '/members/' + id : '/members', { method: id ? 'PUT' : 'POST', body: fd }));
    if (r) {
      closeModal();
      toast(id ? 'บันทึกข้อมูลสมาชิกแล้ว' : `เพิ่มสมาชิกแล้ว (รหัสผ่านเริ่มต้น: ${fd.password || 'member123'})`);
      await loadMembers();
    }
  });
}

async function toggleSuspend(id) {
  const m = state.members.find((x) => x.id === id);
  if (!m) return;
  const suspend = m.status === 'active';
  if (!confirm(suspend ? `ต้องการระงับบัญชีของ "${m.name}" หรือไม่?\nสมาชิกจะไม่สามารถยืมหรือจองหนังสือได้` : `ต้องการเปิดใช้งานบัญชีของ "${m.name}" อีกครั้งหรือไม่?`)) return;
  const ok = await run(() => api('/members/' + id, { method: 'PUT', body: { status: suspend ? 'suspended' : 'active' } }),
    suspend ? 'ระงับบัญชีสมาชิกแล้ว' : 'เปิดใช้งานบัญชีสมาชิกแล้ว');
  if (ok) await loadMembers();
}

async function memberHistory(id) {
  const d = await run(() => api(`/members/${id}/history`));
  if (!d) return;
  const m = d.member;
  const lStatus = (l) => LOAN_STATUS[l.status] || [l.status, ''];
  openModal(`ประวัติสมาชิก: ${m.name}`, `
    <div class="stats-grid" style="margin-bottom:14px">
      ${statCard('ยืมทั้งหมด', d.loans.length, 'รายการ')}
      ${statCard('การจอง', d.reservations.length, 'รายการ', 'info')}
      ${statCard('ชำระค่าปรับแล้ว', d.payments.length, 'ครั้ง', 'success')}
    </div>
    <div class="small" style="margin-bottom:12px">${TYPE_LABEL[m.member_type] || ''} • ${esc(m.student_id || '-')} • ${esc(m.email)} • ${esc(m.phone || '-')} • บัตรหมดอายุ ${fmtDate(m.card_expiry)} • <span class="chip ${m.status === 'active' ? 'chip-success' : 'chip-danger'}">${m.status === 'active' ? 'ใช้งาน' : 'ถูกระงับ'}</span></div>
    <h4 style="margin:12px 0 6px">📖 ประวัติการยืม-คืน</h4>
    ${d.loans.length ? `<div class="table-wrap"><table><thead><tr><th>หนังสือ</th><th>ยืม</th><th>กำหนดคืน</th><th>คืน</th><th>สถานะ</th><th>ค่าปรับ</th></tr></thead><tbody>
      ${d.loans.map((l) => `<tr><td>${esc(l.title)}</td><td>${fmtDate(l.borrowed_at)}</td><td>${fmtDate(l.due_at)}</td><td>${fmtDate(l.returned_at)}</td>
        <td><span class="chip ${lStatus(l)[1]}">${lStatus(l)[0]}</span></td>
        <td>${l.fine_amount > 0 ? `${money(l.fine_amount)} บาท ${l.fine_paid ? '(ชำระแล้ว)' : l.fine_waived ? '(ยกเว้น)' : '(ค้าง)'}` : '-'}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="small muted">ไม่มีประวัติการยืม</div>'}
    <h4 style="margin:14px 0 6px">🔖 การจองหนังสือ</h4>
    ${d.reservations.length ? `<div class="table-wrap"><table><thead><tr><th>หนังสือ</th><th>วันที่จอง</th><th>สถานะ</th><th>กำหนดรับ</th></tr></thead><tbody>
      ${d.reservations.map((r) => { const [t, c] = RES_STATUS[r.status] || [r.status, '']; return `<tr><td>${esc(r.title)}</td><td>${fmtDate(r.reserved_at)}</td><td><span class="chip ${c}">${t}</span></td><td>${fmtDate(r.expires_at)}</td></tr>`; }).join('')}
    </tbody></table></div>` : '<div class="small muted">ไม่มีการจอง</div>'}
    <h4 style="margin:14px 0 6px">💰 ประวัติการชำระค่าปรับ</h4>
    ${d.payments.length ? `<div class="table-wrap"><table><thead><tr><th>หนังสือ</th><th>จำนวนเงิน</th><th>วิธีชำระ</th><th>วันที่ชำระ</th></tr></thead><tbody>
      ${d.payments.map((p) => `<tr><td>${esc(p.title)}</td><td>${money(p.amount)} บาท</td><td>${p.method === 'cash' ? 'เงินสด' : 'โอนเงิน'}</td><td>${fmtDateTime(p.paid_at)}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="small muted">ไม่มีการชำระค่าปรับ</div>'}
  `, '<button class="btn btn-ghost" onclick="app.closeModal()">ปิด</button>', true);
}
