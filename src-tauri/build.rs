fn main() {
    // Windows：嵌入自定义应用程序清单（要求管理员权限 / Common-Controls v6 / Per-Monitor DPI）
    // 清单内容见 mccash.manifest；非 Windows 目标不会用到这个分支。
    let windows = tauri_build::WindowsAttributes::new()
        .app_manifest(include_str!("mccash.manifest"));
    let attributes = tauri_build::Attributes::new().windows_attributes(windows);
    tauri_build::try_build(attributes).expect("failed to run tauri build script");
}
