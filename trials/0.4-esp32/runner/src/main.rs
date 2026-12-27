//! Runs each sketch once, prints what it did and how fast, and saves both screens as PNG files.
use emu_core::Core;
use s3_twin::{trial_folder, Twin, CPU_HZ};
use std::time::Instant;

fn main() {
    let screens = trial_folder().join("screenshots");
    std::fs::create_dir_all(&screens).unwrap();
    for (sketch, seconds, script) in [
        ("serial", 3.0, "1.2 uart0 hello\n1.2 serial hey"),
        ("button", 10.0, "1.5 press 4 150\n2.0 press 4 100"),
        ("oled-i2c", 10.0, ""),
        ("tft-spi", 10.0, ""),
        ("usb-keyboard", 10.0, "3.0 press 4 150"),
    ] {
        let mut twin = Twin::boot(sketch, script);
        twin.run_to(1.0); // measure after start-up
        let start = Instant::now();
        twin.run_to(seconds);
        let speed = (seconds - 1.0) / start.elapsed().as_secs_f64();
        println!("== {sketch}: {speed:.2} times real time after start-up");
        let boot = twin.uart().find("entry 0x").unwrap_or(0);
        for line in twin.uart()[boot..].lines().skip(1).take(14) { println!("   {line}"); }
        let save = |name: &str, pixels: &[u16], width: usize, scale| {
            let path = screens.join(name);
            esp_soc::png::write_png_rgb565(path.to_str().unwrap(), pixels, width, pixels.len() / width, scale).unwrap();
        };
        match sketch {
            "oled-i2c" => save("oled-i2c.png", &twin.oled_image(), 128, 4),
            "tft-spi" => save("tft-spi.png", &twin.tft_image(), 240, 2),
            "usb-keyboard" => {
                let host = twin.usb_host();
                println!("   the simulated host sees: {:?}, vendor and product {:02x?}", host.product, &host.device_descriptor[8..12]);
                for (ms, report) in &host.reports { println!("   {ms} ms after attaching: report {report:02x?}"); }
            }
            _ => {}
        }
    }
    // The same busy sketch with generated machine code switched off, to see what that code contributes.
    if cfg!(target_arch = "aarch64") {
        let mut twin = Twin::boot("serial", "");
        for core in &mut twin.machine.cores { core.set_jit(false); }
        twin.run_to(1.0);
        let start = Instant::now();
        twin.run_to(3.0);
        println!("== serial, native code off: {:.2} times real time after start-up", 2.0 / start.elapsed().as_secs_f64());
    }
    if let Ok(status) = std::fs::read_to_string("/proc/self/status") {
        println!("{}", status.lines().find(|l| l.starts_with("VmHWM")).unwrap_or("").replace("VmHWM:", "peak memory:"));
    }
    println!("emulated clock: {} MHz. Processor: {}", CPU_HZ / 1_000_000, std::env::consts::ARCH);
}
