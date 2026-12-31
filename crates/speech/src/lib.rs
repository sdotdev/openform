//! Speech to text on this computer, in two passes. A small streaming model says the
//! words as they are spoken. At each pause a large one reads that stretch again, and
//! its words, with punctuation, take their place.

use std::path::Path;
use std::sync::Arc;
use std::thread::{self, JoinHandle};

use sherpa_onnx::{
    OfflineRecognizer, OfflineRecognizerConfig, OnlineRecognizer, OnlineRecognizerConfig,
    OnlineStream,
};

/// What the microphone is read at. Both models were trained on it.
pub const RATE: usize = 16_000;

/// A stretch with no live words and nothing louder than this is silence.
const QUIET: f32 = 0.02;

/// Both models, loaded once. Loading takes a few seconds.
pub struct Models {
    live: OnlineRecognizer,
    careful: OfflineRecognizer,
}

impl Models {
    /// `folder` holds `live/` and `careful/`, as the engine `speech` lays them out.
    pub fn load(folder: &Path) -> Result<Self, String> {
        let file = |name: &str| Some(folder.join(name).to_string_lossy().into_owned());
        let cores = thread::available_parallelism().map_or(2, usize::from);

        let mut live = OnlineRecognizerConfig::default();
        live.model_config.transducer.encoder = file("live/encoder.int8.onnx");
        live.model_config.transducer.decoder = file("live/decoder.int8.onnx");
        live.model_config.transducer.joiner = file("live/joiner.int8.onnx");
        live.model_config.tokens = file("live/tokens.txt");
        live.enable_endpoint = true;
        // Seconds: silence with no words, silence after words, and the longest stretch.
        live.rule1_min_trailing_silence = 2.4;
        live.rule2_min_trailing_silence = 0.7;
        live.rule3_min_utterance_length = 18.0;

        let mut careful = OfflineRecognizerConfig::default();
        careful.model_config.transducer.encoder = file("careful/encoder.int8.onnx");
        careful.model_config.transducer.decoder = file("careful/decoder.int8.onnx");
        careful.model_config.transducer.joiner = file("careful/joiner.int8.onnx");
        careful.model_config.tokens = file("careful/tokens.txt");
        careful.model_config.model_type = Some("nemo_transducer".into());
        careful.model_config.num_threads = i32::try_from(cores.clamp(1, 4)).unwrap_or(2);

        let failed = || "The speech models could not be loaded.".to_owned();
        Ok(Self {
            live: OnlineRecognizer::create(&live).ok_or_else(failed)?,
            careful: OfflineRecognizer::create(&careful).ok_or_else(failed)?,
        })
    }

    fn read_again(&self, audio: &[f32]) -> String {
        let stream = self.careful.create_stream();
        stream.accept_waveform(RATE as i32, audio);
        self.careful.decode(&stream);
        stream.get_result().map(|r| r.text).unwrap_or_default()
    }
}

/// A stretch of speech that ended at a pause.
struct Stretch {
    live: String,
    /// Running while the large model reads it.
    reading: Option<JoinHandle<String>>,
    careful: String,
}

impl Stretch {
    fn settle(&mut self) {
        if let Some(reading) = self.reading.take() {
            self.careful = reading.join().unwrap_or_default();
        }
    }

    fn words(&self) -> &str {
        if self.careful.trim().is_empty() {
            &self.live
        } else {
            self.careful.trim()
        }
    }
}

/// What has been heard so far.
#[derive(Debug, Default, PartialEq, Eq, serde::Serialize)]
pub struct Heard {
    /// The stretches that ended, as well as they are known yet.
    pub done: String,
    /// The words of the stretch being spoken. They may still change.
    pub live: String,
    /// Milliseconds since the last new word.
    pub quiet_ms: u64,
    /// The large model is still reading a stretch.
    pub reading: bool,
}

/// One recording.
pub struct Recording {
    models: Arc<Models>,
    stream: OnlineStream,
    audio: Vec<f32>,
    stretches: Vec<Stretch>,
    live: String,
    since_word: usize,
}

impl Recording {
    pub fn new(models: Arc<Models>) -> Self {
        let stream = models.live.create_stream();
        Self {
            models,
            stream,
            audio: Vec::new(),
            stretches: Vec::new(),
            live: String::new(),
            since_word: 0,
        }
    }

