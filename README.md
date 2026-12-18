# Dearsee USB内視鏡ビューアー

公開Webアプリ：**https://tetuuuu.github.io/usb-endoscope/**
（Android版Chrome + USB OTG接続なら、外出先でもアプリ導入・ローカルサーバー不要でそのまま利用できます。ローカル変更をスマホ実機でテストする場合は [LAN HTTPS配信手順](docs/mobile-lan.md) を参照してください。）

Android版ChromeおよびWindows版Chrome / Edge用のゼロ依存WebUSBアプリです。実機 `2CE3:3828`（`supercamera`、`bcdDevice=0x0100`）、Interface 1 / Alt 1の `AA BB` JPEGストリームに対応します。USB通信・デコード・録画すべてブラウザ内で完結し、外部サーバーへの映像・データ送信は一切ありません。

## 起動

PowerShellでこのフォルダーを開いて実行します。PythonとNode.jsを使用します。Web版の追加パッケージ導入は不要です。

```powershell
node web/build.mjs
python -m http.server 8765 --bind 127.0.0.1 --directory web/dist
```

ChromeまたはEdgeで <http://localhost:8765> を開き、「USBカメラを接続」から `supercamera` を選びます。以前の版を開いたままの場合は「切断」後に再読み込みしてください。別のカメラアプリと同時には使用できません。

接続時に選択画面をキャンセルすると未接続に戻ります。ドライバーが必要な場合は [セットアップ手順](docs/driver-setup.md) を参照してください。現在の実機には既にWinUSBが割り当てられているため変更不要です。

## 操作

- 静止画：表示中の映像（ズーム・移動・回転・明るさ補正を反映）をPNGとして保存します。カメラ本体の物理シャッターボタン（`byte[7]` bit 1）での撮影にも対応しています。
- 一時停止（フリーズ）：USB通信を裏で維持したまま表示フレームを固定し、拡大確認やブレのない静止画保存ができます。
- 録画：WebMで録画し、停止時に保存します。メモリ使用量を抑えるため5分または128 MiBを目安に自動停止します。
- ズーム・パン・補正：ピンチ操作／マウスホイールでのズーム（1〜4×）、拡大中のドラッグ移動（ダブルタップでリセット）、90°回転、水平・垂直反転、明るさ・コントラスト調整、グリッド線表示に対応します。
- スリープ抑止：映像受信中はScreen Wake Lock APIによりスマホ画面の自動消灯を抑止します。
- 物理切断後：再接続して「接続」を押します。無限の自動再試行はしません。
- 診断：FPS、受信速度、150ms超の受信空白、送信リングリセット、番号欠落・未完了・描画待ち破棄を別々に表示し、「診断ログ（JSON）を保存」で出力できます。

## CLIによる調査

ブラウザを切断してから実行してください。

```powershell
python -m pip install --target .deps pyusb libusb-package
python tools/usb_probe.py
python poc/main.py --seconds 20
# 任意：Pillow/Tkによる実機プレビュー
python poc/main.py --seconds 60 --preview
```

CLIはPillowを使用します。未導入なら `python -m pip install --target .deps Pillow` を実行します。`analysis/run-*/` に受信生データ、イベントログ、最初の3枚のJPEGを保存します。`--wake` は参考実装比較用のオプションで、通常は不要です。

## USBキャプチャ

USBPcap・Wireshark/tsharkが必要です。**管理者PowerShell**から、ブラウザを切断した状態で実行します。管理者実行にはユーザーの承認が必要です。

```powershell
python tools/capture_usb.py --seconds 25 --poc --name cli-start-stop
```

接続ハブとアドレスは毎回 `com.useeplus.protocol` のextcap一覧から検出し、対象アドレスのみ収集します。全デバイス取得と記述子注入は使用しません。アドレスは再接続すると変わり得ます。保存した `*-capture.json` の `address` と `hub` を確認して解析します。

```powershell
python tools/analyze_capture.py captures/cli-start-stop.pcapng --address <取得時のアドレス>
```

このツールは開始・停止実験用です。物理的な接続・再接続や電源投入時のEnumerationは別実験で、未検証です。2026-12-13にUAC昇格で対象限定キャプチャを取得しました。以前のPCAPも終了後に有効データが保存されていたことを確認しています。解析結果は [USBPcap実測解析](docs/usbpcap-analysis-20261213.md) を参照してください。

## 再生・テスト・ビルド

```powershell
node --test tests/*.test.mjs
node tools/replay_payload.mjs analysis/run-20261208-192050/payload.bin 17408
node web/build.mjs
```

ビルド成果物は `web/dist/` です。実行時の外部CDN、Service Worker、PWA、クラウドサービス、ユーザー登録、テレメトリーはありません。静的HTTPSホスティングでも配信可能です。`web/dist/assets/<内容のハッシュ>/` に各版を配置し、開いているページと更新後のWorkerが混在するのを防ぎます。

## 検証状況

実機の640×480 JPEG取得、保存画像のPillowによるデコード、実データのWeb版パーサー再生を確認済みです。

従来は約1.500秒周期・約0.52秒の映像停止（カメラ内部4スロット送信タグ `byte[8..11]` の強制リセットを伴う番号飛び）が発生していましたが、2026-12-18のAndroid版Chrome実機検証により、**Interface 0（`iAP Interface`）をClaimして `EP 0x82 IN` を常時吸出し（ドレイン）状態に保つことで周期停止なく連続再生できる**ことを確認しました（Web版の既定モードに採用済み）。

Windows環境では既定でInterface 1（`MI_01`）のみにWinUSBが割り当てられているためInterface 0の吸出しは自動スキップされますが、`Interface 0 (MI_00)` にもWinUSBを割り当てればWindows上でも同様に `EP 0x82` 吸出しが有効化されます（Windows上での `MI_00` WinUSB割当後の実機比較は今後確認予定）。USBPcap解析の経緯は [USBPcap実測解析](docs/usbpcap-analysis-20261213.md) を参照してください。

5分間のブラウザ連続表示、静止画・動画の保存、物理切断・再接続、Edgeでの動作、高解像度の対応可否は未確認です。完成済みとは扱っていません。詳細は [実験記録](docs/experiments.md) と [制約](docs/limitations.md) を参照してください。

参考OSS・ライセンスは [THIRD_PARTY.md](THIRD_PARTY.md) を参照してください。
