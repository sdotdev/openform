//! One simulated ESP32-S3 with nothing around it but its pins. The twin (TypeScript) is the world
//! outside: it hears of each pin that changes, and says what each pin gets.
//!
//! The twin answers from inside a call that the chip makes, while the chip is borrowed. So its
//! answers go into queues of their own, and the chip takes them before it looks at a pin again.
use esp32s3::Machine;
use esp32s3::usb_otg::Heard;
use esp_periph::i2c::I2cDevice;
use esp_soc::{board::{BoardEdge, SpiPins}, pins::ChipPins, BoardModel, SocBus, Stop};
use std::cell::{Cell, RefCell};

const PINS: usize = 49;
const BOOTLOADER: usize = 0;
const MIB: usize = 1 << 20;
/// A pin whose wire the sketch sets itself, and not a part of the chip.
const BY_THE_SKETCH: u32 = 256;
/// The first of the eight signals of the PWM hardware.
const PWM: u32 = 73;
/// A pin that any part of the chip can have, and not the one that is built onto it.
const BY_THE_MATRIX: u32 = 1;
/// The signals of the first SPI controller, from its clock to its last select.
const SPI_SIGNALS: std::ops::RangeInclusive<u32> = 101..=115;
/// Quicker than this, a wave is only followed as its average would be: not at all.
const QUICKEST_HZ: f64 = 40_000.0;

#[link(wasm_import_module = "twin")]
extern "C" {
    /// The pin drives its wire differently now. `drive` says how.
    fn driven(pin: u32);
    /// The voltage on a pin that is measured now. NaN when nothing sets it.
    fn measured(pin: u32) -> f32;
    fn failed(text: *const u8, len: usize);
    /// The chip calls an address on the I2C wires at these two pins. Not 0 when somebody answers.
    fn connect(data: u32, clock: u32, address: u32, write: u32) -> u32;
    fn write(byte: u32) -> u32;
    fn read() -> u32;
    fn stop();
    /// Bytes that the chip sends over SPI, and the pins that carry them and choose who hears them:
    /// a bit for each pin, as numbers that JavaScript can hold.
    fn sent(data: f64, clock: f64, selects: f64, bytes: *const u8, len: usize);
    /// What the computer at the other end of the USB cable hears. `kind` is a `Heard`.
    fn usb(kind: u32, bytes: *const u8, len: usize);
}

thread_local! {
    static CHIP: RefCell<Option<Box<Machine>>> = const { RefCell::new(None) };
    static CYCLES: Cell<u64> = const { Cell::new(0) };
    /// Which pins are outputs, their levels, and which have a pull-up or a pull-down.
    static ENABLED: Cell<u64> = const { Cell::new(0) };
    static HIGH: Cell<u64> = const { Cell::new(0) };
    static PULLS: Cell<(u64, u64)> = const { Cell::new((0, 0)) };
    /// Outputs that belong to a part of the chip, and those of them that the twin cannot follow.
    static INSIDE: Cell<u64> = const { Cell::new(0) };
    static UNSEEN: Cell<u64> = const { Cell::new(0) };
    /// The pins that SPI has: those that carry data and clock, and those that choose a part.
    static SPI: Cell<(u64, u64)> = const { Cell::new((0, 0)) };
    static WAVES: RefCell<Vec<Wave>> = const { RefCell::new(Vec::new()) };
    static EDGES: RefCell<Vec<(u8, bool)>> = const { RefCell::new(Vec::new()) };
    static LET_GO: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    /// What came out of the first serial port and out of the USB port in the last run.
    static PRINTED: RefCell<[Vec<u8>; 2]> = const { RefCell::new([Vec::new(), Vec::new()]) };
    static STARTS: Cell<u32> = const { Cell::new(0) };
}

fn fail(text: &str) -> u32 {
    // SAFETY: the text is readable for its length, and the twin copies it before it returns.
    unsafe { failed(text.as_ptr(), text.len()) }
    1
}

fn tell(changed: u64) {
    for pin in (0..PINS).filter(|pin| changed >> pin & 1 != 0) {
        // SAFETY: the twin only calls functions that leave CHIP alone.
        unsafe { driven(pin as u32) }
    }
}

/// What the PWM hardware puts on a pin. The emulator knows its figures and makes no edges.
struct Wave {
    pin: usize,
    /// Both in cycles of the chip's clock.
    period: f64,
    high: f64,
    /// Used from the next period on, as the hardware does it.
    next: (f64, f64),
    began: f64,
    is_high: bool,
}

