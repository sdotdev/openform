//! What an emulated ESP32-S3 can do with real compiled firmware. Each test boots the chip's own
//! mask ROM, then the sketch's bootloader and app, all unmodified.
use s3_twin::Twin;

#[test]
fn serial_works_both_ways_on_both_ports() {
    let mut twin = Twin::boot("serial", "1.2 uart0 hello\n1.2 serial hey");
    twin.run_to(1.4);
    let (uart, usb) = (twin.uart(), twin.usb_serial());
    assert!(uart.contains("uart count 0, ESP32-S3, 240 MHz, 2 cores"), "{uart}");
    assert!(uart.contains("uart heard: hello") && !uart.contains("hey"), "{uart}");
    assert!(usb.contains("usb count 0") && usb.contains("usb heard: hey") && !usb.contains("hello"), "{usb}");
}

#[test]
fn a_button_is_seen_by_polling_and_interrupt_and_lights_the_led() {
    let mut twin = Twin::boot("button", "1.5 press 4 150\n2.0 press 4 100");
    twin.run_to(1.4);
    assert!(!twin.uart().contains("pressed"));
    assert!(!twin.parts.lock().unwrap().led);
    twin.run_to(1.6);
    assert!(twin.uart().contains("pressed, 1 edges"), "{}", twin.uart());
    assert!(twin.parts.lock().unwrap().led);
    twin.run_to(2.5);
    assert!(twin.uart().contains("released, 4 edges"), "{}", twin.uart());
    assert!(!twin.parts.lock().unwrap().led);
}

#[test]
fn an_i2c_screen_shows_what_the_sketch_drew() {
    let mut twin = Twin::boot("oled-i2c", "");
    twin.run_to(2.0);
    let uart = twin.uart();
    assert!(uart.contains("0x3C answers: yes") && uart.contains("0x3D answers: no") && uart.contains("screen drawn"), "{uart}");
    let image = twin.oled_image();
    let lit = |x: usize, y: usize| image[y * 128 + x] != 0;
    // drawRect(0, 32, 128, 32): every edge pixel, and nothing just outside it.
    assert!((0..128).all(|x| lit(x, 32) && lit(x, 63) && !lit(x, 31)));
    assert!((32..64).all(|y| lit(0, y) && lit(127, y)));
    // fillCircle(20, 48, 10)
    assert!(lit(20, 48) && lit(11, 48) && lit(29, 48) && lit(20, 39) && !lit(9, 48) && !lit(31, 48) && !lit(12, 40));
    // The text starts at (4, 6), 2 pixels per dot, 8 letters 12 pixels wide.
    let text: Vec<usize> = (0..32 * 128).filter(|&i| image[i] != 0).collect();
    assert!(text.len() > 200 && text.iter().all(|i| (4..100).contains(&(i % 128)) && (6..22).contains(&(i / 128))));
}

#[test]
fn an_spi_screen_shows_what_the_sketch_drew() {
    let mut twin = Twin::boot("tft-spi", "");
    twin.run_to(2.5);
    assert!(twin.uart().contains("screen drawn"), "{}", twin.uart());
    let image = twin.tft_image();
    let at = |x: usize, y: usize| image[y * 240 + x];
    let (blue, red, green, white) = (0x001f, 0xf800, 0x07e0, 0xffff);
    for (x, y) in [(0, 0), (239, 0), (0, 239), (239, 239), (19, 20), (100, 20), (20, 80)] { assert_eq!(at(x, y), blue, "{x},{y}"); }
    for (x, y) in [(20, 20), (99, 20), (20, 79), (99, 79)] { assert_eq!(at(x, y), red, "{x},{y}"); }
    for (x, y) in [(170, 170), (131, 170), (209, 170), (170, 209)] { assert_eq!(at(x, y), green, "{x},{y}"); }
    assert!(image.iter().filter(|&&p| p == white).count() > 1000);
}

/// This is the state of esp32sim before our USB model: the controller reads as zero.
#[test]
fn without_a_usb_model_the_keyboard_never_starts() {
    let mut twin = Twin::boot("usb-keyboard", "3.0 press 4 150");
    twin.machine.bus.periph.usb_otg.present = false;
    twin.run_to(4.0);
    assert!(twin.uart().contains("USB.begin: failed"), "{}", twin.uart());
    assert!(twin.uart().contains("host connected: no") && !twin.uart().contains("host connected: yes"));
    assert!(twin.usb_host().reports.is_empty());
}

/// Presses the button at the given times, checks the keyboard was recognised, and returns its reports.
fn typed(presses: &[f64]) -> Vec<(u64, Vec<u8>)> {
    let script: Vec<String> = presses.iter().map(|at| format!("{at} press 4 150")).collect();
    let mut twin = Twin::boot("usb-keyboard", &script.join("\n"));
    twin.run_to(4.0);
    let host = twin.usb_host();
    assert!(twin.uart().contains("USB.begin: ok") && twin.uart().contains("host connected: yes"), "{}", twin.uart());
    assert!(host.configured && host.problems.is_empty(), "{host:?}");
    assert_eq!(host.device_descriptor[8..10], 0x303a_u16.to_le_bytes(), "Espressif's vendor number");
    assert_eq!(host.product, "ESP32S3_DEV", "the board's name in Arduino's settings");
    assert_eq!(host.report_descriptor[..4], [5, 1, 9, 6], "generic desktop, keyboard");
    host.reports.clone()
}

#[test]
fn with_our_usb_model_the_host_sees_a_keyboard_and_its_keys() {
    // Report 1: modifiers, reserved, six keys. From the USB HID usage tables: h 0x0b, i 0x0c,
    // c 0x06, and Left GUI (Command on a Mac) is modifier bit 3.
    let key = |modifiers, code| vec![1, modifiers, 0, code, 0, 0, 0, 0, 0];
    let once = [key(0, 0x0b), key(0, 0), key(0, 0x0c), key(0, 0), key(8, 0), key(8, 6), key(0, 0)];
    let keys = |reports: &[(u64, Vec<u8>)]| reports.iter().map(|(_, report)| report.clone()).collect::<Vec<_>>();

    let early = typed(&[2.0]);
    assert_eq!(keys(&early), once);
    let twice = typed(&[2.437, 3.25]);
    assert_eq!(keys(&twice), [once.clone(), once].concat());

    // The reports must follow the presses. The sketch looks at the button every 5 ms.
    let start = early[0].0;
    for (reports, pressed) in [(&early[..], 2.0), (&twice[..7], 2.437), (&twice[7..], 3.25)] {
        let expected = start as f64 + (pressed - 2.0) * 1000.0;
        for (ms, _) in reports { assert!((-8.0..=20.0).contains(&(*ms as f64 - expected)), "{ms} ms, expected about {expected}"); }
    }
    assert!((1900..2010).contains(&start), "the host starts counting when the keyboard attaches, soon after power-on: {start}");
}

#[test]
fn with_no_press_the_keyboard_types_nothing() {
    assert!(typed(&[]).is_empty());
}
