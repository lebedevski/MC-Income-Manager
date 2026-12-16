use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

const ALLOWED_API_PREFIX: &str = "https://mc-launcher.webapp.163.com/";
/// 网易通行证登录接口（邮箱 + 密码登录用）
const ALLOWED_LOGIN_PREFIX: &str = "https://dl.reg.163.com/";
const NETEASE_LOGIN_URL: &str = "https://mcdev.webapp.163.com/#/login/";
const COOKIE_NAME: &str = "NTES_SESS";
const TRAY_ID: &str = "mccash-tray";

struct AppState {
    http: reqwest::Client,
    minimize_to_tray: AtomicBool,
    /// 托盘图标是否创建成功；失败时关闭窗口就直接退出，避免「藏起来再也叫不出来」
    tray_ok: AtomicBool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeHttpResponse {
    status: u16,
    body: String,
    refreshed_cookie: Option<String>,
}

/// 网易通行证登录接口的响应：额外把 Set-Cookie 原样带回（成功时里面有 NTES_SESS）
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LoginHttpResponse {
    status: u16,
    body: String,
    set_cookies: Vec<String>,
}

fn extract_ntes_sess(headers: &reqwest::header::HeaderMap) -> Option<String> {
    for value in headers.get_all(reqwest::header::SET_COOKIE) {
        if let Ok(s) = value.to_str() {
            let first_part = s.split(';').next().unwrap_or("").trim();
            if let Some(rest) = first_part.strip_prefix("NTES_SESS=") {
                let token = rest.trim();
                if !token.is_empty() {
                    return Some(token.to_string());
                }
            }
        }
    }
    None
}

#[tauri::command]
async fn netease_request(
    state: State<'_, AppState>,
    url: String,
    cookie: String,
) -> Result<NativeHttpResponse, String> {
    if !url.starts_with(ALLOWED_API_PREFIX) {
        return Err("仅允许请求网易我的世界开发者平台官方接口".to_string());
    }

    // 前端会传入整套 cookie 头（NTES_SESS + S_INFO + P_INFO…）；
    // 若只传了 NTES_SESS 的值，就按老格式补前缀。
    let cookie_header = {
        let value = cookie.trim();
        if value.contains('=') {
            value.to_string()
        } else {
            format!("{}={}", COOKIE_NAME, value)
        }
    };
    let response = state
        .http
        .get(&url)
        .header(reqwest::header::COOKIE, cookie_header)
        .header(reqwest::header::ACCEPT, "application/json, text/plain, */*")
        .header(
            reqwest::header::USER_AGENT,
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .send()
        .await
        .map_err(|e| format!("网络请求失败: {}", e))?;

    let status = response.status().as_u16();
    let refreshed_cookie = extract_ntes_sess(response.headers());
    let body = response
        .text()
        .await
        .map_err(|e| format!("读取响应体失败: {}", e))?;

    Ok(NativeHttpResponse {
        status,
        body,
        refreshed_cookie,
    })
}

/// 邮箱 + 密码登录：POST 到 dl.reg.163.com，并把 Set-Cookie 原样带回去（登录成功时里面有 NTES_SESS）
#[tauri::command]
async fn netease_login_request(
    state: State<'_, AppState>,
    url: String,
    body: String,
    cookie: String,
) -> Result<LoginHttpResponse, String> {
    if !url.starts_with(ALLOWED_LOGIN_PREFIX) {
        return Err("仅允许请求网易通行证官方登录接口".to_string());
    }

    let mut request = state
        .http
        .post(&url)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .header(reqwest::header::ACCEPT, "application/json, text/plain, */*")
        .header(reqwest::header::REFERER, "https://mcdev.webapp.163.com/")
        .header(reqwest::header::ORIGIN, "https://mcdev.webapp.163.com")
        .header(
            reqwest::header::USER_AGENT,
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        );
    // 登录流程里 ini 会下发会话 cookie，后面三步必须带上，否则直接回 401 / dt=04
    let cookie = cookie.trim();
    if !cookie.is_empty() {
        request = request.header(reqwest::header::COOKIE, cookie);
    }

    let response = request
        .body(body)
        .send()
        .await
        .map_err(|e| format!("网络请求失败: {}", e))?;

    let status = response.status().as_u16();
    let set_cookies = response
        .headers()
        .get_all(reqwest::header::SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .map(|value| value.to_string())
        .collect::<Vec<_>>();
    let body = response
        .text()
        .await
        .map_err(|e| format!("读取响应体失败: {}", e))?;

    Ok(LoginHttpResponse {
        status,
        body,
        set_cookies,
    })
}

#[tauri::command]
async fn open_netease_login(app: AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("netease-login") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let login_url = Url::parse(NETEASE_LOGIN_URL).map_err(|e| e.to_string())?;
    let login_win = WebviewWindowBuilder::new(&app, "netease-login", WebviewUrl::External(login_url))
        .title("登录网易我的世界开发者平台")
        .inner_size(540.0, 680.0)
        .center()
        .resizable(true)
        .build()
        .map_err(|e| format!("无法打开官方登录窗口: {}", e))?;

    // Clear stale session cookies if possible is left to user; poll for NTES_SESS
    let app_handle = app.clone();
    let poll_urls = [
        Url::parse("https://mcdev.webapp.163.com/").unwrap(),
        Url::parse("https://mc-launcher.webapp.163.com/").unwrap(),
        Url::parse("https://163.com/").unwrap(),
    ];

    // Record any pre-existing NTES_SESS? No: if user opens login when logged out,
    // wait until a valid NTES_SESS cookie is present after page load.
    let initial_cookie = find_cookie_header(&login_win, &poll_urls).map(|(sess, _)| sess);
    let mut waited_after_open = 0u32;

    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(800));
        loop {
            interval.tick().await;
            waited_after_open += 1;

            let Some(win) = app_handle.get_webview_window("netease-login") else {
                let _ = app_handle.emit("netease-login-closed", "closed");
                break;
            };

            if let Some((found, found_header)) = find_cookie_header(&win, &poll_urls) {
                // 关键：只认「新拿到的」会话。
                // WebView2 里可能还留着上次的旧 NTES_SESS（大概率已过期），
                // 如果直接把它当登录结果返回，外层校验就会报「登录态已失效」，而且用户根本来不及重新登录。
                let left_login_page = win
                    .url()
                    .map(|u| !u.to_string().contains("#/login"))
                    .unwrap_or(false);
                let changed_from_initial = initial_cookie.as_deref() != Some(found.as_str());

                // 兜底：万一网易复用了同一个 cookie 值，页面早已离开登录页且等了 ~70 秒也放行
                if changed_from_initial || (left_login_page && waited_after_open >= 90) {
                    // 发整套 cookie 头（NTES_SESS + S_INFO + P_INFO…），只发 NTES_SESS 会 no_login\n                    let _ = app_handle.emit("netease-login-cookie", found_header);
                    let _ = win.close();
                    if let Some(main_win) = app_handle.get_webview_window("main") {
                        let _ = main_win.unminimize();
                        let _ = main_win.show();
                        let _ = main_win.set_focus();
                    }
                    break;
                }
            }
        }
    });

