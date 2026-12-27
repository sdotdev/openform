//! Register sequences TinyUSB uses that the keyboard sketch never reaches.
use esp32s3::usb_otg::UsbOtg;
use esp_periph::Device;

/// How TinyUSB stops an IN endpoint that still has data to send: set NAK, wait for "NAK effective",
/// disable, wait for "disabled". Each control write is a read-modify-write, so it carries the enable bit.
#[test]
fn a_busy_in_endpoint_can_be_stopped_and_started_again() {
    const CTL: u32 = 0x920; // DIEPCTL1, then DIEPINT1 and DIEPTSIZ1
    const INT: u32 = 0x928;
    const SIZE: u32 = 0x930;
    const NAK: u32 = 1 << 17;
    const CLEAR_NAK: u32 = 1 << 26;
    const SET_NAK: u32 = 1 << 27;
    const DISABLE: u32 = 1 << 30;
    const ENABLE: u32 = 1 << 31;
    const DISABLED: u32 = 1 << 1;
    const NAK_EFFECTIVE: u32 = 1 << 6;
    let mut usb = UsbOtg::new();
    let or = |usb: &mut UsbOtg, bits: u32| { let value = usb.read(CTL) | bits; usb.write(CTL, value); };

    usb.write(SIZE, 1 << 19 | 8);
    usb.write(CTL, 64);
    or(&mut usb, CLEAR_NAK | ENABLE);
    assert_eq!(usb.read(CTL) & (ENABLE | NAK), ENABLE);

    or(&mut usb, SET_NAK);
    assert_ne!(usb.read(INT) & NAK_EFFECTIVE, 0, "TinyUSB would wait here for ever");
    assert_eq!(usb.read(CTL) & (ENABLE | NAK), ENABLE | NAK, "still enabled, no longer sending");
    or(&mut usb, DISABLE);
    assert_ne!(usb.read(INT) & DISABLED, 0);
    assert_eq!(usb.read(CTL) & ENABLE, 0);
    usb.write(INT, DISABLED);
    assert_eq!(usb.read(INT) & DISABLED, 0);

    or(&mut usb, CLEAR_NAK | ENABLE);
    assert_eq!(usb.read(CTL) & (ENABLE | NAK), ENABLE);
    assert_eq!(usb.read(INT) & NAK_EFFECTIVE, 0);
}
