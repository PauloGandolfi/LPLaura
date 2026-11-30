import { orderPhotos, validatePhotoOrder } from './photos.js';
import { membersOf, resizeGuest, answerGuest, guestSummary } from './guests.js';
const DEFAULT_SETTINGS = { date: '2027-02-28T15:00:00-03:00', venue: 'Salão de Festas 2', address: 'Rua Presidente João Goulart, 585', mapUrl: 'https://www.google.com/maps/search/?api=1&query=Rua%20Presidente%20Jo%C3%A3o%20Goulart%2C%20585' };
const DEFAULT_PHOTOS = [
  { id: 'laura-art', url: './images/laura-princesa.png', caption: 'Nossa pequena princesa' },
  { id: 'laura-invite', url: './images/convite-laura.png', caption: 'O convite da Laura' }
];
const STORAGE_KEY = 'laura-party-v1';
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_FILE_SIZE = 20 * 1024 * 1024;
const DEFAULT_PLANNING = { venue:{name:'',capacity:'',tables:'',chairs:'',layout:'',decoration:''}, menu:[], budget:[], shopping:[], ideas:[] };
const MENU_CATEGORIES = ['Salgados','Comidas infantis/mais saudáveis','Doces/buffet','Mesa de doces','Bebidas'];
const BUDGET_CATEGORIES = ['Decoração','Descartáveis','Locação','Bolo/doces','Lembrancinhas','Entretenimento','Outros'];
const pageParams = new URLSearchParams(location.search);
const inviteToken = pageParams.get('convite');
const familyAccess = pageParams.has('familia');
const previewOnly = () => mode === 'offline';
const $ = (selector) => document.querySelector(selector);
const esc = (value = '') => String(value).replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
const safeUrl = (value) => { if (/^data:image\/(?:jpeg|png|webp);base64,/i.test(value)) return value; try { const u = new URL(value, location.href); return ['http:', 'https:', 'file:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } };
const safeShopUrl = (value) => { try { const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } };
const localRead = () => { try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || null; } catch { return null; } };
const localWrite = (data) => localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
const initialLocal = () => ({ settings: DEFAULT_SETTINGS, guests: [], gifts: [], photos: DEFAULT_PHOTOS, planning: structuredClone(DEFAULT_PLANNING) });
let mode = 'loading';
let admin = false;
let state = { settings: DEFAULT_SETTINGS, guests: [], gifts: [], photos: DEFAULT_PHOTOS, planning: structuredClone(DEFAULT_PLANNING), guest: null };
let activeTab = 'guests';
let activePlanningSection = 'overview';
let guestFilter = 'all';
let editingGuestId = null;
let editingGiftId = null;
let allPhotos = false;
let editingPlanningItem = null;
let toastTimer;

function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3400); }
async function api(action, body, adminScope = false) {
  const url = new URL('/api/data', location.origin);
  if (action) url.searchParams.set('action', action);
  if (adminScope) url.searchParams.set('scope', 'admin');
  if (inviteToken) url.searchParams.set('convite', inviteToken);
  const response = await fetch(url, body === undefined ? { credentials:'same-origin' } : { method:'POST', credentials:'same-origin', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) });
  let result; try { result = await response.json(); } catch { throw new Error('Serviço indisponível'); }
  if (!response.ok) throw new Error(result.error || 'Não foi possível concluir');
  return result;
}
function useLocal() { mode = 'local'; state = { ...initialLocal(), ...(localRead() || {}) }; state.guest = state.guests.find(g => g.id === inviteToken) || null; }
async function loadPublic() {
  try { const result = await api(); mode = 'cloud'; state = { ...state, ...result }; }
  catch { if (location.protocol === 'file:' || ['localhost', '127.0.0.1'].includes(location.hostname)) useLocal(); else { mode = 'offline'; state = { ...initialLocal(), guest:null }; } }
  renderPublic();
}
async function loadAdmin() {
  if (mode === 'local') { admin = true; renderAdmin(); return; }
  if (mode === 'offline') { admin = false; renderAdmin(); return; }
  try { const result = await api('', undefined, true); state = { ...state, ...result }; admin = true; renderAdmin(); }
  catch { admin = false; renderAdmin(); }
}
async function mutate(action, payload = {}) {
  if (mode === 'offline') throw new Error('Painel indisponível. Confira a configuração do servidor.');
  if (mode === 'cloud') { const result = await api(action, payload); state = { ...state, ...result }; if (admin) await loadAdmin(); renderPublic(); return result; }
  const data = localRead() || initialLocal();
  const id = () => crypto.randomUUID();
  switch (action) {
    case 'addGuest': data.guests.push({ id: id(), name: payload.name.trim(), adults: Number(payload.adults) || 0, children: Number(payload.children) || 0, status: 'pending' }); break;
    case 'updateGuest': { const g = data.guests.find(x => x.id === payload.id); if (!g) throw new Error('Convidado não encontrado.'); Object.assign(g, resizeGuest(g, Number(payload.adults), Number(payload.children)), { name: payload.name.trim() }); break; }
    case 'deleteGuest': data.guests = data.guests.filter(x => x.id !== payload.id); data.gifts = data.gifts.map(g => ({ ...g, reservedBy:null, reservations:giftReservations(g).filter(token => token !== payload.id) })); break;
    case 'rsvp': { const g = data.guests.find(x => x.id === inviteToken); if (!g) throw new Error('Convite não encontrado'); Object.assign(g, answerGuest(g, payload.members)); break; }
    case 'addGift': data.gifts.push({ ...payload, id: id(), reservations: [] }); break;
    case 'updateGift': { const g = data.gifts.find(x => x.id === payload.id); if (!g) throw new Error('Presente não encontrado.'); if (payload.quantity < giftCount(g)) throw new Error('A quantidade não pode ser menor que o número de unidades reservadas.'); Object.assign(g, payload); break; }
    case 'deleteGift': data.gifts = data.gifts.filter(x => x.id !== payload.id); break;
    case 'reserveGift': { const g = data.gifts.find(x => x.id === payload.id); if (!g || giftCount(g) >= (g.quantity || 1)) throw new Error('Presente indisponível'); if (!data.guests.some(x => x.id === inviteToken)) throw new Error('Abra seu convite pessoal'); g.reservations = [...new Set([...giftReservations(g), inviteToken])]; g.reservedBy = null; break; }
    case 'unreserveGift': { const g = data.gifts.find(x => x.id === payload.id); if (!g || !giftIsMine(g)) throw new Error('Reserva indisponível'); g.reservations = giftReservations(g).filter(token => token !== inviteToken); g.reservedBy = null; break; }
    case 'addPhoto': data.photos.push({ id: id(), url: payload.url.trim(), caption: payload.caption?.trim() || 'Laura' }); break;
    case 'reorderPhotos': validatePhotoOrder(data.photos, payload.ids); data.photos = orderPhotos(data.photos, payload.ids); break;
    case 'savePlanning': data.planning = payload.planning; break;
    case 'deletePhoto': data.photos = data.photos.filter(x => x.id !== payload.id); break;
    case 'settings': data.settings = payload.settings; break;
  }
  localWrite(data); state = { ...data, guest: data.guests.find(g => g.id === inviteToken) || null }; renderPublic(); if (admin) renderAdmin(); return state;
}
function formatDate(iso, options) { const date = new Date(iso); return Number.isNaN(date.getTime()) ? 'Data a definir' : new Intl.DateTimeFormat('pt-BR', { timeZone:'America/Sao_Paulo', ...options }).format(date); }
function renderCountdown() {
  const diff = Math.max(0, new Date(state.settings.date).getTime() - Date.now());
  const vals = [Math.floor(diff / 86400000), Math.floor(diff / 3600000) % 24, Math.floor(diff / 60000) % 60, Math.floor(diff / 1000) % 60];
  $('#countdown').querySelectorAll('strong').forEach((el, i) => el.textContent = String(vals[i]).padStart(2, '0'));
}
function renderPublic() {
  const s = state.settings || DEFAULT_SETTINGS;
  $('#event-date').textContent = formatDate(s.date, { day:'numeric', month:'long' }) + ' · ' + formatDate(s.date, { hour:'numeric', minute:'2-digit' });
  $('#detail-date').textContent = formatDate(s.date, { day:'numeric', month:'long', year:'numeric' });
  $('#detail-time').textContent = 'A partir das ' + formatDate(s.date, { hour:'numeric', minute:'2-digit' });
  $('#detail-venue').textContent = s.venue;
  $('#detail-address').textContent = s.address;
  $('#map-link').href = safeUrl(s.mapUrl) || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address)}`;
  renderCountdown(); renderRsvp(); renderGifts(); renderPhotos();
}
function renderRsvp() {
  const guest = state.guest;
  const controls = $('#rsvp-controls');
  if (previewOnly()) { $('#invite-message').textContent = 'As confirmações estarão disponíveis após configurar o banco de dados do site.'; controls.innerHTML = ''; $('#rsvp-note').textContent = 'Esta publicação está em modo de demonstração.'; return; }
  if (!guest) { $('#invite-message').textContent = 'Abra o link pessoal enviado pela família para confirmar sua presença.'; controls.innerHTML = ''; $('#rsvp-note').textContent = ''; return; }
  $('#invite-message').innerHTML = `<span class="guest-greeting">Olá, ${esc(guest.name)}!</span><br>Será uma alegria ter você com a gente. Pode confirmar sua presença?`;
  const members = membersOf(guest);
  controls.innerHTML = `<form id="rsvp-form"><p>Responda por cada pessoa do convite.</p>${[['adult','Adultos'],['child','Crianças']].map(([type,label]) => `<fieldset><legend>${label}</legend><div data-members="${type}">${members.filter(p => p.type === type).map((p,i) => memberRow(p,i)).join('')}</div><button type="button" class="button button-outline" data-add-member="${type}">+ Adicionar ${type === 'adult' ? 'adulto' : 'criança'}</button></fieldset>`).join('')}<button class="button button-primary" type="submit">Salvar respostas</button></form>`;
  $('#rsvp-note').textContent = 'Você pode alterar as respostas e adicionar acompanhantes. Salve para confirmar as alterações.';

}
function memberRow(person, index, added = false) {
  const label = `${person.type === 'adult' ? 'Adulto' : 'Criança'} ${index + 1}`;
  return `<div class="rsvp-person" data-member-id="${esc(person.id)}" data-member-type="${person.type}"><label>${label}<input name="person-name" aria-label="Nome de ${label}" maxlength="80" placeholder="${added ? 'Nome do acompanhante' : 'Nome (opcional)'}" value="${esc(person.name)}" ${added ? 'required' : ''}></label><label>Presença<select name="person-status" aria-label="Presença de ${label}">${[['pending','Aguardando resposta'],['yes','Confirmado'],['no','Não poderá ir']].map(([value,text]) => `<option value="${value}" ${person.status === value ? 'selected' : ''}>${text}</option>`).join('')}</select></label>${added ? '<button type="button" data-remove-member>Remover acompanhante</button>' : ''}</div>`;
}
function summaryCards(guests, status, title) {
  const counts = guestSummary(guests, status);
  return `<h4>${title}</h4><section class="guest-summary" aria-label="${title}"><div><strong>${counts.total}</strong><span>Total de pessoas</span></div><div><strong>${counts.adults}</strong><span>Adultos</span></div><div><strong>${counts.children}</strong><span>Crianças</span></div></section>`;
}
function giftReservations(gift) { return Array.isArray(gift.reservations) ? gift.reservations : gift.reservedBy ? [gift.reservedBy] : []; }
function giftCount(gift) { return gift.reservedCount ?? giftReservations(gift).length; }
function giftIsMine(gift) { return gift.reservedByMe ?? giftReservations(gift).includes(inviteToken); }
function renderGifts() {
  const list = $('#gift-list');
  if (!state.gifts?.length) { list.innerHTML = `<div class="empty-state"><span>🎁</span>A lista de presentes está sendo preparada com carinho. Volte em breve!</div>`; return; }
  list.innerHTML = state.gifts.map(g => {
    const mine = giftIsMine(g), quantity = g.quantity || 1;
    const available = Math.max(0, quantity - giftCount(g));
    const shopUrl = safeShopUrl(g.shopUrl), imageUrl = g.imageUrl ? safeUrl(g.imageUrl) : '';
    return `<article class="gift-card">${imageUrl ? `<img class="gift-image" src="${esc(imageUrl)}" alt="${esc(g.name)}" loading="lazy">` : '<div class="gift-icon" aria-hidden="true">🎁</div>'}<div class="gift-info"><strong>${esc(g.name)}</strong>${g.note ? `<small>${esc(g.note)}</small>` : ''}<small class="gift-availability">${available} de ${quantity} ${quantity === 1 ? 'unidade disponível' : 'unidades disponíveis'}${mine ? ' · Você reservou 1' : ''}</small></div><div class="gift-actions">${shopUrl ? `<a class="gift-store-link" href="${esc(shopUrl)}" target="_blank" rel="noopener noreferrer">Ver na loja ↗</a>` : ''}<button data-gift="${esc(g.id)}" ${previewOnly() || !state.guest || (!available && !mine) ? 'disabled' : ''}>${mine ? 'Desfazer reserva' : !available ? 'Esgotado' : 'Escolher'}</button></div></article>`;
  }).join('');
}
function renderPhotos() {
  const photos = state.photos?.length ? state.photos : DEFAULT_PHOTOS;
  const visible = allPhotos ? photos : photos.slice(0, 5);
  $('#photo-grid').innerHTML = visible.map(p => `<button data-photo="${esc(p.id)}" aria-label="Abrir foto: ${esc(p.caption)}"><img src="${esc(safeUrl(p.url))}" alt="${esc(p.caption)}" loading="lazy"></button>`).join('');
  $('#gallery-more').hidden = photos.length <= 5; $('#gallery-more').textContent = allPhotos ? 'Mostrar menos ↑' : 'Ver todas as fotos ↗';
}
function photoOrderPanel() {
  const photos = state.photos || [];
  if (!photos.length) return '<div class="empty-state">Nenhuma foto no álbum.</div>';
  return `<h4>Fotos publicadas</h4><p>Use as setas para definir a ordem exibida no álbum.</p><div class="photo-order-list">${photos.map((photo, index) => {
    const imageUrl = safeUrl(photo.url);
    const isDefaultCloudPhoto = mode === 'cloud' && photo.id.startsWith('laura-');
    const photoSource = photo.url.startsWith('data:') ? 'Foto salva neste navegador' : photo.url;
    return `<div class="admin-row photo-order-row">${imageUrl ? `<img class="photo-order-thumbnail" src="${esc(imageUrl)}" alt="" loading="lazy">` : ''}<div class="admin-row-text"><strong>${esc(photo.caption || 'Foto sem legenda')}</strong><small>${esc(photoSource)}</small></div><div class="photo-order-actions"><button type="button" data-move-photo="${esc(photo.id)}" data-position="${index - 1}" aria-label="Mover ${esc(photo.caption || 'foto')} para cima" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-move-photo="${esc(photo.id)}" data-position="${index + 1}" aria-label="Mover ${esc(photo.caption || 'foto')} para baixo" ${index === photos.length - 1 ? 'disabled' : ''}>↓</button>${isDefaultCloudPhoto ? '' : `<button type="button" class="danger" data-delete-photo="${esc(photo.id)}" aria-label="Excluir ${esc(photo.caption || 'foto')}">Excluir</button>`}</div></div>`;
  }).join('')}</div>`;
}
const planningData = () => ({ ...structuredClone(DEFAULT_PLANNING), ...(state.planning || {}), venue:{...DEFAULT_PLANNING.venue,...(state.planning?.venue || {})} });
const currency = value => new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(value)||0);
const itemTotal = item => (Number(item.quantity)||0) * (Number(item.unitPrice)||0);
const itemLink = item => { const url=safeShopUrl(item.link); return url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Abrir link ↗</a>` : ''; };
function planningItemRow(type,item,details) {
  const done=item.done;
  return `<article class="admin-row planner-row ${done?'is-done':''}"><div class="admin-row-text"><strong>${esc(item.name||item.title)}</strong><small>${details}</small>${item.note ? `<small>${esc(item.note)}</small>` : ''}${itemLink(item)}</div><div class="planner-actions">${type==='shopping' ? `<button type="button" data-planning-toggle="${esc(item.id)}">${done?'Reabrir':'Concluir'}</button>` : ''}<button type="button" data-planning-edit="${type}:${esc(item.id)}">Editar</button><button type="button" class="danger" data-planning-delete="${type}:${esc(item.id)}">Excluir</button></div></article>`;
}
function planningPanel() {
  const p=planningData(), v=p.venue;
  const menuTotal=p.menu.reduce((sum,item)=>sum+itemTotal(item),0);
  const budgetTotal=p.budget.reduce((sum,item)=>sum+itemTotal(item),0);
  const total=menuTotal+budgetTotal;
  const contracted=p.budget.filter(i=>i.status==='comprado'||i.status==='pago').reduce((s,i)=>s+itemTotal(i),0);
  const paid=p.budget.filter(i=>i.status==='pago').reduce((s,i)=>s+itemTotal(i),0);
  const pending=total-paid;
  const sections=[['overview','Espaço e definições'],['menu','Menu'],['budget','Orçamento'],['shopping','Compras'],['ideas','Ideias']];
  let content;
  if(activePlanningSection==='menu') content=menuPanel();
  else if(activePlanningSection==='budget') content=budgetPanel();
  else if(activePlanningSection==='shopping') content=shoppingPanel();
  else if(activePlanningSection==='ideas') content=ideasPanel();
  else content=`<h3>Espaço e definições do evento</h3><p>Organize o local, a estrutura e as decisões gerais da festa.</p><form id="venue-form" class="admin-form"><label>Salão / espaço<input name="name" maxlength="120" value="${esc(v.name)}" placeholder="Nome do salão"></label><div class="planner-fields"><label>Capacidade<input name="capacity" value="${esc(v.capacity)}" placeholder="Ex.: 80 pessoas"></label><label>Mesas<input name="tables" value="${esc(v.tables)}" placeholder="Quantidade / tipo"></label><label>Cadeiras<input name="chairs" value="${esc(v.chairs)}" placeholder="Quantidade"></label></div><label>Disposição dos espaços<textarea name="layout" maxlength="3000" placeholder="Pista, mesas, buffet, área infantil...">${esc(v.layout)}</textarea></label><label>Decoração e referências<textarea name="decoration" maxlength="3000" placeholder="Paleta, tema, referências e links...">${esc(v.decoration)}</textarea></label><button class="button button-primary">Salvar planejamento</button></form>`;
  return `<h3>Planejamento do evento</h3><p>Espaço, menu, custos, compras e ideias em um só lugar.</p><div class="event-investment"><div><span>Investimento previsto</span><strong>${currency(total)}</strong><small>Menu ${currency(menuTotal)} · Orçamento ${currency(budgetTotal)}</small></div><div><span>Contratado</span><strong>${currency(contracted)}</strong></div><div><span>Pago</span><strong>${currency(paid)}</strong></div><div><span>Pendente</span><strong>${currency(pending)}</strong></div></div><div class="planning-tabs">${sections.map(([id,label])=>`<button type="button" data-planning-section="${id}" class="${activePlanningSection===id?'active':''}">${label}</button>`).join('')}</div><div class="planning-section">${content}</div>`;
}
function menuPanel() {
  const p=planningData(), current=editingPlanningItem?.type==='menu' ? p.menu.find(item=>item.id===editingPlanningItem.id) : null;
  const total=p.menu.reduce((sum,item)=>sum+itemTotal(item),0);
  return `<h3>Menu</h3><p>Cadastre itens por categoria. Os valores são calculados pela quantidade e pelo preço unitário.</p><form id="menu-form" class="admin-form"><input type="hidden" name="id" value="${esc(current?.id||'')}"><label>Categoria<select name="category">${MENU_CATEGORIES.map(c=>`<option ${current?.category===c?'selected':''}>${esc(c)}</option>`).join('')}</select></label><label>Item<input name="name" required maxlength="140" value="${esc(current?.name||'')}" placeholder="Nome do item"></label><div class="planner-fields"><label>Quantidade<input name="quantity" type="number" min="0.01" step="any" required value="${current?.quantity??1}"></label><label>Unidade<input name="unit" required maxlength="40" value="${esc(current?.unit||'unidade')}" placeholder="kg, cento, pacote..."></label><label>Valor unitário (R$)<input name="unitPrice" type="number" min="0" step="0.01" required value="${current?.unitPrice??0}"></label></div><label>Link (opcional)<input name="link" type="url" value="${esc(current?.link||'')}" placeholder="https://..."></label><label>Observação<textarea name="note" maxlength="500">${esc(current?.note||'')}</textarea></label><button class="button button-primary">${current?'Salvar item':'Adicionar ao menu'}</button>${current?'<button type="button" class="button button-outline" data-planning-cancel>Cancelar edição</button>':''}</form><div class="planner-total"><span>Total do menu</span><strong>${currency(total)}</strong></div>${MENU_CATEGORIES.map(category=>{const items=p.menu.filter(i=>i.category===category);const subtotal=items.reduce((sum,i)=>sum+itemTotal(i),0);return `<section class="planner-group"><div class="planner-group-head"><h4>${esc(category)}</h4><strong>${currency(subtotal)}</strong></div>${items.length?items.map(i=>planningItemRow('menu',i,`${i.quantity} ${esc(i.unit)} × ${currency(i.unitPrice)} = ${currency(itemTotal(i))}`)).join(''):'<p class="admin-hint">Nenhum item cadastrado.</p>'}</section>`}).join('')}`;
}
function budgetPanel() {
  const p=planningData(), current=editingPlanningItem?.type==='budget' ? p.budget.find(item=>item.id===editingPlanningItem.id) : null;
  const totals={estimated:p.budget.reduce((s,i)=>s+itemTotal(i),0),contracted:p.budget.filter(i=>i.status==='comprado'||i.status==='pago').reduce((s,i)=>s+itemTotal(i),0),paid:p.budget.filter(i=>i.status==='pago').reduce((s,i)=>s+itemTotal(i),0),pending:p.budget.filter(i=>i.status!=='pago').reduce((s,i)=>s+itemTotal(i),0)};
  return `<h3>Orçamento</h3><p>Acompanhe custos cotados, contratados e pagos.</p><div class="budget-summary"><div><span>Total estimado</span><strong>${currency(totals.estimated)}</strong></div><div><span>Total contratado</span><strong>${currency(totals.contracted)}</strong></div><div><span>Total pago</span><strong>${currency(totals.paid)}</strong></div><div><span>Total pendente</span><strong>${currency(totals.pending)}</strong></div></div><form id="budget-form" class="admin-form"><input type="hidden" name="id" value="${esc(current?.id||'')}"><label>Categoria<select name="category">${BUDGET_CATEGORIES.map(c=>`<option ${current?.category===c?'selected':''}>${esc(c)}</option>`).join('')}</select></label><label>Custo<input name="name" required maxlength="140" value="${esc(current?.name||'')}" placeholder="Ex.: aluguel de brinquedos"></label><div class="planner-fields"><label>Quantidade<input name="quantity" type="number" min="0.01" step="any" required value="${current?.quantity??1}"></label><label>Valor unitário (R$)<input name="unitPrice" type="number" min="0" step="0.01" required value="${current?.unitPrice??0}"></label><label>Status<select name="status">${[['cotando','Cotando'],['comprado','Comprado'],['pago','Pago']].map(([value,label])=>`<option value="${value}" ${current?.status===value?'selected':''}>${label}</option>`).join('')}</select></label></div><label>Link (opcional)<input name="link" type="url" value="${esc(current?.link||'')}" placeholder="https://..."></label><label>Observação<textarea name="note" maxlength="500">${esc(current?.note||'')}</textarea></label><button class="button button-primary">${current?'Salvar custo':'Adicionar custo'}</button>${current?'<button type="button" class="button button-outline" data-planning-cancel>Cancelar edição</button>':''}</form>${p.budget.length?p.budget.map(i=>planningItemRow('budget',i,`${esc(i.category)} · ${i.quantity} × ${currency(i.unitPrice)} = <strong>${currency(itemTotal(i))}</strong> · ${({cotando:'Cotando',comprado:'Comprado',pago:'Pago'})[i.status]||'Cotando'}`)).join(''):'<div class="empty-state">Nenhum custo cadastrado.</div>'}`;
}
function shoppingPanel() {
  const p=planningData(), current=editingPlanningItem?.type==='shopping' ? p.shopping.find(item=>item.id===editingPlanningItem.id) : null;
  return `<h3>Compras</h3><p>Uma checklist compartilhada dos itens que ainda precisamos comprar.</p><form id="shopping-form" class="admin-form"><input type="hidden" name="id" value="${esc(current?.id||'')}"><label>Item<input name="name" required maxlength="140" value="${esc(current?.name||'')}" placeholder="O que precisamos comprar?"></label><label>Link do produto (opcional)<input name="link" type="url" value="${esc(current?.link||'')}" placeholder="https://..."></label><label>Observação<textarea name="note" maxlength="500">${esc(current?.note||'')}</textarea></label><button class="button button-primary">${current?'Salvar item':'Adicionar à lista'}</button>${current?'<button type="button" class="button button-outline" data-planning-cancel>Cancelar edição</button>':''}</form>${p.shopping.length?p.shopping.map(i=>planningItemRow('shopping',i,i.done?'Concluído':'Pendente')).join(''):'<div class="empty-state">Sua lista de compras está vazia.</div>'}`;
}
function ideasPanel() {
  const p=planningData(), current=editingPlanningItem?.type==='ideas' ? p.ideas.find(item=>item.id===editingPlanningItem.id) : null;
  return `<h3>Ideias e referências</h3><p>Guarde inspirações, links e decisões que ainda estão em aberto.</p><form id="idea-form" class="admin-form"><input type="hidden" name="id" value="${esc(current?.id||'')}"><label>Ideia / referência<input name="name" required maxlength="140" value="${esc(current?.name||current?.title||'')}" placeholder="Ex.: painel de balões"></label><label>Link (opcional)<input name="link" type="url" value="${esc(current?.link||'')}" placeholder="https://..."></label><label>Observação<textarea name="note" maxlength="500">${esc(current?.note||'')}</textarea></label><button class="button button-primary">${current?'Salvar referência':'Guardar ideia'}</button>${current?'<button type="button" class="button button-outline" data-planning-cancel>Cancelar edição</button>':''}</form>${p.ideas.length?p.ideas.map(i=>planningItemRow('ideas',i,'Ideia em aberto')).join(''):'<div class="empty-state">Nenhuma ideia guardada por enquanto.</div>'}`;
}
function prepareImage(file) {
  return new Promise((resolve, reject) => {
    if (!file || !ALLOWED_IMAGE_TYPES.has(file.type)) return reject(new Error('Escolha uma imagem JPEG, PNG ou WebP.'));
    if (file.size > MAX_IMAGE_FILE_SIZE) return reject(new Error('A imagem deve ter no máximo 20 MB.'));
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const max = 1600;
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', .82);
        URL.revokeObjectURL(objectUrl);
        if (dataUrl.length > 3_500_000) return reject(new Error('A foto ficou grande demais. Escolha outra imagem.'));
        resolve(dataUrl);
      } catch { URL.revokeObjectURL(objectUrl); reject(new Error('Não foi possível preparar a foto.')); }
    };
    img.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('Formato de imagem não suportado neste navegador.')); };
    img.src = objectUrl;
  });
}
async function uploadGiftImage(file) {
  const dataUrl = await prepareImage(file);
  if (mode === 'local') return dataUrl;
  const response = await fetch('/api/upload', { method:'POST', credentials:'same-origin', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ image:dataUrl.split(',')[1], purpose:'gift' }) });
  let result;
  try { result = await response.json(); } catch { throw new Error('Não foi possível enviar a foto. Tente uma imagem menor.'); }
  if (!response.ok || !result.imageUrl) throw new Error(result.error || 'Falha no envio da foto.');
  return result.imageUrl;
}
async function uploadPhoto(file, caption) {
  const dataUrl = await prepareImage(file);
  if (mode === 'local') return mutate('addPhoto', { url:dataUrl, caption });
  const response = await fetch('/api/upload', { method:'POST', credentials:'same-origin', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ image:dataUrl.split(',')[1], caption }) });
  let result;
  try { result = await response.json(); }
  catch {
    if (response.status === 413) throw new Error('A imagem ficou grande demais para enviar. Escolha uma imagem menor.');
    throw new Error('Não foi possível concluir o envio. Verifique sua conexão e tente novamente.');
  }
  if (!response.ok) throw new Error(result.error || 'Falha no envio da foto.');
  if (!result.photo?.id || !result.photo?.url) throw new Error('A foto foi enviada, mas o servidor não confirmou o salvamento.');
  state.photos = [...(state.photos || []), result.photo];
  renderPublic();
  if (admin) renderAdmin();
  return result;
}
function renderAdmin() {
  const box = $('#admin-content');
  if (mode === 'offline') { box.innerHTML = '<div class="admin-banner">O painel está indisponível. Configure as variáveis do Redis e de acesso na Vercel e faça um novo deploy.</div>'; return; }
  if (!admin) { box.innerHTML = `<div class="login-box"><h3>Bem-vindo à área da família</h3><p class="admin-hint">Entre com seu usuário e senha para editar o convite.</p><form id="login-form" class="admin-form"><label>Usuário<input name="username" required autocomplete="username" autocapitalize="none" spellcheck="false"></label><label>Senha<input type="password" name="password" required autocomplete="current-password"></label><button class="button button-primary">Entrar</button></form></div>`; return; }
  const tabs = [['guests','Convidados'],['gifts','Presentes'],['photos','Álbum'],['settings','Evento'],['planning','Planejamento']];
  box.innerHTML = `${mode === 'local' ? '<div class="admin-banner">Modo local: as alterações ficam apenas neste navegador. Para compartilhar dados entre convidados, configure o banco no deploy.</div>' : '<div class="admin-banner success">Dados compartilhados estão ativos.</div>'}<div class="admin-tabs">${tabs.map(([id,label]) => `<button data-tab="${id}" class="${activeTab === id ? 'active' : ''}">${label}</button>`).join('')}</div><div class="admin-panel">${adminPanel()}</div><div class="admin-toolbar"><span class="admin-hint">${mode === 'local' ? 'Prévia local' : 'Painel protegido'}</span>${mode === 'cloud' ? '<button id="admin-logout">Sair</button>' : ''}</div>`;
}
function adminPanel() {
  if (activeTab === 'planning') return planningPanel();
  if (activeTab === 'guests') {
    const guests = [...(state.guests || [])].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));
    const filtered = guests.filter(g => guestFilter === 'all' || (guestFilter === 'adults' ? Number(g.adults ?? 1) > 0 : Number(g.children) > 0));
    const editingGuest = guests.find(g => g.id === editingGuestId);
    return `<h3>Lista de convidados</h3><p>Informe quantos adultos e crianças estão incluídos em cada convite.</p><form id="guest-form" class="admin-form"><input type="hidden" name="id" value="${esc(editingGuest?.id || '')}"><label>Nome do convidado<input name="name" required maxlength="80" placeholder="Ex.: Maria e família" value="${esc(editingGuest?.name || '')}"></label><div class="guest-count-fields"><label>Adultos<input type="number" name="adults" min="0" max="99" value="${editingGuest?.adults ?? 1}" required></label><label>Crianças<input type="number" name="children" min="0" max="99" value="${editingGuest?.children ?? 0}" required></label></div><button class="button button-primary">${editingGuest ? 'Salvar alterações' : '+ Adicionar convidado'}</button>${editingGuest ? '<button type="button" class="button button-outline" data-cancel-guest-edit>Cancelar edição</button>' : ''}</form>${summaryCards(guests, null, 'Total de convidados')}${summaryCards(guests, 'yes', 'Confirmados')}${summaryCards(guests, 'no', 'Recusados')}<div class="guest-filters" role="group" aria-label="Filtrar convidados">${[['all','Todos'],['adults','Adultos'],['children','Crianças']].map(([filter,label]) => `<button type="button" data-guest-filter="${filter}" class="${guestFilter === filter ? 'active' : ''}">${label}</button>`).join('')}</div>${filtered.length ? filtered.map(g => { const a = Number(g.adults ?? 1) || 0; const c = Number(g.children) || 0; return `<div class="admin-row ${g.status === 'yes' ? 'guest-confirmed' : ''}"><div class="admin-row-text"><strong>${esc(g.name)}</strong><small>${a} ${a === 1 ? 'adulto' : 'adultos'} · ${c} ${c === 1 ? 'criança' : 'crianças'} · ${g.status === 'yes' ? '✓ Confirmou presença' : g.status === 'no' ? '✕ Não poderá ir' : g.status === 'mixed' ? 'Respostas individuais' : 'Aguardando resposta'}</small><small>${guestSummary([g], 'yes').total} confirmados · ${guestSummary([g], 'no').total} recusados · ${guestSummary([g], 'pending').total} aguardando</small><small>${membersOf(g).filter(p => p.name).map(p => esc(p.name) + ' (' + (p.type === 'adult' ? 'adulto' : 'criança') + ': ' + ({yes:'confirmado',no:'recusado',pending:'aguardando'}[p.status]) + ')').join(' · ')}</small></div><button data-edit-guest="${esc(g.id)}">Editar</button><button data-copy="${esc(g.id)}">Copiar link</button><button class="danger" data-delete-guest="${esc(g.id)}" aria-label="Excluir ${esc(g.name)}">×</button></div>`; }).join('') : '<div class="empty-state">Nenhum convidado nesta categoria.</div>'}`;
  }
  if (activeTab === 'gifts') {
    const editing = state.gifts.find(g => g.id === editingGiftId);
    return `<h3>Lista de presentes</h3><p>Cada convite pode reservar uma unidade de cada presente.</p><form id="gift-form" class="admin-form"><input type="hidden" name="id" value="${esc(editing?.id || '')}"><label>Presente<input name="name" required maxlength="100" placeholder="Ex.: Livros infantis" value="${esc(editing?.name || '')}"></label><label>Quantidade<input type="number" name="quantity" min="${Math.max(1, editing ? giftCount(editing) : 0)}" max="999" step="1" required value="${editing?.quantity || 1}"></label><label>Detalhes (opcional)<input name="note" maxlength="180" placeholder="Tamanho, cor ou sugestão" value="${esc(editing?.note || '')}"></label><label>Link da loja (opcional)<input type="url" name="shopUrl" maxlength="1000" placeholder="https://loja.com/produto" value="${esc(editing?.shopUrl || '')}"></label>${editing?.imageUrl ? `<img class="gift-edit-image" src="${esc(safeUrl(editing.imageUrl))}" alt="Foto atual do presente"><label><input type="checkbox" name="removeImage"> Remover foto atual</label>` : ''}<label>${editing?.imageUrl ? 'Trocar foto' : 'Foto do presente'} (opcional)<input type="file" name="file" accept="image/jpeg,image/png,image/webp"></label><small class="admin-hint">JPEG, PNG ou WebP de até 20 MB.</small><button type="submit" class="button button-primary">${editing ? 'Salvar alterações' : '+ Adicionar presente'}</button>${editing ? '<button type="button" class="button button-outline" data-cancel-gift-edit>Cancelar edição</button>' : ''}</form>${state.gifts.length ? state.gifts.map(g => `<div class="admin-row admin-gift-row">${g.imageUrl ? `<img class="gift-edit-image" src="${esc(safeUrl(g.imageUrl))}" alt="${esc(g.name)}" loading="lazy">` : ''}<div class="admin-row-text"><strong>${esc(g.name)}</strong><small>${esc(g.note || '')}</small><small>${giftCount(g)} de ${g.quantity || 1} unidades reservadas</small></div><div class="gift-actions"><button data-edit-gift="${esc(g.id)}">Editar</button><button class="danger" data-delete-gift="${esc(g.id)}">Excluir</button></div></div>`).join('') : '<div class="empty-state">A lista está vazia.</div>'}`;
  }
  if (activeTab === 'photos') return `<h3>Álbum de fotos</h3><p>Escolha uma imagem JPEG, PNG ou WebP de até 20 MB. Ela será preparada e publicada no álbum.</p><form id="photo-form" class="admin-form"><label>Foto<input type="file" name="file" accept="image/jpeg,image/png,image/webp" required></label><label>Legenda<input name="caption" maxlength="100" placeholder="Um momento especial"></label><button class="button button-primary">+ Publicar foto</button></form><details class="advanced-photo"><summary>Adicionar por link</summary><form id="photo-link-form" class="admin-form"><label>Endereço da imagem<input name="url" required placeholder="https://... ou ./images/foto.jpg"></label><label>Legenda<input name="caption" maxlength="100" placeholder="Um momento especial"></label><button class="button button-outline">Adicionar link</button></form></details>${photoOrderPanel()}`;
  const s = state.settings; const localDate = new Date(s.date); const dateValue = Number.isNaN(localDate.getTime()) ? '' : new Intl.DateTimeFormat('sv-SE', { timeZone:'America/Sao_Paulo', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }).format(localDate).replace(' ', 'T');
  return `<h3>Informações da festa</h3><p>Confira a data e o endereço antes de enviar os convites.</p><form id="settings-form" class="admin-form"><label>Data e horário<input type="datetime-local" name="date" value="${esc(dateValue)}" required></label><label>Nome do local<input name="venue" value="${esc(s.venue)}" required></label><label>Endereço<input name="address" value="${esc(s.address)}" required></label><label>Link do mapa (opcional)<input name="mapUrl" value="${esc(s.mapUrl)}"></label><button class="button button-primary">Salvar evento</button></form>`;
}