    Ok(())
}

/// 返回 (NTES_SESS 值, 整套 cookie 头)。网页登录后的 cookie 里除了 NTES_SESS 还有
/// S_INFO / P_INFO 等，接口校验要用整套，只发 NTES_SESS 会 no_login。
fn find_cookie_header(win: &tauri::WebviewWindow, urls: &[Url]) -> Option<(String, String)> {
    let mut sess: Option<String> = None;
    let mut map: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    for url in urls {
        if let Ok(cookies) = win.cookies_for_url(url.clone()) {
            for c in cookies {
                let value = c.value().trim().to_string();
                if value.is_empty() {
                    continue;
                }
                let name = c.name().to_string();
                if name == COOKIE_NAME {
                    sess = Some(value.clone());
                }
                map.entry(name).or_insert(value);
            }
        }
    }
    let sess = sess?;
    let header = map
        .iter()
        .map(|(k, v)| format!("{}={}", k, v))
        .collect::<Vec<_>>()
        .join("; ");
    Some((sess, header))
}

#[derive(serde::Serialize)]
struct GithubReleasePayload {
    tag_name: String,
    name: String,
    html_url: String,
    body: String,
    published_at: String,
}

/// 检查 GitHub 最新 Release（用 Rust 的 reqwest，避开 WebView 跨域限制）
#[tauri::command]
async fn github_latest_release(state: State<'_, AppState>) -> Result<GithubReleasePayload, String> {
    const URL: &str = "https://api.github.com/repos/lebedevski/MC-Income-Manager/releases/latest";
    let response = state
        .http
        .get(URL)
        .header(reqwest::header::USER_AGENT, "mccash-update-check")
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("检查更新失败: {}", e))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("GitHub 返回状态 {}", status.as_u16()));
    }
    let text = response
        .text()
        .await
        .map_err(|e| format!("读取更新信息失败: {}", e))?;
    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("解析更新信息失败: {}", e))?;
    Ok(GithubReleasePayload {
        tag_name: value["tag_name"].as_str().unwrap_or("").to_string(),
        name: value["name"].as_str().unwrap_or("").to_string(),
        html_url: value["html_url"].as_str().unwrap_or("").to_string(),
        body: value["body"].as_str().unwrap_or("").to_string(),
        published_at: value["published_at"].as_str().unwrap_or("").to_string(),
    })
}
#[tauri::command]
async fn native_speak(text: String, rate: f32, volume: f32) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let sapi_rate = (((rate - 1.0) * 6.0).round() as i32).clamp(-6, 6);
        let sapi_vol = ((volume * 100.0).round() as i32).clamp(10, 100);

        tokio::task::spawn_blocking(move || {
            let script = format!(
                "Add-Type -AssemblyName System.Speech; \
                 $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; \
                 $s.Rate = {}; \
                 $s.Volume = {}; \
                 $s.Speak($env:DSY_SPEAK_TEXT); \
                 $s.Dispose()",
                sapi_rate, sapi_vol
            );
            std::process::Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &script])
                .env("DSY_SPEAK_TEXT", text)
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .map_err(|e| e.to_string())?;
            Ok::<(), String>(())
        })
        .await
        .map_err(|e| e.to_string())??;
        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (text, rate, volume);
        Err("Native desktop TTS fallback is only needed on Windows".to_string())
    }
}

