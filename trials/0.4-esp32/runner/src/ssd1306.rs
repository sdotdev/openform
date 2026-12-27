//! A 128x64 SSD1306 screen on I2C, written from its datasheet's command table.
//! Covers addressing modes, orientation, inversion and on/off. Ignores contrast, timing,
//! charge pump and scrolling.

pub struct Ssd1306 {
    ram: [u8; 1024],
    /// None until the control byte that opens each transfer.
    control: Option<u8>,
    command: Vec<u8>,
    mode: u8,
    columns: (u8, u8),
    pages: (u8, u8),
    column: u8,
    page: u8,
    mirrored: bool,
    flipped: bool,
    inverted: bool,
    pub on: bool,
}

impl Default for Ssd1306 {
    fn default() -> Self {
        Ssd1306 {
            ram: [0; 1024], control: None, command: Vec::new(), mode: 2, columns: (0, 127), pages: (0, 7),
            column: 0, page: 0, mirrored: false, flipped: false, inverted: false, on: false,
        }
    }
}

impl Ssd1306 {
    /// A new I2C transfer. A half-sent command carries over: Adafruit's library splits one that way.
    pub fn start(&mut self) { self.control = None; }

    pub fn write(&mut self, byte: u8) {
        match self.control {
            None => self.control = Some(byte),
            Some(control) => {
                if control & 0x40 != 0 { self.data(byte); } else { self.command(byte); }
                if control & 0x80 != 0 { self.control = None; } // one byte, then another control byte
            }
        }
    }

    fn command(&mut self, byte: u8) {
        self.command.push(byte);
        let arguments = match self.command[0] {
            0x20 | 0x81 | 0x8d | 0xa8 | 0xd3 | 0xd5 | 0xd9 | 0xda | 0xdb => 1,
            0x21 | 0x22 | 0xa3 => 2,
            0x29 | 0x2a => 5,
            0x26 | 0x27 => 6,
            _ => 0,
        };
        if self.command.len() <= arguments { return; }
        let c = std::mem::take(&mut self.command);
        match c[0] {
            0x00..=0x0f => self.column = self.column & 0xf0 | c[0] & 0xf,
            0x10..=0x17 => self.column = self.column & 0x0f | (c[0] & 7) << 4,
            0x20 => self.mode = c[1] & 3,
            0x21 => { self.columns = (c[1] & 127, c[2] & 127); self.column = c[1] & 127; }
            0x22 => { self.pages = (c[1] & 7, c[2] & 7); self.page = c[1] & 7; }
            0xa0 | 0xa1 => self.mirrored = c[0] == 0xa1,
            0xa6 | 0xa7 => self.inverted = c[0] == 0xa7,
            0xae | 0xaf => self.on = c[0] == 0xaf,
            0xb0..=0xb7 => self.page = c[0] & 7,
            0xc0 | 0xc8 => self.flipped = c[0] == 0xc8,
            _ => {}
        }
    }

    fn data(&mut self, byte: u8) {
        self.ram[self.page as usize * 128 + self.column as usize] = byte;
        let next_page = |s: &mut Self| s.page = if s.page == s.pages.1 { s.pages.0 } else { (s.page + 1) & 7 };
        let next_column = |s: &mut Self| s.column = if s.column == s.columns.1 { s.columns.0 } else { (s.column + 1) & 127 };
        match self.mode {
            0 => { next_column(self); if self.column == self.columns.0 { next_page(self); } }
            1 => { next_page(self); if self.page == self.pages.0 { next_column(self); } }
            _ => self.column = (self.column + 1) & 127,
        }
    }

    /// What a person sees. Common modules are mounted so that 0xA1 and 0xC8 read the right way up.
    pub fn image(&self) -> Vec<bool> {
        (0..128 * 64).map(|i| {
            let x = if self.mirrored { i % 128 } else { 127 - i % 128 };
            let y = if self.flipped { i / 128 } else { 63 - i / 128 };
            self.on && (self.ram[y / 8 * 128 + x] >> (y % 8) & 1 != 0) != self.inverted
        }).collect()
    }
}
