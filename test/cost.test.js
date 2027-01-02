/* 原価の計算と、見られる人の確認。使い方：node test/cost.test.js （数字はすべて架空） */
const fs = require('fs'), path = require('path'), assert = require('assert');
const gasMock = require('./gas-mock.js');
console.error = console.warn = () => {}; // わざと起こすエラーの記録は出さない
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const core = s => s.split('=== 原価計算ここから')[1].split('=== 原価計算ここまで')[0];
assert.strictEqual(core(read('gas/原価.gs')), core(read('docs/cost.js')), '計算の中身が2つのファイルで違っています');

const sheets = {}, props = { ADMIN_KEY: 'k', LINE_CHANNEL_ID: '1' };
const mock = gasMock(sheets, props);
// 本番と同じ「前からあるシート」：matId と price の列がまだない
sheets.ingredients = [['manualId', 'idx', 'grp', 'name', 'amount', 'unit', 'note'], ['old', 0, '', '小麦粉', '100', 'g', '']];
const gas = new Function(...Object.keys(mock), read('gas/コード.gs') + '\n' + read('gas/原価.gs') +
  '\nverifyLine_ = t => { if (!t) throw new Error("AUTH:なし"); return { userId: t, lineName: t }; }; return { doPost, SHEETS, ai: f => { callGemini_ = f; }, mail: f => { processPriceMails(); }, push: f => { pushButton_ = f; } };')(...Object.values(mock));
const call = (action, p, who) => JSON.parse(gas.doPost({ postData: { contents: JSON.stringify(Object.assign({ action }, who || { key: 'k' }, p)) } }).text);
const ok = (...a) => { const r = call(...a); assert(r.ok, r.error); return r.data; };
const ng = (re, ...a) => { const r = call(...a); assert(!r.ok && re.test(r.error), JSON.stringify(r)); };

ok('ping');
assert.deepStrictEqual(sheets.ingredients[0], gas.SHEETS.ingredients, '前からあるシートに列が足される');
const st = gas.SHEETS.staff, staff = (name, role, store) => sheets.staff.push(st.map(h => ({ name, active: true, approved: true, lineUserId: name, role, store }[h] ?? '')));
staff('staff1', 'スタッフ', '馬場'); staff('editor1', '店舗責任者', '馬場');
const S = { idToken: 'staff1' }, E = { idToken: 'editor1' };

// 取り込み：足す・書き換える
const list = [{ name: '小麦粉', unit: 'g', pack: '10,000', price: '２０００' }, { name: '水', unit: 'g', pack: 1000, price: 0 }, { name: 'ハム', unit: 'g', pack: 500, price: 1000, altName: '枚', altQty: 25 }, { name: 'タイム' }];
assert.deepStrictEqual(ok('importMaterials', { materials: list }), { added: 4, updated: 0 });
assert.deepStrictEqual(ok('importMaterials', { materials: list.slice(0, 1) }), { added: 0, updated: 1 });
const id = n => ok('materials').items.find(x => x.name === n).id;
ng(/同じ名前/, 'saveMaterial', { material: { name: '小 麦粉' } });
ng(/数字/, 'saveMaterial', { material: { name: '塩', price: 'やすい' } });
assert.strictEqual(ok('saveMaterial', { material: { name: '=1+1' } }).name, '1+1');

// 生地 → 商品
const dough = ok('save', { manual: { type: 'recipe', title: '生地', store: '共通', status: 'published', ingredients: [{ name: '小麦粉', amount: '1', unit: 'kg', matId: id('小麦粉') }, { name: '水', amount: '600', unit: 'ｇ', matId: id('水') }] } }).id;
const item = ok('save', { manual: { type: 'recipe', title: 'ハムパン', store: '馬場', status: 'published', yieldQty: '10', yieldUnit: '個分', price: '200', ingredients: [{ name: '生地', amount: '800', unit: 'g', matId: 'r:' + dough }, { name: 'ハム', amount: '10', unit: '枚', matId: id('ハム') }] } }).id;
let b = ok('materials', {}, E);
assert.strictEqual(b.recipes.find(r => r.id === dough).perG, 200 / 1600);
assert.deepStrictEqual(b.recipes.find(r => r.id === item).uses, [dough]);