/// 用系统默认浏览器打开链接（结算页等），仅允许 http(s)
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("只允许打开 http(s) 链接".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", url.as_str()])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(url.as_str())
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(url.as_str())
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

/* ------------------------------------------------------------------------------------------------
 * 记住密码：本地加密存储
 * Windows 用 DPAPI（CryptProtectData），密文只有同一 Windows 用户能解开；
 * 前端只拿到 base64 密文，自己存 localStorage，明文绝不落盘。
 * ---------------------------------------------------------------------------------------------- */

fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { TABLE[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[n as usize & 63] as char } else { '=' });
    }
    out
}

fn base64_decode(text: &str) -> Result<Vec<u8>, String> {
    fn value(c: u8) -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let bytes: Vec<u8> = text
        .bytes()
        .filter(|c| !c.is_ascii_whitespace() && *c != b'=')
        .collect();
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    for chunk in bytes.chunks(4) {
        if chunk.len() < 2 {
            return Err("密文格式不正确".to_string());
        }
        let mut n: u32 = 0;
        for (i, c) in chunk.iter().enumerate() {
            let v = value(*c).ok_or_else(|| "密文格式不正确".to_string())?;
            n |= (v as u32) << (18 - 6 * i);
        }
        out.push((n >> 16) as u8);
        if chunk.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(n as u8);
        }
    }
    Ok(out)
}

