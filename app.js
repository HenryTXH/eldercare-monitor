const SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const CHARACTERISTIC_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";

let bluetoothDevice;
let bleCharacteristic;
let deferredPrompt;
const decoder = new TextDecoder();
let rawJsonBuffer = "";
const pendingFrames = new Map();
const gpsTrail = [];
const heartRateHistory = [];
const HR_HISTORY_LIMIT = 20;
let receivedNotificationCount = 0;
let noDataTimer;
let lastAccelerometerValue = null;
let lastThresholdAcceleration = null;
let wasFallActive = false;

// PWA Install Prompt handling
window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    document.getElementById('install-btn').classList.remove('hidden');
});

const triggerInstall = async () => {
    if (deferredPrompt) {
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
            document.getElementById('install-btn').classList.add('hidden');
        }
        deferredPrompt = null;
    } else {
        alert("To install, tap Chrome's top-right three dots and select 'Add to Home screen' or 'Install app'.");
    }
};

document.getElementById('install-btn').addEventListener('click', triggerInstall);
document.getElementById('install-menu-btn').addEventListener('click', (e) => {
    e.preventDefault();
    dropdownMenu.classList.add('hidden');
    triggerInstall();
});

// Register Service Worker
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(err => console.log('SW error', err));
    });
}

// Menu Toggle
const menuBtn = document.getElementById('menu-btn');
const dropdownMenu = document.getElementById('dropdown-menu');

menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dropdownMenu.classList.toggle('hidden');
});

window.addEventListener('click', () => {
    if (!dropdownMenu.classList.contains('hidden')) {
        dropdownMenu.classList.add('hidden');
    }
});

document.getElementById('menu-settings').addEventListener('click', (e) => {
    e.preventDefault();
    alert('Settings: Configure alert thresholds and BLE parameters.');
});

document.getElementById('menu-history').addEventListener('click', (e) => {
    e.preventDefault();
    alert('Telemetry History: Live logging view active.');
});

document.getElementById('menu-about').addEventListener('click', (e) => {
    e.preventDefault();
    alert('ElderCare BLE Monitor v1.2 - Connected to ESP32 Gateway');
});

// Start with a regional view and show a marker only after receiving a GPS fix.
let map = L.map('map', { scrollWheelZoom: false }).setView([4.2105, 101.9758], 6);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);
const gpsPath = L.polyline([], { color: '#3b82f6', weight: 4, opacity: 0.85 }).addTo(map);
let marker = null;

document.getElementById('connect-btn').addEventListener('click', async () => {
    if (bluetoothDevice?.gatt?.connected) {
        bluetoothDevice.gatt.disconnect();
        resetConnectionStatus('Disconnected. Tap Scan & connect to choose a board.');
        return;
    }
    try {
        const statusEl = document.getElementById('conn-status');
        statusEl.textContent = "Connecting...";
        document.getElementById('ble-data-status').textContent = 'Select the new ESP32 in the Bluetooth chooser';
        
        bluetoothDevice = await navigator.bluetooth.requestDevice({
            filters: [{ services: [SERVICE_UUID] }]
        });

        const server = await bluetoothDevice.gatt.connect();
        const service = await server.getPrimaryService(SERVICE_UUID);
        bleCharacteristic = await service.getCharacteristic(CHARACTERISTIC_UUID);

        clearMonitoringData();
        await bleCharacteristic.startNotifications();
        bleCharacteristic.addEventListener('characteristicvaluechanged', handleData);

        statusEl.textContent = "● BLE Connected";
        statusEl.className = "badge connected";
        document.getElementById('connect-btn').textContent = "Connected";
        document.getElementById('connect-btn').classList.add('connected-btn');
        bluetoothDevice.addEventListener('gattserverdisconnected', () => {
            resetConnectionStatus('ESP32 disconnected. Tap Scan & connect to reconnect.');
        });
        document.getElementById('ble-data-status').textContent = 'BLE connected. Waiting for an ESP32 telemetry packet…';
        clearTimeout(noDataTimer);
        noDataTimer = setTimeout(() => {
            if (receivedNotificationCount === 0 && bluetoothDevice?.gatt?.connected) {
                document.getElementById('ble-data-status').textContent = 'BLE is connected but no data arrived. Flash the ElderCare sketch to this board, set useWiFiMode = false, then reconnect.';
            }
        }, 7000);
        
        const patientCardHeader = document.querySelector('.status-card h2');
        if (patientCardHeader) patientCardHeader.textContent = "Active Patient Monitoring";

    } catch (error) {
        console.error("BLE Error:", error);
        const statusEl = document.getElementById('conn-status');
        statusEl.textContent = "● Disconnected";
        statusEl.className = "badge disconnected";
        document.getElementById('ble-data-status').textContent = error?.message || 'Could not connect. Check Bluetooth and try again.';
    }
});

