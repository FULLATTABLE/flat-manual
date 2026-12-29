/**
 * 材料一覧（仕入れ値）とレシピの原価。
 * 仕入れ値は社外秘なので materials シートだけに置き、管理者・店舗責任者にだけ返す（ADMIN_ACTIONS からしか呼ばない）。
 */
/* === 原価計算ここから（gas/原価.gs と docs/cost.js で同じ中身にする） === */
var CostCore = {
  /** 数字にする。全角・カンマ・円記号は読む。空や「少々」などは null */
  num: function (v) {
    if (v === '' || v === null || v === undefined) return null;
    var n = Number(String(v).normalize('NFKC').replace(/[,\s¥円]/g, '') || NaN);
    return isFinite(n) && n >= 0 ? n : null;
  },
  unit: function (u) {
    u = String(u || '').normalize('NFKC').trim().toLowerCase();
    return u === 'グラム' ? 'g' : u === 'キロ' || u === 'k' ? 'kg' : u === 'cc' ? 'ml' : u;
  },
  /**
   * 材料1行の原価。
   * ctx.mat(id)：材料、ctx.rec(id)：{ perG, missing }（生地などのレシピを材料として使うとき。matId は「r:レシピのID」）
   * 計算できないときは why に理由が入る
   */
  line: function (g, ctx) {
    var q = this.num(g.amount), id = String(g.matId || ''), u = this.unit(g.unit);
    var no = function (why, grams) { return { cost: null, grams: grams || 0, why: why }; };
    if (!id) return no('一覧から未選択');
    var isRec = id.indexOf('r:') === 0, m = isRec ? ctx.rec(id.slice(2)) : ctx.mat(id);
    if (!m) return no('一覧にありません');
    if (q === null) return no('分量が数字ではありません');
    var base = isRec ? 'g' : this.unit(m.unit || 'g'), k = null;
    if (u === base) k = 1;
    else if (u === 'kg' && base === 'g') k = 1000;
    else if (!isRec && u && u === this.unit(m.altName) && this.num(m.altQty) > 0) k = this.num(m.altQty);
    if (k === null) return no('単位「' + (g.unit || 'なし') + '」を' + base + 'に直せません');
    var grams = base === 'g' ? q * k : 0;
    if (isRec) return m.perG === null ? no('重さが分かりません', grams) : { cost: m.perG * q * k, grams: grams, why: m.missing ? '中の材料に不足あり' : '' };
    var price = this.num(m.price), pack = this.num(m.pack);
    if (price === null || !(pack > 0)) return no('仕入れ値が未入力', grams);
    return { cost: price / pack * q * k, grams: grams, why: '' };
  },
  /** レシピ全体。each：1個あたり、perG：1gあたり、rate：原価率（%） */
  recipe: function (r, ctx) {
    var self = this, total = 0, grams = 0, missing = 0;
    (r.ingredients || []).forEach(function (g) {
      if (!g.name && !g.matId) return;
      var x = self.line(g, ctx);
      total += x.cost || 0; grams += x.grams; if (x.why) missing++;
    });
    var y = this.num(r.yieldQty), yu = this.unit(r.yieldUnit);
    var weight = y > 0 && yu === 'g' ? y : y > 0 && yu === 'kg' ? y * 1000 : grams;
    var byWeight = yu === 'g' || yu === 'kg';
    var each = y > 0 && !byWeight ? total / y : null, price = this.num(r.price);
    return { total: total, grams: weight, missing: missing, perG: weight > 0 ? total / weight : null, each: each,
      rate: each !== null && price > 0 ? each / price * 100 : null };
  }
};
/* === 原価計算ここまで === */

function materialRows_() {
  return readAll_('materials').filter(r => r.id && r.name);
}

function materialOut_(r) {
  const n = v => { const x = CostCore.num(v); return x === null ? '' : x; };
  return { id: String(r.id), name: String(r.name), cat: String(r.cat || ''), maker: String(r.maker || ''), vendor: String(r.vendor || ''),
    unit: String(r.unit || 'g'), pack: n(r.pack), price: n(r.price), altName: String(r.altName || ''), altQty: n(r.altQty), note: String(r.note || '') };
}

/** 材料一覧と、材料として使えるレシピ（生地・仕込み品）の1gあたり原価 */
function materialsList_(actor) {
  const items = materialRows_().map(materialOut_);
  const mats = {};
  items.forEach(x => { mats[x.id] = x; });
  const lines = {};
  readAll_('ingredients').forEach(r => {
    const k = String(r.manualId);
    (lines[k] = lines[k] || []).push({ name: r.name, amount: r.amount, unit: r.unit, matId: String(r.matId || '') });
  });
  const manuals = {};
  readAll_('manuals').filter(m => m.id && m.type === 'recipe').forEach(m => { manuals[String(m.id)] = m; });
  const memo = {};
  // uses：中で使っているレシピ（孫まで）。自分の中に自分を入れないために画面で使う
  const calc = (id, path) => {
    if (memo[id]) return memo[id];
    const m = manuals[id];
    if (!m || path.indexOf(id) >= 0) return null;
    const uses = [], next = path.concat(id);
    const c = CostCore.recipe({ ingredients: lines[id] || [], yieldQty: m.yieldQty, yieldUnit: m.yieldUnit }, {
      mat: x => mats[x],
      rec: x => { const r = calc(x, next); [x].concat(r ? r.uses : []).forEach(u => { if (uses.indexOf(u) < 0) uses.push(u); }); return r; }
    });
    const out = { perG: c.perG, missing: c.missing, uses: uses };
    if (!path.length) memo[id] = out; // 途中（循環しているかもしれない）の結果は覚えない
    return out;
  };
  const recipes = Object.keys(manuals).filter(id => canManage_(actor, manuals[id].store) && (lines[id] || []).length).map(id => {
    const c = calc(id, []);
    return { id: id, title: String(manuals[id].title || ''), store: normStore_(manuals[id].store), perG: c.perG, missing: c.missing, uses: c.uses };
  });
  return { items: items, recipes: recipes };
}

