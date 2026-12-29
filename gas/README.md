# gas（Apps Script）

このフォルダが「動画マニュアル」スプレッドシートの Apps Script と同じ中身です。
本番は GitHub（FULLATTABLE/flat-manual）の main に入っているコードだけ。

## はじめの1回だけ（PCで）
```
cd gas
clasp pull
```
- エディタ上のファイル名は「コード」なので、`コード.gs` と `appsscript.json` が出てきます。
- `原価.gs` は材料一覧と原価の処理。`clasp push` で「コード」と一緒に上がります。
- 古い控えの `Code.gs` は消して、`コード.gs` をコミットします（同じ関数が2つあるとエラーになるため）。

## ふだんの流れ
1. ブランチを作って `gas/` の中を直す
2. PR → マージ
3. main を pull してから `cd gas` → `clasp push`
4. 本番の動き（ウェブアプリ）を変えるときだけ「デプロイを管理 → 新バージョン」
