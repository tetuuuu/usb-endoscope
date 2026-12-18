# Windowsドライバー

今回の個体は既に次の状態でした。作業中に割り当てを変更していません。

| 対象 | ドライバー | 状態 |
| --- | --- | --- |
| USB Composite Device 親 | Microsoft usbccgp / usb.inf | 正常 |
| com.useeplus.protocol / MI_01 | WinUSB / oem152.inf（libwdi） | 正常 |
| iAP Interface / MI_00 | 未割り当て | Code 28。JPEG取得には不要 |

この状態なら、そのままChrome / EdgeのWebUSBから接続できます。ブラウザのデバイス選択許可は最初の接続時にユーザーが行います。UVCカメラ一覧に表示されることは前提としていません。

別PCでWinUSBがない場合に限り、管理者権限とドライバー変更について承認を得た上で、Zadig等を用いて `com.useeplus.protocol (Interface 1)`、VID 2CE3 / PID 3828 / MI_01のみにWinUSBを割り当てます。親Composite DeviceやiAP Interfaceを選ばないでください。変更前のドライバー情報を保存し、誤選択を避けるため不要な機器を対象から外してください。

USBPcapは別のキャプチャ用ドライバーです。ユーザーが導入して再起動済みです。USBPcapを使うこと自体は、カメラInterface 1のWinUSBを別ドライバーへ置き換える操作ではありません。12月8日のUAC起動は取消しでしたが、12月13日はユーザーの対象限定キャプチャ許可に基づき、UAC昇格で取得に成功しました。ドライバーやOSの設定は変更していません。別目的の管理者処理まで許可されたとは扱いません。

ドライバー操作の実機手順は今回実行していません。カメラのファームウェア、EEPROM、永続設定、OSのセキュリティ設定は変更していません。
