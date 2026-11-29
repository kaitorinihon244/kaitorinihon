# Receipt printer bridge (Brother QL-820NWB / QL-820NWBc)

Prints every new order (buyback application or purchase order) on the printer at the main office.
The relay (`relay/Bot.gs`) queues a receipt for each order; this program asks for it every 10 seconds and prints it
on 62 mm tape (DK-22205 continuous roll). The PC must be on, with the program running.

## One-time setup on the office PC
1. Install **Python 3.11 or newer** from python.org (tick "Add python.exe to PATH").
2. Copy this `printer` folder to the PC. Open a Command Prompt in it and run:
   `pip install -r requirements.txt`
3. Printer: load a 62 mm continuous roll (DK-22205). Connect it to the office network (LAN cable or Wi-Fi, set it up with
   the Brother Printer Setting Tool) and note its IP address (print the settings: hold the cut button for a moment, or use
   the tool). Give it a fixed IP in the router if you can.
   In the printer's settings turn **Editor Lite** off (the green light next to the Editor Lite button must be off).
4. Copy `config.example.json` to `config.json`. Fill in:
   - `key`: the secret print key (the part after `/print/` in the printer URL from Apps Script -> `createPrintKey`).
   - `printer`: `tcp://<printer IP>`.
   USB instead of network: set `"backend": "pyusb"` and `"printer": "usb://0x04f9:0x209d"` (needs the libusb driver, Zadig).
5. Check the layout without a printer: `python brother_bridge.py --preview` writes `preview.png`.
6. Print a test receipt: `python brother_bridge.py --test`
7. Run it: double-click `start.bat` (keeps running, restarts itself). To start it with Windows run `autostart.bat` once.

Log: `bridge.log`. Keep `config.json` private (it is not committed).

## How it works
`?print=next` (relay) -> receipt JSON -> image 696 px wide -> Brother raster data -> printer -> `?print=done`.
A receipt not confirmed within 2 minutes is sent again (3 tries at most); the sheet tab プリント shows 待機 / 送信済 / 印刷済 / 失敗.
Do not run this together with the Epson setup using the same key on two printers, or each receipt prints on only one of them.
