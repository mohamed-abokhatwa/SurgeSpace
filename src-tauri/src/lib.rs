//! SurgeSpace desktop shell. The app itself is the web build in ../dist; this adds what a browser cannot do:
//!  - a stable device id from the machine id (shown in the app as the Machine ID used for licences)
//!  - a small licence file in the app's data folder, so the licence survives clearing the web view's storage
//!  - opening the email app and web links (tauri-plugin-opener)
//!  - HTTPS requests to the AI service the user connects (tauri-plugin-http), so every provider works without
//!    browser CORS limits; local model servers on this computer are allowed too
//!  - saving and opening files through the system's own windows, projects opened from Finder or Explorer, and on the
//!    Mac printing the report or saving it as PDF (the web view there does neither by itself)

use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

/// Machine id hashed with an app-specific salt (the raw id never leaves the computer). 32 hex characters.
#[tauri::command]
fn device_id() -> String {
    let raw = machine_uid::get().unwrap_or_else(|_| gethostname::gethostname().to_string_lossy().into_owned());
    let digest = Sha256::digest(format!("surgespace:{raw}").as_bytes());
    digest.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

/// Computer name, shown on the seller's admin page next to the licence.
#[tauri::command]
fn host_name() -> String {
    gethostname::gethostname().to_string_lossy().into_owned()
}

fn store_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("licence.json"))
}
fn read_store(app: &tauri::AppHandle) -> BTreeMap<String, String> {
    store_path(app)
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

/// Only the licence keys are accepted, so the web view cannot use this as general file storage.
fn allowed(key: &str) -> bool {
    matches!(key, "surgespace.code" | "surgespace.key" | "surgespace.trial" | "surgespace.seen" | "surgespace.checked")
}

#[tauri::command]
fn kv_get(app: tauri::AppHandle, key: String) -> Option<String> {
    if !allowed(&key) {
        return None;
    }
    read_store(&app).get(&key).cloned()
}

#[tauri::command]
fn kv_set(app: tauri::AppHandle, key: String, value: Option<String>) -> Result<(), String> {
    if !allowed(&key) {
        return Err("key not allowed".into());
    }
    let mut m = read_store(&app);
    match value {
        Some(v) => m.insert(key, v),
        None => m.remove(&key),
    };
    let text = serde_json::to_string_pretty(&m).map_err(|e| e.to_string())?;
    std::fs::write(store_path(&app)?, text).map_err(|e| e.to_string())
}

/// Files the user chose in a Save or Open window (only these may be written again without asking), and projects
/// opened from Finder or Explorer that the window has not read yet.
#[derive(Default)]
struct Files {
    known: Mutex<HashSet<PathBuf>>,
    waiting: Mutex<Vec<PathBuf>>,
}

#[derive(serde::Serialize)]
struct Opened {
    path: String,
    name: String,
    text: String,
}
fn read_project(files: &Files, p: &Path) -> Result<Opened, String> {
    let text = std::fs::read_to_string(p).map_err(|e| e.to_string())?;
    files.known.lock().unwrap().insert(p.to_path_buf());
    Ok(Opened { path: p.to_string_lossy().into_owned(), name: p.file_name().unwrap_or_default().to_string_lossy().into_owned(), text })
}

/// Percent-encoded UTF-8 header value (file names may be Arabic).
fn header(r: &Request<'_>, key: &str) -> Option<String> {
    let v = r.headers().get(key)?.to_str().ok()?.as_bytes();
    let (mut out, mut i) = (Vec::with_capacity(v.len()), 0);
    while i < v.len() {
        let hex = if v[i] == b'%' && i + 2 < v.len() { std::str::from_utf8(&v[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) } else { None };
        match hex {
            Some(b) => { out.push(b); i += 3; }
            None => { out.push(v[i]); i += 1; }
        }
    }
    String::from_utf8(out).ok()
}

fn ask_where(app: &tauri::AppHandle, name: &str) -> Result<Option<PathBuf>, String> {
    let clean: String = name.chars().filter(|c| !matches!(c, '/' | '\\' | ':')).collect();
    let ext = Path::new(&clean).extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    let mut d = app.dialog().file().set_file_name(&clean);
    if !ext.is_empty() {
        d = d.add_filter(ext.to_uppercase(), &[ext.as_str()]);
    }
    if let Some(w) = app.get_webview_window("main") {
        d = d.set_parent(&w);
    }
    match d.blocking_save_file() {
        Some(p) => p.into_path().map(Some).map_err(|e| e.to_string()),
        None => Ok(None),
    }
}

/// Writes the bytes of the request to a file the user picks, or again to one he picked before.
#[tauri::command]
async fn save_file(app: tauri::AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let data: Vec<u8> = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        InvokeBody::Json(v) => serde_json::from_value(v.clone()).map_err(|e| e.to_string())?,
    };
    let files = app.state::<Files>();
    let again = header(&request, "x-path").map(PathBuf::from).filter(|p| files.known.lock().unwrap().contains(p));
    let path = match again {
        Some(p) => p,
        None => match ask_where(&app, &header(&request, "x-name").unwrap_or_else(|| "SurgeSpace".into()))? {
            Some(p) => p,
            None => return Ok(None),
        },
    };
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    let shown = path.to_string_lossy().into_owned();
    files.known.lock().unwrap().insert(path);
    Ok(Some(shown))
}

#[tauri::command]
async fn open_project(app: tauri::AppHandle) -> Result<Option<Opened>, String> {
    let mut d = app.dialog().file().add_filter("SurgeSpace project", &["json"]);
    if let Some(w) = app.get_webview_window("main") {
        d = d.set_parent(&w);
    }
    match d.blocking_pick_file() {
        Some(p) => read_project(&app.state::<Files>(), &p.into_path().map_err(|e| e.to_string())?).map(Some),
        None => Ok(None),
    }
}

#[tauri::command]
fn opened_files(app: tauri::AppHandle) -> Vec<Opened> {
    let files = app.state::<Files>();
    let list: Vec<PathBuf> = files.waiting.lock().unwrap().drain(..).collect();
    list.iter().filter_map(|p| read_project(&files, p).ok()).collect()
}

/// Mac: the print operation of the web view, on A4, shown in the print window or written straight to a PDF file.
#[cfg(target_os = "macos")]
fn print_mac(app: &tauri::AppHandle, to: Option<PathBuf>) -> Result<(), String> {
    use objc2::{class, msg_send, rc::Retained, runtime::AnyObject, sel};
    use objc2_foundation::{NSSize, NSString, NSURL};
    let w = app.get_webview_window("main").ok_or("no window")?;
    w.with_webview(move |v| unsafe {
        let (web, win) = (v.inner() as *mut AnyObject, v.ns_window() as *mut AnyObject);
        let shared: Retained<AnyObject> = msg_send![class!(NSPrintInfo), sharedPrintInfo];
        let info: Retained<AnyObject> = msg_send![&*shared, copy];
        let _: () = msg_send![&*info, setPaperSize: NSSize::new(595.28, 841.89)];
        let _: () = msg_send![&*info, setTopMargin: 40.0f64];
        let _: () = msg_send![&*info, setBottomMargin: 42.0f64];
        let _: () = msg_send![&*info, setLeftMargin: 36.0f64];
        let _: () = msg_send![&*info, setRightMargin: 36.0f64];
        let quiet = to.is_some();
        if let Some(p) = to {
            let url = NSURL::fileURLWithPath(&NSString::from_str(&p.to_string_lossy()));
            let dict: Retained<AnyObject> = msg_send![&*info, dictionary];
            let _: () = msg_send![&*dict, setObject: &*url, forKey: &*NSString::from_str("NSJobSavingURL")];
            let _: () = msg_send![&*info, setJobDisposition: &*NSString::from_str("NSPrintSaveJob")];
        }
        let op: Retained<AnyObject> = msg_send![web, printOperationWithPrintInfo: &*info];
        let _: () = msg_send![&*op, setShowsPrintPanel: !quiet];
        let _: () = msg_send![&*op, setShowsProgressPanel: !quiet];
        let _: () = msg_send![&*op, setCanSpawnSeparateThread: true];
        // a web view that prints itself needs a frame of its own, or the first page comes out empty
        let view: Retained<AnyObject> = msg_send![&*op, view];
        let _: () = msg_send![&*view, setFrameSize: NSSize::new(595.28, 841.89)];
        let none: *mut AnyObject = std::ptr::null_mut();
        let _: () = msg_send![&*op, runOperationModalForWindow: win, delegate: none, didRunSelector: None::<objc2::runtime::Sel>, contextInfo: std::ptr::null_mut::<std::ffi::c_void>()];
        let _ = sel!(print:);
    })
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn print_page(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return print_mac(&app, None);
    #[cfg(not(target_os = "macos"))]
    app.get_webview_window("main").ok_or("no window")?.print().map_err(|e| e.to_string())
}

/// The page as a PDF file (Mac). Returns when the file is complete.
#[tauri::command]
async fn save_pdf(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    {
        let Some(path) = ask_where(&app, &name)? else { return Ok(None) };
        let _ = std::fs::remove_file(&path); // the Save window has already asked about replacing it
        print_mac(&app, Some(path.clone()))?;
        let mut last = 0;
        for _ in 0..600 {
            std::thread::sleep(std::time::Duration::from_millis(200));
            let n = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            if n > 0 && n == last {
                return Ok(Some(path.to_string_lossy().into_owned()));
            }
            last = n;
        }
        Err("the PDF was not written".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, name);
        Err("use Print and choose PDF".into())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(Files::default())
        .invoke_handler(tauri::generate_handler![device_id, host_name, kv_get, kv_set, save_file, open_project, opened_files, print_page, save_pdf])
        .setup(|app| {
            // Windows and Linux give the file that was double-clicked as an argument
            let args = std::env::args().skip(1).map(PathBuf::from).filter(|p| p.extension().is_some_and(|e| e == "json") && p.is_file());
            app.state::<Files>().waiting.lock().unwrap().extend(args);
            // "About SurgeSpace" in the macOS menu opens the app's own page instead of the bare system panel
            #[cfg(target_os = "macos")]
            {
                use tauri::menu::{Menu, MenuItem};
                let menu = Menu::default(app.handle())?;
                if let Some(first) = menu.items()?.first().and_then(|i| i.as_submenu().cloned()) {
                    let about = MenuItem::with_id(app, "about", "About SurgeSpace", true, None::<&str>)?;
                    first.remove_at(0)?;
                    first.insert(&about, 0)?;
                }
                app.set_menu(menu)?;
                app.on_menu_event(|app, event| {
                    if event.id().as_ref() == "about" {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.eval("window.dispatchEvent(new Event('surgespace:about'))");
                        }
                    }
                });
            }
            #[cfg(not(target_os = "macos"))]
            let _ = app;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running SurgeSpace")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                _app.state::<Files>().waiting.lock().unwrap().extend(urls.iter().filter_map(|u| u.to_file_path().ok()));
                if let Some(w) = _app.get_webview_window("main") {
                    let _ = w.eval("window.dispatchEvent(new Event('surgespace:open'))");
                }
            }
        });
}