// 画面側の計算
const CostCore = new Function(read('docs/cost.js').split('\n(function')[0] + ';return CostCore')();
const ctx = { mat: i => b.items.find(x => x.id === i), rec: i => b.recipes.find(x => x.id === i) };
const d = ok('getDraft', { id: item }, E), c = CostCore.recipe(d, ctx);
assert.strictEqual(c.each, (100 + 500) / 10); assert.strictEqual(c.rate, 30); assert.strictEqual(c.missing, 0);
const why = g => CostCore.line(g, ctx).why;
assert(/未選択/.test(why({ name: 'x', amount: 1, unit: 'g' }))); assert(/数字/.test(why({ matId: id('ハム'), amount: '少々', unit: 'g' })));
assert(/直せません/.test(why({ matId: id('ハム'), amount: 1, unit: '本' }))); assert(/未入力/.test(why({ matId: id('タイム'), amount: 1, unit: 'g' })));

// 自分の中に自分：止まらず、不足として数える
ok('save', { manual: { id: dough, ingredients: d.ingredients.slice(0, 1).map(g => ({ ...g, matId: 'r:' + item })) } });
b = ok('materials'); assert(b.recipes.find(r => r.id === dough).missing > 0);

// スタッフには仕入れ値も売価も返さない
['materials', 'saveMaterial', 'importMaterials', 'getDraft'].forEach(a => ng(/だけが使えます/, a, { id: item, material: {}, materials: [] }, S));
const pub = JSON.stringify(ok('get', { id: item }, S)); assert(!/matId|"price"|"pack"/.test(pub), pub);
assert(!/price|pack/.test(JSON.stringify(ok('list', {}, S))));
ng(/管理者だけ/, 'importMaterials', { materials: list }, E); ng(/管理者だけ/, 'removeMaterial', { id: 'x' }, E);
ng(/使っているので/, 'removeMaterial', { id: id('ハム') });

// 古い画面から保存しても、材料とのつながりと売価は残る
ok('save', { manual: { id: item, ingredients: [{ name: 'ハム', amount: '5', unit: '枚' }] } }, E);
const after = ok('getDraft', { id: item }); assert.strictEqual(after.ingredients[0].matId, id('ハム')); assert.strictEqual(after.price, 200);

// 仕入れ値の変更：読み取り → 確認 → 入れ替え
let now = Date.parse('2026-12-29T03:00:00Z'); gasMock.now = () => now; // 日本時間 12:00
const mats = () => ok('materials').items, m1 = n => mats().find(x => x.name === n);
ng(/書類を撮るか/, 'readPrices', {}); ng(/読めません/, 'readPrices', { files: ['data:text/html;base64,AAAA'] });
ok('importMaterials', { materials: [{ name: 'ゆきの粉', vendor: 'A商店', unit: 'g', pack: 25000, price: 5000 }, { name: 'ゆきの粉 全粒粉', vendor: 'A商店', unit: 'g', pack: 25000, price: 6000 }] });
let sent; gas.ai(p => { sent = p; return { vendor: 'A商店', date: '2027/1/1', taxIncluded: false, rows: [
  { name: 'ゆきの粉 25kg', pack: '25000', unit: 'g', price: '5,250' }, { name: 'ハム', pct: '+10' }, { name: '見たことのない品', price: 10 }, { name: '小麦粉', perKg: 220, date: '2026-12-01' }] }; });
