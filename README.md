# dotCom

ドットでコミュニケーションが取れる、ドット絵エディタ。

公開ページ: https://d-shiina.github.io/dotCom/

- **色エンジン**：OKLCHでの色編集とランプ生成、ランプに沿って塗り重ねる陰影ブラシ、AAアシスト（β）、パレット診断
- **アニメーション**：タイムライン、オニオンスキン、GIF・スプライトシート書き出し
- **iPhone対応**：ピンチで拡大・移動、2本指タップで取り消し、3本指タップでやり直し、指より上に描ける精密タッチ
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
| 描く | 1本指 | 左ドラッグ（右ドラッグでサブの色） |
| 拡大・移動 | 2本指でつまむ・ドラッグ | ホイール／Space+ドラッグ・中ボタン |
| 取り消し | 2本指タップ | Ctrl/⌘+Z |
| やり直し | 3本指タップ | Ctrl/⌘+Shift+Z |
| ツール | 下のドック | B ペン / E 消しゴム / G 塗り / D 陰影 / L 直線 / U 四角 / O 楕円 / M 選択 / I スポイト |
| 再生 | タイムラインの再生 | Enter |

ショートカットの一覧はメニューの「ショートカット」（`?` キー）にある。
