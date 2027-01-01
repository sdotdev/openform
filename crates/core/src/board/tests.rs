//! A stand-in for the bootloader of an Uno. No real board has been tried.

use std::collections::VecDeque;
use std::io::{self, Read, Write};

use super::{Fault, Line, write};

struct Fake {
    flash: Vec<u8>,
    chip: [u8; 3],
    /// Word address, as the last one that was loaded.
    at: usize,
    answer: VecDeque<u8>,
    /// How many times it was asked whether it is there before it answers.
    deaf: usize,
    /// Forgets the last byte of each page that is written.
    lossy: bool,
    restarts: usize,
}

impl Fake {
    fn uno() -> Self {
        Self {
            flash: vec![0xFF; 32_768],
            chip: [0x1E, 0x95, 0x0F],
            at: 0,
            answer: VecDeque::new(),
            deaf: 2,
            lossy: false,
            restarts: 0,
        }
    }
}

impl Write for Fake {
    fn write(&mut self, asked: &[u8]) -> io::Result<usize> {
        assert_eq!(asked.last(), Some(&0x20), "each thing asked ends so");
        if asked[0] == 0x30 && self.deaf > 0 {
            self.deaf -= 1;
            return Ok(asked.len());
        }
        let mut data = Vec::new();
        match asked[0] {
            0x30 | 0x50 | 0x51 => {}
            0x75 => data.extend(self.chip),
            0x55 => self.at = usize::from(u16::from_le_bytes([asked[1], asked[2]])) * 2,
            0x64 => {
                let length = usize::from(u16::from_be_bytes([asked[1], asked[2]]));
                assert_eq!((asked[3], asked.len()), (b'F', length + 5));
                let kept = length - usize::from(self.lossy);
                self.flash[self.at..self.at + kept].copy_from_slice(&asked[4..4 + kept]);
            }
            0x74 => {
                let length = usize::from(u16::from_be_bytes([asked[1], asked[2]]));
                data.extend_from_slice(&self.flash[self.at..self.at + length]);
            }
            other => panic!("the bootloader was asked {other:#04x}"),
        }
        self.answer.push_back(0x14);
        self.answer.extend(data);
        self.answer.push_back(0x10);
        Ok(asked.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Read for Fake {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if self.answer.is_empty() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        // A few bytes at a time, as a cable gives them.
        let most = buffer.len().min(3);
        self.answer.read(&mut buffer[..most])
    }
}

impl Line for Fake {
    fn reset_wires(&mut self, on: bool) -> io::Result<()> {
        self.restarts += usize::from(on);
        Ok(())
    }

    fn drop_waiting(&mut self) -> io::Result<()> {
        self.answer.clear();
        Ok(())
    }
}

#[test]
fn the_program_is_written_page_by_page_and_read_back() {
    let mut board = Fake::uno();
    let image: Vec<u8> = (0..300u32).map(|i| (i % 251) as u8).collect();
    write(&mut board, &image).unwrap();
    assert_eq!(board.flash[..300], image);
    assert!(board.flash[300..].iter().all(|b| *b == 0xFF));
    assert_eq!(board.restarts, 1);
}

#[test]
fn another_chip_is_left_as_it_is() {
    let mut board = Fake::uno();
    board.chip = [0x1E, 0x98, 0x01];
    assert!(matches!(write(&mut board, &[1; 10]), Err(Fault::OtherChip)));
    assert!(board.flash.iter().all(|b| *b == 0xFF));
}

#[test]
fn a_board_that_does_not_answer_or_keeps_other_bytes_says_so() {
    let mut board = Fake::uno();
    board.deaf = usize::MAX;
    assert!(matches!(write(&mut board, &[1; 10]), Err(Fault::Silent)));
    let mut board = Fake::uno();
    board.lossy = true;
    assert!(matches!(write(&mut board, &[1; 200]), Err(Fault::Differs)));
}

/// A Mega 2560's bootloader, which answers each frame it is sent.
#[derive(Default)]
struct Mega {
    /// The last byte of what its chip says it is.
    chip: u8,
    flash: Vec<u8>,
    at: usize,
    reply: VecDeque<u8>,
}

impl Write for Mega {
    fn write(&mut self, sent: &[u8]) -> io::Result<usize> {
        let (number, body) = (sent[1], &sent[5..sent.len() - 1]);
        assert_eq!(sent, super::stk500v2::frame(number, body));
        let mut answer = vec![body[0], 0];
        match body[0] {
            0x06 => self.at = 0,
            0x1B => answer.extend([[0x1E, 0x98, self.chip][usize::from(body[4])], 0]),
            0x13 => {
                self.flash.extend_from_slice(&body[10..]);
                self.at += body.len() - 10;
            }
            0x14 => {
                answer.extend_from_slice(&self.flash[self.at..self.at + 256]);
                self.at += 256;
                answer.push(0);
            }
            _ => {}
        }
        self.reply.extend(super::stk500v2::frame(number, &answer));
        Ok(sent.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Read for Mega {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        self.reply.read(buffer)
    }
}

impl Line for Mega {
    fn reset_wires(&mut self, _: bool) -> io::Result<()> {
        Ok(())
    }

    fn drop_waiting(&mut self) -> io::Result<()> {
        self.reply.clear();
        Ok(())
    }
}

#[test]
fn a_mega_is_written_in_whole_pages_and_read_back() {
    let image: Vec<u8> = (0..700u32).map(|n| (n % 251) as u8).collect();
    let mut board = Mega {
        chip: 0x01,
        ..Mega::default()
    };
    super::write_mega(&mut board, &image).expect("written");
    assert_eq!(board.flash.len(), 768);
    assert_eq!(&board.flash[..700], &image[..]);
    assert!(board.flash[700..].iter().all(|byte| *byte == 0xFF));
}

#[test]
fn a_mega_with_another_chip_is_left_as_it_is() {
    let mut board = Mega {
        chip: 0x03,
        ..Mega::default()
    };
    assert!(matches!(
        super::write_mega(&mut board, &[1, 2]),
        Err(Fault::OtherChip)
    ));
    assert!(board.flash.is_empty());
}
/// The ports of this system are opened and read with the same code as a board's.
#[cfg(unix)]
#[test]
fn a_real_port_of_the_system_is_listened_to() {
    use std::time::{Duration, Instant};

    use serialport::{SerialPort, TTYPort};

    use super::{Monitor, Ports, System};

    let (mut board, ours) = TTYPort::pair().unwrap();
    let name = ours.name().unwrap();
    drop(ours);
    // A Mac refuses any speed for a pair like this one, and 0 leaves it alone.
    let speed = if cfg!(target_os = "macos") { 0 } else { 9600 };
    let line = System.open(&name, speed).unwrap();
    let mut monitor = Monitor::default();
    monitor.listen(&name, "p", line);
    // The last letter arrives in two halves.
    board.write_all(b"ready \xc2").unwrap();
    let until = Instant::now() + Duration::from_secs(5);
    while monitor.said(0).text.is_empty() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
    let first = monitor.said(0);
    assert_eq!((first.text.as_str(), first.next), ("ready ", 6));
    assert_eq!(first.port.as_deref(), Some(name.as_str()));
    board.write_all(b"\xb0C").unwrap();
    while monitor.said(6).text.len() < 3 && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(monitor.said(6).text, "°C");
    monitor.leave();
    assert_eq!(monitor.said(0).port, None);
}

mod pressed {
    use std::io;
    use std::sync::Arc;

    use openform_contracts::artifact::{ArtifactKind, Content, NewFile, NewResult};
    use openform_contracts::board::BoardPort;
    use openform_contracts::command::{Answer, Command, CommandResult, Request};
    use openform_contracts::event::Source;
    use openform_contracts::id::{CommandId, ProjectId};

    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

    use super::Fake;
    use crate::agents::Computer;
    use crate::agents::tests::supervisor;
    use crate::board::{Line, Ports};
    use crate::handler::Core;

    struct OneUno;

    impl Ports for OneUno {
        fn list(&self) -> io::Result<Vec<BoardPort>> {
            Ok(vec![BoardPort {
                name: "COM7".into(),
                device: None,
                likely_arduino: true,
                pico: false,
                drive: false,
            }])
        }

        fn open(&self, _: &str, _: u32) -> io::Result<Box<dyn Line>> {
            Ok(Box::new(Fake::uno()))
        }
    }

    fn ask(core: &Core, command: Command) -> Result<Answer, String> {
        let command_id = CommandId::new();
        match core
            .handle(Request {
                command_id,
                command,
            })
            .result
        {
            CommandResult::Done { answer } => Ok(answer),
            CommandResult::Failed { error } => Err(error.message),
        }
    }

    fn write(core: &Core, project_id: &ProjectId, port: &str) -> Result<Answer, String> {
        ask(
            core,
            Command::WriteBoard {
                project_id: project_id.clone(),
                port: port.into(),
                version: 1,
            },
        )
    }

    #[test]
    fn the_saved_firmware_goes_to_a_listed_port_alone() {
        let dir = tempfile::tempdir().unwrap();
        let mut computer = Computer::this();
        computer.supervisor = supervisor();
        let mut core = Core::on(dir.path().join("data"), Source::Test, computer);
        core.ports = Arc::new(OneUno);
        let create = Command::CreateProject {
            folder: dir.path().join("arm").to_str().unwrap().into(),
            name: "Arm".into(),
        };
        let Ok(Answer::Project(opened)) = ask(&core, create) else {
            panic!("no project");
        };
        let id = opened.project.manifest.id;
        // Nothing has been built yet.
        assert!(write(&core, &id, "COM7").is_err());
        let result = NewResult {
            id: "firmware".parse().unwrap(),
            name: "Firmware".into(),
            kind: ArtifactKind::Firmware,
            about: None,
            tool: None,
            sources: vec![],
            files: vec![NewFile {
                path: "firmware.hex".parse().unwrap(),
                content: Content::Text(":0400000001020304F2\n:00000001FF\n".into()),
            }],
        };
        ask(
            &core,
            Command::SaveResult {
                project_id: id.clone(),
                result: Box::new(result),
            },
        )
        .unwrap();
        // A path that is no listed port is never opened.
        let refused = write(&core, &id, "/etc/passwd").unwrap_err();
        assert!(refused.contains("no board"), "{refused}");
        let Ok(Answer::Written(written)) = write(&core, &id, "COM7") else {
            panic!("not written");
        };
        assert_eq!((written.version, written.bytes), (1, 4));
    }

    /// One Pico: its serial port, then its drive once restarted, then the port again.
    #[derive(Default)]
    struct OnePico {
        speeds: Mutex<Vec<u32>>,
        copied: Mutex<Vec<u8>>,
        restarted: AtomicBool,
    }

    impl Ports for OnePico {
        fn list(&self) -> io::Result<Vec<BoardPort>> {
            let drive = self.restarted.load(SeqCst) && self.copied.lock().unwrap().is_empty();
            Ok(vec![BoardPort {
                name: if drive { "/media/RPI-RP2" } else { "COM3" }.into(),
                device: None,
                likely_arduino: false,
                pico: true,
                drive,
            }])
        }

        fn open(&self, _: &str, baud: u32) -> io::Result<Box<dyn Line>> {
            self.speeds.lock().unwrap().push(baud);
            self.restarted.store(baud == 1200, SeqCst);
            Ok(Box::new(Fake::uno()))
        }

        fn copy(&self, drive: &str, file: &[u8]) -> io::Result<()> {
            assert_eq!(drive, "/media/RPI-RP2");
            *self.copied.lock().unwrap() = file.to_vec();
            Ok(())
        }
    }

    #[test]
    fn a_running_pico_is_restarted_into_its_drive_and_given_the_program() {
        let dir = tempfile::tempdir().unwrap();
        let mut computer = Computer::this();
        computer.supervisor = supervisor();
        let mut core = Core::on(dir.path().join("data"), Source::Test, computer);
        let pico = Arc::new(OnePico::default());
        core.ports = pico.clone();
        let create = Command::CreateProject {
            folder: dir.path().join("arm").to_str().unwrap().into(),
            name: "Arm".into(),
        };
        let Ok(Answer::Project(opened)) = ask(&core, create) else {
            panic!("no project");
        };
        let id = opened.project.manifest.id;
        let Ok(Answer::Written(written)) = core.write_pico(&id, "COM3", 2, &[9; 300]) else {
            panic!("not written");
        };
        assert_eq!(
            (written.bytes, written.listen.as_deref()),
            (300, Some("COM3"))
        );
        assert_eq!(*pico.speeds.lock().unwrap(), [1200]);
        assert_eq!(pico.copied.lock().unwrap().len(), 1024);
    }
}
