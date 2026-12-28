//! openform's own model of the ESP32-S3's USB-OTG controller (Synopsys DWC2, device mode, FIFO
//! access), with a small computer on the other end of the cable. Written from the register
//! behaviour that TinyUSB (MIT) relies on. No code was copied. build.mjs puts it into esp32sim.
//!
//! The computer asks the device who it is, as a real one would, then polls the interrupt endpoint
//! of each HID interface and passes every report on. Never compared with a real chip. Not
//! modelled: DMA, high speed, isochronous, bulk and OUT data transfers, suspend, bus errors, the
//! DATA0/DATA1 toggle, and bit timing.
use esp_periph::{Device, WriteEffect};
use emu_core::ClockDomain;
use std::collections::VecDeque;

const ENDPOINTS: usize = 7;
const EP0_SIZE: usize = 64;
const APB_TICKS_PER_MS: u64 = 80_000;
/// The host makes at most one transaction in each of these steps.
const STEP: u64 = APB_TICKS_PER_MS / 8;

// GINTSTS
const SOF: u32 = 1 << 3;
const RXFLVL: u32 = 1 << 4;
const GLOBAL_IN_NAK: u32 = 1 << 6;
const GLOBAL_OUT_NAK: u32 = 1 << 7;
const USB_RESET: u32 = 1 << 12;
const ENUM_DONE: u32 = 1 << 13;
const IN_EP: u32 = 1 << 18;
const OUT_EP: u32 = 1 << 19;
// DIEPCTL and DOEPCTL
const NAK: u32 = 1 << 17;
const STALL: u32 = 1 << 21;
const CLEAR_NAK: u32 = 1 << 26;
const SET_NAK: u32 = 1 << 27;
const SET_DATA0: u32 = 1 << 28;
const SET_DATA1: u32 = 1 << 29;
const DISABLE: u32 = 1 << 30;
const ENABLE: u32 = 1 << 31;
// DIEPINT and DOEPINT
const TRANSFER_DONE: u32 = 1 << 0;
const DISABLED: u32 = 1 << 1;
const SETUP_DONE: u32 = 1 << 3;
const IN_NAK_EFFECTIVE: u32 = 1 << 6;
const TX_FIFO_EMPTY: u32 = 1 << 7;
// GRXSTSP packet status
const PKT_OUT_DATA: u32 = 2;
const PKT_OUT_DONE: u32 = 3;
const PKT_SETUP_DONE: u32 = 4;
const PKT_SETUP_DATA: u32 = 6;

#[derive(Default)]
struct Endpoint { ctl: u32, int: u32, size: u32, fifo: VecDeque<u8> }

struct RxPacket { status: u32, words: Vec<u32> }

enum Answer { Nak, Stall, Data(Vec<u8>) }

#[derive(Clone, Copy, PartialEq, Debug)]
enum Stage { Setup, DataIn, StatusOut, StatusIn }

const SET_IDLE: [u8; 2] = [0x21, 0x0a];

/// What the computer had asked, in words.
fn asked(setup: &[u8; 8]) -> &'static str {
    match (setup[0], setup[1], setup[3]) {
        (0x80, 6, 1) => "the question what it is",
        (0x80, 6, 2) => "the question what it can do",
        (0x80, 6, 3) => "the question for its name",
        (0x00, 5, _) => "its new address",
        (0x00, 9, _) => "the order to start",
        (0x81, 6, _) => "the question what its reports look like",
        _ => "a question of the computer",
    }
}

/// The interfaces of a configuration that send HID reports.
fn find_hids(configuration: &[u8]) -> Vec<Hid> {
    let (mut rest, mut hids) = (configuration, Vec::new());
    // The number of the HID interface that is being described, and the length of its report's form.
    let (mut interface, mut form) = (None, 0);
    while rest.len() >= 2 && rest[0] >= 2 && rest.len() >= rest[0] as usize {
        let (d, next) = rest.split_at(rest[0] as usize);
        match d[1] {
            4 if d.len() >= 9 => { interface = (d[5] == 3).then_some(d[2]); form = 0; }
            0x21 if d.len() >= 9 => form = u16::from_le_bytes([d[7], d[8]]),
            5 if d.len() >= 7 && d[2] & 0x80 != 0 && d[3] & 3 == 3 && usize::from(d[2] & 0xf) < ENDPOINTS => {
                if let Some(interface) = interface.take() {
                    let packet = usize::from(u16::from_le_bytes([d[4], d[5]]) & 0x7ff);
                    hids.push(Hid { interface, form, endpoint: usize::from(d[2] & 0xf), packet, every: u64::from(d[6].max(1)) });
                }
            }
            _ => {}
        }
        rest = next;
    }
    hids
}

