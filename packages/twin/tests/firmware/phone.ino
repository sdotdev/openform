// A lamp that a phone switches: the board makes its own Wi-Fi network and serves one page.
#include <WiFi.h>
#include <WebServer.h>

WebServer server(80);
const int LAMP = 4;
bool on = false;

void page() {
  String html = "<!doctype html><meta name=viewport content='width=device-width'>"
                "<style>body{font-family:sans-serif;text-align:center}a,input{font-size:1.4em}</style>"
                "<h1>Lamp</h1><p>The lamp is ";
  html += on ? "on" : "off";
  html += ".</p><p><a href='/toggle'>Switch</a></p>"
          "<form method=post action=/name><input name=who placeholder='Your name'><input type=submit value=Greet></form>";
  if (server.hasArg("who")) html += "<p>Hello, " + server.arg("who") + "</p>";
  server.send(200, "text/html", html);
}

void setup() {
  Serial.begin(115200);
  pinMode(LAMP, OUTPUT);
  WiFi.softAP("Lamp", "lamp1234");
  server.on("/", page);
  server.on("/name", page);
  server.on("/toggle", [] {
    on = !on;
    digitalWrite(LAMP, on);
    server.sendHeader("Location", "/");
    server.send(303);
  });
  server.begin();
  Serial.println("ready");
}

void loop() { server.handleClient(); }