impl Wave {
    /// Never past `began + period`, and at once for a wave that begins.
    fn edge(&self) -> f64 {
        self.began + if self.is_high && self.high < self.period { self.high } else { self.period }
    }
    /// Goes over its next edge. False when its level stays the same.
    fn pass(&mut self) -> bool {
        let (was, at) = (self.is_high, self.edge());
        if at >= self.began + self.period {
            self.began = at;
            (self.period, self.high) = self.next;
            self.is_high = self.high > 0.0;
        } else {
            self.is_high = false;
        }
        was != self.is_high
    }
}

/// Looks which pins the parts of the chip have now, and what the PWM hardware does with its own.
fn look_inside(chip: &Machine) {
    let gpio = &chip.bus.periph.gpio;
    let now = chip.bus.cycles() as f64;
    let (mut inside, mut unseen, mut changed) = (0u64, 0u64, 0u64);
    WAVES.with_borrow_mut(|waves| {
        for pin in 0..PINS {
            let signal = gpio.func_out_sel[pin] & 0x1ff;
            let wave = if signal == BY_THE_SKETCH || gpio.enable >> pin & 1 == 0 { None } else {
                inside |= 1 << pin;
                let wave = chip.bus.periph.ledc.output(gpio, pin as u8).filter(|&(hz, _)| hz > 0.0 && hz <= QUICKEST_HZ);
                if wave.is_none() && (PWM..PWM + 8).contains(&signal) { unseen |= 1 << pin; }
                wave
            };
            let at = waves.iter().position(|w| w.pin == pin);
            match (wave, at) {
                (None, None) => {}
                (None, Some(at)) => { waves.remove(at); changed |= 1 << pin; }
                (Some((hz, duty)), at) => {
                    let period = esp32s3::periph::CPU_HZ as f64 / hz;
                    let next = (period, period * f64::from(duty) / 65535.0);
                    match at {
                        Some(at) => waves[at].next = next,
                        None => {
                            waves.push(Wave { pin, period: next.0, high: next.1, next, began: now, is_high: next.1 > 0.0 });
                            changed |= 1 << pin;
                        }
                    }
                }
            }
        }
    });
    let (carry, choose) = SPI.get();
    if carry | choose != 0 {
        // A pin that the sketch gave another task, also when it is only an input now.
        let pins = ChipPins::S3.routes(gpio, &chip.bus.periph.io_mux);
        let free = (0..PINS).filter(|&pin| pins.function(pin, BY_THE_MATRIX) && !SPI_SIGNALS.contains(&(gpio.func_out_sel[pin] & 0x1ff)));
        let free = free.fold(0, |mask, pin| mask | 1u64 << pin);
        SPI.set((carry & !free, choose & !free));
        changed |= (carry | choose) & free;
    }
    UNSEEN.set(unseen);
    tell(changed | (INSIDE.replace(inside) ^ inside));
}

/// Everything on the wires of one of the two I2C controllers. The twin knows what that is.
struct Bus(Option<(u8, u8)>);

impl I2cDevice for Bus {
    // On whatever pins the sketch chose, and `routed` hears which.
    fn pins(&self) -> Option<(u8, u8)> { Some((u8::MAX, u8::MAX)) }
    fn routed(&mut self, pins: Option<(u8, u8)>) -> bool {
        self.0 = pins;
        let Some((data, clock)) = pins else { return false };
        // The controller only ever pulls these down, so between two bytes they rest on a pull-up.
        let both = 1 << data | 1 << clock;
        tell(both & !INSIDE.replace(INSIDE.get() | both));
        true
    }
    fn start_address(&mut self, _: u8, address: u8, read: bool) -> bool {
        // SAFETY: as in `tell`, here and in the three below.
        self.0.is_some_and(|(data, clock)| unsafe { connect(data.into(), clock.into(), address.into(), u32::from(!read)) } != 0)
    }
    fn write(&mut self, byte: u8) -> bool { (unsafe { write(byte.into()) }) != 0 }
    fn read(&mut self) -> u8 { (unsafe { read() }) as u8 }
    fn stop(&mut self) { unsafe { stop() } }
}

fn pulled(up: u64, down: u64) {
    let was = PULLS.replace((up, down));
    tell(((was.0 ^ up) | (was.1 ^ down)) & (!ENABLED.get() | INSIDE.get()));
}

