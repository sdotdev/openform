//! Prototype: the ESP32-S3's USB-OTG controller (Synopsys DWC2, device mode, FIFO access) with a
//! small USB host on the other end of the cable. Written for openform trial 0.4 from the
//! register behaviour TinyUSB (MIT) relies on. No code was copied.
//!
//! The host enumerates the device as a computer would, then polls its first HID interrupt
//! endpoint and keeps every report. Not modelled: DMA, high speed, isochronous, bulk and OUT data
//! transfers, suspend, bus errors, and bit timing.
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

struct Control { setup: [u8; 8], stage: Stage, data: Vec<u8>, waited: u32 }

/// What the host learned about the device, and every HID report it received.
#[derive(Default, Clone, Debug)]
pub struct HostView {
    pub device_descriptor: Vec<u8>,
    pub config_descriptor: Vec<u8>,
    pub report_descriptor: Vec<u8>,
    pub product: String,
    pub configured: bool,
    /// (milliseconds since the device attached, report bytes)
    pub reports: Vec<(u64, Vec<u8>)>,
    pub problems: Vec<String>,
}

pub struct UsbOtg {
    /// False reads as zero everywhere, as an emulator without this model does.
    pub present: bool,
    pub host: HostView,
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
    hid: Option<(usize, u64)>,
}

impl Default for UsbOtg { fn default() -> Self { Self::new() } }

impl UsbOtg {
    pub fn new() -> Self {
        UsbOtg {
            present: true, host: HostView::default(), regs: Self::reset_regs(), interrupts: 0,
            input: Default::default(), output: Default::default(), rx: VecDeque::new(), rx_words: VecDeque::new(),
            ticks: 0, steps: 0, address: 0, control: None, hid: None,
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
    fn attached(&self) -> bool { self.present && self.reg(0x804) & 2 == 0 }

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

    // ---- the host ----

    fn request(&mut self, setup: [u8; 8]) {
        self.control = Some(Control { setup, stage: Stage::Setup, data: Vec::new(), waited: 0 });
    }

    fn get_descriptor(&mut self, recipient: u8, kind: u8, index: u16, length: u16) {
        let [l, h] = length.to_le_bytes();
        let [il, ih] = index.to_le_bytes();
        self.request([0x80 | recipient, 6, if recipient == 0 && kind == 3 { 2 } else { 0 }, kind, il, ih, l, h]);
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
            1000 => self.get_descriptor(0, 1, 0, 64),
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
        } else if let Some((ep, interval)) = self.hid {
            if self.steps % (8 * interval) == 0 {
                if let Answer::Data(report) = self.poll_in(ep) { self.host.reports.push((ms, report)); }
            }
        }
        if self.control.as_ref().is_some_and(|c| c.waited > 8 * 500) {
            let c = self.control.take().unwrap();
            self.host.problems.push(format!("no answer to {:02x?} in stage {:?}", c.setup, c.stage));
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
                    self.host.problems.push(format!("stalled on {:02x?}", c.setup));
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
            (0x00, 5, _) => { self.address = 1; self.get_descriptor(0, 1, 0, 18); }
            (0x80, 6, 1) => { self.host.device_descriptor = data; self.get_descriptor(0, 3, 0x0409, 255); }
            (0x80, 6, 3) => {
                let text: Vec<u16> = data.get(2..).unwrap_or(&[]).chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
                self.host.product = String::from_utf16_lossy(&text);
                self.get_descriptor(0, 2, 0, 9);
            }
            (0x80, 6, 2) => {
                let total = data.get(2..4).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]));
                if data.len() < total as usize { self.get_descriptor(0, 2, 0, total); return; }
                self.host.config_descriptor = data;
                self.request([0, 9, 1, 0, 0, 0, 0, 0]);
            }
            (0x00, 9, _) => {
                self.host.configured = true;
                if let Some((interface, length)) = self.find_hid() { self.get_descriptor(1, 0x22, interface as u16, length); }
            }
            (0x81, 6, 0x22) => self.host.report_descriptor = data,
            _ => {}
        }
    }

    /// Finds the first HID interface and its interrupt IN endpoint in the configuration.
    fn find_hid(&mut self) -> Option<(u8, u16)> {
        let (mut rest, mut interface, mut found) = (&self.host.config_descriptor[..], None, None);
        while rest.len() >= 2 && rest[0] >= 2 && rest.len() >= rest[0] as usize {
            let (d, next) = rest.split_at(rest[0] as usize);
            match d[1] {
                4 if d.len() >= 9 => interface = (d[5] == 3).then_some(d[2]),
                0x21 if d.len() >= 9 && found.is_none() => found = interface.map(|i| (i, u16::from_le_bytes([d[7], d[8]]))),
                5 if d.len() >= 7 && interface.is_some() && d[2] & 0x80 != 0 && d[3] & 3 == 3 && self.hid.is_none() =>
                    self.hid = Some(((d[2] & 0xf) as usize, d[6].max(1) as u64)),
                _ => {}
            }
            rest = next;
        }
        found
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
        if !self.present { return 0; }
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
        if !self.present { return WriteEffect::NONE; }
        match off {
            0x010 => {
                if v & 1 != 0 { // core soft reset
                    let view = std::mem::take(&mut self.host);
                    *self = UsbOtg::new();
                    self.host = view;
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
                    self.steps = 0;
                    self.address = 0;
                    self.control = None;
                    self.hid = None;
                    self.host.configured = false;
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
        (self.present && self.reg(0x008) & 1 != 0 && self.global_interrupts() & self.reg(0x018) != 0) as u64
    }

    fn clock(&self) -> Option<ClockDomain> { self.attached().then_some(ClockDomain::Apb) }

    fn tick(&mut self, ticks: u64) {
        self.ticks += ticks;
        while self.ticks >= STEP { self.ticks -= STEP; self.host_step(); }
    }

    fn has_deadline(&self) -> bool { true }
    fn next_deadline(&self) -> Option<u64> { self.attached().then(|| STEP - self.ticks) }
}
