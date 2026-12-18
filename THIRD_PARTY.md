# Sources and licensing

The repository is supplied under GPL-3.0; see LICENSE. USB protocol handling and the local UI were implemented for this project using public protocol descriptions and measurements. Reference clones retain their original licenses. Do not distribute reference code without its license and corresponding source obligations.

| Source | Commit inspected | License | Use |
| --- | --- | --- | --- |
| https://github.com/Tibiaworx/usee-plus-camera | 94b25a580c1af3df62657e1a291a8df89ee3ec93 | GPL-3.0 | AA BB JPEG framing, start/stop commands, Windows caveats |
| https://github.com/esdreiem/usb-endoscope | b798987cb19d8d002b86060c68ece76919af3bf5 | GPL-3.0 | Comparison with bcdDevice 0x0111 YUYV variant |

Python CLI dependencies: PyUSB 1.3.1, libusb-package 1.0.30.1 and its bundled libusb, importlib_resources 7.1.0, and Pillow. Their package metadata and licenses remain in `.deps/` or the Python installation. They are not bundled into `web/dist/`; browser runtime has no third-party library dependencies.

Public issues were retrieved on 2026-12-08. Windows issue #1 reports a different unit that works with the YUYV WebUSB implementation. PR #2 proposes Interface 0 YUYV support. These demonstrate firmware/layout variation; they do not establish the cause of all failures on this user's unit. WebUSB reference issue list was empty at retrieval.
