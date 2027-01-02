/* 材料一覧と原価の共通処理 */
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

(function () {
  const key = s => String(s || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const find = s => key(s).replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96)); // ひらがなでもカタカナでも探せるように
  const yen = (n, d) => n === null || n === undefined || !isFinite(n) ? '—' : '¥' + Number(n).toLocaleString('ja-JP', { minimumFractionDigits: d === undefined ? 1 : d, maximumFractionDigits: d === undefined ? 1 : d });
  const perUnit = m => {
    const p = CostCore.num(m.price), k = CostCore.num(m.pack);
    if (p === null || !(k > 0)) return '仕入れ値なし';
    return m.unit === 'g' || m.unit === 'ml' ? yen(p / k * 1000, 0) + '/' + (m.unit === 'g' ? 'kg' : 'L') : yen(p / k) + '/' + m.unit;
  };

  /** 材料一覧を引きやすい形にする。CostCore の ctx としても使う */
  function book(data) {
    const mats = {}, recs = {}, names = {};
    (data.items || []).forEach(x => { mats[x.id] = x; names[key(x.name)] = x; });
    (data.recipes || []).forEach(x => { recs[x.id] = x; });
    return {
      items: data.items || [], recipes: data.recipes || [], mat: id => mats[id], rec: id => recs[id], byName: n => names[key(n)],
      label: id => {
        if (String(id).indexOf('r:') === 0) { const r = recs[id.slice(2)]; return r ? r.title + '（レシピ）' : '見つからないレシピ'; }
        const x = mats[id]; return x ? x.name + ' ' + perUnit(x) : '見つからない材料';
      }
    };
  }

  const cats = items => items.map(x => x.cat).filter((c, i, a) => c && a.indexOf(c) === i);

  /** 材料を選ぶ画面。onPick({ id, name, unit })、onClear があれば「つながりを外す」も出す */
  function pick(b, selfId, onPick, onClear) {
    const REC = '生地・仕込み品（レシピ）';
    const list = b.recipes.filter(r => r.id !== selfId && r.uses.indexOf(selfId) < 0)
      .map(r => ({ id: 'r:' + r.id, name: r.title, unit: 'g', cat: REC, right: r.perG === null ? '—' : yen(r.perG * 1000, 0) + '/kg', sub: r.store }))
      .concat(b.items.map(x => ({ id: x.id, name: x.name, unit: x.unit, cat: x.cat, right: perUnit(x), sub: [x.maker, x.vendor].filter(v => v).join('・') })));
    const el = document.createElement('dialog');
    el.className = 'mat-pick';
    el.innerHTML = `<div class="row"><input type="text" class="grow" placeholder="材料名で探す" aria-label="材料名で探す"><button data-close>閉じる</button></div>
      <select aria-label="分類"><option value="">すべての分類</option>${cats(list).map(c => `<option>${FM.esc(c)}</option>`).join('')}</select>
      <div class="mat-list"></div>${onClear ? '<button data-clear class="danger">一覧とのつながりを外す</button>' : ''}`;
    const q = el.querySelector('input'), c = el.querySelector('select'), box = el.querySelector('.mat-list');
    const draw = () => {
      const w = find(q.value);
      box.innerHTML = list.filter(x => (!c.value || x.cat === c.value) && find(x.name).indexOf(w) >= 0)
        .map(x => `<button data-id="${FM.esc(x.id)}"><span>${FM.esc(x.name)}<small>${FM.esc(x.sub)}</small></span><b>${FM.esc(x.right)}</b></button>`).join('') ||
        '<p class="muted">見つかりません。管理の「材料」の画面から足せます。</p>';
    };
    q.oninput = c.onchange = draw;
    el.onclick = e => {
      const t = e.target.closest('button');
      if (e.target === el || (t && t.hasAttribute('data-close'))) return el.close();
      if (!t) return;
      if (t.hasAttribute('data-clear')) { el.close(); return onClear(); }
      const x = list.find(v => v.id === t.dataset.id);
      if (x) { el.close(); onPick(x); }
    };
    el.addEventListener('close', () => el.remove());
    draw(); document.body.appendChild(el); el.showModal();
  }

  /** 読み取った1行を、今の材料にあてはめて新しい金額にする。決められないときは why */
  function propose(r, m) {
    const old = CostCore.num(m.price), oldPack = CostCore.num(m.pack), same = CostCore.unit(r.unit) === CostCore.unit(m.unit);
    const pack = same && r.pack > 0 ? r.pack : oldPack;
    let price = null, why = '';
    // 書類の「今までの値段」が材料一覧と違うときは、別の商品か、前の変更がもれているかもしれない
    const now = r.price !== null && pack > 0 && Math.abs(r.price / pack / (old / oldPack) - 1) < 1e-6; // もう新しい値段になっている
    if (!now && r.old > 0 && old > 0 && r.pack > 0 && same && Math.abs(r.old / r.pack / (old / oldPack) - 1) > 0.01) why = `書類の今までの値段（${r.old}円）が材料一覧（${old}円/${oldPack}${m.unit}）と違います。同じ商品か確かめてください`;
    if (r.price !== null) {
      price = r.price;
      if (r.pack > 0 && !same) why = `書類の単位（${r.unit}）が材料一覧（${m.unit}）と違います。入数を確かめてください`;
      else if (!(r.pack > 0)) why = '書類に入数がありません。今と同じ入数とみなしています';
    } else if (r.perKg !== null && pack > 0 && m.unit === 'g') price = Math.round(r.perKg * pack / 1000);
    else if (r.pct !== null && old !== null) return { price: Math.round(old * (1 + r.pct / 100)), pack: oldPack, why: `${r.pct}%の変更から計算しました` };
    else if (r.diff !== null && old !== null) return { price: old + r.diff, pack: oldPack, why: `差額${r.diff}円から計算しました` };
    else why = '新しい金額を読み取れませんでした';
    return { price, pack, why };
  }

  window.FMC = { propose, book, pick, yen, perUnit, find, cats };
})();