    /// Takes the next samples, mono at [`RATE`].
    pub fn hear(&mut self, samples: &[f32]) -> Heard {
        self.audio.extend_from_slice(samples);
        self.since_word += samples.len();
        self.stream.accept_waveform(RATE as i32, samples);
        let live = &self.models.live;
        while live.is_ready(&self.stream) {
            live.decode(&self.stream);
        }
        // The small model writes in capitals, with no punctuation.
        let words = live
            .get_result(&self.stream)
            .map(|r| r.text.trim().to_lowercase())
            .unwrap_or_default();
        if words != self.live {
            self.live = words;
            self.since_word = 0;
        }
        // The small model also pauses in the middle of speech, and a cut there spoils a
        // word. So the sound itself has to have paused too.
        if live.is_endpoint(&self.stream) && (self.paused() || self.audio.len() > 18 * RATE) {
            self.close();
        }
        self.heard()
    }

    /// The end of the recording: all of it, once the large model has read the rest.
    pub fn finish(mut self) -> String {
        // The last word needs a little silence after it before the small model says it.
        self.hear(&vec![0.0; RATE / 2]);
        self.close();
        self.stretches.iter_mut().for_each(Stretch::settle);
        joined(&self.stretches)
    }

    /// Whether the last moment is far quieter than the stretch was.
    fn paused(&self) -> bool {
        let loudest = |audio: &[f32]| audio.iter().fold(0.0_f32, |most, s| most.max(s.abs()));
        let end = &self.audio[self.audio.len().saturating_sub(RATE / 4)..];
        loudest(end) < QUIET.max(0.15 * loudest(&self.audio))
    }

    fn close(&mut self) {
        let loud = self.audio.iter().any(|s| s.abs() > QUIET);
        if self.live.is_empty() && !loud {
            // Silence. Its end is kept, since a word may be starting there.
            let drop = self.audio.len().saturating_sub(RATE / 2);
            self.audio.drain(..drop);
        } else {
            let audio = std::mem::take(&mut self.audio);
            let models = Arc::clone(&self.models);
            self.stretches.push(Stretch {
                live: std::mem::take(&mut self.live),
                reading: Some(thread::spawn(move || models.read_again(&audio))),
                careful: String::new(),
            });
        }
        self.models.live.reset(&self.stream);
    }

    fn heard(&mut self) -> Heard {
        for stretch in &mut self.stretches {
            if stretch
                .reading
                .as_ref()
                .is_some_and(JoinHandle::is_finished)
            {
                stretch.settle();
            }
        }
        Heard {
            done: joined(&self.stretches),
            live: self.live.clone(),
            quiet_ms: (self.since_word * 1000 / RATE) as u64,
            reading: self.stretches.iter().any(|s| s.reading.is_some()),
        }
    }
}

fn joined(stretches: &[Stretch]) -> String {
    let words: Vec<_> = stretches
        .iter()
        .map(Stretch::words)
        .filter(|w| !w.is_empty())
        .collect();
    words.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// With the real models: `OPENFORM_SPEECH=<folder> OPENFORM_WAV=<16 kHz 16-bit mono wav>
    /// cargo test -p openform-speech --release -- --ignored --nocapture`.
    #[test]
    #[ignore = "needs the models, which are 600 MB"]
    #[allow(clippy::unwrap_used, clippy::print_stdout)]
    fn words_arrive_while_speaking_and_are_read_again_at_the_end() {
        let folder = std::env::var("OPENFORM_SPEECH").unwrap();
        let wav = std::fs::read(std::env::var("OPENFORM_WAV").unwrap()).unwrap();
        let samples: Vec<f32> = wav[44..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| f32::from(i16::from_le_bytes(*b)) / 32768.0)
            .collect();
        let models = Arc::new(Models::load(Path::new(&folder)).unwrap());
        let mut recording = Recording::new(models);
        let mut shown = Vec::new();
        for (at, chunk) in samples.chunks(RATE / 10).enumerate() {
            let heard = recording.hear(chunk);
            if !heard.live.is_empty() && shown.last() != Some(&heard.live) {
                println!("{:.1}s {}", at as f32 / 10.0, heard.live);
                shown.push(heard.live);
            }
        }
        let started = std::time::Instant::now();
        let text = recording.finish();
        println!("final in {:?}: {text}", started.elapsed());
        assert!(shown.len() > 3);
        assert!(text.contains(','));
    }
}