struct Control { setup: [u8; 8], stage: Stage, data: Vec<u8>, waited: u32 }

/// What the computer learns. The numbers are the ones that the twin gets.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Heard {
    /// The device left the bus.
    Gone = 0,
    /// Its name, as UTF-8.
    Name = 1,
    /// The computer uses it from now on.
    Ready = 2,
    /// The number of a HID interface, and what its reports look like.
    Form = 3,
    /// The number of a HID interface, and one report.
    Report = 4,
    /// In words, as UTF-8.
    Trouble = 5,
}

/// One interface that sends reports, as its descriptors describe it.
#[derive(Clone, Copy)]
struct Hid { interface: u8, form: u16, endpoint: usize, packet: usize, every: u64 }

pub struct UsbOtg {
    pub tell: Option<fn(Heard, &[u8])>,
    regs: Vec<u32>,
    interrupts: u32,
    input: [Endpoint; ENDPOINTS],
    output: [Endpoint; ENDPOINTS],
    rx: VecDeque<RxPacket>,
    rx_words: VecDeque<u32>,
    ticks: u64,
    steps: u64,
    address: u8,
    control: Option<Control>,
    configured: bool,
    hids: Vec<Hid>,
}

impl Default for UsbOtg { fn default() -> Self { Self::new() } }

impl UsbOtg {
    pub fn new() -> Self {
        UsbOtg {
            tell: None, regs: Self::reset_regs(), interrupts: 0,
            input: Default::default(), output: Default::default(), rx: VecDeque::new(), rx_words: VecDeque::new(),
            ticks: 0, steps: 0, address: 0, control: None, configured: false, hids: Vec::new(),
        }
    }

    fn reset_regs() -> Vec<u32> {
        let mut regs = vec![0; 0x1000 / 4];
        // The S3's identity, as listed in TinyUSB's dwc2_info table. Not read from a chip.
        for (offset, value) in [(0x40, 0x4f54_400a), (0x48, 0x224d_d930), (0x4c, 0x0c80_4b5), (0x50, 0xd3f0_a030),
                                (0x10, 1 << 31), (0x804, 1 << 1)] {
            regs[offset / 4] = value;
        }
        regs
    }

    fn reg(&self, offset: usize) -> u32 { self.regs[offset / 4] }
    fn attached(&self) -> bool { self.reg(0x804) & 2 == 0 }

    fn fifo_words(&self, ep: usize) -> u32 { self.reg(if ep == 0 { 0x28 } else { 0x104 + 4 * (ep - 1) }) >> 16 }

    fn in_interrupts(&self, ep: usize) -> u32 {
        self.input[ep].int | if self.input[ep].fifo.is_empty() { TX_FIFO_EMPTY } else { 0 }
    }

    /// DAINT: which endpoints have an unmasked interrupt.
    fn endpoint_interrupts(&self) -> u32 {
        (0..ENDPOINTS).fold(0, |bits, ep| {
            let in_mask = self.reg(0x810) & !TX_FIFO_EMPTY | if self.reg(0x834) >> ep & 1 != 0 { TX_FIFO_EMPTY } else { 0 };
            bits | ((self.in_interrupts(ep) & in_mask != 0) as u32) << ep
                | ((self.output[ep].int & self.reg(0x814) != 0) as u32) << (16 + ep)
        })
    }

    fn global_interrupts(&self) -> u32 {
        let endpoints = self.endpoint_interrupts() & self.reg(0x81c);
        self.interrupts
            | if self.rx.is_empty() { 0 } else { RXFLVL }
            | if endpoints & 0xffff != 0 { IN_EP } else { 0 }
            | if endpoints >> 16 != 0 { OUT_EP } else { 0 }
    }

    fn max_packet(&self, ep: usize) -> usize {
        if ep == 0 { EP0_SIZE >> (self.input[0].ctl & 3) } else { (self.input[ep].ctl & 0x7ff) as usize }
    }

    // ---- the device side of a transaction ----

    fn receive(&mut self, ep: u32, kind: u32, bytes: &[u8]) {
        let words = bytes.chunks(4).map(|c| { let mut w = [0; 4]; w[..c.len()].copy_from_slice(c); u32::from_le_bytes(w) }).collect();
        self.rx.push_back(RxPacket { status: ep | (bytes.len() as u32) << 4 | kind << 17, words });
    }

