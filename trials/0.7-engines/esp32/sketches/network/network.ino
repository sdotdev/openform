// The larger libraries users are likely to reach for.
#include <WiFi.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <ESPmDNS.h>
#include <ArduinoOTA.h>
#include <Preferences.h>
#include <LittleFS.h>
#include <SD.h>
#include <BLEDevice.h>

WebServer server(80);
Preferences prefs;

void setup() {
  Serial.begin(115200);
  prefs.begin("app");
  LittleFS.begin(true);
  SD.begin(10);
  WiFi.begin("example-network", "example-password");
  MDNS.begin("openform");
  ArduinoOTA.begin();
  server.on("/", []() { server.send(200, "text/plain", "ok"); });
  server.begin();
  BLEDevice::init("openform");
  BLEDevice::createServer()->getAdvertising()->start();
}

void loop() {
  server.handleClient();
  ArduinoOTA.handle();
  if (WiFi.status() == WL_CONNECTED) {
    NetworkClientSecure client;
    client.setInsecure();
    HTTPClient http;
    http.begin(client, "https://example.com");
    Serial.println(http.GET());
    http.end();
  }
  delay(10);
}