fn heard(what: Heard, bytes: &[u8]) {
    // SAFETY: the bytes are readable for their length, and the twin copies them before it returns.
    unsafe { usb(what as u32, bytes.as_ptr(), bytes.len()) }
}

/// A chip that starts again has new parts inside, which know nobody.
fn listen(chip: &mut Machine) {
    chip.bus.periph.gpio.pulled = Some(pulled);
    chip.bus.periph.usb_otg.tell = Some(heard);
}

struct Wires;

impl BoardModel for Wires {
    fn i2c_devices(&mut self) -> Vec<(u8, u8, Box<dyn I2cDevice>)> {
        (0..2).map(|bus| (bus, 0, Box::new(Bus(None)) as Box<dyn I2cDevice>)).collect()
    }
    fn name(&self) -> &'static str { "openform" }
    fn gpio_output_at(&mut self, cycle: u64, _: &[(u8, bool)], enabled: u64, output: u64) {
        CYCLES.set(cycle);
        let was_on = ENABLED.replace(enabled);
        let was_high = HIGH.replace(output);
        // The level of a pin that is no output does not reach its wire.
        tell(((was_on ^ enabled) | ((was_high ^ output) & enabled)) & !INSIDE.get());
    }
    fn uses_spi_pins(&self) -> bool { true }
    fn spi_transfer_pins(&mut self, _: u8, pins: SpiPins, bytes: &[u8], answer: usize) -> Vec<u8> {
        // Between two transfers the chip holds its wires: data and clock low here, and a select high.
        let (carry, choose) = SPI.get();
        let by_the_sketch = ENABLED.get() & !INSIDE.get();
        let now = (carry | ((pins.mosi | pins.sclk) & !by_the_sketch), choose | (pins.cs & !by_the_sketch));
        SPI.set(now);
        tell((carry ^ now.0) | (choose ^ now.1));
        // SAFETY: the bytes are readable for their length, and the twin copies them before it returns.
        unsafe { sent(pins.mosi as f64, pins.sclk as f64, pins.cs as f64, bytes.as_ptr(), bytes.len()) }
        vec![0xff; answer]
    }
    fn take_edges(&mut self) -> Vec<BoardEdge> {
        let cycle = CYCLES.get();
        EDGES.take().into_iter().map(|(pin, level)| BoardEdge { cycle, pin, level }).collect()
    }
    fn released_inputs(&mut self) -> Vec<u8> { LET_GO.take() }
    fn next_deadline(&self) -> Option<u64> {
        WAVES.with_borrow(|waves| waves.iter().map(|wave| wave.edge().ceil() as u64).min())
    }
    fn advance_to(&mut self, cycle: u64) {
        // One at a time, because the twin asks for the level of the pin at each.
        while let Some((at, pin, changed)) = WAVES.with_borrow_mut(|waves| {
            let wave = waves.iter_mut().min_by(|a, b| a.edge().total_cmp(&b.edge()))?;
            let at = wave.edge();
            (at <= cycle as f64).then(|| (at, wave.pin, wave.pass()))
        }) {
            CYCLES.set(at as u64);
            if changed { tell(1 << pin); }
        }
        CYCLES.set(cycle);
    }
}

fn volts(pin: u8) -> f32 {
    // SAFETY: as in `tell`.
    unsafe { measured(u32::from(pin)) }
}

#[no_mangle]
pub extern "C" fn room(len: usize) -> *mut u8 { Box::into_raw(vec![0u8; len].into_boxed_slice()).cast() }

/// Starts the chip from its own start-up code (`rom`) with this flash.
///
/// # Safety
/// Both pointers come from `room` with the same lengths, and are given back here.
#[no_mangle]
pub unsafe extern "C" fn start(rom: *mut u8, rom_len: usize, flash: *mut u8, flash_len: usize) -> u32 {
    // SAFETY: the caller gives back what `room` made.
    let taken = |at: *mut u8, len| unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(at, len)) };
    let (rom, flash) = (taken(rom, rom_len), taken(flash, flash_len));
    std::panic::set_hook(Box::new(|info| { fail(&info.to_string()); }));
    // The size is in the header of the bootloader: 1, 2, 4, 8 or 16 MB.
    let size = MIB << (flash.get(BOOTLOADER + 3).copied().unwrap_or(0) >> 4).min(5);
    let mut chip = Box::new(esp32s3::machine([0x02, 0, 0, 0, 0, 1]));
    chip.bus.board = Box::new(Wires);
    chip.bus.attach_board_devices();
    chip.bus.set_flash_size(size.max(flash_len.next_multiple_of(MIB)));
    chip.console.capture = true;
    chip.script.log = false;
    chip.bus.periph.rtc.analog.ask = Some(volts);
    if let Err(why) = chip.load_rom(&rom) { return fail(&why); }
    if let Err(why) = chip.write_flash(BOOTLOADER, &flash) { return fail(&why); }
    listen(&mut chip);
    chip.boot_rom();
    CHIP.set(Some(chip));
    0
}