    /// An IN token to `ep`.
    fn poll_in(&mut self, ep: usize) -> Answer {
        let max = self.max_packet(ep);
        let e = &mut self.input[ep];
        if e.ctl & STALL != 0 { return Answer::Stall; }
        if e.ctl & ENABLE == 0 || e.ctl & NAK != 0 { return Answer::Nak; }
        let unwritten = (e.size & 0x7_ffff) as usize;
        let length = (e.fifo.len() + unwritten).min(max);
        if e.fifo.len() < length { return Answer::Nak; } // the firmware is still filling the FIFO
        let data = e.fifo.drain(..length).collect();
        let packets = (e.size >> 19 & 0x3ff).saturating_sub(1);
        e.size = e.size & !(0x3ff << 19) | packets << 19;
        if packets == 0 { e.ctl &= !ENABLE; e.int |= TRANSFER_DONE; }
        Answer::Data(data)
    }

    /// An empty OUT packet to endpoint 0: the end of a control read.
    fn status_out(&mut self) -> bool {
        if self.output[0].ctl & ENABLE == 0 || self.output[0].ctl & NAK != 0 { return false; }
        self.output[0].ctl &= !ENABLE;
        self.receive(0, PKT_OUT_DATA, &[]);
        self.receive(0, PKT_OUT_DONE, &[]);
        true
    }

    // ---- the computer ----

    fn say(&self, heard: Heard, bytes: &[u8]) { if let Some(tell) = self.tell { tell(heard, bytes); } }

    fn trouble(&self, text: &str) { self.say(Heard::Trouble, text.as_bytes()); }

    fn unplug(&mut self) {
        if self.configured { self.say(Heard::Gone, &[]); }
        self.steps = 0;
        self.address = 0;
        self.control = None;
        self.configured = false;
        self.hids.clear();
    }

    fn request(&mut self, setup: [u8; 8]) {
        self.control = Some(Control { setup, stage: Stage::Setup, data: Vec::new(), waited: 0 });
    }

    /// `about` is a language for a text, and the number of an interface for its report's form.
    fn get_descriptor(&mut self, recipient: u8, kind: u8, number: u8, about: u16, length: u16) {
        let [l, h] = length.to_le_bytes();
        let [al, ah] = about.to_le_bytes();
        self.request([0x80 | recipient, 6, number, kind, al, ah, l, h]);
    }

    fn host_step(&mut self) {
        self.steps += 1;
        let ms = self.steps / 8;
        if self.steps % 8 == 0 {
            self.interrupts |= SOF;
            self.regs[0x808 / 4] = self.reg(0x808) & !(0x3fff << 8) | ((ms as u32) & 0x3fff) << 8;
        }
        match self.steps {
            800 => self.interrupts |= USB_RESET, // 100 ms after attaching
            880 => { // reset is held for 10 ms
                self.regs[0x808 / 4] = 3 << 1; // full speed
                self.interrupts |= ENUM_DONE;
            }
            1000 => self.get_descriptor(0, 1, 0, 0, 64),
            _ => {}
        }
        if self.steps < 1000 { return; }
        // A device answers only to its own address. While it is being given one, the firmware may
        // already have stored it, and the core still finishes that request under the old one.
        let readdressing = self.control.as_ref().is_some_and(|c| c.setup[..2] == [0, 5]);
        if self.reg(0x800) >> 4 & 0x7f != self.address as u32 && !readdressing {
            if let Some(c) = &mut self.control { c.waited += 1; }
        } else if self.control.is_some() {
            self.control_step();
        } else if self.steps % 8 == 0 {
            for hid in self.hids.clone() {
                if ms % hid.every != 0 { continue; }
                if let Answer::Data(report) = self.poll_in(hid.endpoint) {
                    // A real computer takes no more than the descriptor allows.
                    if report.len() > hid.packet {
                        self.trouble("It sent a longer packet than it had announced.");
                    } else {
                        self.say(Heard::Report, &[&[hid.interface], &report[..]].concat());
                    }
                }
            }
        }
        if self.control.as_ref().is_some_and(|c| c.waited > 8 * 500) {
            let c = self.control.take().unwrap();
            self.trouble(&format!("It gave no answer to {}.", asked(&c.setup)));
        }
    }

