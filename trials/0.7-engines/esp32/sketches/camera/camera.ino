// Camera with octal PSRAM, a common ESP32-S3 board setup.
#include "esp_camera.h"

void setup() {
  Serial.begin(115200);
  camera_config_t config = {};
  config.pin_xclk = 15;
  config.pin_sccb_sda = 4;
  config.pin_sccb_scl = 5;
  config.pin_d0 = 11;
  config.pin_d1 = 9;
  config.pin_d2 = 8;
  config.pin_d3 = 10;
  config.pin_d4 = 12;
  config.pin_d5 = 18;
  config.pin_d6 = 17;
  config.pin_d7 = 16;
  config.pin_vsync = 6;
  config.pin_href = 7;
  config.pin_pclk = 13;
  config.pin_pwdn = -1;
  config.pin_reset = -1;
  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;
  config.frame_size = FRAMESIZE_VGA;
  config.jpeg_quality = 12;
  config.fb_count = 2;
  config.fb_location = CAMERA_FB_IN_PSRAM;
  Serial.println(esp_camera_init(&config));
}

void loop() {
  camera_fb_t *frame = esp_camera_fb_get();
  if (frame) {
    Serial.println(frame->len);
    esp_camera_fb_return(frame);
  }
  delay(1000);
}
