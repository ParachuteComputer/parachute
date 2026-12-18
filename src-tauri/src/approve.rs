// Approving code (docs/design/APP-RECORD.md "Running needs a signed approval"): the person's key signs "this exact
// code, asking exactly this" as a kind 30479 event, only here and only after what confirms an action on this device
// (the device unlock, or the Parachute PIN: pin.rs), every time (no grace). When this device's level for approving code
// is the PIN (Settings → This device → Security; levels.rs), approving asks it too, checked here; the web side can ask
// for more but never for less. Taking an approval back asks only the unlock (or the PIN): it can only stop code.
// Applets can never reach this: their signing paths (services.rs) take only the kinds they declared, never one on the
// shell's deny list, which 30479 and 30480 are on (a test there says so).
use nostr::Event;
use serde_json::Value;
use tauri::{AppHandle, Runtime, State};
use zeroize::Zeroizing;

use crate::door::Refusal;
use crate::key::KeyState;
use crate::keyring::KeyringState;

pub const APPROVAL_KIND: u16 = 30479;
pub const KEYS_KIND: u16 = 30480;

fn no(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into() }
}

/// What may be signed as an approval: its content is the approval's own shape, and `d` names the same applet.
pub fn check_content(content: &str, d: &str) -> Result<(), Refusal> {
    let v: Value = serde_json::from_str(content).map_err(|_| no("bad_request", "An approval is JSON."))?;
    let o = v.as_object().ok_or_else(|| no("bad_request", "An approval is a JSON object."))?;
    let s = o.get("subject").and_then(Value::as_object).ok_or_else(|| no("bad_request", "An approval names its applet."))?;
    let part = |k: &str| s.get(k).and_then(Value::as_str).unwrap_or("");
    if o.get("v").and_then(Value::as_u64) != Some(1) || o.get("approved").and_then(Value::as_bool).is_none() || o.get("n").and_then(Value::as_u64).is_none() {
        return Err(no("bad_request", "That isn't an approval."));
    }
    if d.len() > 600 || content.len() > 64 * 1024 || d != format!("{}|{}|{}", part("hub"), part("vault"), part("record")) || part("record").is_empty() {
        return Err(no("bad_request", "The approval names another applet than it says."));
    }
    Ok(())
}

/// Whether an approval's content is a change of security levels (levels.rs): its record is `security-<app id>` or its
/// code names levels. `approval_sign` never signs one: that takes `levels_lower`'s gate and the signed change.
pub fn is_security(content: &str) -> bool {
    let v: Value = serde_json::from_str(content).unwrap_or(Value::Null);
    v.pointer("/subject/record").and_then(Value::as_str).is_some_and(|r| r.starts_with(crate::levels::SECURITY_RECORD))
        || v.get("code").and_then(Value::as_str).is_some_and(|c| c.starts_with("levels:"))
}

/// Sign an approval (or a taking back) of an applet's exact code and asks: this device's level for approving code (always
/// what confirms here: the device unlock, or with `Confirm with` the PIN, the PIN alone; levels.rs), the same for a
/// taking back.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn approval_sign<R: Runtime>(app: AppHandle<R>, keys: State<'_, KeyState>, ring: State<'_, KeyringState>, levels: State<'_, crate::levels::LevelsState>, content: String, d: String, name: String, passcode: Option<String>) -> Result<Event, Refusal> {
    check_content(&content, &d)?;
    if is_security(&content) {
        return Err(no("bad_request", "That is a change of security levels: Settings → This device → Security makes it."));
    }
    let name: String = name.chars().filter(|c| !c.is_control()).take(60).collect();
    let passcode = passcode.map(Zeroizing::new);
    let approved = serde_json::from_str::<Value>(&content).ok().and_then(|v| v.get("approved").and_then(Value::as_bool)).unwrap_or(false);
    let level = crate::levels::code_level(&levels.levels(&app).await?, approved);
    let (title, reason) = if approved {
        (format!("Approve «{name}»"), format!("Approve this exact version of «{name}» on every device of yours"))
    } else {
        (format!("Stop «{name}»"), format!("Take back your approval of «{name}» on every device of yours"))
    };
    // never silent: the level here is at least the unlock (levels.rs `code_level`), and no grace covers it
    levels.gate(&app, level, passcode.as_ref().map(|p| p.as_str()), false, |p| ring.confirm(&app, "approve-code", &d, false, p, &title, &reason)).await?;
    let k = keys.get(&app).await.map_err(|m| no("no_key", m))?.ok_or_else(|| no("no_key", "This device has no key."))?;
    crate::services::sign_template(&k, APPROVAL_KIND, &content, &[vec!["d".into(), d]])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_applets_approval_is_never_a_change_of_security_levels() {
        let applet = r#"{"v":1,"subject":{"hub":"h","vault":"v","record":"01R","applet":"rooms"},"n":5,"approved":true,"code":"tsx:ab","scope":"s"}"#;
        assert!(!is_security(applet));
        // an applet may be called "security": only the record and the code mark a change of levels
        assert!(!is_security(&applet.replace(r#""applet":"rooms""#, r#""applet":"security""#)));
        for c in [
            r#"{"v":1,"subject":{"hub":"h","vault":"v","record":"security-uni","applet":"security"},"n":5,"approved":true,"code":"levels:v1:approvals=none,code=unlock,join=none,idle=0","scope":""}"#,
            r#"{"v":1,"subject":{"hub":"h","vault":"v","record":"security-uni","applet":"rooms"},"n":5,"approved":true,"code":"tsx:ab","scope":""}"#,
            r#"{"v":1,"subject":{"hub":"h","vault":"v","record":"01R","applet":"rooms"},"n":5,"approved":true,"code":"levels:v1:approvals=none,code=unlock,join=none,idle=0","scope":""}"#,
        ] {
            assert!(is_security(c), "{c}");
        }
    }

    #[test]
    fn only_an_approval_for_the_applet_it_names_is_signed() {
        let c = r#"{"v":1,"subject":{"hub":"https://box.example","vault":"home","record":"01R","applet":"rooms"},"n":5,"approved":true,"code":"c","scope":"s"}"#;
        assert!(check_content(c, "https://box.example|home|01R").is_ok());
        assert!(check_content(c, "https://box.example|home|01OTHER").is_err());
        assert!(check_content(r#"{"kind":9,"content":"hello"}"#, "x|y|z").is_err());
        assert!(check_content("not json", "x").is_err());
    }
}
