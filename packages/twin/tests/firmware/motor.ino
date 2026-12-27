// Runs a motor through a driver. The computer sends f, b or s, and then a speed from 0 to 255.
void setup() {
  pinMode(6, OUTPUT);
  pinMode(7, OUTPUT);
  pinMode(8, OUTPUT);
  Serial.begin(115200);
  Serial.println("ready");
}

void loop() {
  if (!Serial.available()) return;
  char way = Serial.read();
  if (way == '\n') return;
  int speed = Serial.parseInt();
  digitalWrite(7, way == 'f');
  digitalWrite(8, way == 'b');
  analogWrite(6, speed);
  Serial.print(way);
  Serial.println(speed);
}