const rd = ok('readPrices', { files: ['data:image/jpeg;base64,AAAA'] }, E);
assert.strictEqual(sent[1].inlineData.data, 'AAAA'); assert(/2026-12-29/.test(sent[0].text));
assert.strictEqual(rd.rows[0].matId, m1('ゆきの粉').id); assert(rd.rows[0].sure); assert.strictEqual(rd.rows[0].date, '2027-01-01');
assert.strictEqual(rd.rows[2].matId, ''); assert.strictEqual(m1('ゆきの粉').price, 5000, '読み取っただけでは変わらない');
const FMC = new Function('window', read('docs/cost.js') + ';return window.FMC')({});
assert.strictEqual(FMC.propose(rd.rows[1], m1('ハム')).price, 1100); assert.strictEqual(FMC.propose(rd.rows[3], m1('小麦粉')).price, 2200);
const ch = (n, price, date) => { const m = m1(n); return { id: m.id, price, pack: m.pack, date, oldPrice: m.price, oldPack: m.pack }; };
assert.deepStrictEqual(ok('applyPrices', { changes: [ch('小麦粉', 2200, '2026-12-01'), ch('ゆきの粉', 5250, '2027-01-01')] }, E), { done: 1, reserved: 1, added: 0 });
assert(m1('小麦粉').note.endsWith('2026/12/29 12:00 2,000円/10,000g→2,200円/10,000g（お知らせ・2026/12/01から・editor1）'), m1('小麦粉').note);
assert.strictEqual(m1('ゆきの粉').price, 5000); assert.strictEqual(m1('ゆきの粉').nextDate, '2027-01-01');
now = Date.parse('2026-12-31T14:59:00Z'); assert.strictEqual(m1('ゆきの粉').price, 5000);
now = Date.parse('2026-12-31T15:00:00Z'); assert.strictEqual(m1('ゆきの粉').price, 5250, '日本時間の1月1日に切り替わる');
assert(/5,000円.*5,250円.*2027\/01\/01から/.test(m1('ゆきの粉').note)); assert.strictEqual(m1('ゆきの粉').nextDate, '');
// 片方でも食い違えば、何も書かない
const stale = ch('ハム', 1200); stale.oldPrice = 999;
ng(/先に変えました/, 'applyPrices', { changes: [ch('小麦粉', 2500), stale] }); assert.strictEqual(m1('小麦粉').price, 2200);
ng(/2回/, 'applyPrices', { changes: [ch('ハム', 1200), ch('ハム', 1300)] }); ng(/正しくありません/, 'applyPrices', { changes: [ch('ハム', 0)] });
ok('applyPrices', { changes: [ch('ハム', 1200, '2027-03-01')] }); assert.strictEqual(ok('cancelNextPrice', { id: m1('ハム').id }).nextDate, '');
// 手入力・取り込みでも記録が残り、取り込みで消えない
ok('saveMaterial', { material: { ...m1('ハム'), price: 1100, note: 'メモ' } }); assert(/^メモ\n.*1,000円.*1,100円.*手入力/.test(m1('ハム').note));
ok('importMaterials', { materials: [{ name: 'ハム', unit: 'g', pack: 500, price: 1300, note: '新メモ' }] }); assert.strictEqual(m1('ハム').note.split('\n').length, 3);
ok('saveMaterial', { material: m1('ハム') }); assert.strictEqual(m1('ハム').note.split('\n').length, 3, '金額が同じなら足さない');
// メール：読むだけで変えず、確認待ちに入れる。同じメールは1回だけ
const mk = (id, subject, type) => ({ getId: () => id, getSubject: () => subject, getPlainBody: () => '本文', getDate: () => new Date(now), getFrom: () => '"A商店" <a@example.com>', getAttachments: () => [{ getContentType: () => type, getSize: () => 10, getBytes: () => 'PDF' }] });
let box = [mk('x1', '=値上げ', 'application/pdf')], pushed = 0; mock.GmailApp.search = () => [{ getMessages: () => box }]; gas.push(() => { pushed++; });
gas.ai(p => { sent = p; return { rows: [{ name: 'ハム', price: 1400, pack: 500, unit: 'g' }] }; });
gas.mail(); gas.mail();
let ib = ok('materials', {}, E).inbox; assert.strictEqual(ib.length, 1); assert.strictEqual(pushed, 1); assert.strictEqual(ib[0].subject, '値上げ'); assert.strictEqual(sent[1].inlineData.mimeType, 'application/pdf'); assert.strictEqual(m1('ハム').price, 1300);
ok('applyPrices', { inboxId: 'x1', changes: [ch('ハム', 1400)] }, E); assert.strictEqual(ok('materials').inbox.length, 0); assert.strictEqual(m1('ハム').price, 1400);
box = [mk('x2', '休業のお知らせ', 'text/plain')]; gas.ai(() => ({ rows: [] })); gas.mail(); assert.strictEqual(ok('materials').inbox.length, 0); assert.strictEqual(pushed, 1);
box = [mk('x3', '改定', 'text/plain')]; gas.ai(() => { throw new Error('Geminiの無料枠の回数上限に達しました'); }); gas.mail(); assert.strictEqual(ok('materials').inbox.length, 0);
gas.ai(() => { throw new Error('AIの返事を読み取れませんでした'); }); gas.mail(); assert.strictEqual(ok('materials').inbox[0].result, null); ok('closePriceInbox', { id: 'x3' }); assert.strictEqual(ok('materials').inbox.length, 0);

