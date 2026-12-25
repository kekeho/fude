//! iPhone と iPad で、フォルダを選び、次に開いたときも読み書きできるようにする。
//!
//! アプリの外のフォルダ（iCloud Drive など）は、本人が選んだときにだけ触れる。
//! 選んだ印（ブックマーク）を残しておくと、次からは選び直さずに開ける。

use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, ClassBuilder, ProtocolObject, Sel};
use objc2::{define_class, msg_send, sel, AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_foundation::{NSArray, NSData, NSObject, NSObjectProtocol, NSString, NSURL, NSURLBookmarkCreationOptions, NSURLBookmarkResolutionOptions};
use objc2_ui_kit::{UIColor, UIDocumentPickerDelegate, UIDocumentPickerViewController, UIView, UIViewController};
use objc2_uniform_type_identifiers::UTTypeFolder;
use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

type Answer = Option<PathBuf>;

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Sender<Answer>]
    struct Waiter;

    unsafe impl NSObjectProtocol for Waiter {}

    unsafe impl UIDocumentPickerDelegate for Waiter {
        #[unsafe(method(documentPicker:didPickDocumentsAtURLs:))]
        fn picked(&self, _picker: &UIDocumentPickerViewController, urls: &NSArray<NSURL>) {
            let _ = self.ivars().send(urls.firstObject().and_then(|url| enter(url)));
        }
        #[unsafe(method(documentPickerWasCancelled:))]
        fn cancelled(&self, _picker: &UIDocumentPickerViewController) {
            let _ = self.ivars().send(None);
        }
    }
);

thread_local! {
    /// 選ぶ画面は、答えを受け取る相手を弱くしか持たない。選び終わるまで、ここで持っておく。
    static WAITER: RefCell<Option<Retained<Waiter>>> = const { RefCell::new(None) };
}

/// いま入っている、アプリの外のフォルダ。ほかの本に移るときに出る。
struct Inside(Retained<NSURL>);
unsafe impl Send for Inside {}
static INSIDE: Mutex<Option<Inside>> = Mutex::new(None);

/// フォルダに入る許しを得る。前のフォルダからは出る。
fn enter(url: Retained<NSURL>) -> Option<PathBuf> {
    let path = PathBuf::from(url.path()?.to_string());
    let entered = unsafe { url.startAccessingSecurityScopedResource() };
    let mut inside = INSIDE.lock().ok()?;
    if let Some(Inside(old)) = inside.take() {
        unsafe { old.stopAccessingSecurityScopedResource() };
    }
    // アプリの中のフォルダには、許しは要らない。
    if entered {
        *inside = Some(Inside(url));
    }
    Some(path)
}

/// フォルダを選ばせる。やめたら `None`。画面を止めないよう、別のスレッドから呼ぶ。
pub fn pick_folder(app: &AppHandle) -> Result<Answer, String> {
    let (send, receive) = channel();
    let window = app.get_webview_window("main").ok_or("no window")?;
    window
        .with_webview(move |view| {
            let Some(main) = MainThreadMarker::new() else { return };
            let controller: &UIViewController = unsafe { &*view.view_controller().cast() };
            let types = NSArray::from_slice(&[unsafe { UTTypeFolder }]);
            let picker = UIDocumentPickerViewController::initForOpeningContentTypes(UIDocumentPickerViewController::alloc(main), &types);
            let waiter: Retained<Waiter> = unsafe { msg_send![super(Waiter::alloc(main).set_ivars(send)), init] };
            picker.setDelegate(Some(ProtocolObject::from_ref(&*waiter)));
            // 前の選ぶ画面が残っていれば、ここで答えを待つ側も終わる。
            WAITER.set(Some(waiter));
            controller.presentViewController_animated_completion(&picker, true, None);
        })
        .map_err(|e| e.to_string())?;
    let answer = receive.recv().unwrap_or(None);
    let _ = window.run_on_main_thread(|| WAITER.set(None));
    Ok(answer)
}

/// 端末にある書体のファイル。iOS では置き場所が決まっていないので、書体の係に聞く。
pub fn font_files() -> Vec<PathBuf> {
    use objc2_core_foundation::{CFRetained, CFURL};
    use objc2_core_text::{kCTFontURLAttribute, CTFontCollection, CTFontDescriptor};
    let Some(list) = (unsafe { CTFontCollection::from_available_fonts(None).matching_font_descriptors() }) else { return vec![] };
    let mut out: Vec<PathBuf> = (0..list.count())
        .filter_map(|i| {
            let font = unsafe { &*list.value_at_index(i).cast::<CTFontDescriptor>() };
            let url: CFRetained<CFURL> = unsafe { font.attribute(kCTFontURLAttribute) }?.downcast().ok()?;
            url.to_file_path()
        })
        .collect();
    out.sort();
    out.dedup();
    out
}

/// iPhone のキーボードの上に出る「∧ ∨ ✓」の段を消す。原稿では使い道がなく、書く場所が狭くなる。
/// Web の画面には消す手段がないので、文字を受け取る部品だけ、段を持たない型に替える。
fn without_bar(web: &UIView) {
    extern "C-unwind" fn none(_: &AnyObject, _: Sel) -> *mut AnyObject {
        std::ptr::null_mut()
    }
    let scroll: Retained<UIView> = unsafe { msg_send![web, scrollView] };
    for view in scroll.subviews().iter() {
        let class = view.class();
        if !class.name().to_string_lossy().starts_with("WKContent") {
            continue;
        }
        const NAME: &std::ffi::CStr = c"FudeContentView";
        let bare = AnyClass::get(NAME).or_else(|| {
            let mut made = ClassBuilder::new(NAME, class)?;
            unsafe { made.add_method(sel!(inputAccessoryView), none as extern "C-unwind" fn(_, _) -> _) };
            Some(made.register())
        });
        if let Some(bare) = bare {
            unsafe { AnyObject::set_class(&view, bare) };
        }
    }
}

/// 画面の下地と、キーボードまわりを整える。下地を決めないと、開くときに一瞬黒くなる。
pub fn dress(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    let _ = window.with_webview(|view| {
        without_bar(unsafe { &*view.inner().cast() });
        let controller: &UIViewController = unsafe { &*view.view_controller().cast() };
        let color = UIColor::systemBackgroundColor();
        if let Some(view) = controller.view() {
            view.setBackgroundColor(Some(&color));
            if let Some(window) = view.window() {
                window.setBackgroundColor(Some(&color));
            }
        }
    });
}

/// 送り先のトークンは、キーチェーンにしまう。画面には渡さない。
const SERVICE: &str = "fude.git";
pub fn secret(host: &str) -> Option<String> {
    security_framework::passwords::get_generic_password(SERVICE, host).ok().and_then(|b| String::from_utf8(b).ok())
}
pub fn keep_secret(host: &str, secret: &str) -> Result<(), String> {
    security_framework::passwords::set_generic_password(SERVICE, host, secret.as_bytes()).map_err(|e| e.to_string())
}

/// 次に開くための印。
pub fn bookmark(path: &Path) -> Option<Vec<u8>> {
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
    let data = url.bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(NSURLBookmarkCreationOptions::empty(), None, None).ok()?;
    Some(data.to_vec())
}

/// 印をたどって、フォルダに入る。名前や場所が変わっていれば、新しい場所を返す。
pub fn follow(bookmark: &[u8]) -> Option<PathBuf> {
    let data = NSData::with_bytes(bookmark);
    let url = unsafe { NSURL::initByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(NSURL::alloc(), &data, NSURLBookmarkResolutionOptions::empty(), None, std::ptr::null_mut()) }.ok()?;
    enter(url)
}
