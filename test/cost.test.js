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
  '\nverifyLine_ = t => { if (!t) throw new Error("AUTH:なし"); return { userId: t, lineName: t }; }; return { doPost, SHEETS };')(...Object.values(mock));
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
console.log('OK');
