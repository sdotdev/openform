//! A small controller board around esp32sim's ESP32-S3: two screens, a button and an LED.
mod ssd1306;

use esp_periph::i2c::I2cDevice;
use esp_soc::devices::DcsPanel;
use esp_soc::{BoardModel, SocBus, Stop};
use esp32s3::usb_otg::HostView;
use ssd1306::Ssd1306;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub const CPU_HZ: u64 = esp32s3::periph::CPU_HZ;
const LED: u8 = 5;
const TFT_RESET: u8 = 6;
const TFT_DATA: u8 = 7;
const TFT_SELECT: u8 = 10;
const SDA: u8 = 8;
const SCL: u8 = 9;

/// The parts' state, shared between the emulated board and whoever is looking at it.
pub struct Parts {
    pub oled: Ssd1306,
    pub tft: DcsPanel,
    tft_selected: bool,
    pub led: bool,
    pub led_changes: u32,
}

struct Board(Arc<Mutex<Parts>>);
struct Oled(Arc<Mutex<Parts>>);

impl I2cDevice for Oled {
    fn pins(&self) -> Option<(u8, u8)> { Some((SDA, SCL)) }
    fn start(&mut self, read: bool) -> bool { self.0.lock().unwrap().oled.start(); !read }
    fn write(&mut self, byte: u8) -> bool { self.0.lock().unwrap().oled.write(byte); true }
    fn read(&mut self) -> u8 { 0xff }
}

impl BoardModel for Board {
    fn name(&self) -> &'static str { "controller" }
    fn i2c_devices(&mut self) -> Vec<(u8, u8, Box<dyn I2cDevice>)> { vec![(0, 0x3c, Box::new(Oled(self.0.clone())))] }
    fn gpio_changes(&mut self, changes: &[(u8, bool)]) {
        let mut parts = self.0.lock().unwrap();
        for &(pin, high) in changes {
            match pin {
                LED => { parts.led = high; parts.led_changes += 1; }
                TFT_DATA => parts.tft.dc = high,
                TFT_SELECT => parts.tft_selected = !high,
                TFT_RESET if !high => parts.tft.reset(),
                _ => {}
            }
        }
    }
    fn spi_tx(&mut self, _host: u8, data: &[u8]) {
        let mut parts = self.0.lock().unwrap();
        if parts.tft_selected { for &byte in data { parts.tft.byte(byte); } }
    }
}

pub struct Twin {
    pub machine: esp32s3::Machine,
    pub parts: Arc<Mutex<Parts>>,
}

/// The trial's folder, which holds build/ and .cache/.
pub fn trial_folder() -> PathBuf { Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf() }

impl Twin {
    /// Boots a compiled sketch from the chip's own mask ROM and the sketch's own bootloader.
    /// `script` holds host actions, one per line, such as `1.5 press 4 100`.
    pub fn boot(sketch: &str, script: &str) -> Twin {
        let read = |path: PathBuf| std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        let build = trial_folder().join("build").join(sketch);
        let mut machine = esp32s3::machine([0x02, 0, 0, 0, 0, 1]);
        let parts = Arc::new(Mutex::new(Parts {
            oled: Ssd1306::default(), tft: DcsPanel::st7789(), tft_selected: false, led: false, led_changes: 0,
        }));
        machine.bus.board = Box::new(Board(parts.clone()));
        machine.bus.attach_board_devices();
        machine.bus.set_flash_size(4 << 20);
        machine.load_rom(&read(trial_folder().join(".cache/roms/esp32s3_rev0_rom.elf"))).unwrap();
        for (offset, part) in [(0, "bootloader.bin"), (0x8000, "partitions.bin"), (0x10000, "bin")] {
            machine.write_flash(offset, &read(build.join(format!("{sketch}.ino.{part}")))).unwrap();
        }
        machine.console.capture = true;
        machine.script.log = false;
        machine.load_script(script).unwrap();
        machine.boot_rom();
        Twin { machine, parts }
    }

    /// Runs until the given time since power-on. Panics if the chip stops or resets.
    pub fn run_to(&mut self, seconds: f64) {
        self.machine.max_cycles = (seconds * CPU_HZ as f64) as u64;
        let stop = self.machine.run(u64::MAX);
        assert!(matches!(stop, Stop::Halted) && self.machine.seconds() >= seconds - 0.001,
            "stopped at {:.3} s: {stop:?}\n{}", self.machine.seconds(), self.uart());
    }

    pub fn uart(&self) -> String { String::from_utf8_lossy(&self.machine.console.uart0).into_owned() }
    pub fn usb_serial(&self) -> String { String::from_utf8_lossy(&self.machine.console.usb).into_owned() }
    pub fn usb_host(&self) -> &HostView { &self.machine.bus.periph.usb_otg.host }

    /// The 240x240 colour screen the right way up, as RGB565. The panel is mounted upside down
    /// in the controller's 240x320 memory, which is what Adafruit's library expects.
    pub fn tft_image(&self) -> Vec<u16> {
        let parts = self.parts.lock().unwrap();
        (0..240 * 240).map(|i| parts.tft.gram[(239 - i / 240) * 240 + (239 - i % 240)]).collect()
    }

    pub fn oled_image(&self) -> Vec<u16> {
        self.parts.lock().unwrap().oled.image().iter().map(|&on| if on { 0xffff } else { 0 }).collect()
    }
}
