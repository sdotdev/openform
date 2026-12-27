// Every bundled library that applies to the ESP32-S3, so that each one is
// compiled and linked against the trimmed SDK.
#include <ArduinoOTA.h>
#include <AsyncUDP.h>
#include <BLEDevice.h>
#include <Console.h>
#include <DNSServer.h>
#include <EEPROM.h>
#include <ESP_I2S.h>
#include <ESP32_NOW.h>
#include <ESPmDNS.h>
#include <ETH.h>
#include <FFat.h>
#include <HTTPClient.h>
#include <HTTPUpdate.h>
#include <HTTPUpdateServer.h>
#include <SHA1Builder.h>
#include <LittleFS.h>
#include <NetBIOS.h>
#include <NetworkClientSecure.h>
#include <PPP.h>
#include <Preferences.h>
#include <SD.h>
#include <SD_MMC.h>
#include <SPI.h>
#include <SPIFFS.h>
#include <Ticker.h>
#include <Update.h>
#include <USB.h>
#include <USBHIDMouse.h>
#include <USBMSC.h>
#include <WebServer.h>
#include <WiFi.h>
#include <WiFiProv.h>
#include <Wire.h>

AsyncUDP udp;
DNSServer dns;
I2SClass i2s;
Ticker ticker;
USBHIDMouse mouse;
USBMSC disk;
HTTPUpdateServer updateServer;
WebServer server(80);

void setup() {
  Serial.begin(115200);
  EEPROM.begin(64);
  Console.begin();
  i2s.begin(I2S_MODE_STD, 16000, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO);
  ESP_NOW.begin();
  ETH.begin();
  FFat.begin(true);
  SD_MMC.begin();
  SPIFFS.begin(true);
  NBNS.begin("openform");
  PPP.begin(PPP_MODEM_SIM7600);
  SHA1Builder sha;
  sha.begin();
  udp.listen(1234);
  dns.start(53, "*", WiFi.softAPIP());
  updateServer.setup(&server);
  WiFiProv.beginProvision(NETWORK_PROV_SCHEME_SOFTAP);
  mouse.begin();
  disk.begin(64, 512);
  USB.begin();
}

void loop() {}
