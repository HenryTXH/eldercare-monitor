# Install ElderCare on Android

This folder is an installable Progressive Web App (PWA), not an APK. It uses Android Chrome's Web Bluetooth API to connect to the ESP32's BLE GATT service and subscribe to notifications. Web Bluetooth requires a secure context (HTTPS, or localhost); opening `index.html` directly from Files will not permit Bluetooth access.

## Before using it with the ESP32

The matching ElderCare sketch advertises as `ElderCare_ESP32` and sends telemetry using the Nordic UART service/characteristic UUIDs in `app.js`. Its JSON notifications use a small framed protocol, and the app reassembles the chunks before parsing.

The app accepts either the framed notifications from the supplied sketch or a complete raw-JSON notification from older firmware. After moving to another ESP32, flash the sketch to that board and reconnect to its BLE advertisement.

## Serve over HTTPS and install

1. Upload the contents of this folder to a static HTTPS host you control (for example, a GitHub Pages site). Keep all files together in the published root.
2. Flash the matching sketch to the ESP32 and keep `useWiFiMode = false`. On Android, enable Bluetooth, tap **Scan & connect**, and select the newly flashed `ElderCare_ESP32` board. When changing boards, disconnect and scan again; a BLE connection does not move automatically to another board.
3. In Chrome's menu, choose **Install app** or **Add to Home screen**. Launch ElderCare from its new home-screen icon.
4. The app reconnects only when you tap Scan & connect; the browser requires a user gesture to show its BLE device chooser.

## Run locally for development

A desktop Chromium browser may run the app from `http://localhost` (secure-context exception) for UI work. For BLE testing on the phone, use HTTPS hosting. A local server on the developer computer accessed via its LAN IP is not considered a secure origin by mobile Chrome.

## What the app does

- Requests only a device named `ElderCare_ESP32`, then connects to the Nordic UART service and TX characteristic UUIDs from your sketch.
- Subscribes to GATT notifications and decodes JSON after reassembly.
- Displays patient name, age, phone, heart rate, SpO₂, live GPS coordinates, and YES/NO fall/emergency state.
- Marks YES red with a cross and NO green with a tick.
- Shows the latest 20 heart-rate samples in a live line chart above the GPS section.
- Reassembles the ESP32's framed BLE notifications, updates the map marker from incoming GPS coordinates, and draws the latest 25 fixes as a trail.
- Uses OpenStreetMap map tiles, which require internet access; the map tiles are not cached for offline use.

## Limits

- Web Bluetooth is supported in Android Chrome but is not available in every browser/platform; use current Chrome on Android.
- This is a local monitoring interface. It does not place emergency calls, run continuously in the background, or replace a validated clinical alert system.
- The sketch reports `0` for HR/SpO₂ when its sensor algorithm does not mark a reading valid. The app shows those ESP32 values as received, with a note for a zero heart-rate reading.
- When GPS has no fix, the supplied sketch sends fallback coordinates (`5.1537, 100.4935`). The app identifies that exact fallback and does not present it as a live GPS fix.
- The GPS card shows coordinates only. It does not send the wearer's location to an address lookup service.
- To preserve the exact fall-trigger acceleration, apply `ESP32-FALL-ACCEL-PATCH.md` and upload the updated sketch. Without that firmware field, the app holds its last received accelerometer value because the existing alarm packet reports `accel: 0.0`.

Checking Pages deployment.

