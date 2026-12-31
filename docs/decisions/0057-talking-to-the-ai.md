# 0057. Talking to the AI

Date: 31 December 2026. Asked for by the owner.

## What

- **Dictation.** Hold the microphone, or Ctrl+M, or press once and again. The words show in
  the box in grey while they are spoken, and turn white when they are final. Nothing is sent
  until Send.
- **A voice call**, as Claude Code's works: what is said is sent to the session after a pause,
  the replies are read aloud, talking stops the voice and not the work, and a yes is still
  given on screen.

A call looks and behaves like Claude's voice mode, as watched in a recording of it: it lives in
the message box, the words heard stand there in grey, a glow shows who is talking, a sent
request gets a short "on it", a turn is spoken in at most four sentences, "no more updates" is
obeyed, spoken replies carry a mark, and the microphone, voice and speed are chosen beside
"End call".

## How

- Speech to text runs on the computer (`crates/speech`, on sherpa-onnx). Audio never leaves
  it. A small streaming model gives the live words; a large one (NVIDIA Parakeet TDT 0.6B v2)
  reads each stretch again at the next pause. The models are a download of 610 MB, asked for
  as every engine is (record 0010). English only for now.
- Replies are spoken by the system's own voices, so there is nothing more to download.
  WebKitGTK on Linux has none, and the call says so.
- There is no second model that holds the conversation. What is said goes to the session's
  own agent. Claude and Codex get it while they work; the others after.

## Looked at

Claude Code's dictation and voice call documentation, a video of Claude's voice mode
(youtube.com/watch?v=oicTQAlT77M), sherpa-onnx and its Rust examples,
Moonshine, Nemotron streaming and Parakeet, Kroko (its licence is unclear), affectUI (its
voice component is paid) and ElevenLabs UI (its registry refused the download, so the bars
are openform's own).

Timed on 4 cores: live words every 0.3 s, and the final text 0.6 s after 7 s of speech.
Parakeet alone had no live words, and Nemotron's licence is not an open one.
