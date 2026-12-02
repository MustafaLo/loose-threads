//! Makes the quick-entry popup behave like Spotlight: it floats over every app and Space (full-screen ones too) and
//! takes typing without switching apps, so the app you were in stays in front and gets focus back when it closes.
//! An ordinary window can't: showing it means activating Loose Threads, which macOS may refuse for a background app.
//! The popup becomes a "non-activating panel" (AppKit's NSPanel) at runtime, as Raycast-style launchers do.

use tauri::WebviewWindow;

#[cfg(target_os = "macos")]
mod mac {
    use std::sync::OnceLock;

    use objc2::ffi::object_setClass;
    use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel};
    use objc2::{class, msg_send, sel};
    use objc2_foundation::{NSPoint, NSRect};

    /// NSWindowStyleMaskNonactivatingPanel: the panel can take key focus without activating its app.
    const NONACTIVATING: usize = 1 << 7;
    /// Join every Space (1), stay out of ⌘` cycling (64), and show over full-screen apps (256).
    const COLLECTION: usize = 1 | 64 | 256;
    /// NSPopUpMenuWindowLevel: above ordinary and floating windows.
    const LEVEL: isize = 101;
    /// The middle of the text caret inside the popup, from its top-left corner (points): capture.html's 20px margin
    /// plus the box's padding, with the box centered in the 120px-tall window.
    const CARET: (f64, f64) = (38.0, 47.0);

    /// An NSPanel that can take typing even without a title bar (a borderless panel normally can't).
    fn panel_class() -> &'static AnyClass {
        static CLASS: OnceLock<&'static AnyClass> = OnceLock::new();
        CLASS.get_or_init(|| {
            let mut builder = ClassBuilder::new(c"LooseThreadsPanel", class!(NSPanel)).expect("panel class registered twice");
            extern "C-unwind" fn yes(_: &AnyObject, _: Sel) -> Bool {
                Bool::YES
            }
            extern "C-unwind" fn no(_: &AnyObject, _: Sel) -> Bool {
                Bool::NO
            }
            unsafe {
                builder.add_method(sel!(canBecomeKeyWindow), yes as extern "C-unwind" fn(_, _) -> _);
                builder.add_method(sel!(canBecomeMainWindow), no as extern "C-unwind" fn(_, _) -> _);
            }
            builder.register()
        })
    }

    pub unsafe fn make_panel(ns_window: *mut AnyObject) {
        object_setClass(ns_window.cast(), (panel_class() as *const AnyClass).cast());
        let window = &*ns_window;
        let mask: usize = msg_send![window, styleMask];
        let _: () = msg_send![window, setStyleMask: mask | NONACTIVATING];
        let _: () = msg_send![window, setFloatingPanel: true];
        let _: () = msg_send![window, setHidesOnDeactivate: false];
        let _: () = msg_send![window, setBecomesKeyOnlyIfNeeded: false];
        let _: () = msg_send![window, setCollectionBehavior: COLLECTION];
        let _: () = msg_send![window, setLevel: LEVEL];
    }

    pub unsafe fn show(ns_window: *mut AnyObject) {
        let window = &*ns_window;
        let none: *const AnyObject = std::ptr::null();
        place_at_mouse(window);
        let _: () = msg_send![window, setCollectionBehavior: COLLECTION];
        let _: () = msg_send![window, makeKeyAndOrderFront: none];
    }

    /// Puts the caret at the mouse pointer, kept inside the visible part of the screen the pointer is on.
    /// AppKit measures from the bottom-left of the main screen, upward, in points, the same for the mouse and screens.
    unsafe fn place_at_mouse(window: &AnyObject) {
        let mouse: NSPoint = msg_send![class!(NSEvent), mouseLocation];
        let frame: NSRect = msg_send![window, frame];
        let screens: *mut AnyObject = msg_send![class!(NSScreen), screens];
        let count: usize = msg_send![&*screens, count];
        let mut area: Option<NSRect> = None;
        for i in 0..count {
            let screen: *mut AnyObject = msg_send![&*screens, objectAtIndex: i];
            let full: NSRect = msg_send![&*screen, frame];
            let inside = mouse.x >= full.origin.x && mouse.x <= full.origin.x + full.size.width && mouse.y >= full.origin.y && mouse.y <= full.origin.y + full.size.height;
            if inside {
                area = Some(msg_send![&*screen, visibleFrame]);
                break;
            }
        }
        let Some(area) = area else { return };
        let left = area.origin.x;
        let right = (area.origin.x + area.size.width - frame.size.width).max(left);
        let lowest_top = area.origin.y + frame.size.height;
        let highest_top = (area.origin.y + area.size.height).max(lowest_top);
        let top_left = NSPoint::new((mouse.x - CARET.0).clamp(left, right), (mouse.y + CARET.1).clamp(lowest_top, highest_top));
        let _: () = msg_send![window, setFrameTopLeftPoint: top_left];
    }

    pub unsafe fn hide(ns_window: *mut AnyObject) {
        let none: *const AnyObject = std::ptr::null();
        let _: () = msg_send![&*ns_window, orderOut: none];
    }
}

/// Each runs on the main thread, where AppKit has to be called.
fn on_main(window: &WebviewWindow, f: unsafe fn(*mut objc2::runtime::AnyObject)) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        if let Ok(ns_window) = target.ns_window() {
            unsafe { f(ns_window.cast()) }
        }
    });
}

pub fn make_panel(window: &WebviewWindow) {
    on_main(window, mac::make_panel);
}

pub fn show(window: &WebviewWindow) {
    on_main(window, mac::show);
}

pub fn hide(window: &WebviewWindow) {
    on_main(window, mac::hide);
}
