# Preserve the accelerometer value at a fall

The current fall-alarm packet in the sketch sends `accel: 0.0`, so the PWA cannot know the impact magnitude after the alarm starts. Add a latched `fallAccel` value to the ESP32 packet, then upload the sketch to the board.

## 1. Add globals beside `bool fallDetected = false;`

```cpp
float lastAccelMagnitude = 0.0;
float fallTriggerAccel = 0.0;
```

## 2. In the long-press SOS block

Immediately before `fallDetected = true;`, add:

```cpp
fallTriggerAccel = lastAccelMagnitude;
```

This records the latest movement reading for a manual SOS, which has no impact threshold crossing.

## 3. Keep the latest normal accelerometer magnitude

Immediately after the existing `totalAcc` calculation, add:

```cpp
lastAccelMagnitude = totalAcc;
```

## 4. Capture the threshold crossing

In the existing `if (totalAcc > FALL_THRESHOLD)` block, add this line before `fallDetected = true;`:

```cpp
fallTriggerAccel = totalAcc;
```

## 5. Send the saved value in the alarm packet

In the `if (fallDetected)` JSON block, replace:

```cpp
doc["accel"] = 0.0;
```

with:

```cpp
doc["accel"] = fallTriggerAccel;
doc["fallAccel"] = fallTriggerAccel;
```

The PWA freezes this value while the fall alarm is active. For a sensor-triggered fall, it should be the ESP32 magnitude that crossed `FALL_THRESHOLD` (15.0 m/s²). For manual SOS, it is the last movement reading before the button hold triggered the alarm.