    fn control_step(&mut self) {
        let mut c = self.control.take().unwrap();
        let wanted = u16::from_le_bytes([c.setup[6], c.setup[7]]) as usize;
        let mut finished = false;
        c.waited += 1;
        match c.stage {
            Stage::Setup => {
                self.input[0].ctl = self.input[0].ctl & !STALL | NAK;
                self.output[0].ctl = self.output[0].ctl & !STALL | NAK;
                self.receive(0, PKT_SETUP_DATA, &c.setup);
                self.receive(0, PKT_SETUP_DONE, &[]);
                c.stage = if wanted > 0 { Stage::DataIn } else { Stage::StatusIn };
            }
            Stage::DataIn | Stage::StatusIn => match self.poll_in(0) {
                Answer::Nak => {}
                Answer::Stall => {
                    // A device may refuse to have its idle rate set.
                    if c.setup[..2] != SET_IDLE { self.trouble(&format!("It refused {}.", asked(&c.setup))); }
                    self.answered(c.setup, Vec::new());
                    return;
                }
                Answer::Data(packet) if c.stage == Stage::DataIn => {
                    c.waited = 0;
                    c.data.extend(&packet);
                    if packet.len() < EP0_SIZE || c.data.len() >= wanted { c.stage = Stage::StatusOut; }
                }
                Answer::Data(_) => finished = true,
            },
            Stage::StatusOut => finished = self.status_out(),
        }
        if finished { self.answered(c.setup, c.data); } else { self.control = Some(c); }
    }

    /// The order a computer asks in: who are you, take this address, what can you do, start.
    fn answered(&mut self, setup: [u8; 8], data: Vec<u8>) {
        match (setup[0], setup[1], setup[3]) {
            (0x80, 6, 1) if self.address == 0 => self.request([0, 5, 1, 0, 0, 0, 0, 0]),
            (0x00, 5, _) => { self.address = 1; self.get_descriptor(0, 1, 0, 0, 18); }
            (0x80, 6, 1) => match data.get(15) {
                None => self.trouble("What it says about itself is cut short."),
                Some(0) => self.get_descriptor(0, 2, 0, 0, 9),
                Some(&name) => self.get_descriptor(0, 3, name, 0x0409, 255),
            },
            (0x80, 6, 3) => {
                let text: Vec<u16> = data.get(2..).unwrap_or(&[]).chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
                self.say(Heard::Name, String::from_utf16_lossy(&text).as_bytes());
                self.get_descriptor(0, 2, 0, 0, 9);
            }
            (0x80, 6, 2) => {
                let total = data.get(2..4).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]));
                if data.len() < total as usize && setup[6..] != total.to_le_bytes() { self.get_descriptor(0, 2, 0, 0, total); return; }
                if data.len() < 9 { self.trouble("What it says about itself is cut short."); return; }
                self.hids = find_hids(&data);
                self.request([0, 9, data[5], 0, 0, 0, 0, 0]);
            }
            (0x00, 9, _) => {
                self.configured = true;
                self.say(Heard::Ready, &[]);
                self.next_hid(0);
            }
            (0x21, 0x0a, _) => {
                let form = self.hids.iter().find(|h| h.interface == setup[4]).map_or(0, |h| h.form);
                self.get_descriptor(1, 0x22, 0, u16::from(setup[4]), form);
            }
            (0x81, 6, 0x22) => {
                self.say(Heard::Form, &[&[setup[4]], &data[..]].concat());
                let at = self.hids.iter().position(|h| h.interface == setup[4]);
                self.next_hid(at.map_or(self.hids.len(), |at| at + 1));
            }
            _ => {}
        }
    }

    /// Asks each interface to report only what changes, and then what its reports look like.
    fn next_hid(&mut self, at: usize) {
        if let Some(hid) = self.hids.get(at) { self.request([SET_IDLE[0], SET_IDLE[1], 0, 0, hid.interface, 0, 0, 0]); }
    }

    // ---- endpoint registers ----

    fn write_endpoint(&mut self, input: bool, ep: usize, register: u32, value: u32) {
        let e = if input { &mut self.input[ep] } else { &mut self.output[ep] };
        match register {
            0x00 => {
                let mut ctl = e.ctl & NAK | value & !(NAK | CLEAR_NAK | SET_NAK | SET_DATA0 | SET_DATA1 | DISABLE | ENABLE) | e.ctl & ENABLE;
                if value & CLEAR_NAK != 0 { ctl &= !NAK; e.int &= !IN_NAK_EFFECTIVE; }
                if value & SET_NAK != 0 { ctl |= NAK; if input { e.int |= IN_NAK_EFFECTIVE; } }
                if value & ENABLE != 0 { ctl |= ENABLE; }
                if value & DISABLE != 0 { ctl &= !ENABLE; e.int |= DISABLED; }
                e.ctl = ctl;
            }
            0x08 => e.int &= !value,
            0x10 => e.size = value,
            _ => {}
        }
    }
}