function resetConnectionStatus(message) {
    clearTimeout(noDataTimer);
    const status = document.getElementById('conn-status');
    status.textContent = '● Disconnected';
    status.className = 'badge disconnected';
    document.getElementById('connect-btn').textContent = 'Scan & connect';
    document.getElementById('connect-btn').classList.remove('connected-btn');
    document.getElementById('ble-data-status').textContent = message;
}

function clearMonitoringData() {
    receivedNotificationCount = 0;
    lastAccelerometerValue = null;
    lastThresholdAcceleration = null;
    wasFallActive = false;
    clearTimeout(noDataTimer);
    for (const frame of pendingFrames.values()) clearTimeout(frame.timeout);
    pendingFrames.clear();
    heartRateHistory.length = 0;
    gpsTrail.length = 0;
    gpsPath.setLatLngs([]);
    if (marker) { map.removeLayer(marker); marker = null; }
    document.querySelector('.status-card h2').textContent = 'Waiting for patient data';
    const details = document.querySelectorAll('.status-card > p');
    if (details[0]) details[0].textContent = 'Age: — | Address: —';
    if (details[1]) details[1].textContent = 'Tel: —';
    document.getElementById('hr-value').textContent = '—';
    document.getElementById('hr-chart-latest').textContent = '—';
    document.getElementById('hr-status').textContent = 'Waiting for data';
    document.getElementById('hr-chart-status').textContent = 'Waiting for heart-rate data';
    document.getElementById('spo2-value').textContent = '—';
    document.getElementById('spo2-fill').style.width = '0%';
    document.getElementById('accel-value').textContent = '—';
    document.getElementById('accel-status').textContent = 'Live movement';
    document.getElementById('fall-badge').textContent = '● UNKNOWN';
    document.getElementById('fall-badge').className = 'badge unknown';
    document.getElementById('fall-text').textContent = 'Status unavailable';
    document.getElementById('gps-coords').textContent = '—';
    document.getElementById('gps-address').textContent = 'Waiting for location';
    document.getElementById('gps-updated').textContent = 'Waiting for GPS data';
    drawHeartRateChart();
}

function resizeHeartRateChart() {
    const canvas = document.getElementById('hr-chart');
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * scale);
    canvas.height = Math.round(rect.height * scale);
    drawHeartRateChart();
}