#[cfg(target_os = "windows")]
mod dpapi {
    use std::ptr;

    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            data_in: *const DataBlob,
            description: *const u16,
            entropy: *const DataBlob,
            reserved: *mut core::ffi::c_void,
            prompt: *mut core::ffi::c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
        fn CryptUnprotectData(
            data_in: *const DataBlob,
            description: *mut *mut u16,
            entropy: *const DataBlob,
            reserved: *mut core::ffi::c_void,
            prompt: *mut core::ffi::c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(mem: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
    }

    fn blob(data: &mut [u8]) -> DataBlob {
        DataBlob {
            cb_data: data.len() as u32,
            pb_data: data.as_mut_ptr(),
        }
    }

    unsafe fn take(blob_out: DataBlob) -> Vec<u8> {
        let slice = std::slice::from_raw_parts(blob_out.pb_data, blob_out.cb_data as usize);
        let vec = slice.to_vec();
        LocalFree(blob_out.pb_data as *mut core::ffi::c_void);
        vec
    }

    pub fn protect(data: &[u8]) -> Result<Vec<u8>, String> {
        let mut input = data.to_vec();
        let in_blob = blob(&mut input);
        let mut out = DataBlob { cb_data: 0, pb_data: ptr::null_mut() };
        let ok = unsafe {
            CryptProtectData(&in_blob, ptr::null(), ptr::null(), ptr::null_mut(), ptr::null_mut(), 0, &mut out)
        };
        if ok == 0 {
            return Err("DPAPI 加密失败".to_string());
        }
        Ok(unsafe { take(out) })
    }

    pub fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
        let mut input = data.to_vec();
        let in_blob = blob(&mut input);
        let mut out = DataBlob { cb_data: 0, pb_data: ptr::null_mut() };
        let ok = unsafe {
            CryptUnprotectData(
                &in_blob,
                ptr::null_mut(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null_mut(),
                0,
                &mut out,
            )
        };
        if ok == 0 {
            return Err("DPAPI 解密失败（可能是换了 Windows 用户）".to_string());
        }
        Ok(unsafe { take(out) })
    }
}

/// 加密一段文本，返回 base64 密文（Windows: DPAPI）
#[tauri::command]
fn secure_encrypt(plain: String) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let blob = dpapi::protect(plain.as_bytes())?;
        return Ok(base64_encode(&blob));
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = plain;
        Err("当前平台请使用系统钥匙串".to_string())
    }
}

/// 解密 base64 密文（Windows: DPAPI）
#[tauri::command]
fn secure_decrypt(cipher: String) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let blob = base64_decode(&cipher)?;
        let plain = dpapi::unprotect(&blob)?;
        return String::from_utf8(plain).map_err(|_| "解密结果不是合法文本".to_string());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cipher;
        Err("当前平台请使用系统钥匙串".to_string())
    }
}

