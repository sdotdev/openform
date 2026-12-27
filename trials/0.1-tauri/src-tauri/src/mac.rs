//! macOS only: why WebKit halves the frame rate, and how to stop it.
//!
//! WebKit draws a page at half speed once the window server says this app's windows have not
//! changed for a while. The page draws from WebKit's own processes, so a moving 3D scene does not
//! count as a change. A change made by this process does.
use std::cell::RefCell;
use std::ptr::NonNull;

use objc2::rc::Retained;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSApplication, NSColor, NSView, NSWindow, NSWindowOcclusionState};
use objc2_foundation::{NSPoint, NSProcessInfo, NSRect, NSSize, NSString};
use serde_json::{json, Value};

/// Ways for this process to change its own window without the user noticing. All are public API.
pub fn nudge(window: &NSWindow, how: &str, odd: bool) {
    match how {
        "shadow" => window.invalidateShadow(),
        "alpha" => {
            window.setAlphaValue(0.999);
            window.setAlphaValue(1.0);
        }
        "title" => {
            let title = if odd {
                "openform trial "
            } else {
                "openform trial"
            };
            window.setTitle(&NSString::from_str(title));
        }
        "layer" => corner(window, odd),
        _ => {}
    }
}

/// A one-point view of our own in the corner, redrawn in a barely different colour.
fn corner(window: &NSWindow, odd: bool) {
    thread_local!(static VIEW: RefCell<Option<Retained<NSView>>> = const { RefCell::new(None) });
    let Some(main) = MainThreadMarker::new() else {
        return;
    };
    VIEW.with_borrow_mut(|view| {
        let view = view.get_or_insert_with(|| {
            let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1.0, 1.0));
            let view = NSView::initWithFrame(main.alloc(), frame);
            view.setWantsLayer(true);
            if let Some(content) = window.contentView() {
                content.addSubview(&view);
            }
            view
        });
        let shade = if odd { 0.07 } else { 0.08 };
        let color = NSColor::colorWithSRGBRed_green_blue_alpha(shade, shade, shade, 1.0);
        if let Some(layer) = view.layer() {
            layer.setBackgroundColor(Some(&color.CGColor()));
        }
    });
}

/// SAFETY: `pointer` must be a live NSWindow, used on the main thread.
pub unsafe fn window<'a>(pointer: *mut std::ffi::c_void) -> Option<&'a NSWindow> {
    NonNull::new(pointer.cast::<NSWindow>()).map(|p| unsafe { p.as_ref() })
}

/// Everything WebKit could be reacting to.
pub fn state(window: &NSWindow) -> Value {
    let info = NSProcessInfo::processInfo();
    let active = MainThreadMarker::new().map(|m| NSApplication::sharedApplication(m).isActive());
    json!({
        "lowPower": info.isLowPowerModeEnabled(),
        "thermal": info.thermalState().0, // 0 nominal, 1 fair, 2 serious, 3 critical
        "windowVisible": window.occlusionState().contains(NSWindowOcclusionState::Visible),
        "windowIsKey": window.isKeyWindow(),
        "appActive": active,
        "secondsSinceInput": probe::seconds_since_input(),
        "windowChangesStopped": probe::changes_stopped(),
    })
}

#[cfg(not(feature = "probe"))]
mod probe {
    pub fn seconds_since_input() -> Option<f64> {
        None
    }
    pub fn changes_stopped() -> Option<bool> {
        None
    }
}

/// Diagnosis only, never in a release: it listens to the same undocumented notice WebKit does.
#[cfg(feature = "probe")]
pub mod probe {
    use std::ffi::{c_char, c_void, CStr};
    use std::sync::atomic::{AtomicI8, Ordering};

    use objc2_app_kit::NSWindow;
    use objc2_core_foundation::CGPoint;
    use objc2_foundation::NSObjectProtocol;

