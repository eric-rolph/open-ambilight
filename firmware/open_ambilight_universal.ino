/*
 * Open Ambilight Universal Microcontroller Firmware (FastLED)
 * ---------------------------------------------------------
 * Works on: Arduino Uno / Nano / Mega, ESP32, ESP8266, RP2040 (Raspberry Pi Pico), Teensy, STM32.
 * Protocols: Auto-detects BOTH Adalight ('Ada' + hi + lo + chk) AND TPM2 (0xC9 0xDA + len + ... + 0x36)!
 * LED Chips: WS2812B, SK6812, WS2811, WS2813, WS2815, NEOPIXEL, APA102, SK9822, UCS1903.
 *
 * Setup:
 *   1. Install "FastLED" in Arduino Library Manager (or PlatformIO).
 *   2. Set MAX_LEDS, DATA_PIN, LED_TYPE, and COLOR_ORDER below.
 *   3. Flash to your microcontroller, open Open Ambilight in Chrome/Edge,
 *      select "USB Serial (Adalight / TPM2)", and click Connect!
 */

#include <FastLED.h>

// ===================== USER CONFIGURATION =====================
#define MAX_LEDS     300       // Maximum LEDs supported by your strip
#define DATA_PIN     6         // Arduino: 6 | ESP32: 16 | ESP8266: D4 | RP2040: 2
// #define CLOCK_PIN 13        // Uncomment for 4-wire SPI chips (APA102 / SK9822 / WS2801)
#define BAUD_RATE    115200    // Match Open Ambilight baud rate (115200, 230400, 500000, or 921600)
#define LED_TYPE     WS2812B   // WS2812B, WS2811, WS2813, WS2815, SK6812, NEOPIXEL, APA102, SK9822
#define COLOR_ORDER  GRB       // GRB (WS2812B/SK6812), BRG (WS2811 12V), BGR (APA102), RGB
// ==============================================================

CRGB leds[MAX_LEDS];

void setup() {
  Serial.begin(BAUD_RATE);
#ifdef CLOCK_PIN
  FastLED.addLeds<LED_TYPE, DATA_PIN, CLOCK_PIN, COLOR_ORDER>(leds, MAX_LEDS);
#else
  FastLED.addLeds<LED_TYPE, DATA_PIN, COLOR_ORDER>(leds, MAX_LEDS);
#endif
  FastLED.clear(true);

  // Brief startup rainbow blink to confirm wiring & power
  fill_rainbow(leds, min(MAX_LEDS, 60), 0, 7);
  FastLED.setBrightness(64);
  FastLED.show();
  delay(350);
  FastLED.setBrightness(255);
  FastLED.clear(true);

  Serial.print("Ada\n"); // Adalight handshake
}

static bool readExact(uint8_t* dst, size_t len, uint32_t timeoutMs = 200) {
  size_t got = 0;
  uint32_t start = millis();
  while (got < len) {
    if (Serial.available()) {
      dst[got++] = (uint8_t)Serial.read();
      start = millis();
    } else if (millis() - start > timeoutMs) {
      return false;
    }
  }
  return true;
}

void loop() {
  if (!Serial.available()) return;

  uint8_t b = (uint8_t)Serial.read();

  // ---- Protocol 1: Adalight ('A','d','a', hi, lo, chk, RGB...) ----
  if (b == 'A') {
    uint8_t hdr[5];
    if (!readExact(hdr, 5)) return;
    if (hdr[0] != 'd' || hdr[1] != 'a') return;
    uint8_t hi = hdr[2], lo = hdr[3], chk = hdr[4];
    if (chk != (hi ^ lo ^ 0x55)) return;

    uint16_t count = ((uint16_t)hi << 8) + lo + 1;
    uint16_t toShow = min((uint16_t)MAX_LEDS, count);
    uint8_t rgb[3];
    for (uint16_t i = 0; i < count; i++) {
      if (!readExact(rgb, 3)) return;
      if (i < toShow) {
        leds[i].setRGB(rgb[0], rgb[1], rgb[2]);
      }
    }
    FastLED.show();
    return;
  }

  // ---- Protocol 2: TPM2 (0xC9, 0xDA, lenHi, lenLo, RGB..., 0x36) ----
  if (b == 0xC9) {
    uint8_t hdr[3];
    if (!readExact(hdr, 3)) return;
    if (hdr[0] != 0xDA) return;
    uint16_t payloadLen = ((uint16_t)hdr[1] << 8) | hdr[2];
    uint16_t count = payloadLen / 3;
    uint16_t toShow = min((uint16_t)MAX_LEDS, count);
    uint8_t rgb[3];
    for (uint16_t i = 0; i < count; i++) {
      if (!readExact(rgb, 3)) return;
      if (i < toShow) {
        leds[i].setRGB(rgb[0], rgb[1], rgb[2]);
      }
    }
    // Consume any trailing padding + 0x36 end byte
    uint16_t rem = payloadLen - count * 3 + 1;
    for (uint16_t k = 0; k < rem; k++) {
      uint8_t tail;
      if (!readExact(&tail, 1)) return;
    }
    FastLED.show();
  }
}