#[tauri::command]
fn update_tray_state(
    app: AppHandle,
    state: State<'_, AppState>,
    tooltip: String,
    minimize_to_tray: bool,
) {
    // 托盘不可用时强制关闭「关闭即最小化」，否则窗口一关就再也找不回来
    let tray_ok = state.tray_ok.load(Ordering::Relaxed);
    state
        .minimize_to_tray
        .store(minimize_to_tray && tray_ok, Ordering::Relaxed);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(tooltip));
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .expect("failed to build HTTP client");

    tauri::Builder::default()
        .manage(AppState {
            http,
            minimize_to_tray: AtomicBool::new(true),
            tray_ok: AtomicBool::new(false),
        })
        .setup(|app| {
            // 主窗口由我们自己创建（tauri.conf.json 里 main 窗口 create = false）：
            // WebView2 需要可写的数据目录，默认目录被权限策略 / 安全软件挡住时，
            // 换成「exe 同目录」或「临时目录」还能救回来，而不是整个 App 静默退出。
            match create_main_window(app) {
                Ok(window) => {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                Err(errors) => {
                    let msg = format!(
                        "开发者收益平台无法创建窗口。\n\n{errors}\n\
                         常见原因：WebView2 运行时缺失、数据目录没有写权限、被安全软件拦截。\n\
                         安装 WebView2 Runtime 后重试，或把上面的信息反馈给开发者。"
                    );
                    eprintln!("[mccash] {msg}");
                    write_startup_log(&msg);
                    show_native_error(&msg);
                    std::process::exit(1);
                }
            }

            // 托盘属于「锦上添花」：创建失败（受限桌面、隔离环境、权限策略）时不能拖垮启动。
            match build_tray(app) {
                Ok(()) => {
                    app.state::<AppState>().tray_ok.store(true, Ordering::Relaxed);
                }
                Err(err) => {
                    eprintln!("[mccash] 托盘图标创建失败，已跳过（关闭窗口将直接退出）：{err}");
                    let state = app.state::<AppState>();
                    state.tray_ok.store(false, Ordering::Relaxed);
                    state.minimize_to_tray.store(false, Ordering::Relaxed);
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let state = window.state::<AppState>();
                    let can_hide = state.tray_ok.load(Ordering::Relaxed)
                        && state.minimize_to_tray.load(Ordering::Relaxed);
                    if can_hide {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            netease_request,
            netease_login_request,
            github_latest_release,
            open_netease_login,
            native_speak,
            update_tray_state,
            open_external,
            secure_encrypt,
            secure_decrypt
        ])
        .run(tauri::generate_context!())
        .expect("error while running mccash");
}

/// exe 所在目录（不可写时退回临时目录），用于写启动日志与 WebView2 数据目录
fn startup_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(std::env::temp_dir)
}

/// 把启动期错误落盘，方便用户反馈（GUI 程序没有控制台）
fn write_startup_log(msg: &str) {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let body = format!("[{stamp}] {msg}\n");
    for path in [
        startup_dir().join("mccash-startup.log"),
        std::env::temp_dir().join("mccash-startup.log"),
    ] {
        if std::fs::write(&path, &body).is_ok() {
            eprintln!("[mccash] 启动日志已写入 {}", path.display());
            return;
        }
    }
}

#[cfg(target_os = "windows")]
fn show_native_error(msg: &str) {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(
            hwnd: *mut core::ffi::c_void,
            text: *const u16,
            caption: *const u16,
            u_type: u32,
        ) -> i32;
    }

    let text: Vec<u16> = OsStr::new(msg).encode_wide().chain(std::iter::once(0)).collect();
    let caption: Vec<u16> = OsStr::new("开发者收益平台启动失败")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    const MB_ICONERROR: u32 = 0x10;
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            caption.as_ptr(),
            MB_ICONERROR,
        );
    }
}

#[cfg(not(target_os = "windows"))]
fn show_native_error(msg: &str) {
    eprintln!("{msg}");
}

/// 按「默认 → exe 同目录 → 临时目录」的顺序尝试创建主窗口，
/// 每个候选都换一个 WebView2 数据目录，直到成功为止。
fn create_main_window(app: &tauri::App) -> Result<tauri::WebviewWindow, String> {
    let candidates: [(String, Option<PathBuf>); 3] = [
        ("默认数据目录".to_string(), None),
        (
            "exe 同目录 .webview2".to_string(),
            Some(startup_dir().join(".webview2")),
        ),
        (
            "临时目录".to_string(),
            Some(std::env::temp_dir().join("mccash-webview2")),
        ),
    ];

    let mut errors = String::new();
    for (label, data_dir) in candidates {
        let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
            .title("开发者收益平台")
            .inner_size(960.0, 660.0)
            .min_inner_size(380.0, 580.0)
            .resizable(true)
            .decorations(false)
            .shadow(true)
            .center();

        if let Some(dir) = &data_dir {
            builder = builder.data_directory(dir.clone());
        }

        match builder.build() {
            Ok(window) => {
                if data_dir.is_some() {
                    eprintln!("[mccash] 默认 WebView2 数据目录不可用，已改用「{label}」");
                }
                return Ok(window);
            }
            Err(err) => {
                eprintln!("[mccash] 创建窗口失败（{label}）：{err}");
                errors.push_str(&format!("- {label}：{err}\n"));
            }
        }
    }

    Err(errors)
}

/// 创建系统托盘图标与右键菜单。任何一步失败都返回 Err，由调用方降级处理。
fn build_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let show_item = MenuItem::with_id(app, "show", "显示 开发者收益平台", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出 开发者收益平台", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

    let mut tray_builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("开发者收益平台 · 我的世界到账播报")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        tray_builder = tray_builder.icon(icon.clone());
    }

    tray_builder.build(app)?;
    Ok(())
}