function drawHeartRateChart() {
    const canvas = document.getElementById('hr-chart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const scale = window.devicePixelRatio || 1;
    const width = canvas.width / scale;
    const height = canvas.height / scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const left = 32, right = width - 8, top = 12, bottom = height - 14;
    ctx.font = '10px system-ui, sans-serif';
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,.09)';
    ctx.fillStyle = '#8b9bb4';
    for (const mark of [0, 50, 100, 150]) {
        const y = bottom - (mark / 150) * (bottom - top);
        ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
        ctx.fillText(String(mark), 2, y + 3);
    }
    if (heartRateHistory.length < 2) return;
    const points = heartRateHistory.slice(-HR_HISTORY_LIMIT);
    ctx.strokeStyle = '#7dc8ff';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    points.forEach((value, index) => {
        const x = left + (index / Math.max(1, HR_HISTORY_LIMIT - 1)) * (right - left);
        const y = bottom - (Math.max(0, Math.min(150, value)) / 150) * (bottom - top);
        if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    points.forEach((value, index) => {
        const x = left + (index / Math.max(1, HR_HISTORY_LIMIT - 1)) * (right - left);
        const y = bottom - (Math.max(0, Math.min(150, value)) / 150) * (bottom - top);
        ctx.fillStyle = '#18181b'; ctx.strokeStyle = '#7dc8ff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });
}
window.addEventListener('resize', resizeHeartRateChart);
requestAnimationFrame(resizeHeartRateChart);

function joinChunks(parts) {
    const size = parts.reduce((total, part) => total + part.length, 0);
    const result = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
        result.set(part, offset);
        offset += part.length;
    }
    return result;
}

function handleData(event) {
    receivedNotificationCount += 1;
    clearTimeout(noDataTimer);
    document.getElementById('ble-data-status').textContent = `BLE notification ${receivedNotificationCount} received; assembling ESP32 data…`;
    const view = event.target.value;
    const packet = new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice();
    const header = decoder.decode(packet.slice(0, 10));
    const match = /^@([0-9A-Fa-f]{4})([0-9A-Fa-f]{2})([0-9A-Fa-f]{2}):$/.exec(header);

    if (match && packet.length >= 10) {
        const id = match[1].toUpperCase();
        const sequence = parseInt(match[2], 16);
        const total = parseInt(match[3], 16);
        if (!total || sequence >= total) return;
        if (!pendingFrames.has(id)) {
            const frame = { total: total, parts: new Array(total), received: 0 };
            frame.timeout = setTimeout(() => pendingFrames.delete(id), 5000);
            pendingFrames.set(id, frame);
        }
        const frame = pendingFrames.get(id);
        if (frame.total !== total) {
            clearTimeout(frame.timeout);
            pendingFrames.delete(id);
            return;
        }
        if (!frame.parts[sequence]) {
            frame.parts[sequence] = packet.slice(10);
            frame.received += 1;
        }
        if (frame.received === frame.total) {
            clearTimeout(frame.timeout);
            pendingFrames.delete(id);
            handleJsonText(decoder.decode(joinChunks(frame.parts)));
        }
        return;
    }

    // Also accept a single raw JSON notification from older firmware.
    rawJsonBuffer += decoder.decode(packet).replace(/\0+$/u, '');
    if (rawJsonBuffer.length > 4096) rawJsonBuffer = "";
    try {
        JSON.parse(rawJsonBuffer);
        const complete = rawJsonBuffer;
        rawJsonBuffer = "";
        handleJsonText(complete);
    } catch (_) {
        if (!rawJsonBuffer.includes('{')) rawJsonBuffer = "";
    }
}

function handleJsonText(value) {
    console.log("Complete BLE JSON:", value);
    try {
        const data = JSON.parse(value);
        const connStatus = document.getElementById('conn-status');
        connStatus.textContent = '● BLE Connected · Data received';
        connStatus.className = 'badge connected';
        document.getElementById('ble-data-status').textContent = `Live ESP32 data received at ${new Date().toLocaleTimeString()}`;

        const statusHeading = document.querySelector('.status-card h2');
        if (data.name !== undefined && statusHeading) statusHeading.textContent = String(data.name);
        const statusParagraphs = document.querySelectorAll('.status-card > p');
        if (statusParagraphs[0]) statusParagraphs[0].textContent = `Age: ${data.age ?? '—'} | Address: live GPS below`;
        if (statusParagraphs[1]) statusParagraphs[1].textContent = `Tel: ${data.phone ?? data.tel ?? '—'}`;

        // Heart Rate (Supports hr, heartRate, bpm, heart_rate, pulse)
        const heartRate = data.hr !== undefined ? data.hr : 
                          (data.heartRate !== undefined ? data.heartRate : 
                          (data.bpm !== undefined ? data.bpm : 
                          (data.heart_rate !== undefined ? data.heart_rate : data.pulse)));
        
        if (heartRate !== undefined) {
            const numericHeartRate = Number(heartRate);
            if (Number.isFinite(numericHeartRate) && numericHeartRate >= 0 && numericHeartRate <= 250) {
                document.getElementById('hr-value').textContent = numericHeartRate;
                document.getElementById('hr-chart-latest').textContent = numericHeartRate;
                heartRateHistory.push(numericHeartRate);
                if (heartRateHistory.length > HR_HISTORY_LIMIT) heartRateHistory.shift();
                document.getElementById('hr-status').textContent = numericHeartRate === 0 ? 'ESP32 reports 0 bpm (no valid pulse)' : 'Live reading';
                document.getElementById('hr-chart-status').textContent = numericHeartRate === 0 ? 'ESP32 reports 0 bpm' : `Updated ${new Date().toLocaleTimeString()}`;
                drawHeartRateChart();
            }
        }

        // SpO2 Level
        const oxygen = data.spo2 !== undefined ? data.spo2 : (data.oxygen !== undefined ? data.oxygen : data.spO2);
        if (oxygen !== undefined) {
            const numericOxygen = Number(oxygen);
            if (Number.isFinite(numericOxygen) && numericOxygen >= 0 && numericOxygen <= 100) {
                document.getElementById('spo2-value').textContent = numericOxygen;
                document.getElementById('spo2-fill').style.width = numericOxygen + '%';
            }
        }

        // Fall Detection
        const fallState = data.fall !== undefined ? data.fall : (data.fallDetected !== undefined ? data.fallDetected : data.fall_detected);
        const fallTextValue = String(fallState).trim().toUpperCase();
        const fallActive = fallState === true || fallState === 1 || fallTextValue === 'YES' || fallTextValue === 'TRUE';
        if (!fallActive && wasFallActive) lastThresholdAcceleration = null;
        wasFallActive = fallActive;
        const accelVal = data.fallAccel !== undefined ? data.fallAccel :
            (data.accel !== undefined ? data.accel : (data.acceleration !== undefined ? data.acceleration : data.acc));
        if (accelVal !== undefined) {
            const numericAccel = typeof accelVal === 'object' ?
                Math.sqrt((accelVal.x||0)**2 + (accelVal.y||0)**2 + (accelVal.z||0)**2) : Number(accelVal);
            if (Number.isFinite(numericAccel) && numericAccel >= 0) {
                if (fallActive) {
                    if (numericAccel > 15) lastThresholdAcceleration = numericAccel;
                    const frozen = numericAccel > 15 ? numericAccel : (lastThresholdAcceleration ?? lastAccelerometerValue);
                    if (frozen !== null && frozen !== undefined) {
                        document.getElementById('accel-value').textContent = Number(frozen).toFixed(2);
                        document.getElementById('accel-status').textContent = frozen > 15 ?
                            'Impact value held at fall trigger' :
                            (data.fallAccel !== undefined ? 'Movement value held when SOS triggered' : 'Holding last reading; upload the fallAccel sketch patch');
                    }
                } else {
                    lastAccelerometerValue = numericAccel;
                    if (numericAccel > 15) lastThresholdAcceleration = numericAccel;
                    document.getElementById('accel-value').textContent = numericAccel.toFixed(2);
                    document.getElementById('accel-status').textContent = numericAccel > 15 ? 'Threshold crossed (>15 m/s²)' : 'Live movement';
                }
            }
        }
        if (fallState !== undefined) {
            const fallBadge = document.getElementById('fall-badge');
            const fallText = document.getElementById('fall-text');
            if (fallActive) {
                fallBadge.textContent = "● FALL DETECTED";
                fallBadge.className = "badge disconnected";
                fallText.textContent = "Emergency alert triggered!";
            } else {
                fallBadge.textContent = "● NO (✓)";
                fallBadge.className = "badge connected";
                fallText.textContent = "No emergency reported";
            }
        }

        // GPS Coordinates
        const latitude = data.lat !== undefined ? data.lat : (data.latitude !== undefined ? data.latitude : data.GPS_lat);
        const longitude = data.lng !== undefined ? data.lng : (data.lon !== undefined ? data.lon : (data.longitude !== undefined ? data.longitude : data.GPS_lng));
        const gpsFlag = data.gpsValid === undefined || data.gpsValid === true || data.gpsValid === 1 ||
            String(data.gpsValid).trim().toUpperCase() === 'YES' || String(data.gpsValid).trim().toUpperCase() === 'TRUE';
        const numericLatitude = Number(latitude);
        const numericLongitude = Number(longitude);
        const firmwareFallback = latitude !== undefined && longitude !== undefined &&
            Math.abs(numericLatitude - 5.1537) < 0.00001 && Math.abs(numericLongitude - 100.4935) < 0.00001;
        if (gpsFlag && !firmwareFallback && latitude !== undefined && longitude !== undefined &&
            Number.isFinite(numericLatitude) && Number.isFinite(numericLongitude) &&
            numericLatitude >= -90 && numericLatitude <= 90 && numericLongitude >= -180 && numericLongitude <= 180) {
            document.getElementById('gps-coords').textContent = `${Number(latitude).toFixed(4)}°, ${Number(longitude).toFixed(4)}°`;
            document.getElementById('gps-address').textContent = 'Address lookup is off; see live coordinates and map';
            document.getElementById('gps-updated').textContent =
                "GPS updated " + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            
            const point = [numericLatitude, numericLongitude];
            gpsTrail.push(point);
            if (gpsTrail.length > 25) gpsTrail.shift();
            gpsPath.setLatLngs(gpsTrail);
            if (!marker) marker = L.marker(point).addTo(map);
            else marker.setLatLng(point);
            marker.bindPopup("Patient live location");
            map.setView(point, Math.max(map.getZoom(), 16), { animate: false });
            setTimeout(() => { map.invalidateSize(); }, 200);
        } else if (!gpsFlag) {
            document.getElementById('gps-updated').textContent = "No current GPS fix; map keeps last known point";
        } else if (firmwareFallback) {
            document.getElementById('gps-updated').textContent = "No GPS fix: ESP32 is sending its fallback coordinates, not a live fix";
            document.getElementById('gps-address').textContent = 'Waiting for GPS lock';
        }
    } catch (e) {
        console.error("Failed to parse incoming BLE JSON:", value);
        document.getElementById('ble-data-status').textContent = 'ESP32 notifications arrived, but they were not complete valid JSON. Check the ESP32 chunked BLE firmware.';
    }
                                                              }
