use super::util::command;
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;
use tokio::time::sleep;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenCodeConnection {
    pub base_url: String,
    pub authorization: String,
    pub version: String,
    pub source: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenCodeStatus {
    pub running: bool,
    pub installed: bool,
    pub version: Option<String>,
    pub connection: Option<OpenCodeConnection>,
}

#[derive(Default)]
pub struct OpenCodeState {
    connection: Mutex<Option<OpenCodeConnection>>,
}

#[derive(Debug, Deserialize)]
struct ServiceRegistration {
    url: String,
    password: Option<String>,
    version: Option<String>,
    pid: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct ServerInfo {
    version: String,
    pid: u64,
}

async fn find_opencode() -> Option<String> {
    let candidates = if cfg!(target_os = "windows") {
        vec!["opencode.cmd", "opencode.exe", "opencode"]
    } else {
        vec!["opencode"]
    };
    let which_cmd = if cfg!(target_os = "windows") {
        "where"
    } else {
        "which"
    };
    for candidate in &candidates {
        if let Ok(output) = command(which_cmd).arg(candidate).output().await {
            if output.status.success() {
                let path = String::from_utf8_lossy(&output.stdout)
                    .lines()
                    .next()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if !path.is_empty() {
                    return Some(path);
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let path = PathBuf::from(appdata).join("npm").join("opencode.cmd");
            if tokio::fs::metadata(&path).await.is_ok() {
                return Some(path.to_string_lossy().into_owned());
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let home = std::env::var("HOME").unwrap_or_default();
        let paths = vec![
            "/opt/homebrew/bin/opencode".to_string(),
            "/usr/local/bin/opencode".to_string(),
            "/usr/bin/opencode".to_string(),
            format!("{home}/.local/bin/opencode"),
            format!("{home}/.opencode/bin/opencode"),
            format!("{home}/.bun/bin/opencode"),
        ];
        for path in paths {
            if tokio::fs::metadata(&path).await.is_ok() {
                return Some(path);
            }
        }
    }
    None
}

async fn ensure_opencode_v2(opencode_path: &str) -> Result<(), String> {
    let output = command(opencode_path)
        .arg("--version")
        .output()
        .await
        .map_err(|error| format!("Cannot check OpenCode version: {error}"))?;
    let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let supported = version
        .split_whitespace()
        .any(|part| part.trim_start_matches('v').starts_with("2."));
    if !output.status.success() || !supported {
        return Err(format!("OpenCode 2.x is required (found: {version})"));
    }
    Ok(())
}

fn fallback_state_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            return Some(PathBuf::from(local).join("opencode"));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(xdg) = std::env::var("XDG_STATE_HOME") {
            return Some(PathBuf::from(xdg).join("opencode"));
        }
        if let Ok(home) = std::env::var("HOME") {
            return Some(PathBuf::from(home).join(".local/state/opencode"));
        }
    }
    None
}

async fn state_dir(opencode_path: &str) -> Option<PathBuf> {
    if let Ok(output) = command(opencode_path)
        .args(["debug", "paths", "state"])
        .output()
        .await
    {
        if output.status.success() {
            let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !value.is_empty() {
                return Some(PathBuf::from(value));
            }
        }
    }
    fallback_state_dir()
}

async fn read_shared_registration(
    opencode_path: &str,
) -> Result<Option<ServiceRegistration>, String> {
    let Some(directory) = state_dir(opencode_path).await else {
        return Ok(None);
    };
    let path = directory.join("service.json");
    let text = match tokio::fs::read_to_string(&path).await {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(format!(
                "Cannot read OpenCode service registration: {error}"
            ))
        }
    };
    let registration = serde_json::from_str(&text)
        .map_err(|error| format!("Invalid OpenCode service registration: {error}"))?;
    Ok(Some(registration))
}

fn basic_authorization(password: &str) -> String {
    format!(
        "Basic {}",
        BASE64_STANDARD.encode(format!("opencode:{password}"))
    )
}

async fn validate_connection(
    mut connection: OpenCodeConnection,
    expected_pid: Option<u64>,
) -> Result<OpenCodeConnection, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .get(format!("{}/api/info", connection.base_url))
        .header("Authorization", &connection.authorization)
        .send()
        .await
        .map_err(|_| "OpenCode service is not reachable".to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "OpenCode service returned HTTP {}",
            response.status()
        ));
    }
    let info: ServerInfo = response
        .json()
        .await
        .map_err(|_| "Invalid response from OpenCode /api/info".to_string())?;
    if !info.version.starts_with("2.") {
        return Err(format!(
            "OpenCode {} is not supported; install OpenCode 2.x",
            info.version
        ));
    }
    if expected_pid.is_some_and(|pid| pid != info.pid) {
        return Err("OpenCode service registration is stale".to_string());
    }
    connection.version = info.version;
    Ok(connection)
}

async fn discover_shared() -> Result<Option<OpenCodeConnection>, String> {
    let opencode_path = find_opencode().await.ok_or_else(|| {
        "OpenCode not found. Install OpenCode 2.x with: npm install -g @opencode/cli".to_string()
    })?;
    let Some(registration) = read_shared_registration(&opencode_path).await? else {
        return Ok(None);
    };
    let password = registration
        .password
        .ok_or_else(|| "OpenCode service registration has no password".to_string())?;
    let connection = OpenCodeConnection {
        base_url: registration.url.trim_end_matches('/').to_string(),
        authorization: basic_authorization(&password),
        version: registration.version.clone().unwrap_or_default(),
        source: "shared".to_string(),
    };
    Ok(Some(
        validate_connection(connection, registration.pid).await?,
    ))
}

