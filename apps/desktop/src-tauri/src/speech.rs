//! The microphone's words, from the window to `openform-speech` and back. The
//! window sends the samples, a tenth of a second at a time.

use std::sync::{Arc, Mutex, PoisonError};

use openform_core::Core;
use openform_speech::{Heard, Models, Recording};
use tauri::State;
use tauri::ipc::{InvokeBody, Request};

/// The models once loaded, and the recording that runs. There is one at a time.
#[derive(Default)]
pub struct Speech {
    models: Arc<Mutex<Option<Arc<Models>>>>,
    recording: Arc<Mutex<Option<Recording>>>,
}

/// Loads the models on the first use, and starts a new recording.
#[tauri::command]
pub async fn speech_start(
    core: State<'_, Arc<Core>>,
    speech: State<'_, Speech>,
) -> Result<(), String> {
    // The page offers the download before it asks for this.
    let folder = core
        .speech_models()
        .ok_or("Speech to text is not downloaded yet.")?;
    let (models, recording) = (Arc::clone(&speech.models), Arc::clone(&speech.recording));
    tauri::async_runtime::spawn_blocking(move || {
        let mut loaded = models.lock().unwrap_or_else(PoisonError::into_inner);
        let models = match &*loaded {
            Some(models) => Arc::clone(models),
            None => Arc::clone(loaded.insert(Arc::new(Models::load(&folder)?))),
        };
        *recording.lock().unwrap_or_else(PoisonError::into_inner) = Some(Recording::new(models));
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// The next samples, as 32-bit floats.
#[tauri::command]
pub async fn speech_feed(speech: State<'_, Speech>, request: Request<'_>) -> Result<Heard, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Samples were expected.".into());
    };
    let samples: Vec<f32> = bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect();
    let mut recording = speech
        .recording
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    let recording = recording.as_mut().ok_or("Nothing is being recorded.")?;
    Ok(recording.hear(&samples))
}

/// Ends the recording, and gives all of its words.
#[tauri::command]
pub async fn speech_stop(speech: State<'_, Speech>) -> Result<String, String> {
    let recording = speech
        .recording
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take();
    let Some(recording) = recording else {
        return Ok(String::new());
    };
    tauri::async_runtime::spawn_blocking(move || recording.finish())
        .await
        .map_err(|error| error.to_string())
}

/// WebKitGTK refuses the microphone unless the program says yes. The window that
/// asks only ever shows openform's own page.
#[cfg(target_os = "linux")]
pub fn allow_microphone(window: &tauri::WebviewWindow) {
    use webkit2gtk::glib::prelude::ObjectExt;
    use webkit2gtk::{PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, WebViewExt};
    // Failing leaves the microphone refused, and the page then says so.
    drop(window.with_webview(|webview| {
        let webview = webview.inner();
        if let Some(settings) = WebViewExt::settings(&webview) {
            settings.set_enable_media_stream(true);
        }
        webview.connect_permission_request(|_, request| {
            let microphone = request.is::<UserMediaPermissionRequest>();
            if microphone {
                request.allow();
            }
            microphone
        });
    }));
}