/// Runs until this cycle of the chip's clock.
#[no_mangle]
pub extern "C" fn run(until: f64) -> u32 {
    CHIP.with_borrow_mut(|chip| {
        let Some(chip) = chip else { return fail("no chip was started") };
        chip.max_cycles = until as u64;
        while (chip.bus.cycles() as f64) < until {
            match chip.run(u64::MAX) {
                Stop::Halted | Stop::MaxInsns => break,
                Stop::SwReset => {
                    chip.reboot();
                    listen(chip);
                    heard(Heard::Gone, &[]);
                    STARTS.set(STARTS.get() + 1);
                    let was_on = ENABLED.replace(0);
                    HIGH.set(0);
                    PULLS.set((0, 0));
                    INSIDE.set(0);
                    SPI.set((0, 0));
                    WAVES.with_borrow_mut(Vec::clear);
                    tell(was_on);
                }
                stop => return fail(&format!("{stop:?}")),
            }
        }
        CYCLES.set(chip.bus.cycles());
        chip.console.all.clear();
        PRINTED.set([std::mem::take(&mut chip.console.uart0), std::mem::take(&mut chip.console.usb)]);
        look_inside(chip);
        0
    })
}

#[no_mangle]
pub extern "C" fn cycles() -> f64 { CYCLES.get() as f64 }

/// 0 lets go of the wire, 1 pulls it down, 2 pulls it up, 3 is low and 4 is high.
#[no_mangle]
pub extern "C" fn drive(pin: u32) -> u32 {
    let has = |mask: u64| mask >> pin & 1 != 0;
    let (up, down) = PULLS.get();
    if let Some(high) = WAVES.with_borrow(|waves| waves.iter().find(|w| w.pin == pin as usize).map(|w| w.is_high)) {
        return 3 + u32::from(high);
    }
    match (has(ENABLED.get() & !INSIDE.get()), has(HIGH.get())) {
        (true, high) => 3 + u32::from(high),
        _ if has(SPI.get().0) => 3,
        _ if has(SPI.get().1) => 4,
        _ if has(up) => 2,
        _ if has(down) => 1,
        _ => 0,
    }
}

/// Whether the sketch uses the PWM hardware on this pin in a way that the twin cannot follow.
#[no_mangle]
pub extern "C" fn unseen(pin: u32) -> u32 { (UNSEEN.get() >> pin & 1) as u32 }

/// What the wire of a pin does: 0 low, 1 high, 2 nothing sets it.
#[no_mangle]
pub extern "C" fn put(pin: u32, level: u32) {
    let pin = pin as u8;
    if level == 2 {
        EDGES.with_borrow_mut(|edges| edges.retain(|edge| edge.0 != pin));
        LET_GO.with_borrow_mut(|pins| pins.push(pin));
    } else {
        LET_GO.with_borrow_mut(|pins| pins.retain(|&p| p != pin));
        EDGES.with_borrow_mut(|edges| edges.push((pin, level == 1)));
    }
}

/// Text for the chip, on its USB port and on its first serial port.
///
/// # Safety
/// The pointer comes from `room` with the same length, and is given back here.
#[no_mangle]
pub unsafe extern "C" fn receive(text: *mut u8, len: usize) {
    // SAFETY: the caller gives back what `room` made.
    let text = unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(text, len)) };
    CHIP.with_borrow_mut(|chip| {
        let Some(chip) = chip else { return };
        chip.bus.serial_input(&text);
        chip.bus.uart_input(0, &text);
    });
}

/// What a port printed in the last run: 0 is the first serial port, 1 is USB.
#[no_mangle]
pub extern "C" fn printed(port: usize) -> usize { PRINTED.with_borrow(|out| out[port].len()) }
#[no_mangle]
pub extern "C" fn printed_at(port: usize) -> *const u8 { PRINTED.with_borrow(|out| out[port].as_ptr()) }

/// How often the program made the chip start again.
#[no_mangle]
pub extern "C" fn starts() -> u32 { STARTS.get() }
