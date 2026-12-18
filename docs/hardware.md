# 実機USB調査

調査日：2026-12-08。再起動後の記述子は `analysis/hardware.json`、Windows情報は `analysis/windows-pnp.json` に保存しています。以下は今回の個体の実測です。

| 項目 | 値 |
| --- | --- |
| VID / PID | 0x2CE3 / 0x3828 |
| bcdUSB / bcdDevice | 0x0200 / 0x0100 |
| Device Class / Subclass / Protocol | 0xEF / 0x02 / 0x01 |
| EP0 最大パケット | 64 bytes |
| メーカー / 製品 | Geek szitman / supercamera |
| Configuration | 1（1構成、2 Interface） |
| Configuration長 / 属性 / 電流 | 64 bytes / 0x80 / 100 mA |
| 接続速度 | High Speed、480 Mbit/s（libusb speed=3） |
| libusb bus / address | 調査時は1 / 1。再接続後の固定値として使わない |
| BOS | GET_DESCRIPTORでPIPE error。USB 2.0機器で未対応の可能性。存在しないとは断定しない |

| Interface | Alternate | Class / Subclass / Protocol | 名前 | Endpoint |
| --- | --- | --- | --- | --- |
| 0 | 0 | FF / F0 / 00 | iAP Interface | 0x82 IN、0x02 OUT、Bulk、512 bytes、interval 0 |
| 1 | 0 | FF / F0 / 01 | com.useeplus.protocol | なし |
| 1 | 1 | FF / F0 / 01 | com.useeplus.protocol | 0x81 IN、0x01 OUT、Bulk、512 bytes、interval 0 |

名前はWindowsのPnP情報とiInterface=4/5の対応から確認しています。Isochronous Endpointはありません。

親はMicrosoftの `usbccgp` / `usb.inf`。Interface 1は `WinUSB` / `oem152.inf` / libwdi、問題コード0。Interface 0はドライバー未割り当て、問題コード28ですが、Interface 1だけでJPEG取得に成功しました。親とInterface 0のドライバー変更は不要でした。

Interface 1に列挙されたDevice Interface GUID：

- `{dee824ef-729b-4a0e-9c14-b7117d33a817}`
- `{6421dddc-ba29-480d-821f-87fc8ea766e7}`

親USBのGUIDは `{a5dcbf10-6530-11d2-901f-00c04fb951ed}`。これらはSetup Class GUIDとは別です。PnP Locationの「Address」はUSB転送先アドレスと同一とは限らないため、キャプチャ対象はUSBPcap topologyから再検出します。

生のDevice Descriptor：

```text
12 01 00 02 ef 02 01 40 e3 2c 28 38 00 01 01 02 03 01
```

Configuration Descriptor：

```text
09 02 40 00 02 01 00 80 32
09 04 00 00 02 ff f0 00 04
07 05 82 02 00 02 00
07 05 02 02 00 02 00
09 04 01 00 00 ff f0 01 05
09 04 01 01 02 ff f0 01 05
07 05 81 02 00 02 00
07 05 01 02 00 02 00
```