document.addEventListener('click', async event => {
  const target = event.target.closest('button'); if (!target) return;
  try {
    if (target.id === 'admin-open') { location.href='?familia'; }
    else if (target.dataset.tab) { activeTab = target.dataset.tab; renderAdmin(); }
    else if (target.dataset.planningSection) { activePlanningSection=target.dataset.planningSection; renderAdmin(); }
    else if (target.dataset.planningEdit) {
      const [type,id]=target.dataset.planningEdit.split(':');
      if (!['menu','budget','shopping','ideas'].includes(type)) return;
      if (!planningData()[type].some(item=>item.id===id)) throw new Error('Este item não está mais disponível. Atualize a página e tente novamente.');
      editingPlanningItem={type,id}; activeTab='planning'; activePlanningSection=type; renderAdmin();
      const formId={menu:'menu-form',budget:'budget-form',shopping:'shopping-form',ideas:'idea-form'}[type];
      const form=document.getElementById(formId);
      form?.scrollIntoView({behavior:'smooth',block:'center'});
      form?.elements.namedItem('name')?.focus({preventScroll:true});
    }
    else if (target.dataset.planningDelete) { const [type,id]=target.dataset.planningDelete.split(':'); if(confirm('Excluir este item?')) { const planning=planningData(); planning[type]=planning[type].filter(item=>item.id!==id); await mutate('savePlanning',{planning}); toast('Item excluído.'); } }
    else if (target.dataset.planningToggle) { const planning=planningData(); const item=planning.shopping.find(row=>row.id===target.dataset.planningToggle); if(item) { item.done=!item.done; await mutate('savePlanning',{planning}); } }
    else if (target.hasAttribute('data-planning-cancel')) { editingPlanningItem=null; renderAdmin(); }
    else if (target.dataset.guestFilter) { guestFilter = target.dataset.guestFilter; renderAdmin(); }
    else if (target.dataset.editGuest) { editingGuestId = target.dataset.editGuest; renderAdmin(); $('#guest-form [name="name"]').focus(); }
    else if (target.hasAttribute('data-cancel-guest-edit')) { editingGuestId = null; renderAdmin(); }
    else if (target.dataset.addMember) { const type = target.dataset.addMember; const list = document.querySelector(`[data-members="${type}"]`); if (list.children.length >= 99) throw new Error('Limite de 99 pessoas por categoria.'); list.insertAdjacentHTML('beforeend', memberRow({id:crypto.randomUUID(),type,name:'',status:'pending'}, list.children.length, true)); list.lastElementChild.querySelector('input').focus(); }
    else if (target.hasAttribute('data-remove-member')) { target.closest('.rsvp-person').remove(); }
    else if (target.dataset.editGift) { editingGiftId = target.dataset.editGift; renderAdmin(); $('#gift-form [name="name"]').focus(); }
    else if (target.hasAttribute('data-cancel-gift-edit')) { editingGiftId = null; renderAdmin(); }
    else if (target.dataset.gift) { const gift = state.gifts.find(g => g.id === target.dataset.gift); await mutate(giftIsMine(gift) ? 'unreserveGift' : 'reserveGift', { id:gift.id }); toast(giftIsMine(gift) ? 'Reserva desfeita.' : 'Presente reservado! Obrigado ♡'); }
    else if (target.dataset.photo) { const photo = state.photos.find(p => p.id === target.dataset.photo); if (photo) { $('#lightbox-image').src = safeUrl(photo.url); $('#lightbox-image').alt = photo.caption; $('#lightbox-caption').textContent = photo.caption; $('#lightbox').showModal(); } }
    else if (target.id === 'lightbox-close') $('#lightbox').close();
    else if (target.id === 'gallery-more') { allPhotos = !allPhotos; renderPhotos(); }
    else if (target.dataset.copy) { const url = new URL(location.href); url.search = ''; url.hash = ''; url.searchParams.set('convite', target.dataset.copy); await navigator.clipboard.writeText(url.href); toast('Link copiado!'); }
    else if (target.dataset.deleteGuest) { if (confirm('Excluir este convidado e suas reservas?')) { await mutate('deleteGuest',{ id:target.dataset.deleteGuest }); toast('Convidado excluído.'); } }
    else if (target.dataset.deleteGift) { if (confirm('Excluir este presente?')) { await mutate('deleteGift',{ id:target.dataset.deleteGift }); toast('Presente excluído.'); } }
    else if (target.dataset.movePhoto) { const ids=state.photos.map(p=>p.id); const from=ids.indexOf(target.dataset.movePhoto); const to=Number(target.dataset.position); if(from<0 || to<0 || to>=ids.length) return; ids.splice(to,0,ids.splice(from,1)[0]); document.querySelectorAll('[data-move-photo]').forEach(button=>button.disabled=true); try { await mutate('reorderPhotos',{ids}); toast('Ordem das fotos salva!'); } finally { renderAdmin(); } }
    else if (target.dataset.deletePhoto) { if (confirm('Excluir esta foto do álbum?')) { await mutate('deletePhoto',{ id:target.dataset.deletePhoto }); toast('Foto excluída.'); } }
    else if (target.id === 'admin-logout') { if (mode === 'cloud') await api('logout',{}); admin = false; renderAdmin(); }
  } catch (error) { toast(error.message || 'Algo deu errado. Tente novamente.'); }
});
document.addEventListener('submit', async event => {
  event.preventDefault(); const form = event.target;
  // Campos com name="id" podem sobrescrever a propriedade form.id.
  const formId = form.getAttribute('id');
  const data = Object.fromEntries(new FormData(form));
  try {
    if (formId === 'rsvp-form') { const members = [...form.querySelectorAll('[data-member-id]')].map(row => ({ id:row.dataset.memberId, type:row.dataset.memberType, name:row.querySelector('input').value, status:row.querySelector('select').value })); const button = form.querySelector('[type="submit"]'); button.disabled = true; try { await mutate('rsvp', { members }); toast('Respostas salvas com carinho!'); } finally { button.disabled = false; } }
    else if (formId === 'login-form') { await api('login',{ username:data.username.trim(), password:data.password }); await loadAdmin(); toast('Bem-vinda!'); }
    else if (formId === 'venue-form') { const planning=planningData(); planning.venue={name:data.name.trim(),capacity:data.capacity.trim(),tables:data.tables.trim(),chairs:data.chairs.trim(),layout:data.layout.trim(),decoration:data.decoration.trim()}; await mutate('savePlanning',{planning}); toast('Planejamento salvo!'); }
    else if (['menu-form','budget-form','shopping-form','idea-form'].includes(formId)) {
      const kind={ 'menu-form':'menu','budget-form':'budget','shopping-form':'shopping','idea-form':'ideas' }[formId];
      const planning=planningData(), id=data.id || crypto.randomUUID(), link=data.link.trim();
      if(link && !safeShopUrl(link)) throw new Error('Informe um link válido (http ou https).');
      let item={id,name:data.name.trim(),link,note:data.note.trim()};
      if(kind==='menu') { const quantity=Number(data.quantity),unitPrice=Number(data.unitPrice); if(!item.name || !Number.isFinite(quantity) || quantity<=0 || !Number.isFinite(unitPrice) || unitPrice<0) throw new Error('Confira o item, a quantidade e o valor unitário.'); item={...item,category:data.category,quantity,unit:data.unit.trim(),unitPrice}; }
      if(kind==='budget') { const quantity=Number(data.quantity),unitPrice=Number(data.unitPrice); if(!item.name || !Number.isFinite(quantity) || quantity<=0 || !Number.isFinite(unitPrice) || unitPrice<0) throw new Error('Confira o custo, a quantidade e o valor unitário.'); item={...item,category:data.category,quantity,unitPrice,status:data.status}; }
      if(kind==='shopping' && !item.name) throw new Error('Informe o item da lista.');
      if(kind==='ideas' && !item.name) throw new Error('Informe a ideia ou referência.');
      const itemIndex=planning[kind].findIndex(row=>row.id===id);
      if(data.id && itemIndex<0) throw new Error('Este item não está mais disponível. Atualize a página e tente novamente.');
      if(itemIndex>=0) planning[kind][itemIndex]={...planning[kind][itemIndex],...item}; else planning[kind].push(item);
      await mutate('savePlanning',{planning}); editingPlanningItem=null; renderAdmin(); toast('Alterações salvas!');
    }
    else if (formId === 'guest-form') { const adults=Number(data.adults), children=Number(data.children); if (adults + children < 1) throw new Error('Informe pelo menos um adulto ou uma criança.'); if (data.id) { await mutate('updateGuest',{ id:data.id, name:data.name, adults, children }); editingGuestId = null; renderAdmin(); toast('Convidado atualizado!'); } else { await mutate('addGuest',{ name:data.name, adults, children }); toast('Convidado adicionado!'); } }
    else if (formId === 'gift-form') {
      const shopUrl = data.shopUrl.trim(), quantity = Number(data.quantity);
      if (shopUrl && !safeShopUrl(shopUrl)) throw new Error('Informe um link de loja válido (http ou https).');
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) throw new Error('Informe uma quantidade de 1 a 999.');
      const current = state.gifts.find(g => g.id === data.id);
      if (current && quantity < giftCount(current)) throw new Error('A quantidade não pode ser menor que o número de unidades reservadas.');
      const button = form.querySelector('button[type="submit"]');
      if (button.disabled) return;
      button.disabled = true; button.textContent = 'Salvando...';
      let imageUrl = data.removeImage ? '' : current?.imageUrl || '';
      const file = form.elements.namedItem('file').files[0];
      if (file) imageUrl = await uploadGiftImage(file);
      await mutate(data.id ? 'updateGift' : 'addGift', { id:data.id, name:data.name.trim(), note:data.note.trim(), shopUrl, quantity, imageUrl });
      editingGiftId = null; renderAdmin(); renderPublic();
      toast(data.id ? 'Presente atualizado!' : 'Presente adicionado!');
    }
    else if (formId === 'photo-form') { const button=form.querySelector('button'); button.disabled=true; button.textContent='Enviando foto...'; await uploadPhoto(form.elements.file.files[0], data.caption?.trim() || 'Laura'); toast('Foto publicada no álbum!'); }
    else if (formId === 'photo-link-form') { if (!safeUrl(data.url)) throw new Error('Use uma URL de imagem válida.'); await mutate('addPhoto',{ url:data.url, caption:data.caption }); toast('Foto adicionada!'); }
    else if (formId === 'settings-form') { const settings = { date: `${data.date}:00-03:00`, venue:data.venue.trim(), address:data.address.trim(), mapUrl:data.mapUrl.trim() }; await mutate('settings',{ settings }); toast('Informações atualizadas!'); }
  } catch (error) { toast(error.message || 'Não foi possível salvar.'); const button=form.querySelector('button'); if (button) { button.disabled=false; if (formId === 'photo-form') button.textContent='+ Publicar foto'; if (formId === 'gift-form') button.textContent=data.id ? 'Salvar alterações' : '+ Adicionar presente'; } }
});
if (familyAccess) {
  $('#app').hidden = true;
  $('#family-workspace').hidden = false;
}
loadPublic().then(async () => {
  if (familyAccess) {
    await loadAdmin();
  }
});
setInterval(renderCountdown, 1000);