// 見積書の形（商品コード・今までの単価・行ごとの日付）：新規登録と、次からのコードでの見分け
gas.ai(() => ({ vendor: 'B物産株式会社', taxIncluded: false, rows: [{ code: '00123', count: 6, name: 'くりペースト', maker: 'Mメーカー', pack: 1000, unit: 'g', old: 900, price: 960, date: '2027-02-01' }, { code: '00456', name: '丸い缶', pack: null, unit: 'g', old: 100, price: 110 }] }));
const q1 = ok('readPrices', { files: ['data:application/pdf;base64,AAAA'] }, E).rows; assert.strictEqual(q1[0].key, 'c:b物産:00123'); assert.strictEqual(q1[0].count, 6); assert.strictEqual(q1[0].pack, 1000, '入数は掛けない'); assert.strictEqual(q1[0].matId, ''); assert.strictEqual(q1[0].old, 900); assert.strictEqual(q1[1].pack, null);
const nw = (name, x) => ({ isNew: true, material: { name, unit: 'g', vendor: 'B物産' }, price: 960, pack: 1000, date: '2027-02-01', key: 'c:b物産:00123', docName: 'くりペースト', ask: false, old: 900, ...x });
ng(/入数/, 'applyPrices', { changes: [nw('くり', { pack: '' })] }); ng(/もう材料一覧に/, 'applyPrices', { changes: [nw('ハム')] }); ng(/もう材料一覧に/, 'applyPrices', { changes: [nw('くり'), nw('くり')] });
const before = mats().length; assert.deepStrictEqual(ok('applyPrices', { changes: [nw('くり'), nw('まめ', { key: '', date: '' })] }, E), { done: 0, reserved: 0, added: 2 }); assert.strictEqual(mats().length, before + 2);
assert.strictEqual(m1('くり').price, 900); assert.strictEqual(m1('くり').nextPrice, 960); assert(/新しく登録 900円\/1,000g/.test(m1('くり').note)); assert.strictEqual(m1('まめ').price, 960); assert.strictEqual(m1('まめ').nextDate, '');
const q2 = ok('readPrices', { text: 'x' }, E).rows; assert.strictEqual(q2[0].matId, m1('くり').id, 'コードで見分ける'); assert(q2[0].sure);
now = Date.parse('2027-02-01T00:00:00Z'); assert.strictEqual(m1('くり').price, 960); assert(/900円\/1,000g→960円/.test(m1('くり').note));
assert(FMC.propose({ old: 2400, price: 2800, pack: 1000, unit: 'g', perKg: null }, { price: 1900, pack: 1000, unit: 'g' }).why.includes('違います'));

// 似ていても別の材料かもしれないもの：候補は出すが、決めつけない
ok('importMaterials', { materials: [{ name: '冷凍いちご', vendor: 'B物産', unit: 'g', pack: 1000, price: 700 }, { name: '生いちご', vendor: 'C青果', unit: 'g', pack: 1000, price: 1500 }] });
gas.ai(() => ({ vendor: 'B物産', rows: [{ name: 'いちご', pack: 1000, unit: 'g', price: 800 }, { name: '冷凍いちご 1kg', pack: 1000, unit: 'g', price: 800 }] }));
const q3 = ok('readPrices', { text: 'x' }, E).rows; assert.strictEqual(q3[0].sure, false); assert([q3[0].matId].concat(q3[0].near).includes(m1('生いちご').id)); assert([q3[0].matId].concat(q3[0].near).includes(m1('冷凍いちご').id));
assert.strictEqual(q3[1].matId, m1('冷凍いちご').id); assert(q3[1].sure);
// 要確認だったものは、前回の選び方を予想にして、次回も要確認にする。選び直したら新しい方を覚える
const pick = (n, key) => ok('applyPrices', { changes: [{ ...ch(n, 800), key, docName: '=いちご', ask: true }] }, E);
pick('冷凍いちご', q3[0].key); let q4 = ok('readPrices', { text: 'x' }, E).rows[0];
assert.strictEqual(q4.prev.name, '冷凍いちご'); assert.strictEqual(q4.matId, m1('冷凍いちご').id); assert.strictEqual(q4.sure, false, '次回も要確認');
pick('生いちご', q3[0].key); q4 = ok('readPrices', { text: 'x' }, E).rows[0]; assert.strictEqual(q4.prev.name, '生いちご'); assert.strictEqual(q4.sure, false); assert(q4.near.includes(m1('冷凍いちご').id));
assert.strictEqual(sheets.priceLinks.filter(r => r[0] === q3[0].key).length, 1); assert(!sheets.priceLinks.some(r => /^=/.test(r[2])));

['readPrices', 'applyPrices', 'cancelNextPrice', 'closePriceInbox'].forEach(a => ng(/だけが使えます/, a, { text: 'x', changes: [] }, S));
console.log('OK');