fn set_connection(
    state: &OpenCodeState,
    connection: Option<OpenCodeConnection>,
) -> Result<(), String> {
    *state.connection.lock().map_err(|error| error.to_string())? = connection;
    Ok(())
}

async fn build_status(state: &OpenCodeState) -> Result<OpenCodeStatus, String> {
    let installed = find_opencode().await.is_some();
    let stored = state
        .connection
        .lock()
        .map_err(|error| error.to_string())?
        .clone();
    let connection = if let Some(connection) = stored {
        match validate_connection(connection, None).await {
            Ok(connection) => Some(connection),
            Err(_) => {
                set_connection(state, None)?;
                discover_shared().await.ok().flatten()
            }
        }
    } else {
        discover_shared().await.ok().flatten()
    };
    if let Some(connection) = &connection {
        set_connection(state, Some(connection.clone()))?;
    }
    Ok(OpenCodeStatus {
        running: connection.is_some(),
        installed,
        version: connection
            .as_ref()
            .map(|connection| connection.version.clone()),
        connection,
    })
}

#[tauri::command]
pub async fn opencode_status(state: State<'_, OpenCodeState>) -> Result<OpenCodeStatus, String> {
    build_status(&state).await
}

#[tauri::command]
pub async fn opencode_connect(
    state: State<'_, OpenCodeState>,
    url: Option<String>,
    password: Option<String>,
) -> Result<OpenCodeStatus, String> {
    let connection = match url.as_deref().filter(|value| !value.is_empty()) {
        Some(url) => {
            let parsed =
                url::Url::parse(url).map_err(|_| "Invalid OpenCode server URL".to_string())?;
            if parsed.scheme() != "http" && parsed.scheme() != "https" {
                return Err("OpenCode server URL must use http or https".to_string());
            }
            OpenCodeConnection {
                base_url: url.trim_end_matches('/').to_string(),
                authorization: basic_authorization(password.as_deref().unwrap_or("")),
                version: String::new(),
                source: "manual".to_string(),
            }
        }
        None => discover_shared().await?.ok_or_else(|| {
            "No OpenCode service found. Start it or enter a server URL and password.".to_string()
        })?,
    };
    let connection = validate_connection(connection, None).await?;
    set_connection(&state, Some(connection))?;
    build_status(&state).await
}

#[tauri::command]
pub async fn opencode_start(
    state: State<'_, OpenCodeState>,
    directory: String,
) -> Result<OpenCodeStatus, String> {
    let metadata = tokio::fs::metadata(&directory)
        .await
        .map_err(|error| format!("Project directory does not exist: {error}"))?;
    if !metadata.is_dir() {
        return Err("Project path is not a directory".to_string());
    }

    let stored = state
        .connection
        .lock()
        .map_err(|error| error.to_string())?
        .clone();
    if let Some(connection) = stored {
        if let Ok(connection) = validate_connection(connection, None).await {
            set_connection(&state, Some(connection))?;
            return build_status(&state).await;
        }
    }

    let opencode_path = find_opencode().await.ok_or_else(|| {
        "OpenCode not found. Install OpenCode 2.x with: npm install -g @opencode/cli".to_string()
    })?;
    if let Some(registration) = read_shared_registration(&opencode_path).await? {
        if registration
            .version
            .as_deref()
            .is_some_and(|version| !version.starts_with("2."))
        {
            return Err("An OpenCode 1.x service is registered. Upgrade it before starting Writer's connection.".to_string());
        }
        if let Ok(Some(connection)) = discover_shared().await {
            set_connection(&state, Some(connection))?;
            return build_status(&state).await;
        }
    }

    ensure_opencode_v2(&opencode_path).await?;
    let output = command(&opencode_path)
        .args(["service", "start"])
        .current_dir(&directory)
        .output()
        .await
        .map_err(|error| format!("Failed to start OpenCode service: {error}"))?;
    if !output.status.success() {
        return Err(
            "OpenCode service could not be started. Check `opencode service status`.".to_string(),
        );
    }

    let deadline = Instant::now() + Duration::from_secs(20);
    while Instant::now() < deadline {
        if let Ok(Some(connection)) = discover_shared().await {
            set_connection(&state, Some(connection))?;
            return build_status(&state).await;
        }
        sleep(Duration::from_millis(250)).await;
    }
    Err("OpenCode service did not become ready within 20 seconds".to_string())
}

#[tauri::command]
pub async fn opencode_stop(state: State<'_, OpenCodeState>) -> Result<(), String> {
    set_connection(&state, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn basic_auth_uses_opencode_username() {
        assert_eq!(basic_authorization("secret"), "Basic b3BlbmNvZGU6c2VjcmV0");
    }

    #[test]
    fn state_starts_disconnected() {
        let state = OpenCodeState::default();
        assert!(state.connection.lock().unwrap().is_none());
    }

    #[test]
    fn status_serializes_connection_without_password_field() {
        let status = OpenCodeStatus {
            running: true,
            installed: true,
            version: Some("2.6.7".to_string()),
            connection: Some(OpenCodeConnection {
                base_url: "http://127.0.0.1:49374".to_string(),
                authorization: "Basic secret".to_string(),
                version: "2.6.7".to_string(),
                source: "shared".to_string(),
            }),
        };
        let json = serde_json::to_string(&status).unwrap();
        assert!(!json.contains("password"));
        assert!(json.contains("baseUrl"));
        assert!(!json.contains("base_url"));
        assert!(json.contains("2.6.7"));
    }
}
