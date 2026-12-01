//! The long recorder's native half (docs/design/RECORDER.md). On Android 10 and newer a foreground service records
//! to files in the app's own folder (gen/android/.../RecorderService.kt), and these commands are the shell's way to
//! it through RecorderPlugin.kt. Everywhere else `rec_available` says no and the shell records in its own page
//! (src/shell/recorder/web.ts). Every call names the applet it is for (`subject`): Kotlin gives an applet only the
//! recordings it made.
use serde_json::Value;
use tauri::{AppHandle, Runtime};

#[cfg(target_os = "android")]
struct RecorderHandle<R: Runtime>(tauri::plugin::PluginHandle<R>);

pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("parachute-recorder")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("computer.parachute.app", "RecorderPlugin")?;
                _app.manage(RecorderHandle(handle));
            }
            Ok(())
        })
        .build()
}

/// One part is at most ten minutes of speech (about 2 MB); far past that isn't one of ours.
#[cfg(any(target_os = "android", test))]
const PART_MAX: u64 = 16 * 1024 * 1024;

#[cfg(target_os = "android")]
async fn call<R: Runtime>(app: &AppHandle<R>, command: &str, args: Value) -> Result<Value, String> {
    use tauri::Manager;
    let handle = app.try_state::<RecorderHandle<R>>().map(|h| h.0.clone()).ok_or("The recorder isn't here")?;
    handle.run_mobile_plugin_async::<Value>(command, args).await.map_err(|e| match e {
        // Kotlin's own words (`invoke.reject`), not the wrapper around them
        tauri::plugin::mobile::PluginInvokeError::InvokeRejected(r) => r.message.unwrap_or_else(|| "The recorder failed".into()),
        other => other.to_string(),
    })
}

#[cfg(not(target_os = "android"))]
async fn call<R: Runtime>(_app: &AppHandle<R>, command: &str, _args: Value) -> Result<Value, String> {
    // only `available` is asked here; the rest is never called where it said no
    if command == "available" { Ok(serde_json::json!({ "available": false })) } else { Err("This device records in the app's own page".into()) }
}

#[tauri::command]
pub async fn rec_available<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    Ok(call(&app, "available", Value::Null).await?.get("available").and_then(Value::as_bool).unwrap_or(false))
}

#[tauri::command]
pub async fn rec_start<R: Runtime>(app: AppHandle<R>, subject: String, name: String) -> Result<Value, String> {
    call(&app, "start", serde_json::json!({ "subject": subject, "name": name })).await
}

#[tauri::command]
pub async fn rec_status<R: Runtime>(app: AppHandle<R>, since: i64) -> Result<Value, String> {
    call(&app, "status", serde_json::json!({ "since": since })).await
}

/// Pause, resume and stop name the applet whose recording it is; Kotlin leaves another's alone. No subject is the
/// shell's own line, for whichever is going.
#[tauri::command]
pub async fn rec_pause<R: Runtime>(app: AppHandle<R>, subject: Option<String>) -> Result<Value, String> {
    call(&app, "pause", serde_json::json!({ "subject": subject })).await
}

#[tauri::command]
pub async fn rec_resume<R: Runtime>(app: AppHandle<R>, subject: Option<String>) -> Result<Value, String> {
    call(&app, "resume", serde_json::json!({ "subject": subject })).await
}

#[tauri::command]
pub async fn rec_stop<R: Runtime>(app: AppHandle<R>, subject: Option<String>) -> Result<Value, String> {
    call(&app, "stop", serde_json::json!({ "subject": subject })).await
}

#[tauri::command]
pub async fn rec_list<R: Runtime>(app: AppHandle<R>, subject: String) -> Result<Value, String> {
    call(&app, "list", serde_json::json!({ "subject": subject })).await
}

#[tauri::command]
pub async fn rec_rename<R: Runtime>(app: AppHandle<R>, subject: String, id: String, name: String) -> Result<(), String> {
    call(&app, "rename", serde_json::json!({ "subject": subject, "id": id, "name": name })).await.map(|_| ())
}

#[tauri::command]
pub async fn rec_note<R: Runtime>(app: AppHandle<R>, subject: String, id: String, json: String) -> Result<(), String> {
    call(&app, "note", serde_json::json!({ "subject": subject, "id": id, "json": json })).await.map(|_| ())
}

#[tauri::command]
pub async fn rec_remove<R: Runtime>(app: AppHandle<R>, subject: String, id: String) -> Result<(), String> {
    call(&app, "remove", serde_json::json!({ "subject": subject, "id": id })).await.map(|_| ())
}

/// One part's bytes. Kotlin says where the file is (after checking it is this applet's); it is read here and handed
/// over raw, not as text.
#[tauri::command]
pub async fn rec_part<R: Runtime>(app: AppHandle<R>, subject: String, id: String, part: u32) -> Result<tauri::ipc::Response, String> {
    let at = call(&app, "part", serde_json::json!({ "subject": subject, "id": id, "part": part })).await?;
    #[cfg(target_os = "android")]
    {
        let path = at.get("path").and_then(Value::as_str).ok_or("no such part")?;
        return read_part(std::path::Path::new(path)).await.map(tauri::ipc::Response::new);
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = at;
        Err("no such part".into())
    }
}

#[cfg(any(target_os = "android", test))]
async fn read_part(path: &std::path::Path) -> Result<Vec<u8>, String> {
    let size = tokio::fs::metadata(path).await.map_err(|_| "no such part")?.len();
    if size > PART_MAX {
        return Err("the part is too large".into());
    }
    tokio::fs::read(path).await.map_err(|_| "the part couldn't be read".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_part_is_read_whole_and_one_far_too_large_is_refused() {
        let dir = std::env::temp_dir().join(format!("parachute-rec-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let part = dir.join("000.ogg");
        std::fs::write(&part, b"OggS and the rest").unwrap();
        assert_eq!(read_part(&part).await.unwrap(), b"OggS and the rest");
        assert_eq!(read_part(&dir.join("001.ogg")).await.unwrap_err(), "no such part");
        // sparse: sixteen megabytes and a byte, without writing them
        let big = dir.join("big.ogg");
        std::fs::File::create(&big).unwrap().set_len(PART_MAX + 1).unwrap();
        assert_eq!(read_part(&big).await.unwrap_err(), "the part is too large");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