const materialKey_ = s => String(s || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/** 画面から来た値をシートに書ける形にする（「=」で始まる文字が式にならないように取る） */
function materialClean_(x) {
  const t = (v, n) => String(v === undefined || v === null ? '' : v).replace(/^[=+@\s]+/, '').trim().slice(0, n || 60);
  const num = (v, label) => {
    if (v === '' || v === undefined || v === null) return '';
    const n = CostCore.num(v);
    if (n === null) throw new Error(label + 'は数字で入れてください：' + v);
    return n;
  };
  const o = { name: t(x.name), cat: t(x.cat), maker: t(x.maker), vendor: t(x.vendor), unit: t(x.unit, 10) || 'g', pack: num(x.pack, '入数'),
    price: num(x.price, '仕入れ値'), altName: t(x.altName, 10), altQty: num(x.altQty, '1つあたりの量'), note: t(x.note, 200) };
  if (!o.name) throw new Error('材料名を入れてください');
  return o;
}

function saveMaterial_(x, actor) {
  const o = materialClean_(x || {});
  return withLock_(() => {
    const sh = sheet_('materials');
    const rows = readAll_('materials');
    if (rows.some(r => r.id && String(r.id) !== String(x.id || '') && materialKey_(r.name) === materialKey_(o.name))) throw new Error('同じ名前の材料がすでにあります');
    const i = x.id ? rows.findIndex(r => String(r.id) === String(x.id)) : -1;
    if (x.id && i < 0) throw new Error('材料が見つかりません（ほかの人が削除したかもしれません）');
    const rec = Object.assign(o, { id: x.id || 'm' + Utilities.getUuid().slice(0, 8), updatedAt: new Date().toISOString(), updatedBy: actor.name });
    const row = rowFrom_('materials', rec);
    if (i >= 0) sh.getRange(i + 2, 1, 1, row.length).setValues([row]);
    else sh.appendRow(row);
    return materialOut_(rec);
  });
}

/** まとめて取り込む：同じ名前は書き換え、なければ足す */
function importMaterials_(list, actor) {
  list = (list || []).slice(0, 1000).map(materialClean_);
  if (!list.length) throw new Error('取り込む材料がありません');
  return withLock_(() => {
    const sh = sheet_('materials');
    const rows = readAll_('materials').filter(r => r.id);
    const byName = {};
    rows.forEach(r => { byName[materialKey_(r.name)] = r; });
    let added = 0, updated = 0;
    list.forEach(o => {
      const k = materialKey_(o.name);
      Object.assign(o, { updatedAt: new Date().toISOString(), updatedBy: actor.name });
      if (byName[k]) { Object.assign(byName[k], o); updated++; }
      else { o.id = 'm' + Utilities.getUuid().slice(0, 8); byName[k] = o; rows.push(o); added++; }
    });
    const all = rows.map(r => rowFrom_('materials', r));
    sh.getRange(2, 1, all.length, SHEETS.materials.length).setValues(all);
    const extra = sh.getLastRow() - 1 - all.length; // 途中に空の行があったとき、下に残った古い行を消す
    if (extra > 0) sh.getRange(all.length + 2, 1, extra, SHEETS.materials.length).clearContent();
    return { added: added, updated: updated };
  });
}

function removeMaterial_(id) {
  return withLock_(() => {
    const used = readAll_('ingredients').find(r => String(r.matId || '') === String(id));
    if (used) {
      const m = readAll_('manuals').find(r => String(r.id) === String(used.manualId)) || {};
      throw new Error('「' + (m.title || 'レシピ') + '」で使っているので削除できません');
    }
    const i = readAll_('materials').findIndex(r => String(r.id) === String(id));
    if (i >= 0) sheet_('materials').deleteRow(i + 2);
    return { ok: true };
  });
}

/** 保存のとき、matId を送ってこない材料（古い画面・Talknoteの更新）は、同じ名前の前の行から引き継ぐ */
function keepMatIds_(manualId, list) {
  if (!list.some(g => g.matId === undefined)) return list;
  const old = {};
  readAll_('ingredients').forEach(r => { if (String(r.manualId) === String(manualId) && r.matId) old[materialKey_(r.name)] = String(r.matId); });
  return list.map(g => g.matId === undefined ? Object.assign({}, g, { matId: old[materialKey_(g.name)] || '' }) : g);
}
