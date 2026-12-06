# dotCom

ドットでコミュニケーションが取れる、ドット絵エディタ。

- **色エンジン**：OKLCHでのランプ自動生成、パレット診断（AAアシストは予定）
- **iPhone対応**：ピンチで拡大・移動、2本指タップで取り消し、3本指タップでやり直し
- **お絵描きチャットを見据えた設計**：すべての変更を「操作ログ」として扱う

設計の考え方とロードマップは [docs/DESIGN.md](docs/DESIGN.md) を参照。

## 開発

```sh
npm install
npm run dev        # 同じWi-Fiのスマホからも開ける（表示されるNetworkのURL）
npm test           # core と color のテスト
npm run typecheck
npm run build
```

## 公開

main にpushすると GitHub Actions（`.github/workflows/pages.yml`）でビルドして GitHub Pages に公開する。
初回だけ、リポジトリの Settings → Pages → Source を「GitHub Actions」にする。

## 操作

| 操作 | 指 | キーボード・マウス |
| --- | --- | --- |
| 描く | 1本指 | 左ドラッグ |
| 拡大・移動 | 2本指でつまむ・ドラッグ | ホイール／右・中ボタンドラッグ |
| 取り消し | 2本指タップ | Ctrl/⌘+Z |
| やり直し | 3本指タップ | Ctrl/⌘+Shift+Z、Ctrl+Y |
| ツール | 上のバー | B ペン / E 消しゴム / G 塗り / I スポイト |