    static STOPPED: AtomicI8 = AtomicI8::new(-1);
    const STARTED_NOTICE: u32 = 906;
    const STOPPED_NOTICE: u32 = 907;

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, kind: u32) -> f64;
        fn CGEventCreateMouseEvent(
            source: *const c_void,
            kind: u32,
            at: CGPoint,
            button: u32,
        ) -> *mut c_void;
        fn CGEventPost(tap: u32, event: *mut c_void);
        fn CFRelease(object: *const c_void);
    }
    extern "C" {
        fn dlsym(handle: *mut c_void, name: *const c_char) -> *mut c_void;
    }

    fn private(name: &CStr) -> Option<*mut c_void> {
        // -2 is RTLD_DEFAULT on macOS.
        let found = unsafe { dlsym(-2isize as *mut c_void, name.as_ptr()) };
        (!found.is_null()).then_some(found)
    }

    extern "C" fn heard(kind: u32, _: *mut c_void, _: u32, _: *mut c_void, _: u32) {
        STOPPED.store((kind == STOPPED_NOTICE) as i8, Ordering::Relaxed);
    }

    /// WebKit has already asked the window server to send these notices.
    pub fn listen() -> bool {
        type Main = extern "C" fn() -> u32;
        type Handler = extern "C" fn(u32, *mut c_void, u32, *mut c_void, u32);
        type Register = extern "C" fn(u32, Handler, u32, *mut c_void) -> i32;
        let (Some(main), Some(register)) = (
            private(c"CGSMainConnectionID"),
            private(c"CGSRegisterConnectionNotifyProc"),
        ) else {
            return false;
        };
        // SAFETY: signatures as declared in WebKit's CoreGraphicsSPI.h.
        let (main, register) = unsafe {
            (
                std::mem::transmute::<*mut c_void, Main>(main),
                std::mem::transmute::<*mut c_void, Register>(register),
            )
        };
        [STARTED_NOTICE, STOPPED_NOTICE]
            .iter()
            .all(|&kind| register(main(), heard, kind, std::ptr::null_mut()) == 0)
    }

    pub fn changes_stopped() -> Option<bool> {
        match STOPPED.load(Ordering::Relaxed) {
            0 => Some(false),
            1 => Some(true),
            _ => None,
        }
    }

    pub fn seconds_since_input() -> Option<f64> {
        // Combined session state, any event type.
        Some(unsafe { CGEventSourceSecondsSinceLastEventType(0, u32::MAX) })
    }

    /// Real system events, as from a mouse. macOS may refuse them without permission.
    pub fn mouse(window: &NSWindow, click: bool) {
        let frame = window.frame();
        let screen = window.screen().map_or(0.0, |s| s.frame().size.height);
        let post = |kind, dx: f64| {
            let at = CGPoint {
                x: frame.origin.x + frame.size.width / 2.0 + dx,
                y: screen - frame.origin.y - frame.size.height / 2.0,
            };
            unsafe {
                let event = CGEventCreateMouseEvent(std::ptr::null(), kind, at, 0);
                if !event.is_null() {
                    CGEventPost(0, event);
                    CFRelease(event);
                }
            }
        };
        if click {
            post(1, 0.0);
            post(2, 0.0);
        } else {
            for i in 0..20 {
                post(5, f64::from(i));
            }
        }
    }

    /// WebKit's undocumented switch for ignoring covered windows.
    pub fn ignore_covering(web_view: *mut c_void) {
        let Some(view) = std::ptr::NonNull::new(web_view.cast::<objc2_foundation::NSObject>())
        else {
            return;
        };
        let setter = objc2::sel!(_setWindowOcclusionDetectionEnabled:);
        // SAFETY: a live WKWebView, and the setter's one argument is a BOOL.
        unsafe {
            let view = view.as_ref();
            if view.respondsToSelector(setter) {
                let _: () = objc2::msg_send![view, _setWindowOcclusionDetectionEnabled: false];
            } else {
                eprintln!("this WebKit has no such setting");
            }
        }
    }
}