impl Device for UsbOtg {
    fn read(&mut self, off: u32) -> u32 {
        match off {
            0x014 => self.global_interrupts(),
            0x01c => self.rx.front().map_or(0, |p| p.status),
            0x020 => {
                let Some(packet) = self.rx.pop_front() else { return 0 };
                let ep = (packet.status & 0xf) as usize;
                match packet.status >> 17 & 0xf {
                    PKT_SETUP_DONE => self.output[ep].int |= SETUP_DONE,
                    PKT_OUT_DONE => self.output[ep].int |= TRANSFER_DONE,
                    _ => {}
                }
                self.rx_words.extend(packet.words);
                packet.status
            }
            0x818 => self.endpoint_interrupts(),
            0x900..=0xaff if (off as usize - 0x900) / 0x20 < ENDPOINTS => {
                let ep = (off as usize - 0x900) / 0x20;
                match off & 0x1f {
                    0x00 => self.input[ep].ctl,
                    0x08 => self.in_interrupts(ep),
                    0x10 => self.input[ep].size,
                    0x18 => self.fifo_words(ep).saturating_sub(self.input[ep].fifo.len().div_ceil(4) as u32),
                    _ => 0,
                }
            }
            0xb00..=0xcff if (off as usize - 0xb00) / 0x20 < ENDPOINTS => {
                let e = &self.output[(off as usize - 0xb00) / 0x20];
                match off & 0x1f { 0x00 => e.ctl, 0x08 => e.int, 0x10 => e.size, _ => 0 }
            }
            0..=0xfff => self.reg(off as usize),
            _ => self.rx_words.pop_front().unwrap_or(0),
        }
    }

    fn write(&mut self, off: u32, v: u32) -> WriteEffect {
        match off {
            0x010 => {
                if v & 1 != 0 { // core soft reset
                    self.unplug();
                    *self = UsbOtg { tell: self.tell, ..UsbOtg::new() };
                }
                if v & 1 << 4 != 0 { self.rx.clear(); self.rx_words.clear(); }
                if v & 1 << 5 != 0 {
                    let which = (v >> 6 & 0x1f) as usize;
                    for (ep, e) in self.input.iter_mut().enumerate() { if which == 0x10 || which == ep { e.fifo.clear(); } }
                }
            }
            0x014 => self.interrupts &= !v,
            0x01c | 0x020 | 0x03c..=0x053 | 0x808 | 0x818 => {} // read only
            0x804 => {
                if v & 2 != 0 { // unplugged from the bus
                    self.unplug();
                }
                for (set, clear, flag) in [(1 << 7, 1 << 8, GLOBAL_IN_NAK), (1 << 9, 1 << 10, GLOBAL_OUT_NAK)] {
                    if v & set != 0 { self.interrupts |= flag; }
                    if v & clear != 0 { self.interrupts &= !flag; }
                }
                self.regs[0x804 / 4] = v & !(0xf << 7);
            }
            0x900..=0xaff if (off as usize - 0x900) / 0x20 < ENDPOINTS =>
                self.write_endpoint(true, (off as usize - 0x900) / 0x20, off & 0x1f, v),
            0xb00..=0xcff if (off as usize - 0xb00) / 0x20 < ENDPOINTS =>
                self.write_endpoint(false, (off as usize - 0xb00) / 0x20, off & 0x1f, v),
            0..=0xfff => self.regs[off as usize / 4] = v,
            _ => if let Some(e) = self.input.get_mut((off >> 12) as usize - 1) {
                let left = e.size & 0x7_ffff;
                let count = left.min(4);
                e.fifo.extend(&v.to_le_bytes()[..count as usize]);
                e.size = e.size & !0x7_ffff | (left - count);
            },
        }
        WriteEffect::NONE
    }

    fn irq_sources(&self) -> u64 {
        (self.reg(0x008) & 1 != 0 && self.global_interrupts() & self.reg(0x018) != 0) as u64
    }

    fn clock(&self) -> Option<ClockDomain> { self.attached().then_some(ClockDomain::Apb) }

    fn tick(&mut self, ticks: u64) {
        self.ticks += ticks;
        while self.ticks >= STEP { self.ticks -= STEP; self.host_step(); }
    }

    fn has_deadline(&self) -> bool { true }
    fn next_deadline(&self) -> Option<u64> { self.attached().then(|| STEP - self.ticks) }
}
